package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"net/mail"
	"os"
	"strings"
	"sync"
	"time"

	"forge/services/identity/events"
	"golang.org/x/crypto/bcrypt"
)

const sessionCookieName = "forge_session"
const sessionLifetime = 30 * 24 * time.Hour

type authHTTP struct {
	db            *sql.DB
	publisher     *events.Publisher
	mu            sync.Mutex
	loginAttempts map[string][]time.Time
}

type registrationRequest struct {
	Name     string `json:"name"`
	Email    string `json:"email"`
	Password string `json:"password"`
}

type loginRequest struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

type profileRequest struct {
	Name      string `json:"name"`
	Bio       string `json:"bio"`
	AvatarURL string `json:"avatar_url"`
}

type passwordRequest struct {
	CurrentPassword string `json:"current_password"`
	NewPassword     string `json:"new_password"`
}

func newAuthHTTP(db *sql.DB, publisher *events.Publisher) *authHTTP {
	return &authHTTP{db: db, publisher: publisher, loginAttempts: make(map[string][]time.Time)}
}

func (a *authHTTP) register(mux *http.ServeMux) {
	mux.HandleFunc("POST /auth/signup", a.signup)
	mux.HandleFunc("POST /auth/login", a.login)
	mux.HandleFunc("POST /auth/logout", a.logout)
	mux.HandleFunc("GET /auth/me", a.withMember(a.me))
	mux.HandleFunc("PATCH /auth/profile", a.withMember(a.updateProfile))
	mux.HandleFunc("PATCH /auth/password", a.withMember(a.updatePassword))
	mux.HandleFunc("GET /auth/member-id", a.withMember(a.memberID))
	mux.HandleFunc("GET /profiles/{memberID}", a.withMember(a.publicProfile))
	mux.HandleFunc("POST /auth/email-verification/request", a.withMember(a.requestEmailVerification))
	mux.HandleFunc("POST /auth/email-verification/confirm", a.confirmEmailVerification)
	mux.HandleFunc("POST /auth/password-reset/request", a.requestPasswordReset)
	mux.HandleFunc("POST /auth/password-reset/confirm", a.confirmPasswordReset)
}

func (a *authHTTP) signup(w http.ResponseWriter, r *http.Request) {
	var input registrationRequest
	if !decodeJSON(w, r, &input, 16*1024) {
		return
	}
	input.Name = strings.TrimSpace(input.Name)
	input.Email = strings.ToLower(strings.TrimSpace(input.Email))
	if len(input.Name) < 1 || len(input.Name) > 120 || !validEmail(input.Email) || len(input.Password) < 12 || len(input.Password) > 72 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Provide a name, valid email, and a password between 12 and 72 characters."})
		return
	}
	passwordHash, err := bcrypt.GenerateFromPassword([]byte(input.Password), bcrypt.DefaultCost)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "Could not create account."})
		return
	}
	memberID, err := newMemberID()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "Could not create account."})
		return
	}
	_, err = a.db.ExecContext(r.Context(),
		`INSERT INTO members (id, email, name, password_hash) VALUES ($1, $2, $3, $4)`,
		memberID, input.Email, input.Name, string(passwordHash))
	if err != nil {
		var state interface{ SQLState() string }
		if errors.As(err, &state) && state.SQLState() == "23505" {
			writeJSON(w, http.StatusConflict, map[string]string{"error": "An account with that email already exists."})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "Could not create account."})
		return
	}
	a.publishMember(r, memberID)
	writeJSON(w, http.StatusCreated, map[string]any{"member_id": memberID, "email": input.Email, "name": input.Name})
}

