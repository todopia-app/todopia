package protocol

import "testing"

func TestVersionNegotiation(t *testing.T) {
	if Version != 10 || MinVersion != 7 || MaxFrame != 16<<20 {
		t.Fatalf("constants: %d %d %d", Version, MinVersion, MaxFrame)
	}
	for v, want := range map[uint32]bool{0: false, 1: false, 2: false, 3: false, 4: false, 5: false, 6: false, 7: true, 8: true, 9: true, 10: true} {
		if got := Supported(v); got != want {
			t.Errorf("Supported(%d) = %v, want %v", v, got, want)
		}
	}
}
