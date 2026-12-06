package password

import (
	"context"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"

	"golang.org/x/crypto/argon2"
)

func TestCheckBoundaries(t *testing.T) {
	cases := []struct {
		name string
		pw   string
		want error
	}{
		{"9 runes", strings.Repeat("a", 9), ErrWeak},
		{"10 runes", strings.Repeat("a", 10), nil},
		{"128 runes", strings.Repeat("a", 128), nil},
		{"129 runes", strings.Repeat("a", 129), ErrWeak},
		{"10 emoji (40 bytes)", strings.Repeat("😀", 10), nil},
		{"9 emoji", strings.Repeat("😀", 9), ErrWeak},
		{"128 emoji (512 bytes)", strings.Repeat("😀", 128), nil},
		{"empty", "", ErrWeak},
	}
	for _, c := range cases {
		if got := Check(c.pw); !errors.Is(got, c.want) {
			t.Errorf("%s: Check = %v, want %v", c.name, got, c.want)
		}
	}
}

func TestHashVerifyRoundTrip(t *testing.T) {
	ctx := context.Background()
	h, err := Hash(ctx, "correct horse battery")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(h, "$argon2id$v=19$m=19456,t=2,p=1$") {
		t.Fatalf("unexpected PHC prefix: %q", h)
	}
	ok, rehash, err := Verify(ctx, "correct horse battery", h)
	if err != nil || !ok || rehash {
		t.Fatalf("right password: ok=%v rehash=%v err=%v", ok, rehash, err)
	}
	ok, rehash, err = Verify(ctx, "correct horse batterz", h)
	if err != nil || ok || rehash {
		t.Fatalf("wrong password: ok=%v rehash=%v err=%v", ok, rehash, err)
	}
	h2, err := Hash(ctx, "correct horse battery")
	if err != nil {
		t.Fatal(err)
	}
	if h == h2 {
		t.Fatal("two hashes of one password are identical: salt is not random")
	}
}

func TestVerifyOutdatedParamsRequestsRehash(t *testing.T) {
	salt := []byte("0123456789abcdef")
	weak := params{memory: memoryKiB, time: 1, threads: threads}
	old := encode(weak, salt, argon2.IDKey([]byte("correct horse battery"), salt, weak.time, weak.memory, weak.threads, keyLen))

	ok, rehash, err := Verify(context.Background(), "correct horse battery", old)
	if err != nil || !ok || !rehash {
		t.Fatalf("outdated params: ok=%v rehash=%v err=%v, want ok and rehash", ok, rehash, err)
	}
	// A wrong password against outdated params must not ask for a rehash.
	ok, rehash, err = Verify(context.Background(), "wrong password!", old)
	if err != nil || ok || rehash {
		t.Fatalf("wrong password, outdated params: ok=%v rehash=%v err=%v", ok, rehash, err)
	}
}

func TestVerifyMalformed(t *testing.T) {
	for _, enc := range []string{
		"",
		"plain text",
		"$argon2i$v=19$m=19456,t=2,p=1$c2FsdHNhbHRzYWx0c2FsdA$a2V5",
		"$argon2id$v=18$m=19456,t=2,p=1$c2FsdHNhbHRzYWx0c2FsdA$a2V5",
		"$argon2id$v=19$m=19456,t=2$c2FsdHNhbHRzYWx0c2FsdA$a2V5",
		"$argon2id$v=19$m=19456,t=0,p=1$c2FsdHNhbHRzYWx0c2FsdA$a2V5",
		"$argon2id$v=19$m=19456,t=2,p=0$c2FsdHNhbHRzYWx0c2FsdA$a2V5",
		"$argon2id$v=19$m=0,t=2,p=1$c2FsdHNhbHRzYWx0c2FsdA$a2V5",
		"$argon2id$v=19$m=19456,t=2,p=1$!!!$a2V5",
		"$argon2id$v=19$m=19456,t=2,p=1$c2FsdHNhbHRzYWx0c2FsdA$",
		"$argon2id$v=19$m=19456,t=2,p=1$c2FsdHNhbHRzYWx0c2FsdA$a2V5$extra",
	} {
		ok, rehash, err := Verify(context.Background(), "whatever password", enc)
		if err == nil || ok || rehash {
			t.Errorf("Verify(%q) = ok=%v rehash=%v err=%v, want an error", enc, ok, rehash, err)
		}
	}
}

func TestVerifyDummyRuns(t *testing.T) {
	VerifyDummy(context.Background(), "anything at all")
	// The fixed hash must itself be well formed, or the dummy would return early and leak timing.
	if _, _, err := Verify(context.Background(), "x", dummyHash); err != nil {
		t.Fatalf("dummyHash malformed: %v", err)
	}
}

func TestVerifyCountCountsVerifications(t *testing.T) {
	ctx := context.Background()
	h, err := Hash(ctx, "correct horse battery")
	if err != nil {
		t.Fatal(err)
	}
	before := VerifyCount()
	if _, _, err := Verify(ctx, "wrong password!", h); err != nil {
		t.Fatal(err)
	}
	VerifyDummy(ctx, "anything at all")
	if _, _, err := Verify(ctx, "x", "not a hash"); err == nil {
		t.Fatal("malformed hash verified")
	}
	if got := VerifyCount() - before; got != 2 {
		t.Fatalf("VerifyCount grew by %d, want 2 (Verify + VerifyDummy; a malformed hash runs no argon2)", got)
	}
}

// fill takes every slot of the semaphore and returns a function that frees whatever is held.
func fill(t *testing.T) (release func()) {
	t.Helper()
	for i := 0; i < maxConcurrent; i++ {
		if err := acquire(context.Background()); err != nil {
			t.Fatal(err)
		}
	}
	return func() {
		for {
			select {
			case <-sem:
			default:
				return
			}
		}
	}
}

func TestSemaphoreCapacityIsFour(t *testing.T) {
	if maxConcurrent != 4 || cap(sem) != 4 {
		t.Fatalf("maxConcurrent=%d cap(sem)=%d, want 4", maxConcurrent, cap(sem))
	}
}

// With every slot taken, the fifth operation blocks inside acquire's select and gives up only
// when its (not yet done) context expires. A larger or missing bound would let it run.
func TestFifthOperationWaitsUntilContextExpires(t *testing.T) {
	release := fill(t)
	defer release()

	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	if _, err := Hash(ctx, "a password long enough"); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("Hash with all slots taken = %v, want context.DeadlineExceeded", err)
	}

	ctx2, cancel2 := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel2()
	if _, _, err := Verify(ctx2, "x", dummyHash); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("Verify with all slots taken = %v, want context.DeadlineExceeded", err)
	}
}

func TestFifthOperationProceedsWhenASlotFrees(t *testing.T) {
	release := fill(t)
	defer release()

	blocked := make(chan struct{})
	var once sync.Once
	onWait = func() { once.Do(func() { close(blocked) }) }
	defer func() { onWait = nil }()

	errc := make(chan error, 1)
	go func() {
		_, err := Hash(context.Background(), "a password long enough")
		errc <- err
	}()

	select { // the waiter is now inside acquire with every slot taken
	case <-blocked:
	case <-time.After(30 * time.Second):
		t.Fatal("Hash never waited although every slot was taken")
	}
	select {
	case err := <-errc:
		t.Fatalf("Hash finished (%v) while all slots were taken", err)
	default:
	}
	<-sem // free exactly one slot; the waiter takes it
	select {
	case err := <-errc:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(30 * time.Second):
		t.Fatal("waiting Hash did not proceed after a slot was freed")
	}
}
