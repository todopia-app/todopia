package tools

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	"todopia/server/internal/assistants/actions"
	"todopia/server/internal/planner/life"
	"todopia/server/internal/planner/liferecord"
	"todopia/server/internal/platform/db/q"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/sync/engine"
)

// What the tools of the life pages share (spec docs/specs/2027-01-01-assistants-life-design.md, ADR 0101): the two doors,
// reading records, and the one way to change them: inside the push, after the workspace lock.

// door is a page assistants see only while the person lets them (ADR 0103); "" is none.
type door string

const (
	doorMoney   door = "Money"
	doorJournal door = "Journal"
)

// closed answers a call behind a closed door: nothing but where the person opens it.
func (d door) closed() error {
	return &refusal{msg: fmt.Sprintf("%s is closed to assistants. Only the person can open it, in todopia: Settings → AI assistants → What assistants may see. Tell them so.", d)}
}

// doors are the person's two settings.
type doors struct{ money, journal bool }

// check is the refusal of the first closed door among those a call goes through.
func (o doors) check(ds ...door) error {
	for _, d := range ds {
		if (d == doorMoney && !o.money) || (d == doorJournal && !o.journal) {
			return d.closed()
		}
	}
	return nil
}

// readDoors reads them; an account without a settings row has both closed.
func readDoors(ctx context.Context, qs *q.Queries, c Caller) (doors, error) {
	row, err := qs.AssistantDoors(ctx, q.AssistantDoorsParams{WorkspaceID: pgUUID(c.WorkspaceID), UserID: pgUUID(c.UserID)})
	if err != nil {
		return doors{}, fmt.Errorf("doors: %w", err)
	}
	return doors{money: row.Money, journal: row.Journal}, nil
}

// doorOf is the door a record stands behind.
func doorOf(collection, key string) door {
	switch collection {
	case life.Accounts, life.Moves, life.Spends, life.Budgets:
		return doorMoney
	case life.Journal:
		return doorJournal
	case life.Doc:
		if key == "rates" {
			return doorMoney
		}
	}
	return ""
}

// allowUndo refuses the undo of an action that touched a page that is closed now: its answer would tell of it. The
// person undoes it in Settings.
func (o doors) allowUndo(a actions.Action) error {
	for _, s := range a.Steps {
		r := s.After.GetLifeRecord()
		if r == nil {
			r = s.Before.GetLifeRecord()
		}
		if r != nil {
			if err := o.check(doorOf(r.GetCollection(), r.GetKey())); err != nil {
				return err
			}
		}
	}
	return nil
}

// lifeView is what a read of the life pages starts from.
type lifeView struct {
	zone  readZone
	now   time.Time
	today string // the day of the person's clock
	doors doors
}

// openLife begins a read: the doors first, then the zone.
func (t *toolset) openLife(ctx context.Context, c Caller, zone string, ds ...door) (lifeView, error) {
	o, err := readDoors(ctx, t.q, c)
	if err != nil {
		return lifeView{}, err
	}
	if err := o.check(ds...); err != nil {
		return lifeView{}, err
	}
	z, err := t.readZone(ctx, c, zone)
	if err != nil {
		return lifeView{}, err
	}
	now := t.d.Now().In(z.Loc)
	return lifeView{zone: z, now: now, today: life.DayOf(now), doors: o}, nil
}

// lifeRecords reads whole collections and single records (collection/key).
func lifeRecords(ctx context.Context, qs *q.Queries, c Caller, collections, names []string) (*life.Records, error) {
	rows, err := qs.AssistantLifeRecords(ctx, q.AssistantLifeRecordsParams{WorkspaceID: pgUUID(c.WorkspaceID), Collections: notNil(collections), Names: notNil(names)})
	if err != nil {
		return nil, fmt.Errorf("life records: %w", err)
	}
	return life.NewRecords(lifeRows(rows)), nil
}

func lifeRows(rows []q.LifeRecord) []life.Row {
	out := make([]life.Row, len(rows))
	for i, r := range rows {
		out[i] = life.Row{ID: r.ID.Bytes, Collection: r.Collection, Key: r.Key, Data: r.Data, UpdatedAt: r.UpdatedAt.Time}
	}
	return out
}

func notNil(s []string) []string {
	if s == nil {
		return []string{}
	}
	return s
}

// lifeWrite is a call changing life records: what is stored now and what the call makes of it.
type lifeWrite struct {
	*life.Records
	today string
	// at is now in milliseconds, as the records keep it.
	at int64
	// summary is the change in one line; the assistant's own when it gave one.
	summary string
	given   bool
	// more are the call's mutations of other rows, after the records' (also), and what each is called in a failure.
	more  []*pb.Mutation
	names []string
}

// also adds a mutation of another row of the person's to the call's push: one change, one undo.
func (w *lifeWrite) also(name string, m *pb.Mutation) {
	w.more, w.names = append(w.more, m), append(w.names, name)
}

// say sets the server's summary, unless the assistant gave one.
func (w *lifeWrite) say(summary string) {
	if !w.given {
		w.summary = summary
	}
}

