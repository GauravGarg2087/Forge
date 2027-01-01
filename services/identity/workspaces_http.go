package main

import (
	"database/sql"
	"log"
	"net/http"
	"strings"

	"forge/services/identity/events"
)

type workspaceSummary struct {
	ID                         string `json:"id"`
	Name                       string `json:"name"`
	Description                string `json:"description"`
	Role                       string `json:"role"`
	AllowMemberProjectCreation bool   `json:"allow_member_project_creation"`
	AllowMemberTaskCreation    bool   `json:"allow_member_task_creation"`
}

type workspaceHTTP struct{ auth *authHTTP }

func (a *authHTTP) registerWorkspaces(mux *http.ServeMux) {
	w := &workspaceHTTP{auth: a}
	mux.HandleFunc("GET /workspaces", a.withMember(w.list))
	mux.HandleFunc("POST /workspaces", a.withMember(w.create))
	mux.HandleFunc("GET /workspaces/{workspaceID}/members", a.withMember(w.members))
	mux.HandleFunc("POST /workspaces/{workspaceID}/invitations", a.withMember(w.invite))
	mux.HandleFunc("DELETE /workspaces/{workspaceID}/invitations/{invitationID}", a.withMember(w.revokeInvitation))
	mux.HandleFunc("PUT /workspaces/{workspaceID}/members/{memberID}", a.withMember(w.setMemberRole))
	mux.HandleFunc("POST /workspaces/{workspaceID}/leave", a.withMember(w.leave))
	mux.HandleFunc("PATCH /workspaces/{workspaceID}", a.withMember(w.updateSettings))
	mux.HandleFunc("DELETE /workspaces/{workspaceID}/members/{memberID}", a.withMember(w.removeMember))
	mux.HandleFunc("GET /invitations", a.withMember(w.invitations))
	mux.HandleFunc("PATCH /invitations/{invitationID}", a.withMember(w.respondInvitation))
	mux.HandleFunc("DELETE /workspaces/{workspaceID}", a.withMember(w.deleteWorkspace))
	mux.HandleFunc("POST /workspaces/{workspaceID}/transfer-owner", a.withMember(w.transferOwner))
}

func (w *workspaceHTTP) list(out http.ResponseWriter, r *http.Request, memberID string) {
	rows, err := w.auth.db.QueryContext(r.Context(), `SELECT w.id::text, w.name, w.description, wm.role, w.allow_member_project_creation, w.allow_member_task_creation FROM workspace_members wm JOIN workspaces w ON w.id = wm.workspace_id WHERE wm.member_id = $1 ORDER BY w.name`, memberID)
	if err != nil {
		writeJSON(out, 500, map[string]string{"error": "Could not list workspaces."})
		return
	}
	defer rows.Close()
	items := make([]workspaceSummary, 0)
	for rows.Next() {
		var item workspaceSummary
		if rows.Scan(&item.ID, &item.Name, &item.Description, &item.Role, &item.AllowMemberProjectCreation, &item.AllowMemberTaskCreation) != nil {
			writeJSON(out, 500, map[string]string{"error": "Could not list workspaces."})
			return
		}
		items = append(items, item)
	}
	if rows.Err() != nil {
		writeJSON(out, 500, map[string]string{"error": "Could not list workspaces."})
		return
	}
	writeJSON(out, 200, map[string]any{"workspaces": items})
}

