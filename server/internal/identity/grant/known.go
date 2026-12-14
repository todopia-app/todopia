package grant

import (
	"net/url"
	"slices"
	"strings"

	"golang.org/x/text/unicode/norm"
)

// Known is an assistant the consent page names with its own name and mark (spec §1.2). Key is one of claude,
// chatgpt, gemini, claude-code, codex, gemini-cli, antigravity, cursor, vscode.
type Known struct{ Key, Name string }

// hostedAssistants are known by the host of their https redirect: the host that receives the code, so a client
// cannot pass for one without sending the person's code to it. A redirect's host is ASCII (checkRedirectURI): a
// look-alike in another script arrives in its punycode form (xn--…) and never matches one of these.
var hostedAssistants = []struct {
	Known
	hosts []string
}{
	{Known{"claude", "Claude"}, []string{"claude.ai", "claude.com"}},
	{Known{"chatgpt", "ChatGPT"}, []string{"chatgpt.com"}},
	{Known{"gemini", "Gemini"}, []string{"gemini.google.com"}},
}

// localAssistants are apps on the device (a native redirect): on a private-use scheme known by that scheme only, on
// loopback by their self-declared name (any case). Any app on the device can claim either, so it only picks a mark:
// the consent page still says "an app on this computer". A name never marks a private-use scheme's redirect: such a
// scheme may open a browser at the client's own web address, the code going to a web site.
var localAssistants = []struct {
	Known
	names, schemes []string
}{
	{Known{"claude-code", "Claude Code"}, []string{"claude code"}, nil},
	{Known{"codex", "Codex"}, []string{"codex", "openai codex"}, nil},
	{Known{"gemini-cli", "Gemini CLI"}, []string{"gemini cli"}, nil},
	{Known{"antigravity", "Antigravity"}, []string{"antigravity"}, nil},
	{Known{"cursor", "Cursor"}, []string{"cursor"}, []string{"cursor"}},
	{Known{"vscode", "VS Code"}, []string{"visual studio code", "vs code"}, []string{"vscode", "vscode-insiders"}},
}

// KnownOf returns the known assistant c is when it redirects to redirect (a redirect MatchRedirect accepted): on a
// loopback redirect by c's name, on a private-use scheme by that scheme alone, otherwise by the redirect's https
// host. A client id's host alone never makes a client known: the redirect decides who receives the code.
func KnownOf(c Client, redirect string) (Known, bool) {
	u, err := url.Parse(redirect)
	if err != nil {
		return Known{}, false
	}
	if !IsNative(redirect) {
		return hostedKnown(u)
	}
	if !IsLoopback(redirect) {
		return knownScheme(u.Scheme)
	}
	name := strings.ToLower(strings.TrimSpace(c.Name))
	for _, a := range localAssistants {
		if slices.Contains(a.names, name) {
			return a.Known, true
		}
	}
	return Known{}, false
}

// hostedKnown returns the hosted assistant whose host u, an https redirect, is.
func hostedKnown(u *url.URL) (Known, bool) {
	if u.Scheme != "https" {
		return Known{}, false
	}
	host := strings.ToLower(u.Hostname())
	for _, a := range hostedAssistants {
		if slices.Contains(a.hosts, host) {
			return a.Known, true
		}
	}
	return Known{}, false
}

// knownScheme returns the local assistant whose private-use scheme is scheme.
func knownScheme(scheme string) (Known, bool) {
	for _, a := range localAssistants {
		if slices.Contains(a.schemes, scheme) {
			return a.Known, true
		}
	}
	return Known{}, false
}

// ClaimsKnownName reports whether a client's self-declared name is a known assistant's name or another name a local
// assistant goes by, compared trimmed, its spaces collapsed, NFKC-normalised and case-folded (so "CLAUDE", " claude "
// and a fullwidth "Ｃｌａｕｄｅ" all claim Claude's). The consent page names a client KnownOf does not know that claims
// one "an app calling itself “…”" (ruling R52): a fork may carry an assistant's name, but never passes for it.
func ClaimsKnownName(name string) bool {
	folded := strings.Join(strings.Fields(norm.NFKC.String(name)), " ")
	if folded == "" {
		return false
	}
	is := func(n string) bool { return strings.EqualFold(folded, n) }
	for _, a := range hostedAssistants {
		if is(a.Name) {
			return true
		}
	}
	for _, a := range localAssistants {
		if is(a.Name) || slices.ContainsFunc(a.names, is) {
			return true
		}
	}
	return false
}
