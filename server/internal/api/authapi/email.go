package authapi

import (
	"net/http"

	"todopia/server/internal/identity/account"
	"todopia/server/internal/identity/attribution"
	"todopia/server/internal/identity/session"
)

// The email, password and account-management handlers of spec §2.1-2.5.

type credentials struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

type emailCode struct {
	Email string `json:"email"`
	Code  string `json:"code"`
	// Source is the optional "How did you hear about us?" answer, read by signup/verify only.
	Source string `json:"source,omitempty"`
}

// signUpCode is the body of POST /signup/verify: the code and the touch the sign-up arrived with
// (funnel analytics spec §5.1; optional).
type signUpCode struct {
	emailCode
	Attribution attribution.Touch `json:"attribution"`
}

// accepted answers 202 {} (a code email is on its way, or nothing was sent).
func accepted(w http.ResponseWriter) { writeJSON(w, http.StatusAccepted, struct{}{}) }

// signedOut clears the session cookie and answers 204; a bearer session (a native client, which
// has no cookie or HTTP cache of ours to clear) gets the bare 204.
func (a *api) signedOut(w http.ResponseWriter, r *http.Request) {
	if cur, _ := session.Current(r.Context()); cur.Bearer {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	http.SetCookie(w, session.ClearCookie(a.d.Secure))
	// The browser drops its HTTP cache: immutable attachment previews must not outlive the session
	// on a shared computer (M5d A15).
	w.Header().Set("Clear-Site-Data", `"cache"`)
	w.WriteHeader(http.StatusNoContent)
}

func (a *api) signUp(w http.ResponseWriter, r *http.Request) {
	var b credentials
	if !decode(w, r, &b) {
		return
	}
	if err := a.d.Account.SignUp(r.Context(), b.Email, b.Password); err != nil {
		a.fail(w, r, err)
		return
	}
	accepted(w)
}

func (a *api) verifySignUp(w http.ResponseWriter, r *http.Request) {
	var b signUpCode
	if !decode(w, r, &b) {
		return
	}
	res, err := a.d.Account.VerifySignUp(r.Context(), b.Email, b.Code, b.Attribution.Clean(a.ownHost), account.WithSource(b.Source))
	if err != nil {
		a.fail(w, r, err)
		return
	}
	a.signedIn(w, r, res)
}

func (a *api) signIn(w http.ResponseWriter, r *http.Request) {
	var b credentials
	if !decode(w, r, &b) {
		return
	}
	res, err := a.d.Account.SignIn(r.Context(), b.Email, b.Password)
	if err != nil {
		a.fail(w, r, err)
		return
	}
	a.signedIn(w, r, res)
}

// requestCode mails a sign-in code (ADR 0111); 202 whether or not the address has an account.
func (a *api) requestCode(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Email string `json:"email"`
	}
	if !decode(w, r, &b) {
		return
	}
	if err := a.d.Account.RequestCode(r.Context(), b.Email); err != nil {
		a.fail(w, r, err)
		return
	}
	accepted(w)
}

// verifyCode signs in with the mailed code, making the account when the address has none.
func (a *api) verifyCode(w http.ResponseWriter, r *http.Request) {
	var b signUpCode
	if !decode(w, r, &b) {
		return
	}
	res, err := a.d.Account.VerifyCode(r.Context(), b.Email, b.Code, b.Attribution.Clean(a.ownHost), account.WithSource(b.Source))
	if err != nil {
		a.fail(w, r, err)
		return
	}
	a.signedIn(w, r, res)
}

func (a *api) requestReset(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Email string `json:"email"`
	}
	if !decode(w, r, &b) {
		return
	}
	if err := a.d.Account.RequestReset(r.Context(), b.Email); err != nil {
		a.fail(w, r, err)
		return
	}
	accepted(w)
}

func (a *api) confirmReset(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Email    string `json:"email"`
		Code     string `json:"code"`
		Password string `json:"password"`
	}
	if !decode(w, r, &b) {
		return
	}
	res, err := a.d.Account.ConfirmReset(r.Context(), b.Email, b.Code, b.Password)
	if err != nil {
		a.fail(w, r, err)
		return
	}
	a.signedIn(w, r, res)
}

func (a *api) signOut(w http.ResponseWriter, r *http.Request) {
	cur, _ := session.Current(r.Context())
	if err := a.d.Account.SignOut(r.Context(), cur); err != nil {
		a.fail(w, r, err)
		return
	}
	a.signedOut(w, r)
}

func (a *api) signOutAll(w http.ResponseWriter, r *http.Request) {
	cur, _ := session.Current(r.Context())
	if err := a.d.Account.SignOutAll(r.Context(), cur.UserID); err != nil {
		a.fail(w, r, err)
		return
	}
	a.signedOut(w, r)
}

func (a *api) changePassword(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Current  string `json:"current"`
		Password string `json:"password"`
	}
	if !decode(w, r, &b) {
		return
	}
	cur, _ := session.Current(r.Context())
	if err := a.d.Account.ChangePassword(r.Context(), cur, b.Current, b.Password); err != nil {
		a.fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// unlink removes an identity. It does not require the provider to be configured: an account
// may still hold an identity of a provider that was switched off.
func (a *api) unlink(w http.ResponseWriter, r *http.Request) {
	cur, _ := session.Current(r.Context())
	if err := a.d.Account.Unlink(r.Context(), cur.UserID, r.PathValue("provider")); err != nil {
		a.fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (a *api) requestDelete(w http.ResponseWriter, r *http.Request) {
	cur, _ := session.Current(r.Context())
	if err := a.d.Account.RequestDelete(r.Context(), cur.UserID); err != nil {
		a.fail(w, r, err)
		return
	}
	accepted(w)
}

func (a *api) confirmDelete(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Code string `json:"code"`
	}
	if !decode(w, r, &b) {
		return
	}
	cur, _ := session.Current(r.Context())
	if err := a.d.Account.ConfirmDelete(r.Context(), cur.UserID, b.Code); err != nil {
		a.fail(w, r, err)
		return
	}
	a.signedOut(w, r)
}