func (w *workspaceHTTP) create(out http.ResponseWriter, r *http.Request, memberID string) {
	var input struct {
		Name        string `json:"name"`
		Description string `json:"description"`
	}
	if !decodeJSON(out, r, &input, 16*1024) {
		return
	}
	input.Name = strings.TrimSpace(input.Name)
	input.Description = strings.TrimSpace(input.Description)
	if input.Name == "" || len(input.Name) > 120 || len(input.Description) > 2000 {
		writeJSON(out, 400, map[string]string{"error": "Invalid workspace details."})
		return
	}
	tx, err := w.auth.db.BeginTx(r.Context(), nil)
	if err != nil {
		writeJSON(out, 500, map[string]string{"error": "Could not create workspace."})
		return
	}
	defer tx.Rollback()
	var id string
	if err = tx.QueryRowContext(r.Context(), `INSERT INTO workspaces(name,description) VALUES($1,$2) RETURNING id::text`, input.Name, input.Description).Scan(&id); err != nil {
		writeJSON(out, 500, map[string]string{"error": "Could not create workspace."})
		return
	}
	if _, err = tx.ExecContext(r.Context(), `INSERT INTO workspace_members(workspace_id,member_id,role) VALUES($1,$2,'ADMIN')`, id, memberID); err != nil {
		writeJSON(out, 500, map[string]string{"error": "Could not create workspace."})
		return
	}
	if err = tx.Commit(); err != nil {
		writeJSON(out, 500, map[string]string{"error": "Could not create workspace."})
		return
	}
	writeJSON(out, 201, workspaceSummary{ID: id, Name: input.Name, Description: input.Description, Role: "ADMIN", AllowMemberTaskCreation: true})
}

func (w *workspaceHTTP) members(out http.ResponseWriter, r *http.Request, memberID string) {
	workspaceID := r.PathValue("workspaceID")
	if !w.requireRole(out, r, workspaceID, memberID, false) {
		return
	}
	rows, err := w.auth.db.QueryContext(r.Context(), `SELECT m.id,m.name,m.email,m.avatar_url,m.bio,wm.role FROM workspace_members wm JOIN members m ON m.id=wm.member_id WHERE wm.workspace_id=$1::uuid AND m.is_active=TRUE ORDER BY m.name LIMIT 1000`, workspaceID)
	if err != nil {
		writeJSON(out, 500, map[string]string{"error": "Could not list workspace members."})
		return
	}
	defer rows.Close()
	type profile struct {
		ID        string `json:"id"`
		Name      string `json:"name"`
		Email     string `json:"email"`
		AvatarURL string `json:"avatar_url"`
		Bio       string `json:"bio"`
		Role      string `json:"role"`
	}
	items := make([]profile, 0)
	for rows.Next() {
		var p profile
		if rows.Scan(&p.ID, &p.Name, &p.Email, &p.AvatarURL, &p.Bio, &p.Role) != nil {
			writeJSON(out, 500, map[string]string{"error": "Could not list workspace members."})
			return
		}
		items = append(items, p)
	}
	writeJSON(out, 200, map[string]any{"members": items})
}

func (w *workspaceHTTP) invite(out http.ResponseWriter, r *http.Request, memberID string) {
	workspaceID := r.PathValue("workspaceID")
	if !w.requireRole(out, r, workspaceID, memberID, true) {
		return
	}
	var input struct {
		MemberID string `json:"member_id"`
	}
	if !decodeJSON(out, r, &input, 4096) {
		return
	}
	input.MemberID = strings.TrimSpace(input.MemberID)
	if input.MemberID == "" || input.MemberID == memberID {
		writeJSON(out, 400, map[string]string{"error": "A different member ID is required."})
		return
	}
	var active bool
	err := w.auth.db.QueryRowContext(r.Context(), `SELECT is_active FROM members WHERE id=$1`, input.MemberID).Scan(&active)
	if err == sql.ErrNoRows || !active {
		writeJSON(out, 404, map[string]string{"error": "Member not found."})
		return
	}
	if err != nil {
		writeJSON(out, 500, map[string]string{"error": "Could not create invitation."})
		return
	}
	var exists bool
	err = w.auth.db.QueryRowContext(r.Context(), `SELECT EXISTS(SELECT 1 FROM workspace_members WHERE workspace_id=$1::uuid AND member_id=$2)`, workspaceID, input.MemberID).Scan(&exists)
	if err != nil {
		writeJSON(out, 500, map[string]string{"error": "Could not create invitation."})
		return
	}
	if exists {
		writeJSON(out, 409, map[string]string{"error": "Member already belongs to this workspace."})
		return
	}
	var id string
	err = w.auth.db.QueryRowContext(r.Context(), `INSERT INTO workspace_invitations(workspace_id,invited_member_id,invited_by_member_id) VALUES($1::uuid,$2,$3) ON CONFLICT (workspace_id,invited_member_id) WHERE status='PENDING' DO NOTHING RETURNING id::text`, workspaceID, input.MemberID, memberID).Scan(&id)
	if err == sql.ErrNoRows {
		writeJSON(out, 409, map[string]string{"error": "A pending invitation already exists."})
		return
	}
	if err != nil {
		writeJSON(out, 500, map[string]string{"error": "Could not create invitation."})
		return
	}
	writeJSON(out, 201, map[string]string{"id": id, "status": "PENDING"})
}

