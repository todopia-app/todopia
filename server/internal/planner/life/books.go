package life

import (
	"math"
	"slices"
)

// The shelves of the Books page.
const (
	Reading  = "now"
	Want     = "want"
	Finished = "done"
)

// Shelves are all of them.
var Shelves = []string{Reading, Want, Finished}

// Book is a book on its shelf.
type Book struct {
	Key, Title, Author string
	Shelf              string
	Page, Pages, Stars float64
	Done               string // the day it was finished, "" = not, or nobody knows when
	Cover              string // the photo's id, "" = none
}

// ReadBooks are all the books in their order.
func ReadBooks(r *Records) []Book {
	var out []Book
	for _, i := range r.List(Books) {
		out = append(out, readBook(i))
	}
	return out
}

func readBook(i Item) Book {
	o := i.Data
	b := Book{Key: i.Key, Title: o.Text("title", ""), Author: o.Text("author", ""), Shelf: o.oneOf("shelf", Want, Shelves...),
		Pages: math.Max(1, o.Number("pages", 1)), Stars: math.Min(5, math.Max(0, o.Number("stars", 0))), Done: o.Day("done")}
	b.Page = math.Min(b.Pages, math.Max(0, o.Number("page", 0)))
	b.Cover, _ = o.value("cover").(string)
	return b
}

// bookLooks are the covers of books without a picture, in turn.
var (
	bookColours = []string{"#2f689c", "#b5533c", "#3f7d5b", "#8a5a9e", "#c08a2d", "#37727d", "#a34a6a", "#5a6b8c"}
	bookArts    = []string{"waves", "hill", "sun", "dot", "arch"}
)

// AddBooks puts new books first on their shelves, in the order given, and answers their objects' keys in the same order.
// at is now in milliseconds; a book given as finished is read to its end.
func AddBooks(r *Records, books []Book, at int64) {
	list := ReadBooks(r)
	known := len(list)
	keys := make([]string, 0, known+len(books))
	for n, b := range books {
		o := Object{}
		page := math.Min(b.Page, b.Pages)
		if b.Shelf == Finished {
			page = b.Pages
		}
		for field, value := range map[string]any{"title": b.Title, "author": b.Author, "c": bookColours[(known+n)%len(bookColours)],
			"art": bookArts[(known+n)%len(bookArts)], "shelf": b.Shelf, "page": page, "pages": b.Pages, "stars": b.Stars, "at": at} {
			o.Set(field, value)
		}
		o.SetText("cover", b.Cover)
		o.SetText("done", b.Done)
		r.Put(Books, b.Key, o)
		keys = append(keys, b.Key)
	}
	for _, b := range list {
		keys = append(keys, b.Key)
	}
	r.Arrange(Books, keys)
}

// TurnPage turns to a page: the last one finishes the book, the first one opens it.
func TurnPage(r *Records, b Book, page float64, today string, at int64) {
	to := math.Min(b.Pages, math.Max(0, round(page)))
	if to == b.Pages {
		PutOnShelf(r, b, Finished, today, at)
		return
	}
	shelf := b.Shelf
	if to > 0 || b.Shelf == Finished {
		shelf = Reading
	}
	place(r, b, to, shelf, shelf != b.Shelf, today, at)
}

// PutOnShelf moves a book to the first place of a shelf: a finished one is read to its end, one taken up again starts
// anew.
func PutOnShelf(r *Records, b Book, shelf, today string, at int64) {
	page := b.Page
	switch {
	case shelf == Finished:
		page = b.Pages
	case b.Page == b.Pages:
		page = 0
	}
	place(r, b, page, shelf, true, today, at)
}

func place(r *Records, b Book, page float64, shelf string, first bool, today string, at int64) {
	o := r.Get(Books, b.Key).Clone()
	o.Set("page", page)
	o.Set("shelf", shelf)
	o.Set("at", at)
	switch {
	case shelf == Finished && b.Shelf != Finished:
		o.Set("done", today)
	case shelf != Finished:
		delete(o, "done")
	}
	r.Put(Books, b.Key, o)
	if !first {
		return
	}
	others := slices.DeleteFunc(ReadBooks(r), func(x Book) bool { return x.Key == b.Key })
	before := slices.IndexFunc(others, func(x Book) bool { return x.Shelf == shelf })
	if before < 0 {
		before = len(others)
	}
	keys := make([]string, 0, len(others)+1)
	for n, x := range others {
		if n == before {
			keys = append(keys, b.Key)
		}
		keys = append(keys, x.Key)
	}
	if before == len(others) {
		keys = append(keys, b.Key)
	}
	r.Arrange(Books, keys)
}