func (a *authHTTP) login(w http.ResponseWriter, r *http.Request) {
	ip := r.RemoteAddr
	if forwarded := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); forwarded != "" {
		ip = strings.TrimSpace(strings.Split(forwarded, ",")[0])
	}
	if !a.allowLogin(ip, time.Now()) {
		writeJSON(w, http.StatusTooManyRequests, map[string]string{"error": "Too many login attempts. Try again later."})
		return
	}
	var input loginRequest
	if !decodeJSON(w, r, &input, 16*1024) {
		return
	}
	input.Email = strings.ToLower(strings.TrimSpace(input.Email))
	var memberID, name, email, avatar, bio string
	var passwordHash sql.NullString
	err := a.db.QueryRowContext(r.Context(),
		`SELECT id, name, email, avatar_url, bio, password_hash FROM members WHERE email = $1 AND is_active = TRUE`, input.Email,
	).Scan(&memberID, &name, &email, &avatar, &bio, &passwordHash)
	if err != nil || !passwordHash.Valid || bcrypt.CompareHashAndPassword([]byte(passwordHash.String), []byte(input.Password)) != nil {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "Email or password is incorrect."})
		return
	}
	token, err := randomToken()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "Could not create session."})
		return
	}
	_, err = a.db.ExecContext(r.Context(),
		`INSERT INTO auth_sessions (token_hash, member_id, expires_at) VALUES ($1, $2, $3)`,
		tokenHash(token), memberID, time.Now().Add(sessionLifetime))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "Could not create session."})
		return
	}
	secure := strings.EqualFold(strings.TrimSpace(getenv("FORGE_COOKIE_SECURE")), "true")
	http.SetCookie(w, &http.Cookie{Name: sessionCookieName, Value: token, Path: "/", HttpOnly: true, Secure: secure, SameSite: http.SameSiteLaxMode, Expires: time.Now().Add(sessionLifetime), MaxAge: int(sessionLifetime.Seconds())})
	a.clearAttempts(ip)
	writeJSON(w, http.StatusOK, map[string]any{"member": map[string]string{"id": memberID, "name": name, "email": email, "avatar_url": avatar, "bio": bio}})
}

func (a *authHTTP) logout(w http.ResponseWriter, r *http.Request) {
	if token := sessionToken(r); token != "" {
		_, _ = a.db.ExecContext(r.Context(), `DELETE FROM auth_sessions WHERE token_hash = $1`, tokenHash(token))
	}
	http.SetCookie(w, &http.Cookie{Name: sessionCookieName, Value: "", Path: "/", HttpOnly: true, Secure: strings.EqualFold(getenv("FORGE_COOKIE_SECURE"), "true"), SameSite: http.SameSiteLaxMode, MaxAge: -1})
	w.WriteHeader(http.StatusNoContent)
}

func (a *authHTTP) me(w http.ResponseWriter, r *http.Request, memberID string) {
	var id, email, name, avatar, bio string
	err := a.db.QueryRowContext(r.Context(), `SELECT id, email, name, avatar_url, bio FROM members WHERE id = $1 AND is_active = TRUE`, memberID).Scan(&id, &email, &name, &avatar, &bio)
	if err != nil {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "Account is unavailable."})
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"id": id, "email": email, "name": name, "avatar_url": avatar, "bio": bio})
}

func (a *authHTTP) updateProfile(w http.ResponseWriter, r *http.Request, memberID string) {
	var input profileRequest
	if !decodeJSON(w, r, &input, 16*1024) {
		return
	}
	input.Name = strings.TrimSpace(input.Name)
	input.Bio = strings.TrimSpace(input.Bio)
	input.AvatarURL = strings.TrimSpace(input.AvatarURL)
	if input.Name == "" || len(input.Name) > 120 || len(input.Bio) > 1000 || len(input.AvatarURL) > 2048 || (input.AvatarURL != "" && !strings.HasPrefix(input.AvatarURL, "https://")) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid profile fields."})
		return
	}
	_, err := a.db.ExecContext(r.Context(), `UPDATE members SET name = $1, bio = $2, avatar_url = $3 WHERE id = $4`, input.Name, input.Bio, input.AvatarURL, memberID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "Could not update profile."})
		return
	}
	a.publishMember(r, memberID)
	writeJSON(w, http.StatusOK, map[string]string{"id": memberID, "name": input.Name, "bio": input.Bio, "avatar_url": input.AvatarURL})
}

