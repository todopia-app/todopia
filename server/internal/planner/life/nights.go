package life

import "math"

// Night is a bedtime and a waking as hours after 8 pm: [3, 11] is 11 pm to 7 am.
type Night struct{ Bed, Wake float64 }

// NightSpan is the last hour a night reaches: noon.
const NightSpan = 16

// Nights are the last seven nights on today, today's last; nil = nobody wrote that one down.
func Nights(r *Records, today string) [7]*Night {
	var out [7]*Night
	o := r.Get(Doc, "sleep")
	if o == nil {
		return out
	}
	list := o.List("nights")
	late := 0
	if day := o.Day("day"); day != "" {
		late = max(0, DaysBetween(day, today))
	}
	list = list[max(0, len(list)-7):]
	for n, v := range list {
		at := 7 - len(list) + n - late
		pair, _ := v.([]any)
		if at < 0 || len(pair) < 2 {
			continue
		}
		bed, wake := number(pair[0], math.NaN()), number(pair[1], math.NaN())
		if wake > bed {
			out[at] = &Night{Bed: bed, Wake: wake}
		}
	}
	return out
}

// PutNights writes them down as of today.
func PutNights(r *Records, today string, nights [7]*Night) {
	o := Object{}
	if before := r.Get(Doc, "sleep"); before != nil {
		o = before.Clone()
	}
	list := make([]any, 7)
	for n, night := range nights {
		if night != nil {
			list[n] = []float64{night.Bed, night.Wake}
		}
	}
	o.Set("nights", list)
	o.Set("day", today)
	r.Put(Doc, "sleep", o)
}
