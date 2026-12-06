package oauth

// NewGoogle returns the Google OIDC provider (scopes openid email, PKCE on,
// prompt=select_account supported).
// A nil ep selects the production endpoints.
func NewGoogle(id, secret, redirect string, ep *Endpoints) Provider {
	e := Endpoints{
		Issuer:   "https://accounts.google.com",
		AuthURL:  "https://accounts.google.com/o/oauth2/v2/auth",
		TokenURL: "https://oauth2.googleapis.com/token",
		JWKSURL:  "https://www.googleapis.com/oauth2/v3/certs",
	}
	if ep != nil {
		e = *ep
	}
	return newOIDC("google", id, secret, redirect, []string{"openid", "email"}, true, true, e)
}
