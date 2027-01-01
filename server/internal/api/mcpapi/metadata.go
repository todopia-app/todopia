package mcpapi

import (
	"encoding/json"
	"net/http"

	"todopia/server/internal/identity/grant"
)

// scopes are the scopes a grant may hold, in the order the documents list them.
var scopes = []string{string(grant.ScopeRead), string(grant.ScopeWrite)}

// name is the planner's name on this site.
func (a *api) name() string {
	if a.d.Name == "" {
		return "todopia"
	}
	return a.d.Name
}

// encodeMetadata encodes the two discovery documents once.
func (a *api) encodeMetadata() {
	// RFC 9728 §2: the resource, its one authorization server (this origin), bearer tokens in the header only.
	pr, err := json.Marshal(struct {
		Resource             string   `json:"resource"`
		AuthorizationServers []string `json:"authorization_servers"`
		ScopesSupported      []string `json:"scopes_supported"`
		BearerMethods        []string `json:"bearer_methods_supported"`
		ResourceName         string   `json:"resource_name"`
	}{a.resource, []string{a.d.Origin}, scopes, []string{"header"}, a.name()})
	if err != nil { // unreachable: plain strings
		panic(err)
	}
	// RFC 8414 §2: public clients only (no client authentication), PKCE S256 only, Client ID Metadata Documents and
	// dynamic registration, the issuer in the authorization response (RFC 9207).
	as, err := json.Marshal(struct {
		Issuer                  string   `json:"issuer"`
		AuthorizationEndpoint   string   `json:"authorization_endpoint"`
		TokenEndpoint           string   `json:"token_endpoint"`
		RegistrationEndpoint    string   `json:"registration_endpoint"`
		ScopesSupported         []string `json:"scopes_supported"`
		ResponseTypes           []string `json:"response_types_supported"`
		ResponseModes           []string `json:"response_modes_supported"`
		GrantTypes              []string `json:"grant_types_supported"`
		TokenAuthMethods        []string `json:"token_endpoint_auth_methods_supported"`
		ChallengeMethods        []string `json:"code_challenge_methods_supported"`
		ClientIDMetadata        bool     `json:"client_id_metadata_document_supported"`
		AuthorizationResponseIs bool     `json:"authorization_response_iss_parameter_supported"`
	}{
		Issuer:                  a.d.Origin,
		AuthorizationEndpoint:   a.d.Origin + "/oauth/authorize",
		TokenEndpoint:           a.d.Origin + "/oauth/token",
		RegistrationEndpoint:    a.d.Origin + "/oauth/register",
		ScopesSupported:         scopes,
		ResponseTypes:           []string{"code"},
		ResponseModes:           []string{"query"},
		GrantTypes:              grantTypes,
		TokenAuthMethods:        []string{authNone},
		ChallengeMethods:        []string{"S256"},
		ClientIDMetadata:        true,
		AuthorizationResponseIs: true,
	})
	if err != nil { // unreachable: plain strings
		panic(err)
	}
	a.protectedResource, a.authorizationServer = pr, as
}

// serveProtectedResource answers the protected resource metadata, at the root and at the resource's path (RFC 9728
// §3.1 inserts the well-known part before the path; clients try both).
func (a *api) serveProtectedResource(w http.ResponseWriter, _ *http.Request) {
	writeRaw(w, a.protectedResource)
}

// serveAuthorizationServer answers the authorization server metadata (RFC 8414 §3).
func (a *api) serveAuthorizationServer(w http.ResponseWriter, _ *http.Request) {
	writeRaw(w, a.authorizationServer)
}

func writeRaw(w http.ResponseWriter, body []byte) {
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(body)
}
