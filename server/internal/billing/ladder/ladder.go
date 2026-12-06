// Package ladder is the Founding Lifetime's price ladder (spec 2026-12-01-founding-ladder-design): the state from
// one number, the founders sold so far. The Go port of web/src/landing/founding-ladder.ts ladderState, bound by the
// shared corpus proto/testdata/founding-ladder/cases.json. The server charges this price, never the page's.
package ladder

// The ladder: $49, +$10 every 25 sales, capped at $149, 500 seats, then closed.
const (
	Start    = 49
	Step     = 10
	PerTier  = 25
	CapPrice = 149
	Seats    = 500
)

// capTier is the cap's tier (10).
const capTier = (CapPrice - Start) / Step

// State is the ladder after sold sales.
type State struct {
	Closed bool `json:"closed"`
	Tier   int  `json:"tier"`
	// Price is this tier's price in whole US dollars.
	Price int `json:"price"`
	// Next is the next tier's price; nil at the cap.
	Next *int `json:"next"`
	// Left is the seats left at this price: the tier's rest, or at the cap every seat left.
	Left     int `json:"left"`
	Founders int `json:"founders"`
}

// StateOf is the ladder after sold sales (a negative count reads as none).
func StateOf(sold int) State {
	sold = max(sold, 0)
	if sold >= Seats {
		return State{Closed: true, Tier: capTier, Price: CapPrice, Left: 0, Founders: sold}
	}
	tier := min(sold/PerTier, capTier)
	price := Start + Step*tier
	if tier == capTier {
		return State{Tier: tier, Price: price, Left: Seats - sold, Founders: sold}
	}
	next := price + Step
	return State{Tier: tier, Price: price, Next: &next, Left: PerTier - sold%PerTier, Founders: sold}
}