func (w *workspaceHTTP) invitations(out http.ResponseWriter, r *http.Request, memberID string) {
	rows, err := w.auth.db.QueryContext(r.Context(), `SELECT i.id::text,i.workspace_id::text,w.name,i.invited_by_member_id,i.created_at::text FROM workspace_invitations i JOIN workspaces w ON w.id=i.workspace_id WHERE i.invited_member_id=$1 AND i.status='PENDING' ORDER BY i.created_at`, memberID)
	if err != nil {
		writeJSON(out, 500, map[string]string{"error": "Could not list invitations."})
		return
	}
	defer rows.Close()
	type invite struct {
		ID            string `json:"id"`
		WorkspaceID   string `json:"workspace_id"`
		WorkspaceName string `json:"workspace_name"`
		InvitedBy     string `json:"invited_by_member_id"`
		CreatedAt     string `json:"created_at"`
	}
	items := make([]invite, 0)
	for rows.Next() {
		var i invite
		if rows.Scan(&i.ID, &i.WorkspaceID, &i.WorkspaceName, &i.InvitedBy, &i.CreatedAt) != nil {
			writeJSON(out, 500, map[string]string{"error": "Could not list invitations."})
			return
		}
		items = append(items, i)
	}
	writeJSON(out, 200, map[string]any{"invitations": items})
}

func (w *workspaceHTTP) respondInvitation(out http.ResponseWriter, r *http.Request, memberID string) {
	var input struct {
		Action string `json:"action"`
	}
	if !decodeJSON(out, r, &input, 4096) {
		return
	}
	if input.Action != "accept" && input.Action != "decline" {
		writeJSON(out, 400, map[string]string{"error": "Action must be accept or decline."})
		return
	}
	tx, err := w.auth.db.BeginTx(r.Context(), nil)
	if err != nil {
		writeJSON(out, 500, map[string]string{"error": "Could not update invitation."})
		return
	}
	defer tx.Rollback()
	var workspaceID string
	err = tx.QueryRowContext(r.Context(), `SELECT workspace_id::text FROM workspace_invitations WHERE id=$1::uuid AND invited_member_id=$2 AND status='PENDING' FOR UPDATE`, r.PathValue("invitationID"), memberID).Scan(&workspaceID)
	if err == sql.ErrNoRows {
		writeJSON(out, 404, map[string]string{"error": "Invitation not found."})
		return
	}
	if err != nil {
		writeJSON(out, 400, map[string]string{"error": "Invalid invitation."})
		return
	}
	status := "DECLINED"
	if input.Action == "accept" {
		status = "ACCEPTED"
		if _, err = tx.ExecContext(r.Context(), `INSERT INTO workspace_members(workspace_id,member_id,role) VALUES($1::uuid,$2,'MEMBER') ON CONFLICT DO NOTHING`, workspaceID, memberID); err != nil {
			writeJSON(out, 500, map[string]string{"error": "Could not accept invitation."})
			return
		}
	}
	_, err = tx.ExecContext(r.Context(), `UPDATE workspace_invitations SET status=$1,responded_at=NOW() WHERE id=$2::uuid`, status, r.PathValue("invitationID"))
	if err != nil || tx.Commit() != nil {
		writeJSON(out, 500, map[string]string{"error": "Could not update invitation."})
		return
	}
	writeJSON(out, 200, map[string]string{"status": status})
}

