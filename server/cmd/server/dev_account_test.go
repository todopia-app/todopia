package main

import (
	"testing"
	"time"

	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

func TestDevSeedIsAroundToday(t *testing.T) {
	loc, err := time.LoadLocation("America/New_York")
	if err != nil {
		t.Fatal(err)
	}
	// 01:30 UTC is still the day before in New York: the days are the stand's, not UTC's.
	now := time.Date(2026, 3, 1, 1, 30, 0, 0, time.UTC)
	muts, err := devSeed(&pb.Snapshot{Lists: []*pb.List{{Id: "inbox", SortKey: "a"}}}, now, loc)
	if err != nil {
		t.Fatal(err)
	}
	days, covers := map[string]int{}, 0
	for _, m := range muts {
		task := m.GetTask()
		if task.GetCover() != nil || m.GetList().GetCover() != nil {
			covers++
		}
		if task.GetStartAt() != nil {
			days[task.GetStartAt().AsTime().In(loc).Format(time.DateOnly)]++
			if done := task.GetStatus() == pb.TaskStatus_TASK_STATUS_DONE; done != !task.GetEndAt().AsTime().After(now) {
				t.Errorf("%s ends %v with status %v", task.GetTitle(), task.GetEndAt().AsTime(), task.GetStatus())
			}
		}
	}
	if days["2026-02-27"] == 0 || days["2026-02-28"] == 0 || days["2026-03-01"] == 0 {
		t.Errorf("timed tasks by day = %v, want yesterday, today (2026-02-28) and tomorrow", days)
	}
	if covers < 2 {
		t.Errorf("%d covers", covers)
	}
}
