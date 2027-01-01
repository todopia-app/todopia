package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"google.golang.org/protobuf/proto"

	"todopia/server/internal/platform/config"
	pb "todopia/server/internal/platform/pb/todopia/sync/v1"
	"todopia/server/internal/platform/push"
)

// prodEnv is a valid production environment (config.Load accepts it).
func prodEnv(t *testing.T) map[string]string {
	t.Helper()
	pub, priv, err := push.GenerateVAPIDKeys()
	if err != nil {
		t.Fatal(err)
	}
	return map[string]string{
		"TP_ENV": "prod", "DATABASE_URL": "postgres://unused", "TP_RESEND_API_KEY": "re_fake", "TP_MAIL_FROM": "todopia <noreply@example.com>",
		"TP_VAPID_PUBLIC_KEY": pub, "TP_VAPID_PRIVATE_KEY": priv, "TP_VAPID_SUBJECT": "mailto:ops@example.com",
		"TP_BLOB_ENDPOINT": "https://acc.r2.cloudflarestorage.com", "TP_BLOB_REGION": "auto", "TP_BLOB_BUCKET": "todopia",
		"TP_BLOB_ACCESS_KEY_ID": "key-id", "TP_BLOB_SECRET_ACCESS_KEY": "key-secret", "TP_BILLING": "off",
	}
}

func TestUnknownSubcommand(t *testing.T) {
	var stdout, stderr bytes.Buffer
	code := run(context.Background(), []string{"bogus"}, func(string) string { return "" }, &stdout, &stderr)
	if code != 2 {
		t.Fatalf("exit code = %d, want 2", code)
	}
	if !strings.Contains(stderr.String(), "usage: worker") {
		t.Fatalf("stderr = %q", stderr.String())
	}
}

func TestDevSessionRefusedInProd(t *testing.T) {
	var stdout, stderr bytes.Buffer
	env := prodEnv(t)
	code := run(context.Background(), []string{"dev-session", "--email", "a@b.c"}, func(k string) string { return env[k] }, &stdout, &stderr)
	if code != 1 {
		t.Fatalf("exit code = %d, want 1", code)
	}
	if !strings.Contains(stderr.String(), "dev-session is disabled when TP_ENV=prod") {
		t.Fatalf("stderr = %q", stderr.String())
	}
	if stdout.Len() != 0 {
		t.Fatalf("stdout = %q", stdout.String())
	}
}

func TestParseDevFlags(t *testing.T) {
	for name, tc := range map[string]struct {
		args          []string
		email         string
		showCompleted bool
		stdio         bool
		ok            bool
	}{
		"email":                {[]string{"--email", " A@B.c "}, "a@b.c", false, false, true},
		"show completed":       {[]string{"--email", "a@b.c", "--show-completed"}, "a@b.c", true, false, true},
		"show completed first": {[]string{"--show-completed", "--email", "a@b.c"}, "a@b.c", true, false, true},
		"show completed=false": {[]string{"--email", "a@b.c", "--show-completed=false"}, "a@b.c", false, false, true},
		"stdio":                {[]string{"--stdio"}, "", false, true, true},
		"stdio with email":     {[]string{"--stdio", "--email", "a@b.c"}, "", false, true, false},
		"stdio with show":      {[]string{"--stdio", "--show-completed"}, "", false, true, false},
		"no email":             {[]string{"--show-completed"}, "", false, false, false},
		"blank email":          {[]string{"--email", "  "}, "", false, false, false},
		"unknown flag":         {[]string{"--email", "a@b.c", "--hide-completed"}, "", false, false, false},
		"positional":           {[]string{"--email", "a@b.c", "extra"}, "", false, false, false},
		"value on a bool flag": {[]string{"--email", "a@b.c", "--show-completed", "yes"}, "", false, false, false},
	} {
		t.Run(name, func(t *testing.T) {
			email, show, _, stdio, ok := parseDevFlags(tc.args)
			if ok != tc.ok || (ok && (email != tc.email || show != tc.showCompleted || stdio != tc.stdio)) {
				t.Fatalf("parseDevFlags(%q) = %q, %v, %v, %v", tc.args, email, show, stdio, ok)
			}
		})
	}
}

