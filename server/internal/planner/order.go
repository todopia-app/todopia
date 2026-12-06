package planner

const (
	keyDigits = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
	keyBase   = len(keyDigits)
)

// keyAfter is the smallest-step successor of a: a valid key > a, growing by about one
// character per 61 calls. The Go port of `after` in web/src/lib/core/order.ts.
func keyAfter(a string) string {
	if a == "" {
		return "V"
	}
	d := indexDigit(a[0])
	if d < keyBase-1 {
		return string(keyDigits[d+1])
	}
	// Start a new trailing digit at the low end so each added character buys 61 more steps.
	if len(a) == 1 {
		return a[:1] + "1"
	}
	return a[:1] + keyAfter(a[1:])
}

func indexDigit(c byte) int {
	switch {
	case c >= '0' && c <= '9':
		return int(c - '0')
	case c >= 'A' && c <= 'Z':
		return int(c-'A') + 10
	default:
		return int(c-'a') + 36
	}
}

// evenKeys is n strictly increasing valid keys spread evenly over the key space, each as
// short as n allows. The Go port of `evenKeys` in web/src/lib/core/order.ts.
func evenKeys(n int) []string {
	if n <= 0 {
		return nil
	}
	length, span := 1, int64(keyBase)
	for span < int64(n)+1 {
		length++
		span *= int64(keyBase)
	}
	keys := make([]string, 0, n)
	buf := make([]byte, length)
	for i := int64(1); i <= int64(n); i++ {
		v := i * span / (int64(n) + 1)
		for d := length - 1; d >= 0; d-- {
			buf[d] = keyDigits[v%int64(keyBase)]
			v /= int64(keyBase)
		}
		end := length
		for end > 0 && buf[end-1] == '0' {
			end--
		}
		keys = append(keys, string(buf[:end]))
	}
	return keys
}

// KeysAfter returns n valid, strictly increasing sort keys, all greater than last ("" for an
// empty container), for a bulk append such as an import: the successor of last followed by
// each of n evenly spread suffixes. Deterministic; n <= 0 gives an empty slice. A last that is
// no valid sort key (corrupt data) counts as "": the keys are still valid, though not
// necessarily after it.
func KeysAfter(last string, n int) []string {
	if n <= 0 {
		return []string{}
	}
	if !IsValidSortKey(last) {
		last = ""
	}
	prefix := keyAfter(last)
	suffixes := evenKeys(n)
	keys := make([]string, n)
	for i, s := range suffixes {
		keys[i] = prefix + s
	}
	return keys
}
