package syncapi

import (
	"context"
	"errors"
	"testing"

	"github.com/google/uuid"
)

func TestLifecycleCapsPerUser(t *testing.T) {
	l := newLifecycleLimits(10, 2)
	a, b := uuid.New(), uuid.New()
	for i := range 2 {
		if err := l.enter(a); err != nil {
			t.Fatalf("enter %d for A: %v", i+1, err)
		}
	}
	if err := l.enter(a); !errors.Is(err, errTooManyUserSockets) {
		t.Fatalf("third enter for A = %v, want errTooManyUserSockets", err)
	}
	if err := l.enter(b); err != nil {
		t.Fatalf("enter for B: %v", err)
	}
	l.leave(a)
	if err := l.enter(a); err != nil {
		t.Fatalf("enter for A after a leave: %v", err)
	}
	if err := l.enter(a); !errors.Is(err, errTooManyUserSockets) {
		t.Fatalf("enter for A at the cap again = %v, want errTooManyUserSockets", err)
	}
	if n := l.count(); n != 3 {
		t.Fatalf("count = %d, want 3", n)
	}
}

func TestLifecycleCapsTotal(t *testing.T) {
	l := newLifecycleLimits(2, 5)
	if err := l.enter(uuid.New()); err != nil {
		t.Fatal(err)
	}
	if err := l.enter(uuid.New()); err != nil {
		t.Fatal(err)
	}
	if err := l.enter(uuid.New()); !errors.Is(err, errTooManySockets) {
		t.Fatalf("third enter = %v, want errTooManySockets", err)
	}
}

func TestLifecycleShutdownWins(t *testing.T) {
	l := newLifecycleLimits(10, 2)
	if err := l.Shutdown(context.Background()); err != nil {
		t.Fatal(err)
	}
	if err := l.enter(uuid.New()); !errors.Is(err, errShuttingDown) {
		t.Fatalf("enter after Shutdown = %v, want errShuttingDown", err)
	}
}
