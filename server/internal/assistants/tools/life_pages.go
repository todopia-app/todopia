package tools

import (
	"context"
	"errors"
	"fmt"
	"math"
	"math/rand/v2"
	"slices"
	"strings"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"todopia/server/internal/planner/life"
)

const (
	toolGetLifePages    = "get_life_pages"
	toolManageLifePages = "manage_life_pages"
)

// PinOut is a pin of the pinboard.
type PinOut struct {
	ID      string `json:"id"`
	Words   string `json:"words,omitempty"`
	Caption string `json:"caption,omitempty" jsonschema:"Under a picture."`
	Picture bool   `json:"picture,omitempty" jsonschema:"Whether it is a picture (what it shows cannot be seen here)."`
	// Where it hangs: the board is 100 wide and as high as its pins need.
	X     float64 `json:"x" jsonschema:"Its left edge, in percent of the board's width."`
	Y     float64 `json:"y" jsonschema:"Its top edge, in pixels of a board 1340 wide."`
	Width float64 `json:"width" jsonschema:"In percent of the board's width."`
}

// CountdownOut is the day the person counts to.
type CountdownOut struct {
	Title    string `json:"title"`
	Date     string `json:"date"`
	DaysLeft int    `json:"days_left" jsonschema:"Negative once it has passed."`
}

// CheckInOut is the weekly check-in of this week.
type CheckInOut struct {
	Week     string   `json:"week" jsonschema:"The Monday of its week."`
	Done     bool     `json:"done" jsonschema:"Whether the person has put the week away."`
	Remember string   `json:"remember,omitempty" jsonschema:"What they want to remember of the week."`
	Line     string   `json:"line,omitempty" jsonschema:"The line to steer by."`
	Focus    []string `json:"focus" jsonschema:"The ids of the goals in focus next week (get_goals)."`
}

// KeepsakeOut is a small win on the person's shelf.
type KeepsakeOut struct {
	Name string `json:"name"`
	Day  string `json:"day"`
}

// LifePagesOut is get_life_pages' answer.
type LifePagesOut struct {
	Today     string        `json:"today"`
	Zone      string        `json:"zone"`
	ZoneNote  string        `json:"zone_note,omitempty"`
	Pinboard  []PinOut      `json:"pinboard"`
	Countdown *CountdownOut `json:"countdown,omitempty"`
	CheckIn   CheckInOut    `json:"check_in"`
	Keepsakes []KeepsakeOut `json:"keepsakes" jsonschema:"Won so far, the latest first."`
}

// NewPin is one pin manage_life_pages puts up.
type NewPin struct {
	Words      string `json:"words,omitempty" jsonschema:"A note of a few words, at most 300 characters. Either words or a picture."`
	PictureURL string `json:"picture_url,omitempty" jsonschema:"A direct link to a picture, kept by todopia."`
	Caption    string `json:"caption,omitempty" jsonschema:"Under a picture."`
}

// PinPatch changes the text of a pin.
type PinPatch struct {
	ID      string   `json:"id"`
	Words   *string  `json:"words,omitempty"`
	Caption *string  `json:"caption,omitempty"`
	X       *float64 `json:"x,omitempty" jsonschema:"Moves it: the left edge in percent of the board's width, 0 to 95."`
	Y       *float64 `json:"y,omitempty" jsonschema:"Moves it: the top edge in pixels of a board 1340 wide, 0 to 10000; a pin with words is about 110 high."`
	Width   *float64 `json:"width,omitempty" jsonschema:"9 to 46, in percent of the board's width."`
	Tilt    *float64 `json:"tilt,omitempty" jsonschema:"Degrees, -10 to 10."`
	Raise   bool     `json:"raise,omitempty" jsonschema:"true hangs it over the others."`
}

// CountdownIn sets the countdown.
type CountdownIn struct {
	Title   string `json:"title,omitempty" jsonschema:"What the person counts to (Lisbon); the one it has when absent."`
	Date    string `json:"date,omitempty" jsonschema:"YYYY-MM-DD; the one it has when absent."`
	Picture string `json:"picture,omitempty" jsonschema:"auto (it follows the title) or japan, paris, london, italy, newyork, africa, egypt, greece, beach, mountains, balloons, birthday, wedding, party, christmas, concert, baby, home, study or race."`
}

