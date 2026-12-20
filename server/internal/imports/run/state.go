package run

import (
	"context"
	"fmt"
	"slices"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"

	"todopia/server/internal/imports/model"
	"todopia/server/internal/imports/plan"
	"todopia/server/internal/platform/db"
	"todopia/server/internal/platform/db/q"
)

// state reads what the planner needs of ws for user's import of s, in two pipelined batches (a
// round trip each; the reads are not one transaction: a change between them and the apply at
// worst makes the apply refuse the plan, and the import fails whole). The first batch reads the
// live lists and tags, the newest hues, the runs (the watermark: the newest one of the
// workspace's not-undone runs of src; a run without one does not lower it, R18), the earlier
// runs' live entities (Known, KnownContainers; the lowest id of a key shared by occurrence
// copies, R21), the user's settings (zone, default duration) and, for a source without creation
// times or with ids of its own (Keyed), the keys of every task those runs created, deleted since or not (Imported). The second reads the last
// top-level key of every live list and, for each known task that is an ancestor in s of a row
// newer than the watermark (the only ones the planner asks about), the last key of its live
// children and its ancestors (KnownDepth: one TaskAncestors per such task, a handful on a real
// re-import).
func (r *Runner) state(ctx context.Context, ws, user uuid.UUID, src model.Source, s model.Snapshot) (plan.State, error) {
	var (
		lists               []q.LiveListsForImportRow
		tags                []q.LiveTagsForImportRow
		listColor, tagColor string
		runs                []q.ImportRun
		known               []q.ImportKnownEntitiesRow
		settings            []q.UserSetting
		imported            []string
	)
	w := pgu(ws)
	reads := []func(qs *q.Queries) error{
		func(qs *q.Queries) (err error) { lists, err = qs.LiveListsForImport(ctx, w); return err },
		func(qs *q.Queries) (err error) { tags, err = qs.LiveTagsForImport(ctx, w); return err },
		func(qs *q.Queries) (err error) { listColor, err = qs.NewestCustomListColor(ctx, w); return err },
		func(qs *q.Queries) (err error) { tagColor, err = qs.NewestTagColor(ctx, w); return err },
		func(qs *q.Queries) (err error) { runs, err = qs.ImportRunsByWorkspace(ctx, w); return err },
		func(qs *q.Queries) (err error) {
			known, err = qs.ImportKnownEntities(ctx, q.ImportKnownEntitiesParams{WorkspaceID: w, Source: string(src)})
			return err
		},
		func(qs *q.Queries) (err error) { settings, err = qs.UserSettingsByWorkspace(ctx, w); return err },
	}
	if s.Keyed || slices.ContainsFunc(s.Tasks, func(t model.Task) bool { return t.Created.IsZero() }) { // recognised by key, not by the watermark
		reads = append(reads, func(qs *q.Queries) (err error) {
			imported, err = qs.ImportedTaskKeys(ctx, q.ImportedTaskKeysParams{WorkspaceID: w, Source: string(src)})
			return err
		})
	}
	if err := db.RunBatch(ctx, r.sender(), reads...); err != nil {
		return plan.State{}, fmt.Errorf("read the workspace: %w", err)
	}

	st := plan.State{Keyed: s.Keyed, NewestListColor: listColor, NewestTagColor: tagColor, Imported: map[string]bool{}, Known: map[string]uuid.UUID{}, KnownContainers: map[string]uuid.UUID{}}
	for _, l := range lists {
		if l.Kind == "inbox" {
			st.InboxID = goUUID(l.ID)
		}
		st.Lists = append(st.Lists, plan.List{ID: goUUID(l.ID), ParentID: uuidp(l.ParentID), Name: l.Name, SortKey: l.SortKey})
	}
	for _, g := range tags {
		st.Tags = append(st.Tags, plan.Tag{ID: goUUID(g.ID), Name: g.Name, SortKey: g.SortKey})
	}
	for _, run := range runs {
		if run.Source == string(src) && !run.UndoneAt.Valid && run.Watermark.Valid && run.Watermark.Time.After(st.Watermark) {
			st.Watermark = run.Watermark.Time.UTC()
		}
	}
	for _, k := range known {
		into := st.Known
		if k.Kind == plan.KindList {
			into = st.KnownContainers
		}
		if _, dup := into[k.SourceKey]; !dup { // the rows come lowest id first
			into[k.SourceKey] = goUUID(k.EntityID)
		}
	}
	for _, set := range settings {
		if goUUID(set.UserID) == user {
			st.Zone, st.DefaultDurationMin = set.Timezone, int(set.DefaultDurationMin)
		}
	}

	for _, k := range imported {
		st.Imported[k] = true
	}

	needed := neededParents(s, st)
	top := make([]string, len(lists))
	children := make([]string, len(needed))
	ancestors := make([]int, len(needed))
	var fns []func(qs *q.Queries) error
	for i, l := range lists {
		fns = append(fns, func(qs *q.Queries) (err error) {
			top[i], err = qs.LastTaskSortKey(ctx, q.LastTaskSortKeyParams{WorkspaceID: w, ListID: l.ID})
			return err
		})
	}
	for i, id := range needed {
		fns = append(fns,
			func(qs *q.Queries) (err error) {
				children[i], err = qs.LastTaskSortKey(ctx, q.LastTaskSortKeyParams{WorkspaceID: w, ParentTaskID: pgu(id)})
				return err
			},
			func(qs *q.Queries) error {
				anc, err := qs.TaskAncestors(ctx, pgu(id))
				ancestors[i] = len(anc)
				return err
			})
	}
	if err := db.RunBatch(ctx, r.sender(), fns...); err != nil {
		return plan.State{}, fmt.Errorf("read the workspace's tasks: %w", err)
	}
	lastTop := make(map[uuid.UUID]string, len(lists))
	for i, l := range lists {
		lastTop[goUUID(l.ID)] = top[i]
	}
	lastChild := make(map[uuid.UUID]string, len(needed))
	depth := make(map[uuid.UUID]int, len(needed))
	for i, id := range needed {
		lastChild[id], depth[id] = children[i], ancestors[i]+1
	}
	st.LastKey = func(list uuid.UUID, parent *uuid.UUID) string {
		if parent != nil {
			return lastChild[*parent]
		}
		return lastTop[list]
	}
	st.KnownDepth = func(task uuid.UUID) int { return max(depth[task], 1) }
	return st, nil
}

// neededParents are the known tasks among the file ancestors of s's new rows (not State.Old),
// each once in first-seen order: the tasks the planner may place a row under.
func neededParents(s model.Snapshot, st plan.State) []uuid.UUID {
	parentOf := make(map[string]string, len(s.Tasks)) // a key's first row's parent key
	for _, t := range s.Tasks {
		if _, dup := parentOf[t.Key]; !dup {
			parentOf[t.Key] = t.ParentKey
		}
	}
	seen := map[uuid.UUID]bool{}
	var out []uuid.UUID
	for _, t := range s.Tasks {
		if st.Old(t) {
			continue
		}
		visited := map[string]bool{}
		for k := t.ParentKey; k != "" && !visited[k]; k = parentOf[k] {
			visited[k] = true
			if id, ok := st.Known[k]; ok && !seen[id] {
				seen[id] = true
				out = append(out, id)
			}
		}
	}
	return out
}

func uuidp(u pgtype.UUID) *uuid.UUID {
	if !u.Valid {
		return nil
	}
	id := goUUID(u)
	return &id
}
