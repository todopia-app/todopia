package actions

import (
	"strings"

	"github.com/google/uuid"
	"google.golang.org/protobuf/types/known/fieldmaskpb"

	"todopia/server/internal/planner/life"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

// The undo of life records (ADR 0101): one JSON document each, with no trash behind it.

// lives are the life records an undo decides on.
type lives struct {
	rows map[uuid.UUID]*pb.LifeRecord
	// counts is, by name (collection/key), the row that counts now: the one the server took last.
	counts map[string]life.Row
	// first is, by name, the first row of it the action changed: what the name is counted under.
	first map[string]uuid.UUID
	// purged is, by name, the row that counted among those the action purged: the only one made again.
	purged map[string]life.Row
}

// lifeRowOf is a life record's step's row: after it, or before a purge.
func lifeRowOf(s Step) *pb.LifeRecord {
	if r := s.After.GetLifeRecord(); r != nil {
		return r
	}
	return s.Before.GetLifeRecord()
}

func lifeName(r *pb.LifeRecord) string { return r.GetCollection() + "/" + r.GetKey() }

func lifeRow(r *pb.LifeRecord) life.Row {
	id, _ := uuid.Parse(r.GetId())
	return life.Row{ID: id, Collection: r.GetCollection(), Key: r.GetKey(), Data: r.GetData(), UpdatedAt: r.GetUpdatedAt().AsTime()}
}

func livesOf(a Action, current map[uuid.UUID]*pb.Change) lives {
	l := lives{rows: map[uuid.UUID]*pb.LifeRecord{}, counts: map[string]life.Row{}, first: map[string]uuid.UUID{}, purged: map[string]life.Row{}}
	keep := func(in map[string]life.Row, r *pb.LifeRecord) {
		row := lifeRow(r)
		if known, ok := in[row.Name()]; !ok || row.Later(known) {
			in[row.Name()] = row
		}
	}
	for id, c := range current {
		if r := c.GetLifeRecord(); r != nil {
			l.rows[id] = r
			keep(l.counts, r)
		}
	}
	for _, s := range a.Steps {
		if s.Entity != pb.EntityKind_ENTITY_KIND_LIFE_RECORD {
			continue
		}
		name := lifeName(lifeRowOf(s))
		if _, ok := l.first[name]; !ok {
			l.first[name] = s.ID
		}
		if r := s.Before.GetLifeRecord(); s.Op == pb.Op_OP_PURGE && r != nil {
			keep(l.purged, r)
		}
	}
	return l
}

// owner is the item a step counts for: its name's, however many rows that has. uuid.Nil for what the action settled on
// the way, the day streak and the shares of past days: nobody asked for it, so nobody is told.
func (l lives) owner(s Step) uuid.UUID {
	r := lifeRowOf(s)
	if r.GetCollection() == life.Heat || lifeName(r) == life.Doc+"/progress" {
		return uuid.Nil
	}
	return l.first[lifeName(r)]
}

// life undoes the action's change of one life record's row:
//   - made: purged while it says what the action wrote (its place in a list aside); changed since, it stays, kept — there
//     is no trash it could be found in later;
//   - removed: made again with its id, the row that counted alone, unless something stands under its name now;
//   - changed: each group of fields (lifeGroup) the action changed goes back while the whole group holds what it wrote, in
//     one UPDATE of the document; kept when the row is gone or another one of its name counts now: an UPDATE would put
//     this one over it.
func (p *plan) life(l *rowLog) {
	first, last := p.a.Steps[l.steps[0]], p.a.Steps[l.steps[len(l.steps)-1]]
	owner := p.lives.owner(first)
	before, after := first.Before.GetLifeRecord(), last.After.GetLifeRecord()
	now := p.lives.rows[l.id]
	p.undone(owner)
	switch {
	case before == nil && after == nil: // made and removed
	case before == nil:
		switch {
		case now == nil:
		case sameRecord(now.GetData(), after.GetData()):
			p.emit(&pb.Mutation{Entity: l.kind, Id: l.id.String(), Op: pb.Op_OP_PURGE}, owner)
		default:
			p.kept(owner)
		}
	case after == nil:
		name := lifeName(before)
		if p.lives.purged[name].ID != l.id || now != nil {
			return
		}
		if _, ok := p.lives.counts[name]; ok {
			p.kept(owner)
			return
		}
		p.emit(&pb.Mutation{Entity: l.kind, Id: l.id.String(), Op: pb.Op_OP_CREATE,
			Patch: &pb.Mutation_LifeRecord{LifeRecord: &pb.LifeRecord{Id: l.id.String(), Collection: before.GetCollection(), Key: before.GetKey(), Data: before.GetData()}},
			Mask:  &fieldmaskpb.FieldMask{Paths: []string{"collection", "key", "data"}}}, owner)
	case now == nil || p.lives.counts[lifeName(now)].ID != l.id:
		p.kept(owner)
	default:
		data, kept := revertRecord(before.GetCollection(), before.GetData(), after.GetData(), now.GetData())
		if kept {
			p.kept(owner)
		}
		if data != "" {
			p.emit(&pb.Mutation{Entity: l.kind, Id: l.id.String(), Op: pb.Op_OP_UPDATE,
				Patch: &pb.Mutation_LifeRecord{LifeRecord: &pb.LifeRecord{Id: l.id.String(), Data: data}},
				Mask:  &fieldmaskpb.FieldMask{Paths: []string{"data"}}}, owner)
		}
	}
}

// sameRecord compares two documents without their place in the list: another book put before this one is no change of it.
func sameRecord(a, b string) bool {
	x, y := life.ParseObject(a), life.ParseObject(b)
	if x == nil || y == nil {
		return a == b
	}
	delete(x, "_o")
	delete(y, "_o")
	return life.SameObject(x, y)
}

// lifeGroup is the group a field of a record goes back with: fields that mean something only together share one. A
// document (a week's nights, the countdown) and a move of money are whole.
func lifeGroup(collection, field string) string {
	switch collection {
	case life.Doc, life.Moves:
		return ""
	case life.Habits:
		if strings.Contains(" val goal streak week _d ", " "+field+" ") {
			return "progress"
		}
	case life.Spends:
		if strings.Contains(" amt own account date at ", " "+field+" ") {
			return "sum"
		}
	case life.Budgets:
		if strings.Contains(" max since gone ", " "+field+" ") {
			return "limit"
		}
	case life.Books:
		if strings.Contains(" shelf page pages done at _o ", " "+field+" ") {
			return "place"
		}
	case life.Journal:
		if field == "mood" || field == "checked" {
			return "mood"
		}
	}
	return field
}

// revertRecord is the record as it is now with the groups the action changed put back, "" when nothing is to be written;
// kept reports that one stays as it was changed since.
func revertRecord(collection, before, after, now string) (data string, kept bool) {
	b, a, c := life.ParseObject(before), life.ParseObject(after), life.ParseObject(now)
	if b == nil || a == nil || c == nil { // nobody could read it: whole or not at all
		if now == after {
			return before, false
		}
		return "", now != before
	}
	groups := map[string][]string{}
	for _, o := range []life.Object{b, a, c} {
		for field := range o {
			groups[lifeGroup(collection, field)] = append(groups[lifeGroup(collection, field)], field)
		}
	}
	same := func(x, y life.Object, fields []string) bool {
		for _, f := range fields {
			if !life.Same(x[f], y[f]) {
				return false
			}
		}
		return true
	}
	out := c.Clone()
	wrote := false
	for _, fields := range groups {
		switch {
		case same(b, a, fields): // not the action's
		case same(c, a, fields):
			wrote = true
			for _, f := range fields {
				if v, ok := b[f]; ok {
					out[f] = v
				} else {
					delete(out, f)
				}
			}
		case !same(c, b, fields):
			kept = true
		}
	}
	if !wrote {
		return "", kept
	}
	return out.String(), kept
}