func (a *authHTTP) updatePassword(w http.ResponseWriter, r *http.Request, memberID string) {
	var input passwordRequest
	if !decodeJSON(w, r, &input, 16*1024) {
		return
	}
	if len(input.NewPassword) < 12 || len(input.NewPassword) > 72 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "New password must be between 12 and 72 characters."})
		return
	}
	var currentPasswordHash sql.NullString
	err := a.db.QueryRowContext(r.Context(), `SELECT password_hash FROM members WHERE id = $1`, memberID).Scan(&currentPasswordHash)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "Could not update password."})
		return
	}
	if !currentPasswordHash.Valid || bcrypt.CompareHashAndPassword([]byte(currentPasswordHash.String), []byte(input.CurrentPassword)) != nil {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "Current password is incorrect."})
		return
	}
	newPasswordHash, err := bcrypt.GenerateFromPassword([]byte(input.NewPassword), bcrypt.DefaultCost)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "Could not update password."})
		return
	}
	_, err = a.db.ExecContext(r.Context(), `UPDATE members SET password_hash = $1 WHERE id = $2`, string(newPasswordHash), memberID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "Could not update password."})
		return
	}
	writeJSON(w, http.StatusNoContent, nil)
}

func (a *authHTTP) publicProfile(w http.ResponseWriter, r *http.Request, _ string) {
	memberID := r.PathValue("memberID")
	var id, name, avatar, bio string
	err := a.db.QueryRowContext(r.Context(), `SELECT id, name, avatar_url, bio FROM members WHERE id = $1 AND is_active = TRUE`, memberID).Scan(&id, &name, &avatar, &bio)
	if err == sql.ErrNoRows {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "Member not found."})
		return
	}
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "Could not load profile."})
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"id": id, "name": name, "avatar_url": avatar, "bio": bio})
}

func (a *authHTTP) memberID(w http.ResponseWriter, r *http.Request, memberID string) {
	var id string
	err := a.db.QueryRowContext(r.Context(), `SELECT id FROM members WHERE id = $1 AND is_active = TRUE`, memberID).Scan(&id)
	if err != nil {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "Account is unavailable."})
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"id": id})
}

func (a *authHTTP) publishMember(r *http.Request, memberID string) {
	if a.publisher == nil {
		return
	}
	var event events.MemberEvent
	err := a.db.QueryRowContext(r.Context(), `SELECT id,email,name,avatar_url,is_active FROM members WHERE id=$1`, memberID).Scan(&event.MemberID, &event.Email, &event.Name, &event.AvatarURL, &event.IsActive)
	if err != nil {
		log.Printf("Could not load member profile for event: %v", err)
		return
	}
	event.EventType = "MemberUpdated"
	if err := a.publisher.PublishMemberEvent(event); err != nil {
		log.Printf("Could not publish member update event: %v", err)
	}
}

func (a *authHTTP) withMember(next func(http.ResponseWriter, *http.Request, string)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		memberID, err := a.memberForToken(r.Context(), sessionToken(r))
		if err != nil {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "Authentication required."})
			return
		}
		next(w, r, memberID)
	}
}

func (a *authHTTP) memberForToken(ctx context.Context, token string) (string, error) {
	if token == "" {
		return "", sql.ErrNoRows
	}
	var memberID string
	err := a.db.QueryRowContext(ctx, `SELECT member_id FROM auth_sessions WHERE token_hash = $1 AND expires_at > NOW()`, tokenHash(token)).Scan(&memberID)
	return memberID, err
}

func (a *authHTTP) allowLogin(ip string, now time.Time) bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	cutoff := now.Add(-10 * time.Minute)
	attempts := a.loginAttempts[ip][:0]
	for _, attempt := range a.loginAttempts[ip] {
		if attempt.After(cutoff) {
			attempts = append(attempts, attempt)
		}
	}
	if len(attempts) >= 10 {
		a.loginAttempts[ip] = attempts
		return false
	}
	a.loginAttempts[ip] = append(attempts, now)
	return true
}

func (a *authHTTP) clearAttempts(ip string) { a.mu.Lock(); delete(a.loginAttempts, ip); a.mu.Unlock() }