// CheckInIn writes this week's check-in.
type CheckInIn struct {
	Remember string    `json:"remember,omitempty" jsonschema:"What the person wants to remember of the week; added under what is there."`
	Line     string    `json:"line,omitempty" jsonschema:"One line to steer by next week."`
	Replace  bool      `json:"replace,omitempty" jsonschema:"true puts these in the place of what is there. Only when the person asked for that."`
	Focus    *[]string `json:"focus,omitempty" jsonschema:"The goals in focus next week (ids or titles, get_goals), in the place of those there; [] for none."`
	Done     *bool     `json:"done,omitempty" jsonschema:"true puts the week away, when the person is through with it; false opens it again."`
}

// ManageLifePagesIn is manage_life_pages' input.
type ManageLifePagesIn struct {
	CreatePins []NewPin     `json:"create_pins,omitempty"`
	UpdatePins []PinPatch   `json:"update_pins,omitempty"`
	Countdown  *CountdownIn `json:"countdown,omitempty" jsonschema:"There is one: a new one takes the place of the old. Ask before that."`
	CheckIn    *CheckInIn   `json:"check_in,omitempty"`
	Zone       string       `json:"zone,omitempty" jsonschema:"An IANA time zone (Europe/Berlin) when the person says where they are; theirs when absent."`
	Summary    string       `json:"summary,omitempty" jsonschema:"The change in one line of at most 120 characters, as the person will see it in todopia."`
}

// ManageLifePagesOut is manage_life_pages' answer.
type ManageLifePagesOut struct {
	ActionID  string        `json:"action_id,omitempty" jsonschema:"The id of this change, which names it to undo it; absent when nothing changed."`
	Summary   string        `json:"summary"`
	Pins      []PinOut      `json:"pins" jsonschema:"The pins the call named, as they are now."`
	Countdown *CountdownOut `json:"countdown,omitempty"`
	CheckIn   *CheckInOut   `json:"check_in,omitempty"`
	Notes     []string      `json:"notes" jsonschema:"What to tell the person: a picture that could not be had."`
	Failed    []Failure     `json:"failed"`
	Undo      string        `json:"undo,omitempty" jsonschema:"Where the person undoes the change; tell them."`
}

func addGetLifePages(s *mcp.Server, t *toolset) {
	add(s, t, readTool(toolGetLifePages, "Pinboard, countdown, weekly check-in",
		"The person's pinboard, the day they count to, this week's check-in and the keepsakes they won."), t.getLifePages)
}

func addManageLifePages(s *mcp.Server, t *toolset) {
	add(s, t, writeTool(toolManageLifePages, "Pin, count down, check in",
		"Puts words or pictures on the person's pinboard, sets the day they count to, and writes this week's check-in: what to remember "+
			"a line to steer by, the goals in focus, and that the week is put away. Moves pins on the board. One change the person can undo. To take a pin or the countdown away use remove_life_items.", false), t.manageLifePages)
}

// Keepsakes that tell of money or of the journal: they stay behind the doors (domain/keepsakes.ts).
var (
	moneyKeepsakes   = []string{"eyes-open", "quiet-wallet"}
	journalKeepsakes = []string{"soft-heart", "long-letters", "inky-fingers"}
)

func (t *toolset) getLifePages(ctx context.Context, c Caller, in LifeIn) (LifePagesOut, error) {
	v, err := t.openLife(ctx, c, in.Zone)
	if err != nil {
		return LifePagesOut{}, fmt.Errorf("%s: %w", toolGetLifePages, err)
	}
	r, err := lifeRecords(ctx, t.q, c, []string{life.Board, life.Doc}, nil)
	if err != nil {
		return LifePagesOut{}, fmt.Errorf("%s: %w", toolGetLifePages, err)
	}
	out := LifePagesOut{Today: v.today, Zone: v.zone.Name, ZoneNote: v.zone.Note, Pinboard: []PinOut{}, Keepsakes: []KeepsakeOut{},
		Countdown: countdownOut(r, v.today), CheckIn: checkInOut(r, v.today)}
	for _, i := range r.List(life.Board) {
		out.Pinboard = append(out.Pinboard, pinOut(i))
	}
	for _, i := range r.List(life.Doc) {
		id, ok := strings.CutPrefix(i.Key, "keepsake:")
		day := i.Data.Day("day")
		if !ok || day == "" || (!v.doors.money && slices.Contains(moneyKeepsakes, id)) || (!v.doors.journal && slices.Contains(journalKeepsakes, id)) {
			continue
		}
		out.Keepsakes = append(out.Keepsakes, KeepsakeOut{Name: upperFirst(strings.ReplaceAll(id, "-", " ")), Day: day})
	}
	slices.SortStableFunc(out.Keepsakes, func(a, b KeepsakeOut) int { return strings.Compare(b.Day, a.Day) })
	return out, nil
}

