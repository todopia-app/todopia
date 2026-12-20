package tools

import (
	"context"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

const (
	// trashDays is how long a batch stays in Trash before the daily purge deletes it (worker trash-purge, ADR 0016).
	trashDays = 30
	// trashCap is the most batches get_trash answers: the newest.
	trashCap = 100
)

type getTrashIn struct {
	Zone string `json:"zone,omitempty" jsonschema:"An IANA time zone (Europe/Berlin) for the times, when the person says where they are; theirs when absent."`
}

type trashOut struct {
	Batch         string `json:"batch" jsonschema:"What was moved to Trash together, which comes back as a whole."`
	Kind          string `json:"kind" jsonschema:"task, list, tag or goal: what was moved to Trash (a list with its lists and tasks, a task with its subtasks)."`
	ID            string `json:"id"`
	Title         string `json:"title" jsonschema:"The task's or goal's title, or the list's or tag's name."`
	Items         int64  `json:"items" jsonschema:"How many items went to Trash in it, itself included."`
	Trashed       string `json:"trashed" jsonschema:"When, local time in the result's zone."`
	DaysLeft      int    `json:"days_left" jsonschema:"Whole days before it is deleted for good, 30 days after it was moved to Trash."`
	InsideTrashed string `json:"inside_trashed,omitempty" jsonschema:"Set when the list or task it was in is in Trash too, by an earlier move: that one's name. Restore that one first."`
}

type getTrashOut struct {
	Zone      string     `json:"zone" jsonschema:"The IANA time zone every time in this result is in."`
	ZoneNote  string     `json:"zone_note,omitempty" jsonschema:"Set when the person's time zone is not known."`
	Batches   []trashOut `json:"batches" jsonschema:"What is in Trash, the latest first."`
	Truncated bool       `json:"truncated" jsonschema:"True when Trash holds more than the 100 batches here."`
}

func addGetTrash(s *mcp.Server, t *toolset) {
	add(s, t, readTool("get_trash", "Trash",
		"What is in the person's Trash, the latest first: each thing moved there together (a task with its subtasks, a "+
			"list with its lists and tasks, a tag, a goal), when, and how many days are left before it is deleted for good. "+
			toolRestore+" brings one back by its batch."), t.getTrash)
}

func (t *toolset) getTrash(ctx context.Context, c Caller, in getTrashIn) (getTrashOut, error) {
	z, err := t.readZone(ctx, c, in.Zone)
	if err != nil {
		return getTrashOut{}, fmt.Errorf("get_trash: %w", err)
	}
	rows, err := t.q.AssistantTrashRoots(ctx, pgUUID(c.WorkspaceID))
	if err != nil {
		return getTrashOut{}, fmt.Errorf("get_trash: %w", err)
	}
	// A batch with several roots is corrupt (a partial batch): the app's Trash leaves it out too.
	roots := make(map[[16]byte]int, len(rows))
	for _, r := range rows {
		roots[r.Batch.Bytes]++
	}
	now := t.d.Now()
	out := getTrashOut{Zone: z.Name, ZoneNote: z.Note, Batches: []trashOut{}}
	for _, r := range rows {
		if roots[r.Batch.Bytes] != 1 {
			continue
		}
		if len(out.Batches) == trashCap {
			out.Truncated = true
			break
		}
		b := trashOut{Batch: uuid.UUID(r.Batch.Bytes).String(), Kind: r.Kind, ID: uuid.UUID(r.ID.Bytes).String(), Title: r.Title,
			Items: r.Items, Trashed: r.DeletedAt.Time.In(z.Loc).Format(localTime), DaysLeft: daysLeft(r.DeletedAt.Time, now)}
		if r.ContainerTrashed {
			b.InsideTrashed = r.Container
		}
		out.Batches = append(out.Batches, b)
	}
	return out, nil
}

// daysLeft is the whole days before a batch trashed at trashed is purged, rounded up, 0 to 30 (the web's
// features/trash daysLeft).
func daysLeft(trashed, now time.Time) int {
	left := trashed.Add(trashDays * 24 * time.Hour).Sub(now)
	days := int((left + 24*time.Hour - 1) / (24 * time.Hour))
	return min(trashDays, max(0, days))
}
