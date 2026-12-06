package syncapi

import (
	"testing"

	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
)

func chs(ids ...uint64) []*pb.Change {
	var out []*pb.Change
	for _, id := range ids {
		out = append(out, &pb.Change{SyncId: id})
	}
	return out
}

func TestTrim(t *testing.T) {
	for _, tc := range []struct {
		name string
		in   []uint64
		last uint64
		want int
		gap  bool
	}{
		{"all stale", []uint64{3, 4}, 4, 0, false},
		{"contiguous", []uint64{5, 6}, 4, 2, false},
		{"partial overlap", []uint64{3, 4, 5, 6}, 4, 2, false},
		{"gap", []uint64{7}, 4, 1, true},
		{"gap after overlap", []uint64{3, 6}, 4, 1, true},
		{"empty", nil, 4, 0, false},
	} {
		rest, gap := trim(chs(tc.in...), tc.last)
		if len(rest) != tc.want || gap != tc.gap {
			t.Errorf("%s: len=%d gap=%v, want %d %v", tc.name, len(rest), gap, tc.want, tc.gap)
		}
		if len(rest) > 0 && rest[0].SyncId <= tc.last {
			t.Errorf("%s: stale change kept", tc.name)
		}
	}
}