// --onboarding leaves the welcome tour pending (a client with no UI, the sync e2e, needs no extra change).
func TestParseDevFlagsOnboarding(t *testing.T) {
	if _, _, onb, _, ok := parseDevFlags([]string{"--email", "a@b.c", "--onboarding"}); !ok || !onb {
		t.Fatalf("--onboarding: onboarding %v ok %v", onb, ok)
	}
	if _, _, onb, _, ok := parseDevFlags([]string{"--email", "a@b.c"}); !ok || onb {
		t.Fatalf("default: onboarding %v ok %v", onb, ok)
	}
	if _, _, _, _, ok := parseDevFlags([]string{"--stdio", "--onboarding"}); ok {
		t.Fatalf("--stdio takes its per-request onboarding, not the flag")
	}
}

func TestDevSessionStdioRefusedInProd(t *testing.T) {
	var stdout, stderr bytes.Buffer
	env := prodEnv(t)
	code := run(context.Background(), []string{"dev-session", "--stdio"}, func(k string) string { return env[k] }, &stdout, &stderr)
	if code != 1 || !strings.Contains(stderr.String(), "dev-session is disabled when TP_ENV=prod") || stdout.Len() != 0 {
		t.Fatalf("code=%d stdout=%q stderr=%q", code, stdout.String(), stderr.String())
	}
}

func TestDevSeedRefusedInProd(t *testing.T) {
	var stdout, stderr bytes.Buffer
	env := prodEnv(t)
	code := run(context.Background(), []string{"dev-seed"}, func(k string) string { return env[k] }, &stdout, &stderr)
	if code != 1 || !strings.Contains(stderr.String(), "dev-seed is disabled when TP_ENV=prod") || stdout.Len() != 0 {
		t.Fatalf("code=%d stdout=%q stderr=%q", code, stdout.String(), stderr.String())
	}
}

func TestDevSeedUsageErrors(t *testing.T) {
	for name, args := range map[string][]string{
		"positional": {"dev-seed", "extra"},
		"flag":       {"dev-seed", "--workspace", "x"},
	} {
		t.Run(name, func(t *testing.T) {
			var out, errb bytes.Buffer
			code := run(context.Background(), args, func(string) string { return "" }, &out, &errb)
			if code != 2 || !strings.Contains(errb.String(), "dev-seed") || out.Len() != 0 {
				t.Fatalf("code=%d stdout=%q stderr=%q", code, out.String(), errb.String())
			}
		})
	}
}

func TestDevSeedParsers(t *testing.T) {
	if s, err := seedRepeatMode(pb.RepeatMode_REPEAT_MODE_UNSPECIFIED); err != nil || s != "due" {
		t.Fatalf("unspecified = %q, %v", s, err)
	}
	if s, err := seedRepeatMode(pb.RepeatMode_REPEAT_MODE_COMPLETION); err != nil || s != "completion" {
		t.Fatalf("completion = %q, %v", s, err)
	}
	if _, err := seedRepeatMode(pb.RepeatMode(99)); err == nil {
		t.Fatal("expected error for unknown repeat_mode")
	}
	if _, err := seedTaskStatus(pb.TaskStatus_TASK_STATUS_UNSPECIFIED); err == nil {
		t.Fatal("expected error for unspecified status")
	}
	if _, err := seedScheduleKind(pb.ScheduleKind(99)); err == nil {
		t.Fatal("expected error for unknown schedule_kind")
	}
	if d, err := seedDate("2026-11-21"); err != nil || !d.Valid {
		t.Fatalf("seedDate = %+v, %v", d, err)
	}
	if _, err := seedDate("21-11-2026"); err == nil {
		t.Fatal("expected error for bad date")
	}

	// Priority and repeat_mode errors are rejected before touching Postgres.
	wsID := "0198f2c0-7b1e-7000-8000-000000000001"
	taskID := "0198f2c0-7b1e-7000-8000-000000000002"
	listID := "0198f2c0-7b1e-7000-8000-000000000003"
	for name, task := range map[string]*pb.Task{
		"bad priority":    {Id: taskID, ListId: listID, Status: pb.TaskStatus_TASK_STATUS_TODO, Priority: 9},
		"bad repeat_mode": {Id: taskID, ListId: listID, Status: pb.TaskStatus_TASK_STATUS_TODO, RepeatMode: pb.RepeatMode(99)},
	} {
		t.Run(name, func(t *testing.T) {
			raw, err := proto.Marshal(&pb.Push{
				WorkspaceId: wsID,
				Mutations: []*pb.Mutation{{
					Id: taskID, Entity: pb.EntityKind_ENTITY_KIND_TASK, Op: pb.Op_OP_CREATE,
					Patch: &pb.Mutation_Task{Task: task},
				}},
			})
			if err != nil {
				t.Fatal(err)
			}
			var out, errb bytes.Buffer
			env := func(k string) string {
				if k == "DATABASE_URL" {
					return "postgres://unused"
				}
				return ""
			}
			code := runWithStdin(context.Background(), []string{"dev-seed"}, env, bytes.NewReader(raw), &out, &errb)
			if code != 1 || out.Len() != 0 {
				t.Fatalf("code=%d stdout=%q stderr=%q", code, out.String(), errb.String())
			}
		})
	}
}

