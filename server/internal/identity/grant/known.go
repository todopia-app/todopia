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

// localAssistants are known by their self-declared name (any case) on a loopback redirect. Any app on the computer
// can claim such a name, so it only picks a mark: the consent page still says "an app on this computer".
var localAssistants = []struct {
	Known
	names []string
}{
	{Known{"claude-code", "Claude Code"}, []string{"claude code"}},
	{Known{"codex", "Codex"}, []string{"codex", "openai codex"}},
	{Known{"gemini-cli", "Gemini CLI"}, []string{"gemini cli"}},
	{Known{"antigravity", "Antigravity"}, []string{"antigravity"}},
	{Known{"cursor", "Cursor"}, []string{"cursor"}},
	{Known{"vscode", "VS Code"}, []string{"visual studio code", "vs code"}},
}

// KnownOf returns the known assistant c is when it redirects to redirect (a redirect MatchRedirect accepted): on a
// loopback redirect by c's name, otherwise by the redirect's https host. A client id's host alone never makes a
// client known: the redirect decides who receives the code.
func KnownOf(c Client, redirect string) (Known, bool) {
	if IsLoopback(redirect) {
		name := strings.ToLower(strings.TrimSpace(c.Name))
		for _, a := range localAssistants {
			if slices.Contains(a.names, name) {
				return a.Known, true
			}
		}
		return Known{}, false
	}
	u, err := url.Parse(redirect)
	if err != nil || u.Scheme != "https" {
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