func (w *workspaceHTTP) revokeInvitation(out http.ResponseWriter, r *http.Request, memberID string) {
	workspaceID := r.PathValue("workspaceID")
	if !w.requireRole(out, r, workspaceID, memberID, true) {
		return
	}
	result, err := w.auth.db.ExecContext(r.Context(), `UPDATE workspace_invitations SET status='REVOKED',responded_at=NOW() WHERE id=$1::uuid AND workspace_id=$2::uuid AND status='PENDING'`, r.PathValue("invitationID"), workspaceID)
	if err != nil {
		writeJSON(out, 400, map[string]string{"error": "Could not revoke invitation."})
		return
	}
	n, _ := result.RowsAffected()
	if n == 0 {
		writeJSON(out, 404, map[string]string{"error": "Pending invitation not found."})
		return
	}
	w.writeEmpty(out, 204)
}

func (w *workspaceHTTP) setMemberRole(out http.ResponseWriter, r *http.Request, memberID string) {
	workspaceID := r.PathValue("workspaceID")
	if !w.requireRole(out, r, workspaceID, memberID, true) {
		return
	}
	target := r.PathValue("memberID")
	var input struct {
		Role string `json:"role"`
	}
	if !decodeJSON(out, r, &input, 4096) {
		return
	}
	if input.Role != "ADMIN" && input.Role != "MEMBER" {
		writeJSON(out, 400, map[string]string{"error": "Role must be ADMIN or MEMBER."})
		return
	}
	tx, err := w.auth.db.BeginTx(r.Context(), nil)
	if err != nil {
		writeJSON(out, 500, map[string]string{"error": "Could not update workspace role."})
		return
	}
	defer tx.Rollback()
	if _, err = tx.ExecContext(r.Context(), `SELECT id FROM workspaces WHERE id=$1::uuid FOR UPDATE`, workspaceID); err != nil {
		writeJSON(out, 400, map[string]string{"error": "Invalid workspace."})
		return
	}
	var currentRole string
	err = tx.QueryRowContext(r.Context(), `SELECT role FROM workspace_members WHERE workspace_id=$1::uuid AND member_id=$2 FOR UPDATE`, workspaceID, target).Scan(&currentRole)
	if err == sql.ErrNoRows {
		writeJSON(out, 404, map[string]string{"error": "Workspace member not found."})
		return
	}
	if err != nil {
		writeJSON(out, 500, map[string]string{"error": "Could not update workspace role."})
		return
	}
	if currentRole == "ADMIN" && input.Role != "ADMIN" {
		var adminCount int
		if err = tx.QueryRowContext(r.Context(), `SELECT COUNT(*) FROM workspace_members WHERE workspace_id=$1::uuid AND role='ADMIN'`, workspaceID).Scan(&adminCount); err != nil {
			writeJSON(out, 500, map[string]string{"error": "Could not verify workspace administrators."})
			return
		}
		if adminCount <= 1 {
			writeJSON(out, 409, map[string]string{"error": "A workspace must retain at least one administrator."})
			return
		}
	}
	if _, err = tx.ExecContext(r.Context(), `UPDATE workspace_members SET role=$1 WHERE workspace_id=$2::uuid AND member_id=$3`, input.Role, workspaceID, target); err != nil || tx.Commit() != nil {
		writeJSON(out, 500, map[string]string{"error": "Could not update workspace role."})
		return
	}
	writeJSON(out, 200, map[string]string{"member_id": target, "role": input.Role})
}