func TestDevSessionRequiresEmail(t *testing.T) {
	var out, errb bytes.Buffer
	code := run(context.Background(), []string{"dev-session"}, func(string) string { return "" }, &out, &errb)
	if code != 2 || !strings.Contains(errb.String(), "usage: worker") {
		t.Fatalf("code=%d stderr=%q", code, errb.String())
	}
}

func TestDevAgeDoneRefusedInProd(t *testing.T) {
	var stdout, stderr bytes.Buffer
	env := prodEnv(t)
	args := []string{"dev-age-done", "--workspace", "0198f2c0-7b1e-7000-8000-000000000001", "--days", "120"}
	code := run(context.Background(), args, func(k string) string { return env[k] }, &stdout, &stderr)
	if code != 1 {
		t.Fatalf("exit code = %d, want 1", code)
	}
	if !strings.Contains(stderr.String(), "dev-age-done is disabled when TP_ENV=prod") {
		t.Fatalf("stderr = %q", stderr.String())
	}
	if stdout.Len() != 0 {
		t.Fatalf("stdout = %q", stdout.String())
	}
}

func TestDevAgeDoneUsageErrors(t *testing.T) {
	const ws = "0198f2c0-7b1e-7000-8000-000000000001"
	for name, args := range map[string][]string{
		"no flags":         {"dev-age-done"},
		"no days":          {"dev-age-done", "--workspace", ws},
		"no workspace":     {"dev-age-done", "--days", "5"},
		"bad workspace":    {"dev-age-done", "--workspace", "nope", "--days", "5"},
		"zero days":        {"dev-age-done", "--workspace", ws, "--days", "0"},
		"negative days":    {"dev-age-done", "--workspace", ws, "--days", "-3"},
		"non-numeric days": {"dev-age-done", "--workspace", ws, "--days", "many"},
		"absurd days":      {"dev-age-done", "--workspace", ws, "--days", "999999"},
		"unknown flag":     {"dev-age-done", "--workspace", ws, "--days", "5", "--force"},
		"positional":       {"dev-age-done", "--workspace", ws, "--days", "5", "extra"},
	} {
		t.Run(name, func(t *testing.T) {
			var out, errb bytes.Buffer
			code := run(context.Background(), args, func(string) string { return "" }, &out, &errb)
			if code != 2 || !strings.Contains(errb.String(), "usage: worker") || out.Len() != 0 {
				t.Fatalf("code=%d stdout=%q stderr=%q", code, out.String(), errb.String())
			}
		})
	}
}

func TestDevRemindersDueRefusedInProd(t *testing.T) {
	var stdout, stderr bytes.Buffer
	env := prodEnv(t)
	args := []string{"dev-reminders-due", "--task", "0198f2c0-7b1e-7000-8000-000000000001"}
	code := run(context.Background(), args, func(k string) string { return env[k] }, &stdout, &stderr)
	if code != 1 || !strings.Contains(stderr.String(), "dev-reminders-due is disabled when TP_ENV=prod") || stdout.Len() != 0 {
		t.Fatalf("code=%d stdout=%q stderr=%q", code, stdout.String(), stderr.String())
	}
}

func TestDevRemindersDueUsageErrors(t *testing.T) {
	const id = "0198f2c0-7b1e-7000-8000-000000000001"
	for name, args := range map[string][]string{
		"no flags":     {"dev-reminders-due"},
		"bad task":     {"dev-reminders-due", "--task", "nope"},
		"unknown flag": {"dev-reminders-due", "--task", id, "--force"},
		"positional":   {"dev-reminders-due", "--task", id, "extra"},
	} {
		t.Run(name, func(t *testing.T) {
			var out, errb bytes.Buffer
			code := run(context.Background(), args, func(string) string { return "" }, &out, &errb)
			if code != 2 || !strings.Contains(errb.String(), "dev-reminders-due") || out.Len() != 0 {
				t.Fatalf("code=%d stdout=%q stderr=%q", code, out.String(), errb.String())
			}
		})
	}
}

