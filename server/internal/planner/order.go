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

// keyBefore is a valid key < b (b valid), stepping one digit at a time. The Go port of `before`.
func keyBefore(b string) string {
	d := indexDigit(b[0])
	if d > 1 {
		return string(keyDigits[d-1])
	}
	if d == 1 {
		if len(b) > 1 {
			return "1"
		}
		return "0z"
	}
	return "0" + keyBefore(b[1:]) // d == 0, so b has a nonzero tail
}

// keyMidpoint is the midpoint of fractions a < b; a is "" for the lower bound, hasB false for
// the upper bound. The Go port of `midpoint`, after D. Greenspan.
func keyMidpoint(a, b string, hasB bool) string {
	if hasB {
		// Strip the common prefix (a is implicitly padded with zeros).
		n := 0
		for n < len(b) && padDigit(a, n) == b[n] {
			n++
		}
		if n > 0 {
			return b[:n] + keyMidpoint(a[min(n, len(a)):], b[n:], true)
		}
	}
	digitA, digitB := 0, keyBase
	if a != "" {
		digitA = indexDigit(a[0])
	}
	if hasB {
		digitB = indexDigit(b[0])
	}
	if digitB-digitA > 1 {
		// Math.round(0.5 * (digitA + digitB)) rounds half up.
		return string(keyDigits[(digitA+digitB+1)/2])
	}
	if hasB && len(b) > 1 {
		return b[:1]
	}
	return string(keyDigits[digitA]) + keyMidpoint(a[min(1, len(a)):], "", false)
}

func padDigit(a string, n int) byte {
	if n < len(a) {
		return a[n]
	}
	return '0'
}

// KeyBetween is a valid sort key strictly between a and b; "" stands for an open end (the
// web's null): KeyBetween(last, "") appends, KeyBetween("", first) prepends. The Go port of
// `keyBetween` in web/src/lib/core/order.ts, bound to it by proto/testdata/order/between.json.
// Both ends must be valid sort keys with a < b when set; anything else is corrupt data, where
// the web throws and this never panics: an end that is no valid key counts as open, and a >= b
// gives a valid key, not necessarily between them (as KeysAfter does).
func KeyBetween(a, b string) string {
	if !IsValidSortKey(a) {
		a = ""
	}
	if !IsValidSortKey(b) || (a != "" && b != "" && a >= b) {
		b = ""
	}
	if b == "" {
		return keyAfter(a)
	}
	if a == "" {
		return keyBefore(b)
	}
	return keyMidpoint(a, b, true)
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