// lifeCall is how a write of the life pages is made.
type lifeCall struct {
	tool, summary      string
	doors              []door
	collections, names []string
	w                  writeContext
	// read reads other rows the change needs, in the push as the records are; nil = none.
	read func(ctx context.Context, qs *q.Queries) error
}

// startLife begins a write: the doors, then the summary and the zone, without which there is no today.
func (t *toolset) startLife(ctx context.Context, c Caller, tool, summary, zone string, ds ...door) (lifeCall, error) {
	o, err := readDoors(ctx, t.q, c)
	if err != nil {
		return lifeCall{}, fmt.Errorf("%s: %w", tool, err)
	}
	if err := o.check(ds...); err != nil {
		return lifeCall{}, err
	}
	s, err := readSummary(summary)
	if err != nil {
		return lifeCall{}, err
	}
	w, err := t.readWriteContext(ctx, c, tool, zone)
	if err != nil {
		return lifeCall{}, err
	}
	if !w.zoneKnown {
		return lifeCall{}, errNoZone
	}
	return lifeCall{tool: tool, summary: s, doors: ds, w: w}, nil
}

// writeLife makes the call's change in one push recorded as one action (Engine.ApplyFn): the workspace is locked, the
// doors and the records are read again, change is run over them, and what it changed is written. A refusal of change's
// changes nothing. actionID is uuid.Nil when nothing was to be written; failed names what the engine did not take.
func (t *toolset) writeLife(ctx context.Context, c Caller, lc lifeCall, change func(*lifeWrite) error) (w *lifeWrite, actionID uuid.UUID, failed []Failure, err error) {
	if !c.Write {
		return nil, uuid.Nil, nil, errViewOnly
	}
	if actionID, err = uuid.NewV7(); err != nil {
		return nil, uuid.Nil, nil, fmt.Errorf("%s: action id: %w", lc.tool, err)
	}
	meta := &actions.Meta{ID: actionID, GrantID: c.GrantID, ClientID: c.ClientID, ClientName: c.ClientName, Known: c.Known, Tool: lc.tool}
	var changes []life.Change
	var of []int // the change each mutation is for
	results, err := t.d.Engine.ApplyFn(actions.WithMetaRef(ctx, meta), c.WorkspaceID, c.UserID, func(ctx context.Context, qs *q.Queries) ([]*pb.Mutation, error) {
		o, err := readDoors(ctx, qs, c)
		if err != nil {
			return nil, err
		}
		if err := o.check(lc.doors...); err != nil {
			return nil, err
		}
		r, err := lifeRecords(ctx, qs, c, lc.collections, lc.names)
		if err != nil {
			return nil, err
		}
		if lc.read != nil {
			if err := lc.read(ctx, qs); err != nil {
				return nil, err
			}
		}
		w = &lifeWrite{Records: r, today: life.DayOf(lc.w.now.In(lc.w.zone.Loc)), at: lc.w.now.UnixMilli(), summary: lc.summary, given: lc.summary != ""}
		if err := change(w); err != nil {
			return nil, err
		}
		meta.Summary = w.summary
		changes = w.Changes()
		var muts []*pb.Mutation
		muts, of, err = lifeMutations(changes)
		if err != nil {
			return nil, err
		}
		muts = append(muts, w.more...)
		if len(muts) > engine.MaxMutations {
			return nil, &refusal{msg: fmt.Sprintf("This makes %d changes in the person's records; one call makes at most %d: send fewer at once.", len(muts), engine.MaxMutations)}
		}
		return muts, nil
	})
	if err != nil {
		if r, ok := asRefusal(err); ok {
			return nil, uuid.Nil, nil, r
		}
		return nil, uuid.Nil, nil, fmt.Errorf("%s: apply: %w", lc.tool, err)
	}
	applied := false
	failed = []Failure{}
	for i, r := range results {
		switch {
		case r.GetReject().GetCode() == pb.RejectCode_REJECT_CODE_PAYMENT_REQUIRED:
			return nil, uuid.Nil, nil, errPaymentRequired
		case r.GetAck() != nil:
			applied = true
		default:
			name := ""
			if i >= len(of) {
				name = w.names[i-len(of)]
			} else {
				ch := changes[of[i]]
				if name = life.Title(ch.Collection, ch.Key, ch.Data); name == "" {
					name = ch.Collection
				}
			}
			failed = append(failed, Failure{Item: clip(name), Reason: "todopia did not take it: " + strings.TrimSuffix(r.GetReject().GetMessage(), ".") + "."})
		}
	}
	if !applied {
		actionID = uuid.Nil
		w.summary = nothingChanged
	}
	return w, actionID, failed, nil
}

