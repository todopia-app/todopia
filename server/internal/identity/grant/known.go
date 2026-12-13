package grant

import (
	"net/url"
	"slices"
	"strings"
)

// Known is an assistant the consent page names with its own name and mark (spec §1.2). Key is one of claude,
// chatgpt, gemini, claude-code, codex, gemini-cli, antigravity, cursor, vscode.
type Known struct{ Key, Name string }

// hostedAssistants are known by the host of their https redirect: the host that receives the code, so a client
// cannot pass for one without sending the person's code to it.
var hostedAssistants = []struct {
	Known
	hosts []string
}{
	{Known{"claude", "Claude"}, []string{"claude.ai", "claude.com"}},
	{Known{"chatgpt", "ChatGPT"}, []string{"chatgpt.com"}},
	{Known{"gemini", "Gemini"}, []string{"gemini.google.com"}},
}

// localAssistants are apps on the device (a native redirect), known by their private-use scheme, else by their
// self-declared name (any case). Any app on the device can claim either, so it only picks a mark: the consent page
// still says "an app on this computer".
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
// native redirect (IsNative) by its scheme, else by c's name; otherwise by the redirect's https host. A client id's
// host alone never makes a client known: the redirect decides who receives the code.
func KnownOf(c Client, redirect string) (Known, bool) {
	u, err := url.Parse(redirect)
	if err != nil {
		return Known{}, false
	}
	if IsNative(redirect) {
		if k, ok := knownScheme(u.Scheme); ok {
			return k, true
		}
		name := strings.ToLower(strings.TrimSpace(c.Name))
		for _, a := range localAssistants {
			if slices.Contains(a.names, name) {
				return a.Known, true
			}
		}
		return Known{}, false
	}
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
