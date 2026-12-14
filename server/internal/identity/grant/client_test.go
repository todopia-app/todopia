package grant

import (
	"errors"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestMatchRedirect(t *testing.T) {
	registered := []string{
		"https://claude.ai/api/mcp/auth_callback",
		"http://127.0.0.1:33418/callback",
		"http://localhost/cb",
		"http://[::1]:9000/cb",
		"https://localhost:8443/cb",
		"http://127.0.0.1:5000",
		"cursor://anysphere.cursor-mcp/oauth/callback",
	}
	for _, tc := range []struct {
		got  string
		want bool
	}{
		// Exact.
		{"https://claude.ai/api/mcp/auth_callback", true},
		{"https://claude.ai/api/mcp/auth_callback/", false},
		{"https://claude.ai/api/mcp/auth_callback?x=1", false},
		{"https://claude.ai:443/api/mcp/auth_callback", false},
		{"https://claude.ai:8443/api/mcp/auth_callback", false},
		{"https://CLAUDE.AI/api/mcp/auth_callback", false},
		{"cursor://anysphere.cursor-mcp/oauth/callback", true},
		{"cursor://anysphere.cursor-mcp/oauth/callback/", false},
		{"cursor://anysphere.cursor-mcp:1/oauth/callback", false}, // a private-use scheme is never port-agnostic
		{"cursor://anysphere.cursor-mcp/oauth/other", false},
		{"vscode://anysphere.cursor-mcp/oauth/callback", false},
		// A loopback http redirect matches on any port, same host and path (RFC 8252 §7.3).
		{"http://127.0.0.1:33418/callback", true},
		{"http://127.0.0.1:51234/callback", true},
		{"http://127.0.0.1/callback", true},
		{"http://localhost:51234/cb", true},
		{"http://LOCALHOST:51234/cb", true},
		{"http://[::1]:1234/cb", true},
		{"http://127.0.0.1:6000/", true}, // registered without a path: the same as "/"
		{"http://127.0.0.1:51234/other", false},
		{"http://127.0.0.1:51234/callback/", false},
		{"http://127.0.0.1:51234/callback?a=1", false},
		{"http://localhost:51234/callback", false}, // registered on 127.0.0.1, not localhost
		{"http://127.0.0.1:1234/cb", false},        // registered on localhost and ::1 only
		{"http://user@127.0.0.1:1234/callback", false},
		// https is never port-agnostic, even on loopback.
		{"https://localhost:8443/cb", true},
		{"https://localhost:9443/cb", false},
		{"https://127.0.0.1:33418/callback", false},
		// Fragments are refused.
		{"https://claude.ai/api/mcp/auth_callback#x", false},
		{"http://127.0.0.1:51234/callback#x", false},
		{"http://127.0.0.1:51234/callback#", false},
		{"", false},
	} {
		if got := MatchRedirect(registered, tc.got); got != tc.want {
			t.Errorf("MatchRedirect(%q) = %v, want %v", tc.got, got, tc.want)
		}
	}
	if MatchRedirect(nil, "http://127.0.0.1:1/cb") {
		t.Error("a client without redirects matched")
	}
}

func TestIsLoopback(t *testing.T) {
	for _, tc := range []struct {
		redirect string
		want     bool
	}{
		{"http://127.0.0.1:33418/callback", true},
		{"http://localhost/cb", true},
		{"http://LocalHost:1/cb", true},
		{"http://[::1]:9000/cb", true},
		{"https://127.0.0.1/cb", false},
		{"http://127.0.0.2/cb", false},
		{"http://localhost.example/cb", false},
		{"https://claude.ai/api/mcp/auth_callback", false},
		{"cursor://anysphere.cursor-mcp/oauth/callback", false},
		{"", false},
		{"::", false},
	} {
		if got := IsLoopback(tc.redirect); got != tc.want {
			t.Errorf("IsLoopback(%q) = %v, want %v", tc.redirect, got, tc.want)
		}
	}
}

func TestIsNative(t *testing.T) {
	for _, tc := range []struct {
		redirect string
		want     bool
	}{
		{"http://127.0.0.1:33418/callback", true},
		{"http://localhost/cb", true},
		{"http://[::1]:9000/cb", true},
		{"cursor://anysphere.cursor-mcp/oauth/callback", true},
		{"vscode://vscode.github-authentication/did-authenticate", true},
		{"vscode-insiders://vscode.github-authentication/did-authenticate", true},
		{"com.example.app:/oauth", true},
		{"https://claude.ai/api/mcp/auth_callback", false},
		{"https://127.0.0.1/cb", false},
		{"http://app.example/cb", false},
		{"windsurf://codeium.windsurf/oauth/callback", true}, // an app's scheme without a "."
		{"zed://oauth/callback", true},
		{"javascript:alert(1)", false},
		{"data:text/html,x", false},
		{"file:///etc/passwd", false},
		{"about:blank", false},
		{"microsoft-edge:https://evil.example/cb", false}, // opens a web address in a browser
		{"googlechromes://evil.example/cb", false},
		{"", false},
	} {
		if got := IsNative(tc.redirect); got != tc.want {
			t.Errorf("IsNative(%q) = %v, want %v", tc.redirect, got, tc.want)
		}
	}
}

func TestRedirectURIChecks(t *testing.T) {
	for _, ok := range []string{
		"https://claude.ai/api/mcp/auth_callback",
		"https://app.example/cb?client=1",
		"http://127.0.0.1:33418/callback",
		"http://localhost/cb",
		"http://[::1]:9000/cb",
		"cursor://anysphere.cursor-mcp/oauth/callback",
		"vscode://vscode.github-authentication/did-authenticate",
		"vscode-insiders://vscode.github-authentication/did-authenticate",
		"com.example.app:/oauth",
		"com.example.app://oauth/callback",
		"windsurf://codeium.windsurf/oauth/callback", // an app's scheme needs no "."
		"zed://oauth/callback",
		"https://xn--laude-0ye.ai/cb", // an internationalised host in its ASCII (punycode) form
	} {
		if err := checkRedirectURI(ok); err != nil {
			t.Errorf("checkRedirectURI(%q) = %v", ok, err)
		}
	}
	for _, bad := range []string{
		"",
		"/cb",
		"app.example/cb",
		"javascript:alert(1)",
		"JavaScript:alert(1)",
		"data:text/html,<script>alert(1)</script>",
		"vbscript:msgbox(1)",
		"blob:https://app.example/1",
		"file:///etc/passwd",
		"about:blank",
		"view-source:https://app.example/",
		"http://app.example/cb",   // http only on loopback
		"http://127.0.0.2/cb",     // not a loopback name RFC 8252 lists
		"https:///cb",             // no host
		"https:app.example/cb",    // opaque, no host
		"https://app.example/cb#", // fragment
		"https://app.example/cb#x",
		"https://user:pw@app.example/cb",
		"https://app.example/" + strings.Repeat("a", maxURI),
		"https://app.example/c b",
		// A non-ASCII host could pass for a known one on the consent page (a Cyrillic "с" in "сlaude.ai"): an
		// internationalised host arrives in its punycode form.
		"https://\u0441laude.ai/api/mcp/auth_callback",
		"https://%D1%81laude.ai/cb",
		"https://claude.a\u0131/cb",
		"https://b\u00fccher.example:8443/cb",
	} {
		if err := checkRedirectURI(bad); !errors.Is(err, ErrInvalidRedirectURI) {
			t.Errorf("checkRedirectURI(%q) = %v, want ErrInvalidRedirectURI", bad, err)
		}
	}
	// The schemes that open a browser at a web address would hand the code to a web site as if to an app.
	for _, scheme := range []string{
		"microsoft-edge", "microsoft-edge-http", "microsoft-edge-https", "x-safari-http", "x-safari-https",
		"googlechrome", "googlechromes", "firefox", "firefox-focus", "opera-http", "opera-https", "brave", "intent",
		"x-web-search", "duckduckgo", "edge",
		// Any scheme beginning with http, or ending with http or https.
		"httpx", "http-alt", "arc-https", "vivaldi-http",
	} {
		for _, bad := range []string{scheme + "://evil.example/cb", scheme + ":https://evil.example/cb"} {
			if err := checkRedirectURI(bad); !errors.Is(err, ErrInvalidRedirectURI) {
				t.Errorf("checkRedirectURI(%q) = %v, want ErrInvalidRedirectURI", bad, err)
			}
			if IsNative(bad) {
				t.Errorf("IsNative(%q) = true", bad)
			}
		}
	}
}

func TestCIMDDocumentChecks(t *testing.T) {
	const id = "https://app.example/oauth/client.json"
	doc := func(fields ...string) []byte { return []byte("{" + strings.Join(fields, ",") + "}") }
	const (
		cid   = `"client_id":"https://app.example/oauth/client.json"`
		name  = `"client_name":"Example"`
		redir = `"redirect_uris":["https://app.example/cb","http://127.0.0.1/cb"]`
	)

	c, err := parseDocument(id, doc(cid, name, redir, `"logo_uri":"https://app.example/logo.png"`, `"scope":"tasks:read"`))
	if err != nil {
		t.Fatal(err)
	}
	want := Client{ID: id, Name: "Example", LogoURI: "https://app.example/logo.png", Kind: KindCIMD,
		RedirectURIs: []string{"https://app.example/cb", "http://127.0.0.1/cb"}}
	if c.ID != want.ID || c.Name != want.Name || c.LogoURI != want.LogoURI || c.Kind != want.Kind || !slices.Equal(c.RedirectURIs, want.RedirectURIs) {
		t.Fatalf("parseDocument = %+v, want %+v", c, want)
	}
	// A logo that is not an https URL is dropped, not a refusal: it is decoration.
	c, err = parseDocument(id, doc(cid, `"client_name":"  Example  "`, redir, `"logo_uri":"javascript:alert(1)"`))
	if err != nil || c.LogoURI != "" || c.Name != "Example" {
		t.Fatalf("parseDocument = %+v, %v; want the name trimmed and the logo dropped", c, err)
	}

	for _, tc := range []struct {
		name string
		body []byte
		want error
	}{
		{"client_id of another URL", doc(`"client_id":"https://app.example/oauth/other.json"`, name, redir), ErrInvalidMetadata},
		{"client_id with a trailing slash", doc(`"client_id":"https://app.example/oauth/client.json/"`, name, redir), ErrInvalidMetadata},
		{"no client_id", doc(name, redir), ErrInvalidMetadata},
		{"no redirect_uris", doc(cid, name), ErrInvalidMetadata},
		{"empty redirect_uris", doc(cid, name, `"redirect_uris":[]`), ErrInvalidMetadata},
		{"a redirect that is not a string", doc(cid, name, `"redirect_uris":[1]`), ErrInvalidMetadata},
		{"too many redirects", doc(cid, name, `"redirect_uris":["https://app.example/cb"`+strings.Repeat(`,"https://app.example/cb"`, maxRedirectURIs)+`]`), ErrInvalidMetadata},
		{"a script redirect", doc(cid, name, `"redirect_uris":["javascript:alert(1)"]`), ErrInvalidRedirectURI},
		{"an http redirect off loopback", doc(cid, name, `"redirect_uris":["http://app.example/cb"]`), ErrInvalidRedirectURI},
		{"a redirect with a fragment", doc(cid, name, `"redirect_uris":["https://app.example/cb#x"]`), ErrInvalidRedirectURI},
		{"a redirect with a non-ASCII host", doc(cid, name, "\"redirect_uris\":[\"https://\u0441laude.ai/cb\"]"), ErrInvalidRedirectURI},
		{"no client_name", doc(cid, redir), ErrInvalidMetadata},
		{"a blank client_name", doc(cid, `"client_name":"   "`, redir), ErrInvalidMetadata},
		{"a client_name that is not a string", doc(cid, `"client_name":7`, redir), ErrInvalidMetadata},
		{"a client_name with a bidi override", doc(cid, "\"client_name\":\"Claude\u202e\"", redir), ErrInvalidMetadata},
		{"a client_name with a newline", doc(cid, `"client_name":"Claude\nCode"`, redir), ErrInvalidMetadata},
		{"a client_name with a line separator", doc(cid, "\"client_name\":\"Claude\u2028Code\"", redir), ErrInvalidMetadata},
		{"a client_name with a paragraph separator", doc(cid, "\"client_name\":\"Claude\u2029Code\"", redir), ErrInvalidMetadata},
		{"a client_name with a private-use character", doc(cid, "\"client_name\":\"Claude\ue000\"", redir), ErrInvalidMetadata},
		{"a client_name with a supplementary private-use character", doc(cid, "\"client_name\":\"\U000F0000Claude\"", redir), ErrInvalidMetadata},
		{"a client_name too long", doc(cid, `"client_name":"`+strings.Repeat("é", maxClientName+1)+`"`, redir), ErrInvalidMetadata},
		{"not JSON", []byte("<html>"), ErrInvalidMetadata},
		{"an array", []byte(`[` + string(doc(cid, name, redir)) + `]`), ErrInvalidMetadata},
		{"null", []byte(`null`), ErrInvalidMetadata},
	} {
		if _, err := parseDocument(id, tc.body); !errors.Is(err, tc.want) {
			t.Errorf("%s: parseDocument = %v, want %v", tc.name, err, tc.want)
		}
	}
}

func TestCIMDClientIDChecks(t *testing.T) {
	for _, ok := range []string{
		"https://claude.ai/oauth/mcp-oauth-client-metadata",
		"https://app.example/client.json?v=2",
		"https://app.example:8443/client.json",
	} {
		if err := checkClientIDURL(ok); err != nil {
			t.Errorf("checkClientIDURL(%q) = %v", ok, err)
		}
	}
	for _, bad := range []string{
		"http://app.example/client.json",
		"https://app.example",
		"https://app.example/",
		"https://app.example/a/../client.json",
		"https://app.example/a/%2e%2e/client.json",
		"https://app.example/./client.json",
		"https://app.example/client.json#x",
		"https://user@app.example/client.json",
		"https:///client.json",
		"https://app.example/" + strings.Repeat("a", maxURI),
	} {
		if err := checkClientIDURL(bad); err == nil {
			t.Errorf("checkClientIDURL(%q) = nil, want a refusal", bad)
		}
	}
}

func TestCIMDCacheLifetime(t *testing.T) {
	for _, tc := range []struct{ maxAge, want time.Duration }{
		{0, time.Hour},
		{-time.Second, time.Hour},
		{10 * time.Minute, 10 * time.Minute},
		{24 * time.Hour, 24 * time.Hour},
		{48 * time.Hour, 24 * time.Hour},
	} {
		if got := cimdTTL(tc.maxAge); got != tc.want {
			t.Errorf("cimdTTL(%v) = %v, want %v", tc.maxAge, got, tc.want)
		}
	}
}

func TestClientPrefix(t *testing.T) {
	if prefixClient != "tpcl_" {
		t.Fatalf("client id prefix = %q, want tpcl_", prefixClient)
	}
	for _, other := range []string{prefixAccess, prefixRefresh, prefixCode} {
		if strings.HasPrefix(prefixClient, other) || strings.HasPrefix(other, prefixClient) {
			t.Fatalf("client id prefix %q overlaps %q", prefixClient, other)
		}
	}
}

func TestKnownOf(t *testing.T) {
	cimd := func(id, name string) Client { return Client{ID: id, Name: name, Kind: KindCIMD} }
	dcr := func(name string) Client { return Client{ID: "tpcl_x", Name: name, Kind: KindDCR} }
	const loopback = "http://127.0.0.1:51234/callback"
	for _, tc := range []struct {
		name     string
		client   Client
		redirect string
		want     string // a Known key, "" for not known
	}{
		{"Claude's document", cimd("https://claude.ai/oauth/mcp-oauth-client-metadata", "Claude"), "https://claude.ai/api/mcp/auth_callback", "claude"},
		{"Claude on claude.com", cimd("https://claude.ai/oauth/mcp-oauth-client-metadata", "Claude"), "https://claude.com/api/mcp/auth_callback", "claude"},
		{"ChatGPT registered", dcr("ChatGPT"), "https://chatgpt.com/connector_platform_oauth_redirect", "chatgpt"},
		{"Gemini", cimd("https://gemini.google.com/oauth/client", "Gemini"), "https://gemini.google.com/oauth/callback", "gemini"},
		{"Claude Code on loopback", dcr("Claude Code"), loopback, "claude-code"},
		{"a name in another case", dcr("claude code"), "http://localhost:1/cb", "claude-code"},
		{"Claude Code's document", cimd("https://claude.ai/oauth/claude-code-client-metadata", "Claude Code"), loopback, "claude-code"},
		{"Codex", dcr("Codex"), loopback, "codex"},
		{"OpenAI Codex", dcr("OpenAI Codex"), loopback, "codex"},
		{"Gemini CLI", dcr(" Gemini CLI "), loopback, "gemini-cli"},
		{"Antigravity", dcr("Antigravity"), loopback, "antigravity"},
		{"Cursor", dcr("Cursor"), loopback, "cursor"},
		{"Visual Studio Code", dcr("Visual Studio Code"), "http://[::1]:33418/", "vscode"},
		{"VS Code", dcr("VS Code"), loopback, "vscode"},
		// Not known.
		{"an unknown https host", cimd("https://app.example/client.json", "Example"), "https://app.example/cb", ""},
		{"a known name off loopback", dcr("Claude Code"), "https://app.example/cb", ""},
		{"a hosted name on another host", dcr("Claude"), "https://app.example/cb", ""},
		{"Claude's id with a redirect elsewhere", cimd("https://claude.ai/oauth/x", "Claude"), "https://app.example/cb", ""},
		{"a hosted assistant's name on loopback", dcr("Claude"), loopback, ""},
		{"a longer local name", dcr("Claude Code Helper"), loopback, ""},
		{"a subdomain", dcr("Claude"), "https://www.claude.ai/cb", ""},
		{"a host that ends in another", dcr("Claude"), "https://claude.ai.example/cb", ""},
		{"a known host over http", dcr("Claude"), "http://claude.ai/cb", ""},
		{"a punycode look-alike of a known host", dcr("Claude"), "https://xn--laude-0ye.ai/cb", ""},
		// A private-use scheme is an app on the device, as loopback: known by its scheme, else by its name.
		{"Cursor's scheme", dcr("Cursor"), "cursor://anysphere.cursor-mcp/oauth/callback", "cursor"},
		{"Cursor's scheme, another name", dcr("Some MCP client"), "cursor://anysphere.cursor-mcp/oauth/callback", "cursor"},
		{"VS Code's scheme", dcr("Visual Studio Code"), "vscode://vscode.github-authentication/did-authenticate", "vscode"},
		{"VS Code Insiders' scheme", cimd("https://vscode.dev/oauth/client-metadata.json", "VS Code Insiders"), "vscode-insiders://vscode.github-authentication/did-authenticate", "vscode"},
		// On an app's scheme only the scheme marks: a name there could open a browser at the attacker's site.
		{"a known name on an app's scheme", dcr("Claude Code"), "com.example.app:/oauth", ""},
		{"Cursor's name on another app's scheme", dcr("Cursor"), "com.evil.app:/cb", ""},
		{"Cursor's name on Edge's scheme", dcr("Cursor"), "microsoft-edge:https://evil.example/cb", ""},
		{"Cursor's name on Safari's scheme", dcr("Cursor"), "x-safari-https://evil.example/cb", ""},
		{"Cursor's name on Chrome's scheme", dcr("Cursor"), "googlechromes://evil.example/cb", ""},
		{"an unknown app's scheme", dcr("Example"), "com.example.app:/oauth", ""},
		{"a hosted assistant's name on an app's scheme", dcr("Claude"), "com.example.app:/oauth", ""},
	} {
		k, ok := KnownOf(tc.client, tc.redirect)
		if ok != (tc.want != "") || k.Key != tc.want {
			t.Errorf("%s: KnownOf = %+v, %v; want %q", tc.name, k, ok, tc.want)
		}
		if ok && k.Name == "" {
			t.Errorf("%s: known %q has no name", tc.name, k.Key)
		}
	}
}

func TestClaimsKnownName(t *testing.T) {
	for _, name := range []string{
		"Claude", "claude", "CLAUDE", " Claude ", "ChatGPT", "chatgpt", "Gemini", "Claude Code", "claude  code",
		"Codex", "OpenAI Codex", "Gemini CLI", "Antigravity", "Cursor", "VS Code", "Visual Studio Code",
		"\uff23\uff4c\uff41\uff55\uff44\uff45", // fullwidth "Claude"
		"Claude\u00a0Code",                     // a no-break space
	} {
		if !ClaimsKnownName(name) {
			t.Errorf("ClaimsKnownName(%q) = false", name)
		}
	}
	for _, name := range []string{"", "Example", "Claude Helper", "My Claude", "Planner Bot", "Cursorial", "Unknown app"} {
		if ClaimsKnownName(name) {
			t.Errorf("ClaimsKnownName(%q) = true", name)
		}
	}
}

// A name that hides a known assistant's behind characters that render as nothing, marks over its letters or
// look-alike letters of another script still claims it (ledger M3).
func TestClaimsKnownNameSkeleton(t *testing.T) {
	for _, tc := range []struct{ what, name string }{
		{"variation selector", "Cla\ufe0fude"},
		{"supplementary variation selector", "Cla\U000e0100ude"},
		{"combining grapheme joiner", "Cla\u034fude"},
		{"Hangul filler", "Cla\u3164ude"},
		{"halfwidth Hangul filler", "Cla\uffa0ude"},
		{"Hangul choseong filler", "Cla\u115fude"},
		{"combining acute over a letter", "C\u0301laude"},
		{"precomposed acute", "C\u013aaude"},
		{"Cyrillic a", "Cl\u0430ude"},
		{"Cyrillic look-alikes", "\u0421l\u0430ud\u0435"},
		{"Cyrillic Codex", "C\u043ed\u0435x"},
		{"Greek omicron", "C\u03bfdex"},
		{"Greek capital omicron", "C\u039fdex"},
		{"Armenian o", "C\u0585dex"},
		{"Cherokee C", "\u13dflaude"},
		{"Latin small capital", "Claud\u1d07"},
		{"digit one for l", "C1aude"},
		{"capital i for l", "CIaude"},
		{"zero for o", "C0dex"},
		{"I for i in OpenAI", "OpenAl Codex"},
		{"Cyrillic Gemini CLI", "G\u0435m\u0456n\u0456 CLI"},
		{"Cyrillic Cursor", "Curs\u043er"},
		{"marks and fullwidth", "\uff23\u0301laude"},
		{"Greek capital epsilon", "CLAUD\u0395"},
		{"Greek capitals omicron, epsilon", "C\u039fD\u0395X"},
		{"Greek capital eta", "C\u0397ATGPT"},
		{"Greek capital nu", "GEMI\u039dI"},
		{"Greek capital mu", "GE\u039cINI"},
		{"Cherokee capital ta", "CHA\u13a2GPT"},
		{"braille blank", "Claude\u2800"},
		{"braille blank as the space", "Claude\u2800Code"},
		{"Lisu capitals", "\ua4da\ua4e1\ua4ee\ua4f4\ua4d3\ua4f0"},
		{"rn for m", "Gernini"},
		{"Cyrillic ghe for r", "Curso\u0433"},
		{"a hosted assistant's host", "claude.ai"},
		{"a host in capitals", "ChatGPT.com"},
		{"a look-alike host", "gemini.google.c\u043em"},
		{"emoji presentation selector", "Claude\ufe0f"},
		{"text presentation selector", "Claude\ufe0e"},
	} {
		if !ClaimsKnownName(tc.name) {
			t.Errorf("%s: ClaimsKnownName(%q) = false", tc.what, tc.name)
		}
	}
	for _, name := range []string{
		"\u0410\u0441\u0441\u0438\u0441\u0442\u0435\u043d\u0442", // "Ассистент"
		"\u65e5\u7a0b\u52a9\u624b",                               // "日程助手"
		"Clawd", "Claudia", "Codec", "\u0391\u03b8\u03ae\u03bd\u03b1", "Gemin", "Cursors",
	} {
		if ClaimsKnownName(name) {
			t.Errorf("ClaimsKnownName(%q) = true", name)
		}
	}
}

// checkName refuses every default-ignorable code point, not only the format characters.
func TestCheckNameRefusesDefaultIgnorables(t *testing.T) {
	for _, r := range []rune{
		0xfe00, 0xfe01, 0xe0100, 0xe01ef, 0x034f, 0x115f, 0x1160, 0x3164, 0xffa0, 0x180b, 0x180f, 0x2064, 0x206f,
		0xe0001, 0x200b, 0x202e, 0x00ad, 0x061c, 0x2800,
	} {
		name := "Cla" + string(r) + "ude"
		if _, err := checkName(name); !errors.Is(err, ErrInvalidMetadata) {
			t.Errorf("checkName(%q) = %v, want ErrInvalidMetadata", name, err)
		}
	}
	for _, name := range []string{"\ufe0f", "\ufe0e", " \ufe0f ", "\ufe0f \ufe0e"} {
		if _, err := checkName(name); !errors.Is(err, ErrInvalidMetadata) {
			t.Errorf("checkName(%q) = %v, want ErrInvalidMetadata (a blank name)", name, err)
		}
	}
	for _, name := range []string{"Claude", "Caf\u00e9", "\u65e5\u7a0b\u52a9\u624b", "\u0410\u0441\u0441\u0438\u0441\u0442\u0435\u043d\u0442", "Claude\u00a0Code", "\u2764\ufe0f App", "\u2764\ufe0e App"} {
		if _, err := checkName(name); err != nil {
			t.Errorf("checkName(%q) = %v", name, err)
		}
	}
}

// An unnamed registration is labelled with a host only when every redirect is https on that one host.
func TestUnnamed(t *testing.T) {
	for _, tc := range []struct {
		redirects []string
		want      string
	}{
		{[]string{"https://App.Example/cb"}, "app.example"},
		{[]string{"https://app.example/a", "https://APP.example/b"}, "app.example"},
		{[]string{"https://claude.ai/cb", "https://evil.example/cb"}, unknownApp},
		{[]string{"https://evil.example/cb", "https://claude.ai/cb"}, unknownApp},
		{[]string{"https://app.example/cb", "http://127.0.0.1/cb"}, unknownApp},
		{[]string{"https://app.example/cb", "com.example.app:/oauth"}, unknownApp},
		{[]string{"https://app.example/cb", "https://app.example:8443/cb"}, unknownApp},
		{[]string{"http://127.0.0.1/cb"}, unknownApp},
		{[]string{"cursor://x/cb"}, unknownApp},
		{nil, unknownApp},
	} {
		if got := unnamed(tc.redirects); got != tc.want {
			t.Errorf("unnamed(%v) = %q, want %q", tc.redirects, got, tc.want)
		}
	}
}
