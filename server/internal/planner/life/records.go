package life

import (
	"cmp"
	"slices"
	"time"

	"github.com/google/uuid"
)

// The pages' collections (planner/liferecord has the whole list).
const (
	Habits   = "habits"
	Spends   = "tx"
	Books    = "books"
	Budgets  = "budgets"
	Board    = "board"
	Doc      = "doc"
	Heat     = "heat"
	Journal  = "moods"
	Accounts = "accounts"
	Moves    = "moves"
)

// Row is a stored record.
type Row struct {
	ID              uuid.UUID
	Collection, Key string
	Data            string
	UpdatedAt       time.Time
}

// Name is how a record is called: two rows of one name are one record (ADR 0096 §3).
func (r Row) Name() string { return r.Collection + "/" + r.Key }

// Later reports whether r was taken by the server after other: it is the one that counts.
func (r Row) Later(other Row) bool {
	if c := r.UpdatedAt.Compare(other.UpdatedAt); c != 0 {
		return c > 0
	}
	return r.ID.String() > other.ID.String()
}

// Item is a record with its key.
type Item struct {
	Key  string
	Data Object
}

// Order is its place in its list.
func (i Item) Order() float64 {
	if v, ok := i.Data.value("_o").(float64); ok {
		return v
	}
	return 0
}

// Records are a workspace's records as a call's changes leave them.
type Records struct {
	rows    map[string][]Row
	items   map[string]Object // what counts now; absent = no such record, or one nobody can read
	changed []string          // names, in the order of their first change
	dirty   map[string]bool
}

// NewRecords reads rows, every row of a name among them.
func NewRecords(rows []Row) *Records {
	r := &Records{rows: map[string][]Row{}, items: map[string]Object{}, dirty: map[string]bool{}}
	for _, row := range rows {
		r.rows[row.Name()] = append(r.rows[row.Name()], row)
	}
	for name, rows := range r.rows {
		slices.SortFunc(rows, func(a, b Row) int {
			if a.Later(b) {
				return -1
			}
			return 1
		})
		if o := ParseObject(rows[0].Data); o != nil {
			r.items[name] = o
		}
	}
	return r
}

// Get is a record's object, nil when there is none. It is not to be changed: see Put.
func (r *Records) Get(collection, key string) Object { return r.items[collection+"/"+key] }

// List is a collection's records in their order.
func (r *Records) List(collection string) []Item {
	var out []Item
	prefix := collection + "/"
	for name, o := range r.items {
		if len(name) > len(prefix) && name[:len(prefix)] == prefix {
			out = append(out, Item{Key: name[len(prefix):], Data: o})
		}
	}
	slices.SortFunc(out, func(a, b Item) int {
		return cmp.Or(cmp.Compare(a.Order(), b.Order()), cmp.Compare(a.Key, b.Key))
	})
	return out
}

// Put writes a record.
func (r *Records) Put(collection, key string, o Object) {
	name := collection + "/" + key
	r.touch(name)
	r.items[name] = o
}

// Remove takes a record away, every row of it.
func (r *Records) Remove(collection, key string) {
	name := collection + "/" + key
	r.touch(name)
	delete(r.items, name)
}

func (r *Records) touch(name string) {
	if !r.dirty[name] {
		r.dirty[name] = true
		r.changed = append(r.changed, name)
	}
}

// Change is what has to be written of one record: Data into Row, or into a new one when Row is nil; or, when Gone is
// set, every one of them purged.
type Change struct {
	Collection, Key string
	Row             *uuid.UUID
	Data            string
	Gone            []uuid.UUID
}

// Changes are the changes so far, in the order they were begun; a record that says what it said before has none.
func (r *Records) Changes() []Change {
	var out []Change
	for _, name := range r.changed {
		rows, o := r.rows[name], r.items[name]
		i := slices.Index([]byte(name), '/')
		c := Change{Collection: name[:i], Key: name[i+1:]}
		switch {
		case o == nil && len(rows) == 0:
			continue
		case o == nil:
			for _, row := range rows {
				c.Gone = append(c.Gone, row.ID)
			}
		case len(rows) == 0:
			c.Data = o.String()
		default:
			if before := ParseObject(rows[0].Data); before != nil && SameObject(before, o) {
				continue
			}
			c.Row, c.Data = &rows[0].ID, o.String()
		}
		out = append(out, c)
	}
	return out
}

// Arrange gives the items of a list, in the order they are to stand, their places: as few as possible change.
func (r *Records) Arrange(collection string, keys []string) {
	known := make([]*float64, len(keys))
	for i, key := range keys {
		if v, ok := r.Get(collection, key).value("_o").(float64); ok {
			known[i] = &v
		}
	}
	for i, order := range assignOrder(known) {
		if known[i] != nil && *known[i] == order {
			continue
		}
		o := r.Get(collection, keys[i]).Clone()
		o.Set("_o", order)
		r.Put(collection, keys[i], o)
	}
}

// Append is the place after the last item of a list.
func (r *Records) Append(collection string) float64 {
	list := r.List(collection)
	if len(list) == 0 {
		return 1
	}
	return list[len(list)-1].Order() + 1
}

// tight is the distance of two neighbours that leaves no room for a number between them.
const tight = 1e-9

// assignOrder is records/order.ts: a number for every item, given those they have (nil = none), changing as few as
// possible.
func assignOrder(known []*float64) []float64 {
	kept := longestRising(known)
	orders := make([]float64, 0, len(known))
	for i := 0; i < len(known); {
		if kept[i] {
			orders = append(orders, *known[i])
			i++
			continue
		}
		end := i
		for end < len(known) && !kept[end] {
			end++
		}
		count := end - i
		switch {
		case i > 0 && end < len(known):
			before := orders[i-1]
			gap := (*known[end] - before) / float64(count+1)
			if gap < tight {
				all := make([]float64, len(known))
				for p := range all {
					all[p] = float64(p + 1)
				}
				return all
			}
			for n := 1; n <= count; n++ {
				orders = append(orders, before+gap*float64(n))
			}
		case end < len(known):
			for n := count; n >= 1; n-- {
				orders = append(orders, *known[end]-float64(n))
			}
		default:
			before := 0.0
			if i > 0 {
				before = orders[i-1]
			}
			for n := 1; n <= count; n++ {
				orders = append(orders, before+float64(n))
			}
		}
		i = end
	}
	return orders
}

// longestRising are the positions of the longest strictly rising run of numbers, gaps allowed.
func longestRising(orders []*float64) map[int]bool {
	var tails []int
	previous := make([]int, len(orders))
	for position, order := range orders {
		if order == nil {
			continue
		}
		at, _ := slices.BinarySearchFunc(tails, *order, func(tail int, v float64) int { return cmp.Compare(*orders[tail], v) })
		previous[position] = -1
		if at > 0 {
			previous[position] = tails[at-1]
		}
		if at == len(tails) {
			tails = append(tails, position)
		} else {
			tails[at] = position
		}
	}
	kept := map[int]bool{}
	if len(tails) == 0 {
		return kept
	}
	for p := tails[len(tails)-1]; p >= 0; p = previous[p] {
		kept[p] = true
	}
	return kept
}