func validEmail(value string) bool {
	address, err := mail.ParseAddress(value)
	return err == nil && address.Address == value && len(value) <= 255
}
func newMemberID() (string, error) {
	b := make([]byte, 8)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return "FRG-" + strings.ToUpper(hex.EncodeToString(b)), nil
}
func randomToken() (string, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}
func tokenHash(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}
func sessionToken(r *http.Request) string {
	if value := strings.TrimSpace(strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")); value != "" && value != r.Header.Get("Authorization") {
		return value
	}
	cookie, err := r.Cookie(sessionCookieName)
	if err == nil {
		return cookie.Value
	}
	return ""
}
func decodeJSON(w http.ResponseWriter, r *http.Request, target any, maxBytes int64) bool {
	r.Body = http.MaxBytesReader(w, r.Body, maxBytes)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(target); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid request body."})
		return false
	}
	return true
}
func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}
func getenv(key string) string { return strings.TrimSpace(os.Getenv(key)) }

func (a *authHTTP) createActionToken(ctx context.Context, memberID, action string) (string, error) {
	token, err := randomToken()
	if err != nil {
		return "", err
	}
	_, err = a.db.ExecContext(ctx, `INSERT INTO account_action_tokens(token_hash,member_id,action,expires_at) VALUES($1,$2,$3,$4)`, tokenHash(token), memberID, action, time.Now().Add(30*time.Minute))
	return token, err
}

func (a *authHTTP) deliverEmail(ctx context.Context, to, subject, actionURL string) error {
	providerURL := strings.TrimSpace(getenv("FORGE_EMAIL_WEBHOOK_URL"))
	if providerURL == "" {
		return errors.New("email provider is not configured")
	}
	payload, _ := json.Marshal(map[string]string{"to": to, "subject": subject, "action_url": actionURL, "text": "Use this one-time link before it expires in 30 minutes."})
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, providerURL, bytes.NewReader(payload))
	if err != nil {
		return err
	}
	request.Header.Set("Content-Type", "application/json")
	client := &http.Client{Timeout: 10 * time.Second}
	response, err := client.Do(request)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return errors.New("email provider rejected delivery")
	}
	return nil
}

func (a *authHTTP) requestEmailVerification(w http.ResponseWriter, r *http.Request, memberID string) {
	var email, name string
	if err := a.db.QueryRowContext(r.Context(), `SELECT email,name FROM members WHERE id=$1`, memberID).Scan(&email, &name); err != nil {
		writeJSON(w, 404, map[string]string{"error": "Member not found."})
		return
	}
	token, err := a.createActionToken(r.Context(), memberID, "EMAIL_VERIFY")
	if err != nil {
		writeJSON(w, 500, map[string]string{"error": "Could not create verification token."})
		return
	}
	base := strings.TrimRight(getenv("FORGE_PUBLIC_URL"), "/")
	if base == "" {
		base = "http://localhost:5173"
	}
	if err = a.deliverEmail(r.Context(), email, "Verify your Forge email", base+"/verify-email?token="+token); err != nil {
		writeJSON(w, 503, map[string]string{"error": "Email provider is not configured or unavailable."})
		return
	}
	writeJSON(w, 202, map[string]string{"status": "verification_email_sent"})
}

func (a *authHTTP) confirmEmailVerification(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Token string `json:"token"`
	}
	if !decodeJSON(w, r, &input, 4096) {
		return
	}
	if input.Token == "" {
		writeJSON(w, 400, map[string]string{"error": "Token is required."})
		return
	}
	tx, err := a.db.BeginTx(r.Context(), nil)
	if err != nil {
		writeJSON(w, 500, map[string]string{"error": "Could not verify email."})
		return
	}
	defer tx.Rollback()
	var memberID string
	err = tx.QueryRowContext(r.Context(), `SELECT member_id FROM account_action_tokens WHERE token_hash=$1 AND action='EMAIL_VERIFY' AND used_at IS NULL AND expires_at>NOW() FOR UPDATE`, tokenHash(input.Token)).Scan(&memberID)
	if err == sql.ErrNoRows {
		writeJSON(w, 400, map[string]string{"error": "Token is invalid or expired."})
		return
	}
	if err != nil {
		writeJSON(w, 500, map[string]string{"error": "Could not verify email."})
		return
	}
	if _, err = tx.ExecContext(r.Context(), `UPDATE members SET email_verified_at=NOW() WHERE id=$1`, memberID); err != nil {
		writeJSON(w, 500, map[string]string{"error": "Could not verify email."})
		return
	}
	if _, err = tx.ExecContext(r.Context(), `UPDATE account_action_tokens SET used_at=NOW() WHERE token_hash=$1`, tokenHash(input.Token)); err != nil {
		writeJSON(w, 500, map[string]string{"error": "Could not verify email."})
		return
	}
	if err = tx.Commit(); err != nil {
		writeJSON(w, 500, map[string]string{"error": "Could not verify email."})
		return
	}
	writeJSON(w, 200, map[string]string{"status": "email_verified"})
}

