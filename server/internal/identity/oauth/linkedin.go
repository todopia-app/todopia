package oauth

// NewLinkedIn returns the LinkedIn OIDC provider (scopes openid email
// profile). PKCE is off: LinkedIn does not document it for web apps, and state
// plus nonce protect the flow; turning it on means changing the `false` pkce
// argument below to `true`. LinkedIn does not document prompt=select_account,
// so AuthURL's selectAccount is ignored (the second `false`).
// A nil ep selects the production endpoints.
func NewLinkedIn(id, secret, redirect string, ep *Endpoints) Provider {
	e := Endpoints{
		Issuer:   "https://www.linkedin.com/oauth",
		AuthURL:  "https://www.linkedin.com/oauth/v2/authorization",
		TokenURL: "https://www.linkedin.com/oauth/v2/accessToken",
		JWKSURL:  "https://www.linkedin.com/oauth/openid/jwks",
	}
	if ep != nil {
		e = *ep
	}
	return newOIDC("linkedin", id, secret, redirect, []string{"openid", "email", "profile"}, false, false, e)
}