func (w *workspaceHTTP) leave(out http.ResponseWriter, r *http.Request, memberID string) {
	workspaceID := r.PathValue("workspaceID")
	tx, err := w.auth.db.BeginTx(r.Context(), nil)
	if err != nil {
		writeJSON(out, 500, map[string]string{"error": "Could not leave workspace."})
		return
	}
	defer tx.Rollback()
	if _, err = tx.ExecContext(r.Context(), `SELECT id FROM workspaces WHERE id=$1::uuid FOR UPDATE`, workspaceID); err != nil {
		writeJSON(out, 400, map[string]string{"error": "Invalid workspace."})
		return
	}
	var role string
	err = tx.QueryRowContext(r.Context(), `SELECT role FROM workspace_members WHERE workspace_id=$1::uuid AND member_id=$2 FOR UPDATE`, workspaceID, memberID).Scan(&role)
	if err == sql.ErrNoRows {
		writeJSON(out, 404, map[string]string{"error": "Workspace membership not found."})
		return
	}
	if err != nil {
		writeJSON(out, 400, map[string]string{"error": "Invalid workspace."})
		return
	}
	if role == "ADMIN" {
		var admins int
		_ = tx.QueryRowContext(r.Context(), `SELECT COUNT(*) FROM workspace_members WHERE workspace_id=$1::uuid AND role='ADMIN'`, workspaceID).Scan(&admins)
		if admins <= 1 {
			var input struct {
				TransferTo string `json:"transfer_to_member_id"`
			}
			if !decodeJSON(out, r, &input, 4096) {
				return
			}
			input.TransferTo = strings.TrimSpace(input.TransferTo)
			if input.TransferTo == "" || input.TransferTo == memberID {
				writeJSON(out, 409, map[string]string{"error": "Select another workspace member to promote before leaving."})
				return
			}
			result, promoteErr := tx.ExecContext(r.Context(), `UPDATE workspace_members SET role='ADMIN' WHERE workspace_id=$1::uuid AND member_id=$2`, workspaceID, input.TransferTo)
			if promoteErr != nil {
				writeJSON(out, 500, map[string]string{"error": "Could not transfer workspace administration."})
				return
			}
			n, _ := result.RowsAffected()
			if n == 0 {
				writeJSON(out, 404, map[string]string{"error": "Transfer target is not a workspace member."})
				return
			}
		}
	}
	_, err = tx.ExecContext(r.Context(), `DELETE FROM workspace_members WHERE workspace_id=$1::uuid AND member_id=$2`, workspaceID, memberID)
	if err != nil || tx.Commit() != nil {
		writeJSON(out, 500, map[string]string{"error": "Could not leave workspace."})
		return
	}
	w.publishRevocation(workspaceID, memberID)
	writeJSON(out, 200, map[string]string{"status": "left"})
}

func (w *workspaceHTTP) requireRole(out http.ResponseWriter, r *http.Request, workspaceID, memberID string, adminOnly bool) bool {
	var role string
	err := w.auth.db.QueryRowContext(r.Context(), `SELECT role FROM workspace_members WHERE workspace_id=$1::uuid AND member_id=$2`, workspaceID, memberID).Scan(&role)
	if err == sql.ErrNoRows {
		writeJSON(out, 403, map[string]string{"error": "Workspace membership required."})
		return false
	}
	if err != nil {
		writeJSON(out, 400, map[string]string{"error": "Invalid workspace."})
		return false
	}
	if adminOnly && role != "ADMIN" {
		writeJSON(out, 403, map[string]string{"error": "Workspace administrator permission required."})
		return false
	}
	return true
}
func (w *workspaceHTTP) writeEmpty(out http.ResponseWriter, status int) { out.WriteHeader(status) }

func (w *workspaceHTTP) updateSettings(out http.ResponseWriter, r *http.Request, memberID string) {
	workspaceID := r.PathValue("workspaceID")
	if !w.requireRole(out, r, workspaceID, memberID, true) {
		return
	}
	var input struct {
		Name                       *string `json:"name"`
		Description                *string `json:"description"`
		AllowMemberProjectCreation *bool   `json:"allow_member_project_creation"`
		AllowMemberTaskCreation    *bool   `json:"allow_member_task_creation"`
	}
	if !decodeJSON(out, r, &input, 16*1024) {
		return
	}
	if input.Name == nil && input.Description == nil && input.AllowMemberProjectCreation == nil && input.AllowMemberTaskCreation == nil {
		writeJSON(out, 400, map[string]string{"error": "At least one setting is required."})
		return
	}
	if input.Name != nil {
		*input.Name = strings.TrimSpace(*input.Name)
		if *input.Name == "" || len(*input.Name) > 120 {
			writeJSON(out, 400, map[string]string{"error": "Invalid workspace name."})
			return
		}
	}
	_, err := w.auth.db.ExecContext(r.Context(), `UPDATE workspaces SET name=COALESCE($1,name),description=COALESCE($2,description),allow_member_project_creation=COALESCE($3,allow_member_project_creation),allow_member_task_creation=COALESCE($4,allow_member_task_creation) WHERE id=$5::uuid`, input.Name, input.Description, input.AllowMemberProjectCreation, input.AllowMemberTaskCreation, workspaceID)
	if err != nil {
		writeJSON(out, 400, map[string]string{"error": "Could not update workspace settings."})
		return
	}
	writeJSON(out, 200, map[string]string{"status": "updated"})
}

