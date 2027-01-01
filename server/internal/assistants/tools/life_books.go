package tools

import (
	"context"
	"errors"
	"fmt"
	"math"
	"slices"
	"strings"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"todopia/server/internal/planner/life"
)

const (
	toolGetBooks    = "get_books"
	toolManageBooks = "manage_books"
)

// shelfWords are the shelves as the tools call them.
var shelfWords = map[string]string{life.Reading: "reading", life.Want: "want", life.Finished: "finished"}

// readShelf reads a shelf's word; empty is def.
func readShelf(s, def string) (string, error) {
	word, err := choice("shelf", s, "", "reading", "want", "finished")
	for key, w := range shelfWords {
		if err == nil && w == word {
			return key, nil
		}
	}
	return def, err
}

// BookOut is a book as the tools answer it.
type BookOut struct {
	ID       string  `json:"id"`
	Title    string  `json:"title"`
	Author   string  `json:"author,omitempty"`
	Shelf    string  `json:"shelf" jsonschema:"reading, want (to read some day) or finished."`
	Page     float64 `json:"page"`
	Pages    float64 `json:"pages"`
	Stars    float64 `json:"stars,omitempty" jsonschema:"1-5; absent without."`
	Finished string  `json:"finished,omitempty" jsonschema:"The day it was finished; absent when nobody knows."`
	Cover    bool    `json:"cover" jsonschema:"Whether it has a picture on its cover."`
}

// GetBooksIn is get_books' input.
type GetBooksIn struct {
	Shelf string `json:"shelf,omitempty" jsonschema:"Only reading, want or finished."`
	Text  string `json:"text,omitempty" jsonschema:"Only books with this in the title or the author, in any case."`
	Page  int    `json:"page,omitempty" jsonschema:"From 1; 50 books a page."`
	Zone  string `json:"zone,omitempty" jsonschema:"An IANA time zone (Europe/Berlin) when the person says where they are; theirs when absent."`
}

// GetBooksOut is get_books' answer.
type GetBooksOut struct {
	Reading      int       `json:"reading" jsonschema:"How many books are on each shelf, whatever the call asks for."`
	Want         int       `json:"want"`
	Finished     int       `json:"finished"`
	FinishedYear int       `json:"finished_this_year"`
	Books        []BookOut `json:"books" jsonschema:"In the order of the shelves."`
	Count        int       `json:"count" jsonschema:"How many match in all."`
	NextPage     int       `json:"next_page,omitempty"`
}

// NewBook is one book manage_books adds.
type NewBook struct {
	Title    string   `json:"title"`
	Author   string   `json:"author,omitempty"`
	Shelf    string   `json:"shelf,omitempty" jsonschema:"reading, want or finished; want when absent."`
	Pages    *float64 `json:"pages,omitempty" jsonschema:"How many pages it has; 300 when absent."`
	Page     *float64 `json:"page,omitempty" jsonschema:"The page the person is at."`
	Stars    *float64 `json:"stars,omitempty" jsonschema:"1-5."`
	Finished string   `json:"finished,omitempty" jsonschema:"The day it was finished, YYYY-MM-DD, when the person knows."`
	CoverURL string   `json:"cover_url,omitempty" jsonschema:"A direct link to a picture of its cover, kept by todopia: https://covers.openlibrary.org/b/isbn/<ISBN>-L.jpg?default=false works for most books."`
}

// BookPatch is one book's change: what is left out stays.
type BookPatch struct {
	Book     string   `json:"book" jsonschema:"Its id or title (get_books)."`
	Title    string   `json:"title,omitempty"`
	Author   *string  `json:"author,omitempty"`
	Shelf    string   `json:"shelf,omitempty" jsonschema:"reading, want or finished: moves it there, to the first place."`
	Page     *float64 `json:"page,omitempty" jsonschema:"The page the person is at; the last one finishes the book."`
	Pages    *float64 `json:"pages,omitempty"`
	Stars    *float64 `json:"stars,omitempty" jsonschema:"1-5; 0 takes them away."`
	Finished string   `json:"finished,omitempty" jsonschema:"The day it was finished, YYYY-MM-DD; only of a finished book."`
	CoverURL string   `json:"cover_url,omitempty" jsonschema:"A direct link to a picture of its cover."`
	NoCover  bool     `json:"remove_cover,omitempty" jsonschema:"true takes its picture away: it shows its own drawn cover again."`
	Before   string   `json:"before,omitempty" jsonschema:"Puts it right before this book on the same shelf (id or title)."`
	After    string   `json:"after,omitempty" jsonschema:"Puts it right after this book on the same shelf."`
}