func pinOut(i life.Item) PinOut {
	return PinOut{ID: i.Key, Words: i.Data.Text("words", ""), Caption: i.Data.Text("cap", ""),
		Picture: i.Data.Text("photo", "") != "" || i.Data.Text("art", "") != "", X: i.Data.Number("x", 30), Y: i.Data.Number("y", 0), Width: i.Data.Number("w", 20)}
}

func countdownOut(r *life.Records, today string) *CountdownOut {
	o := r.Get(life.Doc, "trip")
	day := o.Day("date")
	if day == "" {
		return nil
	}
	return &CountdownOut{Title: o.Text("t", ""), Date: day, DaysLeft: life.DaysBetween(today, day)}
}

// checkInOut is this week's check-in: on a new week it starts blank and keeps only the goals in focus (domain/checkin.ts
// checkInOf).
func checkInOut(r *life.Records, today string) CheckInOut {
	o := r.Get(life.Doc, "reset")
	out := CheckInOut{Week: life.Monday(today), Focus: []string{}}
	for _, v := range o.List("focus") {
		if s, ok := v.(string); ok {
			out.Focus = append(out.Focus, s)
		}
	}
	if o.Day("week") == out.Week {
		out.Done, out.Remember, out.Line = o.Flag("closed"), o.Text("well", ""), o.Text("word", "")
	}
	return out
}

const maxPin = 300

func (t *toolset) manageLifePages(ctx context.Context, c Caller, in ManageLifePagesIn) (ManageLifePagesOut, error) {
	lc, err := t.startLife(ctx, c, toolManageLifePages, in.Summary, in.Zone)
	if err != nil {
		return ManageLifePagesOut{}, err
	}
	n := len(in.CreatePins) + len(in.UpdatePins)
	switch {
	case n == 0 && in.Countdown == nil && in.CheckIn == nil:
		return ManageLifePagesOut{}, &refusal{msg: "Say what to change: a pin, the countdown or the check-in."}
	case n > maxOrganize:
		return ManageLifePagesOut{}, &refusal{msg: fmt.Sprintf("At most %d pins in one call; this one has %d: send them in parts.", maxOrganize, n)}
	}
	links := make([]string, len(in.CreatePins))
	for i, p := range in.CreatePins {
		if err := checkPin(p); err != nil {
			return ManageLifePagesOut{}, itemRefusal(lc.tool, numbered("New pin", i, p.Words), err)
		}
		links[i] = p.PictureURL
	}
	pictures, err := t.fetchPictures(ctx, c, links)
	if err != nil {
		return ManageLifePagesOut{}, err
	}
	lc.collections, lc.names = []string{life.Board}, []string{"doc/trip", "doc/reset", "doc/counters"}
	var focus []string
	if in.CheckIn != nil && in.CheckIn.Focus != nil {
		goals, err := t.readGoals(ctx, c.WorkspaceID)
		if err != nil {
			return ManageLifePagesOut{}, fmt.Errorf("%s: %w", lc.tool, err)
		}
		focus = []string{}
		for _, arg := range *in.CheckIn.Focus {
			g, err := goals.find(arg)
			if err != nil {
				return ManageLifePagesOut{}, itemRefusal(lc.tool, "The check-in", err)
			}
			if !slices.Contains(focus, g.ID.String()) {
				focus = append(focus, g.ID.String())
			}
		}
	}
	var keys, notes []string
	w, id, failed, err := t.writeLife(ctx, c, lc, func(w *lifeWrite) error {
		keys, notes = nil, []string{}
		for i, p := range in.CreatePins {
			if pictures[i].why != "" {
				notes = append(notes, fmt.Sprintf("Pin %d was not put up: %s.", i+1, pictures[i].why))
				continue
			}
			keys = append(keys, putPin(w.Records, p, pictures[i]))
		}
		made := len(keys)
		for i, p := range in.UpdatePins {
			if err := changePin(w.Records, p); err != nil {
				return itemRefusal(lc.tool, numbered("Pin change", i, ""), err)
			}
			keys = append(keys, strings.TrimSpace(p.ID))
		}
		var countdown, checkIn string
		if in.Countdown != nil {
			if err := setCountdown(w, *in.Countdown); err != nil {
				return itemRefusal(lc.tool, "The countdown", err)
			}
			countdown = "set the countdown"
		}
		if in.CheckIn != nil {
			if err := writeCheckIn(w, *in.CheckIn, focus); err != nil {
				return itemRefusal(lc.tool, "The check-in", err)
			}
			checkIn = "wrote the weekly check-in"
		}
		w.say(sentence(did("put up", made, "pin"), did("changed", len(in.UpdatePins), "pin"), countdown, checkIn))
		return nil
	})
	if err != nil {
		return ManageLifePagesOut{}, err
	}
	out := ManageLifePagesOut{Summary: w.summary, Pins: []PinOut{}, Notes: notes, Failed: failed}
	out.ActionID, out.Undo = actionText(id)
	for n, key := range keys {
		if !slices.Contains(keys[:n], key) {
			out.Pins = append(out.Pins, pinOut(life.Item{Key: key, Data: w.Get(life.Board, key)}))
		}
	}
	if in.Countdown != nil {
		out.Countdown = countdownOut(w.Records, w.today)
	}
	if in.CheckIn != nil {
		o := checkInOut(w.Records, w.today)
		out.CheckIn = &o
	}
	return out, nil
}

