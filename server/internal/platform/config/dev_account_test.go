package config

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// devToken is a token of a session's strength, made at run time: the repo holds none.
func devToken() string {
	b := make([]byte, 32)
	for i := range b {
		b[i] = byte(i*7 + 11)
	}
	return base64.RawURLEncoding.EncodeToString(b)
}

const devPassword = "a long dev stand password"

func devEnv(extra map[string]string) map[string]string {
	return with(map[string]string{"DATABASE_URL": "postgres://x", "TP_DEV_ACCOUNT_EMAIL": "Dev@Todopia.test",
		"TP_DEV_ACCOUNT_PASSWORD": devPassword, "TP_DEV_ACCOUNT_TOKEN": devToken()}, extra)
}

func TestDevAccountOffByDefault(t *testing.T) {
	// Set but empty is unset: how a stand turns the sourced account off.
	for _, e := range []map[string]string{
		{"DATABASE_URL": "postgres://x"},
		devEnv(map[string]string{"TP_DEV_ACCOUNT_EMAIL": "", "TP_DEV_ACCOUNT_PASSWORD": "", "TP_DEV_ACCOUNT_TOKEN": "", "TP_PUBLIC_ORIGIN": "http://mac.local:8294"}),
	} {
		cfg, err := Load(env(e))
		if err != nil || cfg.DevAccount != nil {
			t.Fatalf("dev account = %v, err = %v; want off", cfg.DevAccount, err)
		}
	}
}

func TestDevAccountOnLoopbackOrigins(t *testing.T) {
	for _, origin := range []string{"", "http://localhost:5173", "http://LOCALHOST:5173", "https://localhost", "http://127.0.0.1:8180", "http://[::1]:8180", "http://menu.localhost:5200"} {
		// Listening on the LAN (a phone's stand) is allowed: the credentials are as strong as any account's.
		cfg, err := Load(env(devEnv(map[string]string{"TP_PUBLIC_ORIGIN": origin, "TP_HTTP_ADDR": "0.0.0.0:8180"})))
		if err != nil {
			t.Fatalf("origin %q: %v", origin, err)
		}
		if cfg.DevAccount == nil || *cfg.DevAccount != (DevAccount{Email: "dev@todopia.test", Password: devPassword, Token: devToken()}) {
			t.Fatalf("origin %q: the dev account was not loaded", origin)
		}
	}
}

func TestDevAccountRefusedOnAPublicOrigin(t *testing.T) {
	for _, origin := range []string{"https://todopia.app", "http://192.168.1.20:8180", "http://mac.local:8294", "http://0.0.0.0:8180",
		"http://localhost.example.com", "http://127.0.0.1.example.com", "http://localhost@example.com", "http://notlocalhost", "localhost:5173", "://"} {
		_, err := Load(env(devEnv(map[string]string{"TP_PUBLIC_ORIGIN": origin})))
		if err == nil || !strings.Contains(err.Error(), "TP_DEV_ACCOUNT_*: only for a dev stand") {
			t.Errorf("origin %q: err = %v, want a refusal", origin, err)
		}
	}
}

func TestDevAccountRefusedInProd(t *testing.T) {
	set := devEnv(nil)
	for _, origin := range []string{"https://todopia.app", "http://localhost:8080"} { // the second: a self-host's default
		// One variable alone is refused too.
		for _, dev := range []map[string]string{set, {"TP_DEV_ACCOUNT_TOKEN": devToken()}} {
			e := with(with(prodEnv(t), dev), map[string]string{"TP_ENV": "prod", "TP_PUBLIC_ORIGIN": origin})
			_, err := Load(env(e))
			if err == nil || !strings.Contains(err.Error(), "TP_DEV_ACCOUNT_*: not allowed when TP_ENV=prod") {
				t.Errorf("origin %q: err = %v, want a refusal", origin, err)
			}
		}
	}
}

