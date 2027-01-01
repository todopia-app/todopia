package tools

import (
	"bytes"
	"context"
	"encoding/json"
	"strings"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// The tools' words are written for todopia. On the second site (ADR 0111) the same planner has another name, so what the
// server itself says is renamed on its way out, in one place: the instructions, the tools' descriptions, refusals and the
// notes about a change. What the person wrote is theirs and stays: their own words come in other fields, and in “quotes”
// inside a refusal.

// Name is how a site calls the planner; the zero value is todopia's.
type Name struct {
	// Product is "Chill Planner", Host its address ("chillplanner.com").
	Product, Host string
}

func (n Name) words(s string) string {
	var b strings.Builder
	for s != "" {
		own, rest, quoted := strings.Cut(s, "“")
		own = strings.ReplaceAll(own, "todopia.app", n.Host)
		b.WriteString(strings.ReplaceAll(own, "todopia", n.Product))
		if !quoted {
			break
		}
		theirs, after, closed := strings.Cut(rest, "”")
		b.WriteString("“" + theirs)
		if closed {
			b.WriteString("”")
		}
		s = after
	}
	return b.String()
}

// texts renames every text in v, down to the last one.
func (n Name) texts(v any) any {
	switch x := v.(type) {
	case string:
		return n.words(x)
	case map[string]any:
		for k := range x {
			x[k] = n.texts(x[k])
		}
	case []any:
		for i := range x {
			x[i] = n.texts(x[i])
		}
	}
	return v
}

// ours renames what this server wrote in a tool's answer, the same fields in every tool: where a change is undone, why an
// item failed (the item itself is the person's), and what only the person can do.
func (n Name) ours(v any) any {
	out, ok := v.(map[string]any)
	if !ok {
		return v
	}
	for _, k := range []string{"undo", "only_by_the_person"} {
		if own, ok := out[k]; ok {
			out[k] = n.texts(own)
		}
	}
	failed, _ := out["failed"].([]any)
	for _, f := range failed {
		if f, ok := f.(map[string]any); ok {
			f["reason"] = n.texts(f["reason"])
		}
	}
	return v
}

// through is v, any value that encodes, with change made to it.
func through(v any, change func(any) any) (json.RawMessage, error) {
	raw, err := json.Marshal(v)
	if err != nil {
		return nil, err
	}
	var plain any
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber() // an amount stays as it was written
	if err := dec.Decode(&plain); err != nil {
		return nil, err
	}
	return json.Marshal(change(plain))
}

// middleware renames what every method answers.
func (n Name) middleware(next mcp.MethodHandler) mcp.MethodHandler {
	return func(ctx context.Context, method string, req mcp.Request) (mcp.Result, error) {
		res, err := next(ctx, method, req)
		if err != nil {
			return res, err
		}
		switch r := res.(type) {
		case *mcp.ListToolsResult:
			tools := make([]*mcp.Tool, len(r.Tools))
			for i, t := range r.Tools {
				c := *t // the server's own tool stays as it is: it is shared by every session
				c.Description = n.words(t.Description)
				if c.InputSchema, err = through(t.InputSchema, n.texts); err != nil {
					return nil, err
				}
				if t.OutputSchema != nil {
					if c.OutputSchema, err = through(t.OutputSchema, n.texts); err != nil {
						return nil, err
					}
				}
				tools[i] = &c
			}
			c := *r
			c.Tools = tools
			return &c, nil
		case *mcp.CallToolResult:
			if r.IsError {
				for _, part := range r.Content {
					if t, ok := part.(*mcp.TextContent); ok {
						t.Text = n.words(t.Text)
					}
				}
				return r, nil
			}
			if r.StructuredContent == nil {
				return r, nil
			}
			own, err := through(r.StructuredContent, n.ours)
			if err != nil {
				return nil, err
			}
			r.StructuredContent = own
			// The SDK gives the same answer as text, for a client that reads only that.
			if len(r.Content) == 1 {
				if t, ok := r.Content[0].(*mcp.TextContent); ok {
					t.Text = string(own)
				}
			}
			return r, nil
		}
		return res, nil
	}
}