func (w *workspaceHTTP) removeMember(out http.ResponseWriter, r *http.Request, memberID string) {
	workspaceID := r.PathValue("workspaceID")
	if !w.requireRole(out, r, workspaceID, memberID, true) {
		return
	}
	target := r.PathValue("memberID")
	if target == memberID {
		writeJSON(out, 400, map[string]string{"error": "Use leave workspace to remove your own membership."})
		return
	}
	tx, err := w.auth.db.BeginTx(r.Context(), nil)
	if err != nil {
		writeJSON(out, 500, map[string]string{"error": "Could not remove workspace member."})
		return
	}
	defer tx.Rollback()
	if _, err = tx.ExecContext(r.Context(), `SELECT id FROM workspaces WHERE id=$1::uuid FOR UPDATE`, workspaceID); err != nil {
		writeJSON(out, 400, map[string]string{"error": "Invalid workspace."})
		return
	}
	var role string
	err = tx.QueryRowContext(r.Context(), `SELECT role FROM workspace_members WHERE workspace_id=$1::uuid AND member_id=$2 FOR UPDATE`, workspaceID, target).Scan(&role)
	if err == sql.ErrNoRows {
		writeJSON(out, 404, map[string]string{"error": "Workspace member not found."})
		return
	}
	if err != nil {
		writeJSON(out, 500, map[string]string{"error": "Could not remove workspace member."})
		return
	}
	if role == "ADMIN" {
		var admins int
		_ = tx.QueryRowContext(r.Context(), `SELECT COUNT(*) FROM workspace_members WHERE workspace_id=$1::uuid AND role='ADMIN'`, workspaceID).Scan(&admins)
		if admins <= 1 {
			writeJSON(out, 409, map[string]string{"error": "Promote another administrator first."})
			return
		}
	}
	_, err = tx.ExecContext(r.Context(), `DELETE FROM workspace_members WHERE workspace_id=$1::uuid AND member_id=$2`, workspaceID, target)
	if err != nil || tx.Commit() != nil {
		writeJSON(out, 500, map[string]string{"error": "Could not remove workspace member."})
		return
	}
	w.publishRevocation(workspaceID, target)
	writeJSON(out, 200, map[string]string{"status": "removed"})
}

func (w *workspaceHTTP) publishRevocation(workspaceID, memberID string) {
	if w.auth.publisher == nil {
		return
	}
	if err := w.auth.publisher.PublishWorkspaceMembershipRevoked(events.WorkspaceMembershipEvent{EventType: "WorkspaceMembershipRevoked", WorkspaceID: workspaceID, MemberID: memberID}); err != nil {
		// Membership has already been revoked in the source of truth. Chat also
		// revalidates workspace access on every WebSocket operation.
		// A failed notification is therefore logged, never rolled back.
		log.Printf("Could not publish workspace membership revocation: %v", err)
	}
}

