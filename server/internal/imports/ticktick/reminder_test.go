package ticktick

import "testing"

func TestParseDuration(t *testing.T) {
	ok := []struct {
		in   string
		want int
	}{
		{"PT0S", 0}, {"-PT15M", -15}, {"PT5M", 5}, {"-PT1H", -60}, {"-P0DT15H0M0S", -900}, {"-P1DT15H0M0S", -2340},
		{"P0DT9H0M0S", 540}, {"P1W", 10080}, {"-P1W2D", -(7 + 2) * 1440}, {"PT90S", 2}, {"-PT30S", -1}, {"-PT29S", 0}, {"+PT10M", 10},
	}
	for _, c := range ok {
		if got, err := parseDuration(c.in); err != nil || got != c.want {
			t.Errorf("parseDuration(%q) = %d, %v; want %d", c.in, got, err, c.want)
		}
	}
	for _, in := range []string{"", "soon", "P", "PT", "-P", "P1DT", "15M", "PT15", "P1000000D", "PT1.5H", "P1H"} {
		if got, err := parseDuration(in); err == nil {
			t.Errorf("parseDuration(%q) = %d, nil; want an error", in, got)
		}
	}
}

func TestClip(t *testing.T) {
	if got := clip("short"); got != "short" {
		t.Errorf("clip = %q", got)
	}
	long := ""
	for i := 0; i < 100; i++ {
		long += "é"
	}
	if got := clip(long); len([]rune(got)) != 41 || got[len(got)-3:] != "…" {
		t.Errorf("clip(long) = %q", got)
	}
}