func (a *authHTTP) requestPasswordReset(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Email string `json:"email"`
	}
	if !decodeJSON(w, r, &input, 4096) {
		return
	}
	input.Email = strings.ToLower(strings.TrimSpace(input.Email))
	var memberID, email, name string
	err := a.db.QueryRowContext(r.Context(), `SELECT id,email,name FROM members WHERE email=$1 AND is_active=TRUE`, input.Email).Scan(&memberID, &email, &name)
	if err != sql.ErrNoRows && err == nil {
		token, tokenErr := a.createActionToken(r.Context(), memberID, "PASSWORD_RESET")
		if tokenErr == nil {
			base := strings.TrimRight(getenv("FORGE_PUBLIC_URL"), "/")
			if base == "" {
				base = "http://localhost:5173"
			}
			_ = a.deliverEmail(r.Context(), email, "Reset your Forge password", base+"/reset-password?token="+token)
		}
	}
	writeJSON(w, 202, map[string]string{"status": "If an account exists for that email, a password reset message has been requested."})
}

func (a *authHTTP) confirmPasswordReset(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Token       string `json:"token"`
		NewPassword string `json:"new_password"`
	}
	if !decodeJSON(w, r, &input, 4096) {
		return
	}

	input.Token = strings.TrimSpace(input.Token)
	if input.Token == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Reset token is required."})
		return
	}
	if len(input.NewPassword) < 12 || len(input.NewPassword) > 72 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "New password must be between 12 and 72 characters."})
		return
	}

	tx, err := a.db.BeginTx(r.Context(), nil)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "Could not reset password."})
		return
	}
	defer tx.Rollback()

	var memberID, action string
	var expiresAt time.Time
	var usedAt sql.NullTime
	err = tx.QueryRowContext(r.Context(), `
		SELECT member_id, action, expires_at, used_at
		FROM account_action_tokens
		WHERE token_hash=$1
		FOR UPDATE`, tokenHash(input.Token)).Scan(&memberID, &action, &expiresAt, &usedAt)
	if err == sql.ErrNoRows {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Reset token is invalid."})
		return
	}
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "Could not validate reset token."})
		return
	}
	if action != "PASSWORD_RESET" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Token is not a password-reset token."})
		return
	}
	if usedAt.Valid {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Reset token has already been used."})
		return
	}
	if !expiresAt.After(time.Now()) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Reset token has expired."})
		return
	}

	passwordHash, err := bcrypt.GenerateFromPassword([]byte(input.NewPassword), bcrypt.DefaultCost)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "Could not secure new password."})
		return
	}

	result, err := tx.ExecContext(r.Context(), `
		UPDATE members
		SET password_hash=$1
		WHERE id=$2 AND is_active=TRUE`, string(passwordHash), memberID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "Could not reset password."})
		return
	}
	updated, err := result.RowsAffected()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "Could not reset password."})
		return
	}
	if updated != 1 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Account is unavailable."})
		return
	}

	_, err = tx.ExecContext(r.Context(), `
		UPDATE account_action_tokens
		SET used_at=NOW()
		WHERE token_hash=$1 AND used_at IS NULL AND action='PASSWORD_RESET'`, tokenHash(input.Token))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "Could not consume reset token."})
		return
	}

	if err = tx.Commit(); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "Could not complete password reset."})
		return
	}

	writeJSON(w, http.StatusOK, map[string]string{"status": "password_reset"})
}
