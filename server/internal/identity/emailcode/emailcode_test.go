package emailcode

import "testing"

func TestNormalize(t *testing.T) {
	cases := []struct {
		in   string
		want string
		ok   bool
	}{
		{"012 345", "012345", true},
		{" 012345 ", "012345", true},
		{"012 345", "012345", true},
		{"0 1 2 3 4 5", "012345", true},
		{"012345", "012345", true},
		{"12345", "", false},
		{"1234567", "", false},
		{"12a456", "", false},
		{"", "", false},
		{"١٢٣٤٥٦", "", false}, // Arabic-Indic digits are not ASCII digits
	}
	for _, c := range cases {
		got, ok := Normalize(c.in)
		if got != c.want || ok != c.ok {
			t.Errorf("Normalize(%q) = (%q, %v), want (%q, %v)", c.in, got, ok, c.want, c.ok)
		}
	}
}

func TestNewCodeIsSixDigits(t *testing.T) {
	seen := map[string]bool{}
	for i := 0; i < 200; i++ {
		c, err := newCode()
		if err != nil {
			t.Fatal(err)
		}
		if n, ok := Normalize(c); !ok || n != c {
			t.Fatalf("newCode() = %q, want exactly 6 ASCII digits", c)
		}
		seen[c] = true
	}
	if len(seen) < 100 {
		t.Fatalf("200 codes produced only %d distinct values", len(seen))
	}
}