// ManageBooksIn is manage_books' input.
type ManageBooksIn struct {
	Create  []NewBook   `json:"create,omitempty"`
	Update  []BookPatch `json:"update,omitempty"`
	Zone    string      `json:"zone,omitempty" jsonschema:"An IANA time zone (Europe/Berlin) when the person says where they are; theirs when absent."`
	Summary string      `json:"summary,omitempty" jsonschema:"The change in one line of at most 120 characters, as the person will see it in todopia."`
}

// ManageBooksOut is manage_books' answer.
type ManageBooksOut struct {
	ActionID string    `json:"action_id,omitempty" jsonschema:"The id of this change, which names it to undo it; absent when nothing changed."`
	Summary  string    `json:"summary"`
	Books    []BookOut `json:"books" jsonschema:"The books the call named, as they are now."`
	Notes    []string  `json:"notes" jsonschema:"What to tell the person: a cover that could not be had (the book is there without it), a book that was on the shelf already."`
	Failed   []Failure `json:"failed"`
	Undo     string    `json:"undo,omitempty" jsonschema:"Where the person undoes the change; tell them."`
}

func addGetBooks(s *mcp.Server, t *toolset) {
	add(s, t, readTool(toolGetBooks, "Books",
		"The person's bookshelves: what they are reading and at which page, what they want to read, what they finished and when."), t.getBooks)
}

func addManageBooks(s *mcp.Server, t *toolset) {
	add(s, t, writeTool(toolManageBooks, "Add books, note progress",
		"Puts books on the person's shelves, with covers by link, and changes them: the page they are at, the shelf, stars, a cover. Up to "+
			"50 in a call, one change the person can undo. A book that is there already is not added again. A cover that cannot be had does "+
			"not stop the book. To take a book away use remove_life_items.", false), t.manageBooks)
}

func bookOut(b life.Book) BookOut {
	return BookOut{ID: b.Key, Title: b.Title, Author: b.Author, Shelf: shelfWords[b.Shelf], Page: b.Page, Pages: b.Pages, Stars: b.Stars, Finished: b.Done, Cover: b.Cover != ""}
}

const booksPage = 50

func (t *toolset) getBooks(ctx context.Context, c Caller, in GetBooksIn) (GetBooksOut, error) {
	v, err := t.openLife(ctx, c, in.Zone)
	if err != nil {
		return GetBooksOut{}, fmt.Errorf("%s: %w", toolGetBooks, err)
	}
	shelf, err := readShelf(in.Shelf, "")
	if err != nil {
		return GetBooksOut{}, &refusal{msg: upperFirst(err.Error()) + "."}
	}
	r, err := lifeRecords(ctx, t.q, c, []string{life.Books}, nil)
	if err != nil {
		return GetBooksOut{}, fmt.Errorf("%s: %w", toolGetBooks, err)
	}
	out := GetBooksOut{Books: []BookOut{}}
	text := strings.ToLower(strings.TrimSpace(in.Text))
	var match []life.Book
	for _, b := range life.ReadBooks(r) {
		switch b.Shelf {
		case life.Reading:
			out.Reading++
		case life.Want:
			out.Want++
		default:
			out.Finished++
			if strings.HasPrefix(b.Done, v.today[:5]) {
				out.FinishedYear++
			}
		}
		if (shelf == "" || b.Shelf == shelf) && (text == "" || strings.Contains(strings.ToLower(b.Title+"\n"+b.Author), text)) {
			match = append(match, b)
		}
	}
	slices.SortStableFunc(match, func(a, b life.Book) int {
		return slices.Index(life.Shelves, a.Shelf) - slices.Index(life.Shelves, b.Shelf)
	})
	a, b, next, err := pageOf(len(match), in.Page, booksPage)
	if err != nil {
		return GetBooksOut{}, err
	}
	for _, m := range match[a:b] {
		out.Books = append(out.Books, bookOut(m))
	}
	out.Count, out.NextPage = len(match), next
	return out, nil
}

// bookNumber reads a number of a book between low and high, rounded; nil is def.
func bookNumber(what string, v *float64, low, high, def float64) (float64, error) {
	if v == nil {
		return def, nil
	}
	if math.IsNaN(*v) || *v < low || *v > high {
		return 0, fmt.Errorf("its %s must be from %v to %v", what, low, high)
	}
	return math.Round(*v), nil
}

const (
	maxPages     = 20000
	maxBookTitle = 300
)