// lifeMutations are the mutations of changes, as web/src/lib/life/mutations.ts makes them, and the change each is for.
func lifeMutations(changes []life.Change) (muts []*pb.Mutation, of []int, err error) {
	add := func(i int, op pb.Op, rec *pb.LifeRecord, paths ...string) error {
		cmid, err := uuid.NewV7()
		if err != nil {
			return fmt.Errorf("client_mut_id: %w", err)
		}
		m := &pb.Mutation{ClientMutId: cmid.String(), Entity: pb.EntityKind_ENTITY_KIND_LIFE_RECORD, Id: rec.Id, Op: op}
		if op != pb.Op_OP_PURGE {
			m.Patch, m.Mask = &pb.Mutation_LifeRecord{LifeRecord: rec}, &fieldmaskpb.FieldMask{Paths: paths}
		}
		muts, of = append(muts, m), append(of, i)
		return nil
	}
	for i, ch := range changes {
		if len(ch.Data) > liferecord.MaxDataBytes {
			return nil, nil, &refusal{msg: fmt.Sprintf("“%s” would be too long to keep: at most 128 KB. Nothing was changed.", clip(life.Title(ch.Collection, ch.Key, ch.Data)))}
		}
		switch {
		case len(ch.Gone) > 0:
			for _, id := range ch.Gone {
				if err := add(i, pb.Op_OP_PURGE, &pb.LifeRecord{Id: id.String()}); err != nil {
					return nil, nil, err
				}
			}
		case ch.Row != nil:
			if err := add(i, pb.Op_OP_UPDATE, &pb.LifeRecord{Id: ch.Row.String(), Data: ch.Data}, "data"); err != nil {
				return nil, nil, err
			}
		default:
			id, err := uuid.NewV7()
			if err != nil {
				return nil, nil, fmt.Errorf("record id: %w", err)
			}
			if err := add(i, pb.Op_OP_CREATE, &pb.LifeRecord{Id: id.String(), Collection: ch.Collection, Key: ch.Key, Data: ch.Data}, "collection", "key", "data"); err != nil {
				return nil, nil, err
			}
		}
	}
	return muts, of, nil
}

// actionText is an action's id and the undo hint as an answer carries them, both empty when nothing changed.
func actionText(id uuid.UUID) (action, undo string) {
	if id == uuid.Nil {
		return "", ""
	}
	return id.String(), undoHint
}

// sentence joins what a call did, "Ticked 2 habits and wrote down a night"; empty parts are left out.
func sentence(parts ...string) string {
	parts = slices.DeleteFunc(parts, func(p string) bool { return p == "" })
	if len(parts) == 0 {
		return nothingChanged
	}
	s := parts[len(parts)-1]
	if len(parts) > 1 {
		s = strings.Join(parts[:len(parts)-1], ", ") + " and " + s
	}
	return strings.ToUpper(s[:1]) + s[1:]
}

// did is one part of a sentence, "" for none of them.
func did(verb string, n int, unit string) string {
	if n == 0 {
		return ""
	}
	return strings.TrimSpace(verb + " " + plural(n, unit))
}

// oneLine reads a name: one line, at most limit characters.
func oneLine(what, s string, limit int) (string, error) {
	s = strings.Join(strings.Fields(cleanText(s)), " ")
	switch {
	case s == "":
		return "", fmt.Errorf("%s is missing", what)
	case utf8.RuneCountInString(s) > limit:
		return "", fmt.Errorf("%s is at most %d characters", what, limit)
	}
	return s, nil
}

// choice reads one of a few words in any case; empty is def.
func choice(what, s, def string, options ...string) (string, error) {
	s = strings.TrimSpace(s)
	if s == "" {
		return def, nil
	}
	for _, o := range options {
		if strings.EqualFold(s, o) {
			return o, nil
		}
	}
	return "", fmt.Errorf("%s must be one of %s, not “%s”", what, strings.Join(options, ", "), clip(s))
}

// lifeDay reads a day; empty is def.
func lifeDay(s, def string) (string, error) {
	if strings.TrimSpace(s) == "" {
		return def, nil
	}
	d, err := readDay("day", s)
	if err != nil {
		return "", err
	}
	return d.String(), nil
}

// pick finds the one thing arg names among n: by its id (key), else by its name in any case.
func pick(what, where, arg string, n int, at func(int) (key, name string)) (int, error) {
	arg = strings.TrimSpace(arg)
	if arg == "" {
		return 0, errors.New("say which " + what + " it is")
	}
	found := []int{}
	for i := range n {
		key, name := at(i)
		if key == arg {
			return i, nil
		}
		if strings.EqualFold(strings.TrimSpace(name), arg) {
			found = append(found, i)
		}
	}
	switch len(found) {
	case 0:
		return 0, fmt.Errorf("no %s is called or has the id “%s” (%s shows them)", what, clip(arg), where)
	case 1:
		return found[0], nil
	}
	return 0, fmt.Errorf("%d are called “%s”: give the id of the %s (%s shows them)", len(found), clip(arg), what, where)
}

// newKey is the key of a new record, a UUID as the web gives.
func newKey() string { return uuid.NewString() }

// pageOf cuts a page out of a list: from is its first index, next the next page or 0.
func pageOf(n, page, limit int) (from, to, next int, err error) {
	page = max(page, 1)
	if page > 10000 {
		return 0, 0, 0, &refusal{msg: "There is no such page."}
	}
	from = min(n, (page-1)*limit)
	to = min(n, from+limit)
	if to < n {
		next = page + 1
	}
	return from, to, next, nil
}