func TestTrashPurgeUsage(t *testing.T) {
	for name, args := range map[string][]string{
		"extra argument": {"trash-purge", "extra"},
		"a flag":         {"trash-purge", "--days", "5"},
	} {
		t.Run(name, func(t *testing.T) {
			var out, errb bytes.Buffer
			code := run(context.Background(), args, func(string) string { return "" }, &out, &errb)
			if code != 2 || !strings.Contains(errb.String(), "trash-purge") || out.Len() != 0 {
				t.Fatalf("code=%d stdout=%q stderr=%q", code, out.String(), errb.String())
			}
		})
	}
}

func TestVapidKeys(t *testing.T) {
	var out, errb bytes.Buffer
	// An empty environment: vapid-keys runs before config.Load.
	code := run(context.Background(), []string{"vapid-keys"}, func(string) string { return "" }, &out, &errb)
	if code != 0 || errb.Len() != 0 {
		t.Fatalf("code=%d stderr=%q", code, errb.String())
	}
	m := regexp.MustCompile(`\ATP_VAPID_PUBLIC_KEY=([A-Za-z0-9_-]+)\nTP_VAPID_PRIVATE_KEY=([A-Za-z0-9_-]+)\n\z`).FindStringSubmatch(out.String())
	if m == nil {
		t.Fatalf("stdout = %q, want exactly the two lines", out.String())
	}
	if pub, _ := base64.RawURLEncoding.DecodeString(m[1]); len(pub) != 65 {
		t.Fatalf("public key of %d bytes", len(pub))
	}
	if priv, _ := base64.RawURLEncoding.DecodeString(m[2]); len(priv) != 32 {
		t.Fatalf("private key of %d bytes", len(priv))
	}
	// The pair is what config accepts, pasted into server/.env.local with a subject.
	env := map[string]string{"DATABASE_URL": "postgres://unused", "TP_VAPID_PUBLIC_KEY": m[1], "TP_VAPID_PRIVATE_KEY": m[2], "TP_VAPID_SUBJECT": "mailto:me@example.com"}
	if cfg, err := config.Load(func(k string) string { return env[k] }); err != nil || !cfg.PushOn() {
		t.Fatalf("config.Load = %v (push on: %v)", err, cfg.PushOn())
	}
}

func TestVapidKeysUsage(t *testing.T) {
	for name, args := range map[string][]string{
		"extra argument": {"vapid-keys", "extra"},
		"a flag":         {"vapid-keys", "--force"},
	} {
		t.Run(name, func(t *testing.T) {
			var out, errb bytes.Buffer
			code := run(context.Background(), args, func(string) string { return "" }, &out, &errb)
			if code != 2 || !strings.Contains(errb.String(), "vapid-keys") || out.Len() != 0 {
				t.Fatalf("code=%d stdout=%q stderr=%q", code, out.String(), errb.String())
			}
		})
	}
}

func TestBlobCommandsNeedTheStore(t *testing.T) {
	for _, args := range [][]string{{"blob-setup"}, {"blob-setup", "--create"}, {"blob-check", "--origin", "http://localhost:5173"}} {
		t.Run(strings.Join(args, " "), func(t *testing.T) {
			var out, errb bytes.Buffer
			code := run(context.Background(), args, func(k string) string { return map[string]string{"DATABASE_URL": "postgres://unused"}[k] }, &out, &errb)
			if code != 1 || !strings.Contains(errb.String(), "attachments are off") || out.Len() != 0 {
				t.Fatalf("code=%d stdout=%q stderr=%q", code, out.String(), errb.String())
			}
		})
	}
}

func TestBlobCommandsUsage(t *testing.T) {
	for name, args := range map[string][]string{
		"setup extra argument": {"blob-setup", "extra"},
		"setup a flag":         {"blob-setup", "--force"},
		"setup create twice":   {"blob-setup", "--create", "--create"},
		"check no origin":      {"blob-check"},
		"check bad origin":     {"blob-check", "--origin", "localhost:5173"},
		"check origin path":    {"blob-check", "--origin", "http://localhost:5173/app"},
		"check positional":     {"blob-check", "--origin", "http://localhost:5173", "extra"},
	} {
		t.Run(name, func(t *testing.T) {
			var out, errb bytes.Buffer
			code := run(context.Background(), args, func(string) string { return "" }, &out, &errb)
			if code != 2 || !strings.Contains(errb.String(), args[0]) || out.Len() != 0 {
				t.Fatalf("code=%d stdout=%q stderr=%q", code, out.String(), errb.String())
			}
		})
	}
}