func TestDevAccountBadValues(t *testing.T) {
	short := base64.RawURLEncoding.EncodeToString([]byte("sixteen bytes ok"))
	for name, tc := range map[string]struct {
		extra map[string]string
		want  string
	}{
		"no token":         {map[string]string{"TP_DEV_ACCOUNT_TOKEN": ""}, "set all three or none"},
		"no password":      {map[string]string{"TP_DEV_ACCOUNT_PASSWORD": ""}, "set all three or none"},
		"no email":         {map[string]string{"TP_DEV_ACCOUNT_EMAIL": ""}, "set all three or none"},
		"bad email":        {map[string]string{"TP_DEV_ACCOUNT_EMAIL": "Dev <dev@todopia.test>"}, "TP_DEV_ACCOUNT_EMAIL:"},
		"short password":   {map[string]string{"TP_DEV_ACCOUNT_PASSWORD": "fifteen letters"}, "TP_DEV_ACCOUNT_PASSWORD:"},
		"long password":    {map[string]string{"TP_DEV_ACCOUNT_PASSWORD": strings.Repeat("ab", 65)}, "TP_DEV_ACCOUNT_PASSWORD:"},
		"short token":      {map[string]string{"TP_DEV_ACCOUNT_TOKEN": short}, "TP_DEV_ACCOUNT_TOKEN:"},
		"padded token":     {map[string]string{"TP_DEV_ACCOUNT_TOKEN": devToken() + "="}, "TP_DEV_ACCOUNT_TOKEN:"},
		"standard base64":  {map[string]string{"TP_DEV_ACCOUNT_TOKEN": "+/" + devToken()[2:]}, "TP_DEV_ACCOUNT_TOKEN:"},
		"a repeated token": {map[string]string{"TP_DEV_ACCOUNT_TOKEN": strings.Repeat("A", 43)}, "TP_DEV_ACCOUNT_TOKEN:"},
		"a short pattern":  {map[string]string{"TP_DEV_ACCOUNT_TOKEN": strings.Repeat("abcd", 10) + "abc"}, "TP_DEV_ACCOUNT_TOKEN:"},
	} {
		t.Run(name, func(t *testing.T) {
			e := devEnv(tc.extra)
			_, err := Load(env(e))
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("err = %v, want %q", err, tc.want)
			}
			for _, k := range []string{"TP_DEV_ACCOUNT_PASSWORD", "TP_DEV_ACCOUNT_TOKEN"} {
				if e[k] != "" && strings.Contains(err.Error(), e[k]) {
					t.Fatalf("the error shows %s", k)
				}
			}
		})
	}
}

func TestDevAccountNeverPrinted(t *testing.T) {
	cfg, err := Load(env(devEnv(nil)))
	if err != nil {
		t.Fatal(err)
	}
	js, err := json.Marshal(cfg)
	if err != nil {
		t.Fatal(err)
	}
	for _, s := range []string{string(js), fmt.Sprintf("%v %+v %#v", cfg, cfg, cfg), fmt.Sprintf("%v %+v %#v %s %q", cfg.DevAccount, *cfg.DevAccount, cfg.DevAccount, cfg.DevAccount, cfg.DevAccount)} {
		if strings.Contains(s, devPassword) || strings.Contains(s, devToken()) {
			t.Fatal("a formatted config shows the dev account's password or token")
		}
	}
	if !strings.Contains(string(js), `"Password":"set"`) || !strings.Contains(string(js), `"Token":"set"`) {
		t.Fatal("the config's JSON does not say the dev account's secrets are set")
	}
}

// The second guard of ADR 0087: what deploys production and the self-host never names the variables, so nothing there
// can pass them on, and both run with TP_ENV=prod, where the server refuses them.
func TestDeployAndSelfhostNeverPassTheDevAccount(t *testing.T) {
	root := filepath.Join("..", "..", "..", "..")
	for _, dir := range []string{"deploy", "selfhost", "Dockerfile", filepath.Join("scripts", "deploy.sh")} {
		err := filepath.WalkDir(filepath.Join(root, dir), func(path string, d os.DirEntry, err error) error {
			if err != nil || d.IsDir() {
				return err
			}
			b, err := os.ReadFile(path) //nolint:gosec // the repository's own files
			if err == nil && strings.Contains(string(b), "TP_DEV_ACCOUNT") {
				t.Errorf("%s names TP_DEV_ACCOUNT_*: the dev account must never reach an install", path)
			}
			return err
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	for file, line := range map[string]string{
		filepath.Join("deploy", "prod.env.example"):     "\nTP_ENV=prod\n",
		filepath.Join("selfhost", "bin", "todopia-run"): "\nexport TP_ENV=prod ",
	} {
		b, err := os.ReadFile(filepath.Join(root, file)) //nolint:gosec // the repository's own files
		if err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(string(b), line) {
			t.Errorf("%s does not set TP_ENV=prod", file)
		}
	}
}
