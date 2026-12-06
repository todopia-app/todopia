package layering

import "testing"

func TestRepoLayering(t *testing.T) {
	pkgs, err := Load("../../../..", []string{"integration"})
	if err != nil {
		t.Fatal(err)
	}
	for _, v := range Check("todopia/server", pkgs) {
		t.Errorf("%s -> %s: %s", v.From, v.To, v.Reason)
	}
}