func TestParseSize(t *testing.T) {
	for in, want := range map[string]int64{
		"10GB": 10737418240, "500MB": 524288000, "1gb": 1 << 30, "5Mb": 5 << 20, "64kb": 64 << 10, "123B": 123, " 2GB ": 2 << 30,
	} {
		if got, err := parseSize(in); err != nil || got != want {
			t.Errorf("parseSize(%q) = %d, %v; want %d", in, got, err, want)
		}
	}
	for _, in := range []string{
		"10XB", "10", "GB", "", "0GB", "-1GB", "+1GB", "1.5GB", "1 0GB", "1TB", "ten", "10G", "9223372036854775807KB", "99999999999GB",
	} {
		if got, err := parseSize(in); err == nil {
			t.Errorf("parseSize(%q) = %d, want an error", in, got)
		}
	}
}

func TestHumanBytes(t *testing.T) {
	for in, want := range map[int64]string{
		1 << 30: "1 GB", 10 << 30: "10 GB", 500 << 20: "500 MB", 1536 << 20: "1.5 GB", 64 << 10: "64 KB", 1000: "1000 B", 1500: "1.5 KB",
	} {
		if got := humanBytes(in); got != want {
			t.Errorf("humanBytes(%d) = %q, want %q", in, got, want)
		}
	}
}

func TestStorageQuotaUsage(t *testing.T) {
	for name, args := range map[string][]string{
		"no arguments":  {"storage-quota"},
		"no size":       {"storage-quota", "user@example.test"},
		"extra":         {"storage-quota", "user@example.test", "1GB", "x"},
		"bad unit":      {"storage-quota", "user@example.test", "10XB"},
		"zero":          {"storage-quota", "user@example.test", "0GB"},
		"fraction":      {"storage-quota", "user@example.test", "1.5GB"},
		"empty address": {"storage-quota", " ", "1GB"},
	} {
		t.Run(name, func(t *testing.T) {
			var out, errb bytes.Buffer
			code := run(context.Background(), args, func(string) string { return "" }, &out, &errb)
			if code != 2 || !strings.Contains(errb.String(), "storage-quota") || out.Len() != 0 {
				t.Fatalf("code=%d stdout=%q stderr=%q", code, out.String(), errb.String())
			}
		})
	}
}

func TestAttachmentCommandsUsage(t *testing.T) {
	for name, args := range map[string][]string{
		"gc extra":    {"attachment-gc", "extra"},
		"sweep extra": {"blob-sweep", "--force"},
	} {
		t.Run(name, func(t *testing.T) {
			var out, errb bytes.Buffer
			code := run(context.Background(), args, func(string) string { return "" }, &out, &errb)
			if code != 2 || !strings.Contains(errb.String(), args[0]) || out.Len() != 0 {
				t.Fatalf("code=%d stdout=%q stderr=%q", code, out.String(), errb.String())
			}
		})
	}
}

func TestBlobSweepNeedsTheStore(t *testing.T) {
	var out, errb bytes.Buffer
	code := run(context.Background(), []string{"blob-sweep"}, func(k string) string { return map[string]string{"DATABASE_URL": "postgres://unused"}[k] }, &out, &errb)
	if code != 1 || !strings.Contains(errb.String(), "attachments are off") || out.Len() != 0 {
		t.Fatalf("code=%d stdout=%q stderr=%q", code, out.String(), errb.String())
	}
}

func TestDevFunnelEventRefusedInProd(t *testing.T) {
	var stdout, stderr bytes.Buffer
	env := prodEnv(t)
	args := []string{"dev-funnel-event", "--email", "a@example.com", "--goal", "paid"}
	code := run(context.Background(), args, func(k string) string { return env[k] }, &stdout, &stderr)
	if code != 1 || !strings.Contains(stderr.String(), "dev-funnel-event is disabled when TP_ENV=prod") || stdout.Len() != 0 {
		t.Fatalf("code=%d stdout=%q stderr=%q", code, stdout.String(), stderr.String())
	}
}

