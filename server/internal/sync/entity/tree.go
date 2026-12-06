package entity

import "github.com/google/uuid"

// treeNode is one node of a parent/child relation read from the database.
type treeNode struct {
	ID     uuid.UUID
	Parent *uuid.UUID
	Live   bool
}

// liveSubtree walks the live nodes below root (root itself excluded) and
// returns their ids breadth first, plus the height of the live subtree counting
// root (1 = no live descendants). Trashed nodes and everything under them are
// skipped. Duplicate rows (the recursive queries may repeat rows on corrupt
// cycles) are collapsed, and the walk always terminates.
func liveSubtree(root uuid.UUID, nodes []treeNode) (ids []uuid.UUID, height int) {
	children := map[uuid.UUID][]uuid.UUID{}
	live := map[uuid.UUID]bool{}
	for _, n := range nodes {
		if n.Parent == nil || !n.Live {
			continue
		}
		if !live[n.ID] {
			live[n.ID] = true
			children[*n.Parent] = append(children[*n.Parent], n.ID)
		}
	}
	seen := map[uuid.UUID]bool{root: true}
	level := []uuid.UUID{root}
	height = 1
	for len(level) > 0 {
		var next []uuid.UUID
		for _, p := range level {
			for _, c := range children[p] {
				if seen[c] {
					continue
				}
				seen[c] = true
				next = append(next, c)
				ids = append(ids, c)
			}
		}
		if len(next) > 0 {
			height++
		}
		level = next
	}
	return ids, height
}

// parentFirst orders items so every item comes after its parent when the
// parent is also in items; roots first, then breadth first. Items unreachable
// from a root (corrupt cycles) are appended in input order.
func parentFirst[T any](items []T, id func(T) uuid.UUID, parent func(T) *uuid.UUID) []T {
	inSet := make(map[uuid.UUID]bool, len(items))
	for _, it := range items {
		inSet[id(it)] = true
	}
	children := map[uuid.UUID][]T{}
	var out []T
	done := make(map[uuid.UUID]bool, len(items))
	for _, it := range items {
		if p := parent(it); p != nil && inSet[*p] {
			children[*p] = append(children[*p], it)
		} else {
			out = append(out, it)
			done[id(it)] = true
		}
	}
	for i := 0; i < len(out); i++ {
		for _, c := range children[id(out[i])] {
			if !done[id(c)] {
				done[id(c)] = true
				out = append(out, c)
			}
		}
	}
	for _, it := range items {
		if !done[id(it)] {
			out = append(out, it)
		}
	}
	return out
}