func checkPin(p NewPin) error {
	words, link := cleanText(p.Words) != "", strings.TrimSpace(p.PictureURL) != ""
	switch {
	case words == link:
		return errors.New("a pin has either words or a picture")
	case words && p.Caption != "":
		return errors.New("only a picture has a caption")
	}
	_, err := pinText(p.Words + p.Caption)
	return err
}

func pinText(s string) (string, error) {
	s = strings.TrimSpace(strings.ReplaceAll(s, "\x00", ""))
	if len([]rune(s)) > maxPin {
		return "", fmt.Errorf("its words are at most %d characters", maxPin)
	}
	return s, nil
}

// putPin drops a pin somewhere in the upper middle of the board (features/life/pages/vision/board.ts droppedPin).
func putPin(r *life.Records, p NewPin, pic picture) string {
	o := life.Object{}
	cents := func(v float64) float64 { return math.Round(v*100) / 100 }
	o.Set("x", cents(14+rand.Float64()*14))
	o.Set("y", cents(60+rand.Float64()*60))
	o.Set("w", 20)
	o.Set("r", cents(rand.Float64()*6-3))
	if pic.id != "" {
		caption, _ := pinText(p.Caption)
		o.Set("photo", pic.id)
		o.Set("cap", caption)
		if pic.ratio > 0 {
			o.Set("ar", math.Round(pic.ratio*1000)/1000)
		}
	} else {
		words, _ := pinText(p.Words)
		o.Set("words", words)
	}
	o.Set("_o", r.Append(life.Board))
	key := newKey()
	r.Put(life.Board, key, o)
	return key
}

