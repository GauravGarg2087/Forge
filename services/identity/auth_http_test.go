package main

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"strings"
	"testing"

	_ "github.com/jackc/pgx/v5/stdlib"
	"golang.org/x/crypto/bcrypt"
)

func identityTestServer(t *testing.T) (*sql.DB, *httptest.Server) {
	t.Helper()
	dsn := os.Getenv("FORGE_IDENTITY_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("FORGE_IDENTITY_TEST_DATABASE_URL is not configured")
	}
	db, err := sql.Open("pgx", dsn)
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Ping(); err != nil {
		db.Close()
		t.Fatal(err)
	}
	if _, err := db.Exec(identitySchema); err != nil {
		db.Close()
		t.Fatal(err)
	}
	auth := newAuthHTTP(db, nil)
	mux := http.NewServeMux()
	auth.register(mux)
	auth.registerWorkspaces(mux)
	server := httptest.NewServer(mux)
	t.Cleanup(func() {
		server.Close()
		if t.Failed() {
			return
		}
		db.Close()
	})
	return db, server
}

func postJSON(t *testing.T, client *http.Client, url string, body any) *http.Response {
	t.Helper()
	data, err := json.Marshal(body)
	if err != nil {
		t.Fatal(err)
	}
	request, err := http.NewRequest(http.MethodPost, url, bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	request.Header.Set("Content-Type", "application/json")
	response, err := client.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	return response
}

func TestSignupLoginLogoutAndProtectedProfile(t *testing.T) {
	db, server := identityTestServer(t)
	email := strings.ToLower(fmt.Sprintf("forge-%s@example.invalid", newTestSuffix(t)))
	name := "Forge Authentication Test"
	var createdID string
	defer func() {
		if createdID != "" {
			_, _ = db.Exec(`DELETE FROM members WHERE id=$1`, createdID)
		}
	}()

	signup := postJSON(t, http.DefaultClient, server.URL+"/auth/signup", registrationRequest{Name: name, Email: email, Password: "a-secure-test-password-2026"})
	if signup.StatusCode != http.StatusCreated {
		t.Fatalf("signup status = %d", signup.StatusCode)
	}
	var created struct {
		MemberID string `json:"member_id"`
		Email    string `json:"email"`
		Name     string `json:"name"`
	}
	if err := json.NewDecoder(signup.Body).Decode(&created); err != nil {
		t.Fatal(err)
	}
	signup.Body.Close()
	if !regexp.MustCompile(`^FRG-[A-F0-9]{16}$`).MatchString(created.MemberID) {
		t.Fatalf("unexpected immutable member ID %q", created.MemberID)
	}
	createdID = created.MemberID
	var encoded string
	if err := db.QueryRow(`SELECT password_hash FROM members WHERE id=$1`, created.MemberID).Scan(&encoded); err != nil {
		t.Fatal(err)
	}
	if encoded == "a-secure-test-password-2026" || bcrypt.CompareHashAndPassword([]byte(encoded), []byte("a-secure-test-password-2026")) != nil {
		t.Fatal("password was not stored as a valid bcrypt hash")
	}

	duplicate := postJSON(t, http.DefaultClient, server.URL+"/auth/signup", registrationRequest{Name: name, Email: email, Password: "another-secure-test-password"})
	if duplicate.StatusCode != http.StatusConflict {
		duplicate.Body.Close()
		t.Fatalf("duplicate email status = %d", duplicate.StatusCode)
	}
	duplicate.Body.Close()

	badLogin := postJSON(t, http.DefaultClient, server.URL+"/auth/login", loginRequest{Email: email, Password: "incorrect-password"})
	if badLogin.StatusCode != http.StatusUnauthorized {
		badLogin.Body.Close()
		t.Fatalf("bad login status = %d", badLogin.StatusCode)
	}
	badLogin.Body.Close()

	login := postJSON(t, http.DefaultClient, server.URL+"/auth/login", loginRequest{Email: email, Password: "a-secure-test-password-2026"})
	if login.StatusCode != http.StatusOK {
		login.Body.Close()
		t.Fatalf("login status = %d", login.StatusCode)
	}
	cookie := login.Cookies()[0]
	if cookie.Name != sessionCookieName || !cookie.HttpOnly || cookie.Value == "" {
		login.Body.Close()
		t.Fatal("login did not issue an HttpOnly session cookie")
	}
	login.Body.Close()

	unauthenticated, err := http.Get(server.URL + "/auth/me")
	if err != nil {
		t.Fatal(err)
	}
	if unauthenticated.StatusCode != http.StatusUnauthorized {
		unauthenticated.Body.Close()
		t.Fatalf("protected profile status = %d", unauthenticated.StatusCode)
	}
	unauthenticated.Body.Close()

	request, _ := http.NewRequest(http.MethodGet, server.URL+"/auth/me", nil)
	request.AddCookie(cookie)
	me, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	var profile map[string]string
	if err := json.NewDecoder(me.Body).Decode(&profile); err != nil {
		t.Fatal(err)
	}
	me.Body.Close()
	if me.StatusCode != http.StatusOK || profile["id"] != created.MemberID || profile["email"] != email {
		t.Fatalf("unexpected profile response: %#v status %d", profile, me.StatusCode)
	}

	publicRequest, _ := http.NewRequest(http.MethodGet, server.URL+"/profiles/"+created.MemberID, nil)
	publicRequest.AddCookie(cookie)
	publicResponse, err := http.DefaultClient.Do(publicRequest)
	if err != nil {
		t.Fatal(err)
	}
	var publicProfile map[string]string
	if err := json.NewDecoder(publicResponse.Body).Decode(&publicProfile); err != nil {
		t.Fatal(err)
	}
	publicResponse.Body.Close()
	if publicResponse.StatusCode != http.StatusOK || publicProfile["id"] != created.MemberID || publicProfile["email"] != "" {
		t.Fatalf("unexpected public profile: %#v", publicProfile)
	}

	passwordRequest, _ := http.NewRequest(http.MethodPatch, server.URL+"/auth/password", bytes.NewBufferString(`{"current_password":"a-secure-test-password-2026","new_password":"a-new-secure-password-2026"}`))
	passwordRequest.Header.Set("Content-Type", "application/json")
	passwordRequest.AddCookie(cookie)
	passwordResponse, err := http.DefaultClient.Do(passwordRequest)
	if err != nil {
		t.Fatal(err)
	}
	passwordResponse.Body.Close()
	if passwordResponse.StatusCode != http.StatusNoContent {
		t.Fatalf("password change status=%d", passwordResponse.StatusCode)
	}

	logoutRequest, _ := http.NewRequest(http.MethodPost, server.URL+"/auth/logout", bytes.NewReader([]byte("{}")))
	logoutRequest.AddCookie(cookie)
	logout, err := http.DefaultClient.Do(logoutRequest)
	if err != nil {
		t.Fatal(err)
	}
	logout.Body.Close()
	if logout.StatusCode != http.StatusNoContent {
		t.Fatalf("logout status = %d", logout.StatusCode)
	}
	afterLogout, _ := http.NewRequest(http.MethodGet, server.URL+"/auth/me", nil)
	afterLogout.AddCookie(cookie)
	revoked, err := http.DefaultClient.Do(afterLogout)
	if err != nil {
		t.Fatal(err)
	}
	defer revoked.Body.Close()
	if revoked.StatusCode != http.StatusUnauthorized {
		t.Fatalf("revoked session still valid: %d", revoked.StatusCode)
	}
}

func TestWorkspaceInvitationsRolesAndIsolation(t *testing.T) {
	db, server := identityTestServer(t)
	owner := signupAndLogin(t, db, server.URL, fmt.Sprintf("owner-%s@example.invalid", newTestSuffix(t)))
	invitee := signupAndLogin(t, db, server.URL, fmt.Sprintf("invitee-%s@example.invalid", newTestSuffix(t)))
	other := signupAndLogin(t, db, server.URL, fmt.Sprintf("other-%s@example.invalid", newTestSuffix(t)))
	defer func() {
		_, _ = db.Exec(`DELETE FROM members WHERE id = ANY($1::varchar[])`, []string{owner.id, invitee.id, other.id})
	}()

	workspaceResponse := owner.request(t, http.MethodPost, server.URL+"/workspaces", map[string]string{"name": "Private Test Workspace", "description": "isolated"})
	if workspaceResponse.StatusCode != http.StatusCreated {
		body := readBody(workspaceResponse)
		t.Fatalf("workspace create returned %d %s", workspaceResponse.StatusCode, body)
	}
	var workspace workspaceSummary
	if err := json.NewDecoder(workspaceResponse.Body).Decode(&workspace); err != nil {
		t.Fatal(err)
	}
	workspaceResponse.Body.Close()
	if workspace.ID == "" || workspace.Role != "ADMIN" {
		t.Fatalf("creator did not become workspace admin: %#v", workspace)
	}
	defer func() { _, _ = db.Exec(`DELETE FROM workspaces WHERE id=$1::uuid`, workspace.ID) }()

	inviteResponse := owner.request(t, http.MethodPost, server.URL+"/workspaces/"+workspace.ID+"/invitations", map[string]string{"member_id": invitee.id})
	if inviteResponse.StatusCode != http.StatusCreated {
		t.Fatalf("invite status = %d %s", inviteResponse.StatusCode, readBody(inviteResponse))
	}
	inviteResponse.Body.Close()
	duplicate := owner.request(t, http.MethodPost, server.URL+"/workspaces/"+workspace.ID+"/invitations", map[string]string{"member_id": invitee.id})
	if duplicate.StatusCode != http.StatusConflict {
		t.Fatalf("duplicate invitation status = %d", duplicate.StatusCode)
	}
	duplicate.Body.Close()

	invitations, err := invitee.get(server.URL + "/invitations")
	if err != nil {
		t.Fatal(err)
	}
	var pending struct {
		Invitations []struct {
			ID string `json:"id"`
		} `json:"invitations"`
	}
	if err = json.NewDecoder(invitations.Body).Decode(&pending); err != nil {
		t.Fatal(err)
	}
	invitations.Body.Close()
	if len(pending.Invitations) != 1 {
		t.Fatalf("pending invitations = %d", len(pending.Invitations))
	}
	accept := invitee.request(t, http.MethodPatch, server.URL+"/invitations/"+pending.Invitations[0].ID, map[string]string{"action": "accept"})
	if accept.StatusCode != http.StatusOK {
		t.Fatalf("accept status=%d", accept.StatusCode)
	}
	accept.Body.Close()

	members, err := owner.get(server.URL + "/workspaces/" + workspace.ID + "/members")
	if err != nil {
		t.Fatal(err)
	}
	var memberList struct {
		Members []struct {
			ID   string `json:"id"`
			Role string `json:"role"`
		} `json:"members"`
	}
	if err = json.NewDecoder(members.Body).Decode(&memberList); err != nil {
		t.Fatal(err)
	}
	members.Body.Close()
	if len(memberList.Members) != 2 {
		t.Fatalf("member count = %d", len(memberList.Members))
	}

	outsider, err := other.get(server.URL + "/workspaces/" + workspace.ID + "/members")
	if err != nil {
		t.Fatal(err)
	}
	if outsider.StatusCode != http.StatusForbidden {
		outsider.Body.Close()
		t.Fatalf("outsider status = %d", outsider.StatusCode)
	}
	outsider.Body.Close()

	lastAdminLeave := owner.request(t, http.MethodPost, server.URL+"/workspaces/"+workspace.ID+"/leave", map[string]string{})
	if lastAdminLeave.StatusCode != http.StatusConflict {
		lastAdminLeave.Body.Close()
		t.Fatalf("last admin leave status=%d", lastAdminLeave.StatusCode)
	}
	lastAdminLeave.Body.Close()
	promote := owner.request(t, http.MethodPut, server.URL+"/workspaces/"+workspace.ID+"/members/"+invitee.id, map[string]string{"role": "ADMIN"})
	if promote.StatusCode != http.StatusOK {
		t.Fatalf("promote status=%d %s", promote.StatusCode, readBody(promote))
	}
	promote.Body.Close()
	leave := owner.request(t, http.MethodPost, server.URL+"/workspaces/"+workspace.ID+"/leave", map[string]string{})
	if leave.StatusCode != http.StatusOK {
		t.Fatalf("leave status=%d %s", leave.StatusCode, readBody(leave))
	}
	leave.Body.Close()
	access, err := owner.get(server.URL + "/workspaces/" + workspace.ID + "/members")
	if err != nil {
		t.Fatal(err)
	}
	if access.StatusCode != http.StatusForbidden {
		access.Body.Close()
		t.Fatalf("left member retained workspace access: %d", access.StatusCode)
	}
	access.Body.Close()
}

type testIdentity struct {
	id     string
	cookie *http.Cookie
}

func signupAndLogin(t *testing.T, db *sql.DB, base, email string) testIdentity {
	t.Helper()
	signup := postJSON(t, http.DefaultClient, base+"/auth/signup", registrationRequest{Name: "Test Member", Email: email, Password: "secure-password-for-tests-2026"})
	if signup.StatusCode != http.StatusCreated {
		signup.Body.Close()
		t.Fatalf("signup status=%d", signup.StatusCode)
	}
	var result struct {
		MemberID string `json:"member_id"`
	}
	_ = json.NewDecoder(signup.Body).Decode(&result)
	signup.Body.Close()
	login := postJSON(t, http.DefaultClient, base+"/auth/login", loginRequest{Email: email, Password: "secure-password-for-tests-2026"})
	if login.StatusCode != http.StatusOK {
		login.Body.Close()
		t.Fatalf("login status=%d", login.StatusCode)
	}
	cookie := login.Cookies()[0]
	login.Body.Close()
	return testIdentity{id: result.MemberID, cookie: cookie}
}
func (u testIdentity) request(t *testing.T, method, url string, body any) *http.Response {
	t.Helper()
	data, _ := json.Marshal(body)
	request, err := http.NewRequest(method, url, bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	request.Header.Set("Content-Type", "application/json")
	request.AddCookie(u.cookie)
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	return response
}
func (u testIdentity) get(url string) (*http.Response, error) {
	request, err := http.NewRequest(http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	request.AddCookie(u.cookie)
	return http.DefaultClient.Do(request)
}
func readBody(response *http.Response) string {
	defer response.Body.Close()
	var b bytes.Buffer
	_, _ = b.ReadFrom(response.Body)
	return b.String()
}
func newTestSuffix(t *testing.T) string {
	t.Helper()
	suffix, err := newMemberID()
	if err != nil {
		t.Fatal(err)
	}
	return suffix
}