func TestDevFunnelEventUsage(t *testing.T) {
	var stdout, stderr bytes.Buffer
	env := map[string]string{"DATABASE_URL": "postgres://x"}
	code := run(context.Background(), []string{"dev-funnel-event", "--email", "a@example.com", "--goal", "signup"}, func(k string) string { return env[k] }, &stdout, &stderr)
	if code != 2 || !strings.Contains(stderr.String(), "--goal checkout|paid|refund") {
		t.Fatalf("code=%d stderr=%q", code, stderr.String())
	}
}

func TestWeeklyPreview(t *testing.T) {
	dir := t.TempDir()
	for variant, want := range map[string]struct{ has, not string }{
		"full":     {"You closed 23 tasks.", "Quiet week"},
		"quiet":    {"Quiet week", "You closed"},
		"selfhost": {"You closed 23 tasks.", "Dima"},
	} {
		t.Run(variant, func(t *testing.T) {
			out := filepath.Join(dir, variant+".html")
			var stdout, errb bytes.Buffer
			// An empty environment: weekly-preview renders a fixture and needs no database.
			code := run(context.Background(), []string{"weekly-preview", "--variant", variant, "--out", out}, func(string) string { return "" }, &stdout, &errb)
			if code != 0 || errb.Len() != 0 {
				t.Fatalf("code=%d stderr=%q", code, errb.String())
			}
			b, err := os.ReadFile(out)
			if err != nil {
				t.Fatal(err)
			}
			html := string(b)
			if !strings.HasPrefix(html, "<!DOCTYPE html>") || !strings.Contains(html, want.has) || strings.Contains(html, want.not) {
				t.Errorf("%s: has %q %v, has %q %v", out, want.has, strings.Contains(html, want.has), want.not, strings.Contains(html, want.not))
			}
			if !strings.Contains(stdout.String(), out) {
				t.Errorf("stdout %q does not name the file", stdout.String())
			}
		})
	}
}

func TestWeeklyPreviewUsage(t *testing.T) {
	for name, args := range map[string][]string{
		"no out":        {"weekly-preview"},
		"a bad variant": {"weekly-preview", "--variant", "loud", "--out", filepath.Join(t.TempDir(), "x.html")},
		"an argument":   {"weekly-preview", "--out", filepath.Join(t.TempDir(), "x.html"), "extra"},
	} {
		t.Run(name, func(t *testing.T) {
			var out, errb bytes.Buffer
			code := run(context.Background(), args, func(string) string { return "" }, &out, &errb)
			if code != 2 || !strings.Contains(errb.String(), "weekly-preview") {
				t.Fatalf("code=%d stdout=%q stderr=%q", code, out.String(), errb.String())
			}
		})
	}
}

func TestWeeklyReportUsage(t *testing.T) {
	for name, args := range map[string][]string{
		"no user":     {"weekly-report", "--now"},
		"a bad user":  {"weekly-report", "--user", "nobody", "--now"},
		"no --now":    {"weekly-report", "--user", "0193a1b2-0000-7000-8000-000000000001"},
		"an argument": {"weekly-report", "--user", "0193a1b2-0000-7000-8000-000000000001", "--now", "extra"},
	} {
		t.Run(name, func(t *testing.T) {
			var out, errb bytes.Buffer
			code := run(context.Background(), args, func(string) string { return "" }, &out, &errb)
			if code != 2 || !strings.Contains(errb.String(), "weekly-report --user") {
				t.Fatalf("code=%d stdout=%q stderr=%q", code, out.String(), errb.String())
			}
		})
	}
}

// dodo-payments reads one payment or some days of them, never neither and never both; without TP_DODO_* it says so.
func TestDodoPaymentsFlags(t *testing.T) {
	for _, tc := range []struct {
		args []string
		ok   bool
	}{
		{[]string{"--id", "pay_1"}, true}, {[]string{"--days", "3"}, true},
		{nil, false}, {[]string{"--days", "0"}, false}, {[]string{"--days", "-1"}, false}, {[]string{"--id", "pay_1", "--days", "3"}, false}, {[]string{"--id", "pay_1", "x"}, false},
	} {
		if _, _, ok := parseDodoFlags(tc.args); ok != tc.ok {
			t.Errorf("%v = %v, want %v", tc.args, ok, tc.ok)
		}
	}
	var out, errs strings.Builder
	if code := runDodoPayments(t.Context(), config.Config{}, []string{"pay_1", "0"}, &out, &errs); code != 1 || !strings.Contains(errs.String(), "TP_DODO_*") {
		t.Errorf("without Dodo = %d %s", code, errs.String())
	}
}