func (t *toolset) manageBooks(ctx context.Context, c Caller, in ManageBooksIn) (ManageBooksOut, error) {
	lc, err := t.startLife(ctx, c, toolManageBooks, in.Summary, in.Zone)
	if err != nil {
		return ManageBooksOut{}, err
	}
	switch n := len(in.Create) + len(in.Update); {
	case n == 0:
		return ManageBooksOut{}, &refusal{msg: "Give at least one book to add or to change."}
	case n > maxOrganize:
		return ManageBooksOut{}, &refusal{msg: fmt.Sprintf("At most %d books in one call; this one has %d: send them in parts.", maxOrganize, n)}
	}
	// What can be refused without the shelves is, before a picture is fetched.
	today := life.DayOf(lc.w.now.In(lc.w.zone.Loc))
	books := make([]life.Book, len(in.Create))
	var links []string
	for i, b := range in.Create {
		if books[i], err = readNewBook(b, today); err != nil {
			return ManageBooksOut{}, itemRefusal(lc.tool, numbered("New book", i, b.Title), err)
		}
		links = append(links, b.CoverURL)
	}
	for _, p := range in.Update {
		links = append(links, p.CoverURL)
	}
	// A book that is there already needs no cover. Read before the lock for this alone: inside it is decided again.
	r, err := lifeRecords(ctx, t.q, c, []string{life.Books}, nil)
	if err != nil {
		return ManageBooksOut{}, fmt.Errorf("%s: %w", lc.tool, err)
	}
	for i, b := range books {
		if onShelf(life.ReadBooks(r), b) {
			links[i] = ""
		}
	}
	covers, err := t.fetchPictures(ctx, c, links)
	if err != nil {
		return ManageBooksOut{}, err
	}
	lc.collections = []string{life.Books}
	var keys, notes []string
	w, id, failed, err := t.writeLife(ctx, c, lc, func(w *lifeWrite) error {
		keys, notes = nil, []string{}
		noCover := func(format, title string, p picture) {
			if p.why != "" {
				notes = append(notes, fmt.Sprintf(format, clip(title), p.why))
			}
		}
		var add []life.Book
		for i, b := range books {
			if onShelf(append(life.ReadBooks(w.Records), add...), b) {
				notes = append(notes, fmt.Sprintf("“%s” is on the shelf already, so it was not added.", clip(b.Title)))
				continue
			}
			b.Key, b.Cover = newKey(), covers[i].id
			noCover("“%s” was added without a cover: %s.", b.Title, covers[i])
			add, keys = append(add, b), append(keys, b.Key)
		}
		if len(add) > 0 {
			life.AddBooks(w.Records, add, w.at)
		}
		for i, p := range in.Update {
			cover := covers[len(books)+i]
			key, title, err := changeBook(w, p, cover.id)
			if err != nil {
				return itemRefusal(lc.tool, numbered("Book change", i, p.Book), err)
			}
			noCover("“%s” has no new cover: %s.", title, cover)
			keys = append(keys, key)
		}
		w.say(sentence(did("added", len(add), "book"), did("changed", len(in.Update), "book")))
		return nil
	})
	if err != nil {
		return ManageBooksOut{}, err
	}
	out := ManageBooksOut{Summary: w.summary, Books: []BookOut{}, Notes: notes, Failed: failed}
	out.ActionID, out.Undo = actionText(id)
	now := life.ReadBooks(w.Records)
	for n, key := range keys {
		if at := slices.IndexFunc(now, func(b life.Book) bool { return b.Key == key }); at >= 0 && !slices.Contains(keys[:n], key) {
			out.Books = append(out.Books, bookOut(now[at]))
		}
	}
	return out, nil
}

// onShelf reports whether a book of that title is there, by the same author or one of the two unknown.
func onShelf(books []life.Book, b life.Book) bool {
	return slices.ContainsFunc(books, func(x life.Book) bool {
		return plainName(x.Title) == plainName(b.Title) && (x.Author == "" || b.Author == "" || plainName(x.Author) == plainName(b.Author))
	})
}