func changePin(r *life.Records, p PinPatch) error {
	id := strings.TrimSpace(p.ID)
	o := r.Get(life.Board, id)
	if o == nil {
		return fmt.Errorf("no pin has the id “%s” (%s shows them)", clip(id), toolGetLifePages)
	}
	o = o.Clone()
	isWords := o.Has("words")
	moves := p.X != nil || p.Y != nil || p.Width != nil || p.Tilt != nil || p.Raise
	switch {
	case p.Words == nil && p.Caption == nil && !moves:
		return errors.New("nothing to change: give words, a caption or a place")
	case p.Words != nil && !isWords:
		return errors.New("it is a picture: it has a caption, no words")
	case p.Caption != nil && isWords:
		return errors.New("only a picture has a caption")
	}
	for _, f := range []struct {
		what, field string
		in          *float64
		low, high   float64
	}{{"x", "x", p.X, 0, 95}, {"y", "y", p.Y, 0, 10000}, {"width", "w", p.Width, 9, 46}, {"tilt", "r", p.Tilt, -10, 10}} {
		if f.in == nil {
			continue
		}
		if math.IsNaN(*f.in) || *f.in < f.low || *f.in > f.high {
			return fmt.Errorf("its %s is from %v to %v", f.what, f.low, f.high)
		}
		o.Set(f.field, math.Round(*f.in*100)/100)
	}
	if p.Raise {
		if last := r.Append(life.Board); (life.Item{Key: id, Data: o}).Order() < last-1 {
			o.Set("_o", last)
		}
	}
	if p.Words == nil && p.Caption == nil {
		r.Put(life.Board, id, o)
		return nil
	}
	field, text := "words", p.Words
	if p.Caption != nil {
		field, text = "cap", p.Caption
	}
	s, err := pinText(*text)
	if err != nil {
		return err
	}
	if s == "" && isWords {
		return errors.New("a pin without words is none: take it away with remove_life_items")
	}
	o.Set(field, s)
	r.Put(life.Board, id, o)
	return nil
}

func setCountdown(w *lifeWrite, in CountdownIn) error {
	o := life.Object{}
	if before := w.Get(life.Doc, "trip"); before != nil {
		o = before.Clone()
	}
	title, date := o.Text("t", ""), o.Day("date")
	if cleanText(in.Title) != "" {
		t, err := oneLine("its title", in.Title, 80)
		if err != nil {
			return err
		}
		if t != title {
			delete(o, "pic") // the picture follows the words
		}
		title = t
	}
	date, err := lifeDay(in.Date, date)
	if err != nil {
		return err
	}
	if title == "" || date == "" {
		return errors.New("it needs a title and a date")
	}
	if date < w.today {
		return errors.New("its date has passed")
	}
	if in.Picture != "" {
		pic, err := choice("picture", in.Picture, "", append([]string{"auto"}, tripPictures...)...)
		if err != nil {
			return err
		}
		if o.Set("pic", pic); pic == "auto" {
			delete(o, "pic")
		}
	}
	o.Set("t", title)
	o.Set("date", date)
	w.Put(life.Doc, "trip", o)
	return nil
}

// tripPictures are the countdown's (web/src/lib/life/domain/trip-places.ts TRIP_PLACES; TestTripPicturesAreTheWebs).
var tripPictures = []string{"japan", "paris", "london", "italy", "newyork", "africa", "egypt", "greece", "beach", "mountains", "balloons", "birthday", "wedding",
	"party", "christmas", "concert", "baby", "home", "study", "race"}

// writeCheckIn writes this week's check-in; focus are the ids of the goals the call puts in focus, nil to leave them.
func writeCheckIn(w *lifeWrite, in CheckInIn, focus []string) error {
	remember := strings.TrimSpace(strings.ReplaceAll(in.Remember, "\x00", ""))
	if remember == "" && cleanText(in.Line) == "" && focus == nil && in.Done == nil {
		return errors.New("give remember, line, focus or done")
	}
	now := checkInOut(w.Records, w.today)
	o := life.Object{}
	if before := w.Get(life.Doc, "reset"); before != nil {
		o = before.Clone()
	}
	if o.Day("week") != now.Week { // a new week: only what stays in focus
		for _, field := range []string{"closed", "well", "word"} {
			delete(o, field)
		}
		o.Set("week", now.Week)
		o.Set("focus", now.Focus)
	}
	if remember != "" {
		if now.Remember != "" && !in.Replace {
			remember = strings.TrimRight(now.Remember, " \n") + "\n" + remember
		}
		o.Set("well", remember)
	}
	if cleanText(in.Line) != "" {
		line, err := oneLine("the line", in.Line, 200)
		if err != nil {
			return err
		}
		if strings.TrimSpace(now.Line) != "" && !in.Replace {
			return fmt.Errorf("the week has a line already, “%s”: ask the person, then give replace", clip(now.Line))
		}
		o.Set("word", line)
	}
	if focus != nil {
		o.Set("focus", focus)
	}
	if in.Done != nil && *in.Done != now.Done {
		if o.Set("closed", *in.Done); *in.Done { // as putting it away in the app (planner.svelte.ts finishCheckIn)
			life.Count(w.Records, "checkIns", 1)
		}
	}
	w.Put(life.Doc, "reset", o)
	return nil
}
