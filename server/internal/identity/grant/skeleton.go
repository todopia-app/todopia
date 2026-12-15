package grant

import (
	"strings"
	"unicode"

	"golang.org/x/text/cases"
	"golang.org/x/text/unicode/norm"
)

// defaultIgnorable reports whether r is a Default_Ignorable_Code_Point (Unicode's DerivedCoreProperties): a code
// point a renderer draws as nothing. It is Other_Default_Ignorable_Code_Point, the variation selectors and the format
// characters (Cf), less white space and the exceptions the definition lists: the interlinear annotation characters
// (U+FFF9–U+FFFB), the Egyptian hieroglyph format controls (U+13430–U+13440) and the prepended concatenation marks.
// Those exceptions are drawn, but hiddenRune refuses every Cf anyway; the skeleton keeps them as characters.
func defaultIgnorable(r rune) bool {
	switch {
	case unicode.Is(unicode.White_Space, r), unicode.Is(unicode.Prepended_Concatenation_Mark, r):
		return false
	case r >= 0xfff9 && r <= 0xfffb, r >= 0x13430 && r <= 0x13440:
		return false
	}
	return unicode.In(r, unicode.Other_Default_Ignorable_Code_Point, unicode.Variation_Selector, unicode.Cf)
}

// skeleton reduces a self-declared name to what a person reads: NFKC (fullwidth and styled letters become plain),
// NFD with the combining marks (Mn, Me) and the default-ignorables dropped (a mark over a letter, a variation
// selector, a filler), case-folded, its spaces collapsed, then each look-alike letter replaced by the Latin letter it
// imitates (lookalikes). Two names with one skeleton read alike. It is the spirit of UTS #39's skeleton (confusables)
// with a table built by hand, not the full confusables.txt: see lookalikes for its scope.
func skeleton(name string) string {
	var b strings.Builder
	for _, r := range norm.NFD.String(norm.NFKC.String(name)) {
		switch {
		case r == brailleBlank:
			b.WriteRune(' ')
		case unicode.In(r, unicode.Mn, unicode.Me) || defaultIgnorable(r):
		default:
			// A capital that imitates a letter other than its small form does (Greek Η is H, but η is n) is mapped
			// before the fold; the rest after it.
			if l, ok := capitalLookalikes[r]; ok {
				r = l
			}
			b.WriteRune(r)
		}
	}
	// Folding can bring a mark or a compatibility form back (U+0345 folds to iota), so a second normalisation.
	folded := norm.NFKC.String(cases.Fold().String(b.String()))
	folded = strings.Join(strings.Fields(folded), " ")
	mapped := strings.Map(func(r rune) rune {
		if l, ok := lookalikes[r]; ok {
			return l
		}
		return r
	}, folded)
	// Letter pairs that read as one: "rn" as m, "vv" as w.
	return pairs.Replace(mapped)
}

// brailleBlank (U+2800) draws as a blank but is neither white space nor default-ignorable: checkName refuses it and
// the skeleton reads it as a space.
const brailleBlank = '\u2800'

// pairs are the letter pairs the skeleton reads as one letter.
var pairs = strings.NewReplacer("rn", "m", "vv", "w")

// capitalLookalikes are the Greek capitals drawn as a Latin capital, mapped before the case fold (a fold would turn
// Η into η, which the lookalikes read as n).
var capitalLookalikes = map[rune]rune{
	'\u0391': 'A', '\u0392': 'B', '\u0395': 'E', '\u0396': 'Z', '\u0397': 'H', '\u0399': 'I', '\u039a': 'K',
	'\u039c': 'M', '\u039d': 'N', '\u039f': 'O', '\u03a1': 'P', '\u03a4': 'T', '\u03a5': 'Y', '\u03a7': 'X',
}

// lookalikes maps a (case-folded) letter or digit that is drawn like an ASCII one to the one it imitates, so
// skeleton("Сlаudе") with Cyrillic С, а, е is skeleton("Claude"). Scope: the Cyrillic, Greek, Armenian, Cherokee
// and Lisu and Latin-extended (small capitals, IPA, stroked, dotless) letters that look like a Latin letter in a common sans
// face — enough for the known assistants' names (hostedAssistants, localAssistants), which are ASCII letters. It
// is not UTS #39's whole table. The marks over letters (an acute, a dot) never reach it: skeleton strips them first.
// Cherokee is keyed by both its forms. i, l, 1 and the bar-like letters all map to
// "l" and 0 to "o": names that differ only there are one (so "C1aude" and "CIaude" claim Claude, and "Openal Codex"
// OpenAI Codex); the price is that "Gemlnl" also reads as Gemini, which is as it should be on a consent page.
var lookalikes = func() map[rune]rune {
	m := map[rune]rune{}
	add := func(to rune, from string) {
		for _, r := range from {
			m[r] = to
			if r >= 0x13a0 && r <= 0x13ef {
				m[r-0x13a0+0xab70] = to // Cherokee folds to its small letters (U+AB70…), whichever form arrives
			}
		}
	}
	// Digits and the bar-like letters: one skeleton symbol, l. Latin i, dotless ı, iota, Cyrillic і and
	// palochka, Cherokee Ꭵ, Ꮖ and Ꮮ, ł, the small capital ɪ, ǀ.
	add('l', "i1|\u0131\u0269\u026a\u0456\u04cf\u01c0\u03b9\u2113\u13a5\u13c6\u13de\u0142\u0196")
	add('o', "0\u043e\u03bf\u0585\u1d0f\u0275\u00f8")
	add('a', "\u0430\u03b1\u0251\u1d00\u13aa")
	add('b', "\u0432\u0253\u0299")
	add('c', "\u0441\u03f2\u1d04\u0188\u13df")
	add('d', "\u0501\u0257\u1d05\u13a0\u0111\u00f0")
	add('e', "\u0435\u04bd\u0259\u1d07\u13ac")
	add('f', "\u0192\u017f")
	add('g', "\u0261\u0262\u0581\u13c0")
	add('h', "\u04bb\u043d\u0570\u029c\u13bb\u0127")
	add('j', "\u0458\u03f3\u0575")
	add('k', "\u043a\u03ba\u0138\u1d0b")
	add('m', "\u043c\u1d0d\u13b7")
	add('n', "\u0578\u057c\u0274\u03b7")
	add('p', "\u0440\u03c1\u1d18\u13e2")
	add('q', "\u051b\u0566")
	add('r', "\u0280\u13a1\u13d2")
	add('s', "\u0455\ua731\u13da")
	add('t', "\u0442\u03c4\u1d1b\u0167")
	add('u', "\u057d\u03c5\u1d1c\u028b")
	add('v', "\u0475\u03bd\u1d20\u13d9")
	add('w', "\u051d\u0461\u1d21\u13b3\u13d4")
	add('x', "\u0445\u03c7\u04b3")
	add('y', "\u0443\u03b3\u028f\u13a9\u04af")
	add('z', "\u1d22\u13c3")
	add('t', "\u13a2")
	add('r', "\u0433")
	// Lisu letters (no case) drawn as capitals: C L A U D E, I, B P T G Z S.
	add('c', "\ua4da")
	add('l', "\ua4e1\ua4f2")
	add('a', "\ua4ee")
	add('u', "\ua4f4")
	add('d', "\ua4d3")
	add('e', "\ua4f0")
	add('b', "\ua4d0")
	add('p', "\ua4d1")
	add('t', "\ua4d4")
	add('g', "\ua4d6")
	add('z', "\ua4dc")
	add('s', "\ua4e2")
	return m
}()