func readNewBook(in NewBook, today string) (b life.Book, err error) {
	if b.Title, err = oneLine("its title", in.Title, maxBookTitle); err != nil {
		return b, err
	}
	if cleanText(in.Author) != "" {
		if b.Author, err = oneLine("its author", in.Author, maxBookTitle); err != nil {
			return b, err
		}
	}
	def := life.Want
	if in.Finished != "" {
		def = life.Finished
	} else if in.Page != nil && *in.Page > 0 {
		def = life.Reading
	}
	if b.Shelf, err = readShelf(in.Shelf, def); err != nil {
		return b, err
	}
	if b.Pages, err = bookNumber("pages", in.Pages, 1, maxPages, 300); err != nil {
		return b, err
	}
	if b.Page, err = bookNumber("page", in.Page, 0, maxPages, 0); err != nil {
		return b, err
	}
	if in.Pages == nil && b.Page > b.Pages {
		return b, errors.New("give how many pages it has")
	}
	if b.Stars, err = bookNumber("stars", in.Stars, 0, 5, 0); err != nil {
		return b, err
	}
	b.Done, err = readFinished(in.Finished, b.Shelf, today)
	return b, err
}

func readFinished(s, shelf, today string) (string, error) {
	day, err := lifeDay(s, "")
	switch {
	case err != nil || day == "":
		return "", err
	case shelf != life.Finished:
		return "", errors.New("only a finished book has a day it was finished")
	case day > today:
		return "", errors.New("the day it was finished has not come yet")
	}
	return day, nil
}

func changeBook(w *lifeWrite, p BookPatch, cover string) (key, title string, err error) {
	books := life.ReadBooks(w.Records)
	n, err := pick("book", toolGetBooks, p.Book, len(books), func(i int) (string, string) { return books[i].Key, books[i].Title })
	if err != nil {
		return "", "", err
	}
	b := books[n]
	if p.Title == "" && p.Author == nil && p.Shelf == "" && p.Page == nil && p.Pages == nil && p.Stars == nil && p.Finished == "" && p.CoverURL == "" && !p.NoCover && p.Before == "" && p.After == "" {
		return "", "", errors.New("nothing to change: give a field besides the book")
	}
	if p.CoverURL != "" && p.NoCover {
		return "", "", errors.New("give cover_url or remove_cover, not both")
	}
	if p.Shelf != "" && p.Page != nil {
		return "", "", errors.New("give the shelf or the page: the page moves the book to its shelf")
	}
	o := w.Get(life.Books, b.Key).Clone()
	if p.Title != "" {
		if b.Title, err = oneLine("its title", p.Title, maxBookTitle); err != nil {
			return "", "", err
		}
		o.Set("title", b.Title)
	}
	if p.Author != nil {
		author := ""
		if cleanText(*p.Author) != "" {
			if author, err = oneLine("its author", *p.Author, maxBookTitle); err != nil {
				return "", "", err
			}
		}
		o.Set("author", author)
	}
	if p.Stars != nil {
		stars, err := bookNumber("stars", p.Stars, 0, 5, 0)
		if err != nil {
			return "", "", err
		}
		o.Set("stars", stars)
	}
	if p.Pages != nil {
		if b.Pages, err = bookNumber("pages", p.Pages, 1, maxPages, b.Pages); err != nil {
			return "", "", err
		}
		b.Page = min(b.Page, b.Pages)
		if b.Shelf == life.Finished {
			b.Page = b.Pages
		}
		o.Set("pages", b.Pages)
		o.Set("page", b.Page)
	}
	if cover != "" {
		o.Set("cover", cover)
	}
	if p.NoCover {
		delete(o, "cover")
	}
	w.Put(life.Books, b.Key, o)
	shelf, err := readShelf(p.Shelf, b.Shelf)
	if err != nil {
		return "", "", err
	}
	switch {
	case p.Page != nil:
		page, err := bookNumber("page", p.Page, 0, b.Pages, 0)
		if err != nil {
			return "", "", err
		}
		life.TurnPage(w.Records, b, page, w.today, w.at)
	case shelf != b.Shelf:
		life.PutOnShelf(w.Records, b, shelf, w.today, w.at)
	}
	if p.Finished != "" {
		o := w.Get(life.Books, b.Key).Clone()
		day, err := readFinished(p.Finished, o.Text("shelf", ""), w.today)
		if err != nil {
			return "", "", err
		}
		o.Set("done", day)
		w.Put(life.Books, b.Key, o)
	}
	return b.Key, b.Title, placeLife(w.Records, life.Books, b.Key, p.Before, p.After, func(arg string) (string, error) {
		now := life.ReadBooks(w.Records)
		at, err := pick("book", toolGetBooks, arg, len(now), func(i int) (string, string) { return now[i].Key, now[i].Title })
		if err != nil {
			return "", err
		}
		if now[at].Shelf != w.Get(life.Books, b.Key).Text("shelf", now[at].Shelf) {
			return "", errors.New("that book is on another shelf: give the shelf too")
		}
		return now[at].Key, nil
	})
}