func (w *workspaceHTTP) deleteWorkspace(out http.ResponseWriter, r *http.Request, memberID string) {
	workspaceID := r.PathValue("workspaceID")
	if !w.requireRole(out, r, workspaceID, memberID, true) {
		return
	}
	var input struct {
		Confirm string `json:"confirm"`
	}
	if r.Body != nil && r.ContentLength != 0 {
		if !decodeJSON(out, r, &input, 4096) {
			return
		}
	}
	if input.Confirm != "DELETE_WORKSPACE" {
		writeJSON(out, 400, map[string]string{"error": "Send confirm=DELETE_WORKSPACE to delete this workspace."})
		return
	}
	tx, err := w.auth.db.BeginTx(r.Context(), nil)
	if err != nil {
		writeJSON(out, 500, map[string]string{"error": "Could not delete workspace."})
		return
	}
	defer tx.Rollback()
	if _, err = tx.ExecContext(r.Context(), `SELECT id FROM workspaces WHERE id=$1::uuid FOR UPDATE`, workspaceID); err != nil {
		writeJSON(out, 400, map[string]string{"error": "Invalid workspace."})
		return
	}
	if _, err = tx.ExecContext(r.Context(), `DELETE FROM workspaces WHERE id=$1::uuid`, workspaceID); err != nil {
		writeJSON(out, 500, map[string]string{"error": "Could not delete workspace."})
		return
	}
	if err = tx.Commit(); err != nil {
		writeJSON(out, 500, map[string]string{"error": "Could not delete workspace."})
		return
	}
	if w.auth.publisher != nil {
		_ = w.auth.publisher.PublishWorkspaceDeleted(events.WorkspaceDeletedEvent{EventType: "WorkspaceDeleted", WorkspaceID: workspaceID})
	}
	w.writeEmpty(out, 204)
}

func (w *workspaceHTTP) transferOwner(out http.ResponseWriter, r *http.Request, memberID string) {
	workspaceID := r.PathValue("workspaceID")
	if !w.requireRole(out, r, workspaceID, memberID, true) {
		return
	}
	var input struct {
		NewOwnerMemberID string `json:"new_owner_member_id"`
		Confirm           string `json:"confirm"`
	}
	if !decodeJSON(out, r, &input, 4096) {
		return
	}
	input.NewOwnerMemberID = strings.TrimSpace(input.NewOwnerMemberID)
	if input.Confirm != "TRANSFER_OWNER" || input.NewOwnerMemberID == "" || input.NewOwnerMemberID == memberID {
		writeJSON(out, 400, map[string]string{"error": "Confirmation and a different workspace member are required."})
		return
	}
	tx, err := w.auth.db.BeginTx(r.Context(), nil)
	if err != nil {
		writeJSON(out, 500, map[string]string{"error": "Could not transfer workspace ownership."})
		return
	}
	defer tx.Rollback()
	if _, err = tx.ExecContext(r.Context(), `SELECT id FROM workspaces WHERE id=$1::uuid FOR UPDATE`, workspaceID); err != nil {
		writeJSON(out, 400, map[string]string{"error": "Invalid workspace."})
		return
	}
	var targetExists bool
	if err = tx.QueryRowContext(r.Context(), `SELECT EXISTS(SELECT 1 FROM workspace_members WHERE workspace_id=$1::uuid AND member_id=$2)`, workspaceID, input.NewOwnerMemberID).Scan(&targetExists); err != nil || !targetExists {
		writeJSON(out, 404, map[string]string{"error": "Target member is not in this workspace."})
		return
	}
	if _, err = tx.ExecContext(r.Context(), `UPDATE workspace_members SET role='MEMBER' WHERE workspace_id=$1::uuid AND member_id=$2`, workspaceID, memberID); err != nil {
		writeJSON(out, 500, map[string]string{"error": "Could not transfer workspace ownership."})
		return
	}
	if _, err = tx.ExecContext(r.Context(), `UPDATE workspace_members SET role='ADMIN' WHERE workspace_id=$1::uuid AND member_id=$2`, workspaceID, input.NewOwnerMemberID); err != nil {
		writeJSON(out, 500, map[string]string{"error": "Could not transfer workspace ownership."})
		return
	}
	if err = tx.Commit(); err != nil {
		writeJSON(out, 500, map[string]string{"error": "Could not transfer workspace ownership."})
		return
	}
	writeJSON(out, 200, map[string]string{"status": "ownership_transferred", "new_owner_member_id": input.NewOwnerMemberID})
}
