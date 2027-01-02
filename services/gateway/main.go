package main

import (
	"context"
	"encoding/json"
	"log"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"strings"

	identityv1 "forge/contracts/proto/identity/v1"
	trackerv1 "forge/contracts/proto/tracker/v1"

	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
)

type Gateway struct {
	identityClient identityv1.IdentityServiceClient
	trackerClient  trackerv1.TrackerServiceClient
	identityHTTP   *url.URL
}

type CreateTaskRequest struct {
	ProjectID   string `json:"project_id"`
	Title       string `json:"title"`
	Description string `json:"description"`
	Priority    string `json:"priority"`
	AssigneeID  string `json:"assignee_id"`
	DueDate     string `json:"due_date"`
}
type CreateProjectRequest struct {
	Name        string `json:"name"`
	Key         string `json:"key"`
	Description string `json:"description"`
	GitHubRepo  string `json:"github_repo"`
	LeadID      string `json:"lead_id"`
}
type UpdateProjectRequest struct {
	Name        string `json:"name"`
	Key         string `json:"key"`
	Description string `json:"description"`
	GitHubRepo  string `json:"github_repo"`
	LeadID      string `json:"lead_id"`
}
type UpdateTaskRequest struct {
	Title       *string `json:"title"`
	Description *string `json:"description"`
	Status      *string `json:"status"`
	Priority    *string `json:"priority"`
	AssigneeID  *string `json:"assignee_id"`
	DueDate     *string `json:"due_date"`
}
type CreateCommentRequest struct {
	Content    string `json:"content"`
	Visibility string `json:"visibility"`
}

func main() {
	identityConn, err := grpc.NewClient(
		envOr("IDENTITY_GRPC_ADDR", "localhost:50051"),
		grpc.WithTransportCredentials(insecure.NewCredentials()),
	)
	if err != nil {
		log.Fatalf("Could not connect to Identity: %v", err)
	}
	defer identityConn.Close()

	trackerConn, err := grpc.NewClient(
		envOr("TRACKER_GRPC_ADDR", "localhost:50052"),
		grpc.WithTransportCredentials(insecure.NewCredentials()),
	)
	if err != nil {
		log.Fatalf("Could not connect to Tracker: %v", err)
	}
	defer trackerConn.Close()
	identityHTTP, err := url.Parse(envOr("FORGE_IDENTITY_HTTP_URL", "http://127.0.0.1:50053"))
	if err != nil {
		log.Fatalf("Invalid Identity HTTP URL: %v", err)
	}

	gateway := &Gateway{
		identityClient: identityv1.NewIdentityServiceClient(identityConn),
		trackerClient:  trackerv1.NewTrackerServiceClient(trackerConn),
		identityHTTP:   identityHTTP,
	}

	http.HandleFunc("/health", gateway.healthHandler)
	identityProxy := gateway.identityProxy()
	http.Handle("/auth/", identityProxy)
	http.Handle("/workspaces", identityProxy)
	http.Handle("/workspaces/", identityProxy)
	http.Handle("/invitations", identityProxy)
	http.Handle("/invitations/", identityProxy)
	http.Handle("/identity", gateway.authMiddleware(http.HandlerFunc(gateway.identityHandler)))
	http.Handle("/workspace-access", gateway.authMiddleware(http.HandlerFunc(gateway.workspaceAccessHandler)))
	http.Handle("/projects", gateway.authMiddleware(http.HandlerFunc(gateway.projectsHandler)))
	http.Handle("/tasks", gateway.authMiddleware(http.HandlerFunc(gateway.tasksHandler)))
	http.Handle(
		"/tasks/",
		gateway.authMiddleware(http.HandlerFunc(gateway.taskByIDHandler)),
	)
	http.Handle("/profiles", identityProxy)
	http.Handle("/profiles/", identityProxy)
	http.Handle("/internal/project-integration/", gateway.authMiddlewareInternal(http.HandlerFunc(gateway.internalProjectIntegrationHandler)))
	http.Handle("/internal/pull-request/", gateway.authMiddlewareInternal(http.HandlerFunc(gateway.internalPullRequestHandler)))
	http.Handle("/projects/", gateway.authMiddleware(http.HandlerFunc(gateway.projectByIDHandler)))
	log.Println("API Gateway is running on port 8080")
	log.Fatal(http.ListenAndServe(":8080", nil))
}

func envOr(key, fallback string) string {
	if value := strings.TrimSpace(os.Getenv(key)); value != "" {
		return value
	}
	return fallback
}

func (g *Gateway) identityProxy() http.Handler {
	proxy := httputil.NewSingleHostReverseProxy(g.identityHTTP)
	originalDirector := proxy.Director
	proxy.Director = func(request *http.Request) {
		remoteAddress := request.RemoteAddr
		originalDirector(request)
		request.Header.Del("X-Forwarded-For")
		clientIP, _, err := net.SplitHostPort(remoteAddress)
		if err != nil {
			clientIP = remoteAddress
		}
		request.Header.Set("X-Forwarded-For", clientIP)
	}
	proxy.ErrorHandler = func(w http.ResponseWriter, _ *http.Request, err error) {
		log.Printf("Identity API unavailable: %v", err)
		http.Error(w, "Identity service unavailable", http.StatusServiceUnavailable)
	}
	return proxy
}

func (g *Gateway) healthHandler(w http.ResponseWriter, r *http.Request) {
	w.WriteHeader(http.StatusOK)
	w.Write([]byte("Forge API Gateway is running"))
}

func (g *Gateway) identityHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		w.Header().Set("Allow", http.MethodGet)
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]string{"member_id": memberIDFromRequest(r)})
}

func (g *Gateway) workspaceAccessHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		w.Header().Set("Allow", http.MethodGet)
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	workspaceID := strings.TrimSpace(r.URL.Query().Get("workspace_id"))
	if workspaceID == "" {
		http.Error(w, "workspace_id is required", http.StatusBadRequest)
		return
	}
	access, err := g.identityClient.ValidateWorkspaceAccess(r.Context(), &identityv1.ValidateWorkspaceAccessRequest{MemberId: memberIDFromRequest(r), WorkspaceId: workspaceID})
	if err != nil {
		http.Error(w, "Workspace authorization unavailable", http.StatusServiceUnavailable)
		return
	}
	if !access.GetIsMember() {
		http.Error(w, "Workspace membership required", http.StatusForbidden)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{"workspace_id": workspaceID, "role": access.GetRole(), "can_create_projects": access.GetCanCreateProjects(), "can_create_tasks": access.GetCanCreateTasks()})
}

func memberIDFromRequest(r *http.Request) string {
	memberID, _ := r.Context().Value("member_id").(string)
	return memberID
}

func validPriority(value string) bool {
	return value == "" || value == "URGENT" || value == "HIGH" || value == "MEDIUM" || value == "LOW"
}

func validTaskStatus(value string) bool {
	switch value {
	case "BACKLOG", "TODO", "IN_PROGRESS", "IN_REVIEW", "BLOCKED", "DONE", "CANCELLED":
		return true
	default:
		return false
	}
}

func workspaceIDFromRequest(r *http.Request) string {
	return strings.TrimSpace(r.Header.Get("X-Workspace-ID"))
}

func canCreateProjects(r *http.Request) bool {
	role, _ := r.Context().Value("workspace_role").(string)
	allowed, _ := r.Context().Value("can_create_projects").(bool)
	return role == "ADMIN" || allowed
}

func canCreateTasks(r *http.Request) bool {
	role, _ := r.Context().Value("workspace_role").(string)
	allowed, _ := r.Context().Value("can_create_tasks").(bool)
	return role == "ADMIN" || allowed
}

func (g *Gateway) memberInWorkspace(ctx context.Context, workspaceID, memberID string) bool {
	if strings.TrimSpace(memberID) == "" {
		return true
	}
	access, err := g.identityClient.ValidateWorkspaceAccess(ctx, &identityv1.ValidateWorkspaceAccessRequest{MemberId: memberID, WorkspaceId: workspaceID})
	return err == nil && access.GetIsMember()
}

func (g *Gateway) authorizeTaskWorkspace(w http.ResponseWriter, r *http.Request, taskID string) bool {
	task, err := g.trackerClient.GetTask(r.Context(), &trackerv1.GetTaskRequest{TaskId: taskID})
	if err != nil {
		http.Error(w, "Task not found", http.StatusNotFound)
		return false
	}
	project, err := g.trackerClient.GetProject(r.Context(), &trackerv1.GetProjectRequest{ProjectId: task.GetTask().GetProjectId(), WorkspaceId: workspaceIDFromRequest(r)})
	if err != nil || project.GetProject().GetWorkspaceId() != workspaceIDFromRequest(r) {
		http.Error(w, "Task not found in this workspace", http.StatusNotFound)
		return false
	}
	return true
}

func projectJSON(project *trackerv1.Project) map[string]interface{} {
	return map[string]interface{}{
		"id":           project.GetId(),
		"name":         project.GetName(),
		"key":          project.GetKey(),
		"description":  project.GetDescription(),
		"lead_id":      project.GetLeadId(),
		"github_repo":  project.GetGithubRepo(),
		"status":       project.GetStatus(),
		"is_active":    project.GetIsActive(),
		"created_at":   project.GetCreatedAt(),
		"task_count":   project.GetTaskCount(),
		"workspace_id": project.GetWorkspaceId(),
	}
}

func taskJSON(task *trackerv1.Task) map[string]string {
	return map[string]string{
		"id":          task.GetId(),
		"project_id":  task.GetProjectId(),
		"task_key":    task.GetTaskKey(),
		"title":       task.GetTitle(),
		"description": task.GetDescription(),
		"status":      task.GetStatus(),
		"priority":    task.GetPriority(),
		"assignee_id": task.GetAssigneeId(),
		"due_date":    task.GetDueDate(),
	}
}

func (g *Gateway) projectsHandler(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		response, err := g.trackerClient.ListProjects(
			r.Context(),
			&trackerv1.ListProjectsRequest{WorkspaceId: workspaceIDFromRequest(r)},
		)
		if err != nil {
			http.Error(w, "Could not fetch projects: "+err.Error(), http.StatusInternalServerError)
			return
		}

		projects := make([]map[string]interface{}, 0, len(response.GetProjects()))
		for _, project := range response.GetProjects() {
			projects = append(projects, projectJSON(project))
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]interface{}{"projects": projects})
	case http.MethodPost:
		var request CreateProjectRequest
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
			http.Error(w, "Invalid JSON body", http.StatusBadRequest)
			return
		}
		if strings.TrimSpace(request.Name) == "" || strings.TrimSpace(request.Key) == "" {
			http.Error(w, "name and key are required", http.StatusBadRequest)
			return
		}
		if !canCreateProjects(r) {
			http.Error(w, "Project creation is disabled for workspace members", http.StatusForbidden)
			return
		}

		response, err := g.trackerClient.CreateProject(
			r.Context(),
			&trackerv1.CreateProjectRequest{
				Name:        request.Name,
				Key:         request.Key,
				Description: request.Description,
				GithubRepo:  request.GitHubRepo,
				LeadId:      request.LeadID,
				WorkspaceId: workspaceIDFromRequest(r),
			},
		)
		if err != nil {
			http.Error(w, "Could not create project: "+err.Error(), http.StatusBadRequest)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusCreated)
		_ = json.NewEncoder(w).Encode(projectJSON(response.GetProject()))
	default:
		w.Header().Set("Allow", "GET, POST")
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
	}
}

func (g *Gateway) projectByIDHandler(w http.ResponseWriter, r *http.Request) {
	trimmed := strings.Trim(strings.TrimPrefix(r.URL.Path, "/projects/"), "/")
	parts := strings.Split(trimmed, "/")
	if len(parts) == 2 && parts[1] == "integration" {
		g.projectIntegrationHandler(w, r, parts[0])
		return
	}
	if len(parts) == 2 && parts[1] == "memberships" {
		g.projectMembershipHandler(w, r, parts[0])
		return
	}
	if len(parts) != 1 || parts[0] == "" {
		http.Error(w, "Invalid project ID", http.StatusBadRequest)
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodPatch && r.Method != http.MethodDelete {
		w.Header().Set("Allow", "GET, PATCH, DELETE")
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	projectID := parts[0]
	workspaceID := workspaceIDFromRequest(r)
	if r.Method == http.MethodPatch || r.Method == http.MethodDelete {
		workspaceRole, _ := r.Context().Value("workspace_role").(string)
		if workspaceRole != "ADMIN" {
			http.Error(w, "Workspace administrator permission required", http.StatusForbidden)
			return
		}
	}
	if r.Method == http.MethodDelete {
		response, err := g.trackerClient.DeleteProject(r.Context(), &trackerv1.DeleteProjectRequest{ProjectId: projectID, WorkspaceId: workspaceID})
		if err != nil {
			http.Error(w, "Could not delete project: "+err.Error(), http.StatusNotFound)
			return
		}
		if !response.GetSuccess() {
			http.Error(w, "Could not delete project", http.StatusInternalServerError)
			return
		}
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if r.Method == http.MethodPatch {
		var input UpdateProjectRequest
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 32*1024)).Decode(&input); err != nil {
			http.Error(w, "Invalid JSON body", http.StatusBadRequest)
			return
		}
		if strings.TrimSpace(input.Name) == "" || strings.TrimSpace(input.Key) == "" {
			http.Error(w, "name and key are required", http.StatusBadRequest)
			return
		}
		response, err := g.trackerClient.UpdateProject(r.Context(), &trackerv1.UpdateProjectRequest{
			ProjectId: projectID, WorkspaceId: workspaceID, Name: input.Name, Key: input.Key,
			Description: input.Description, GithubRepo: input.GitHubRepo, LeadId: input.LeadID,
		})
		if err != nil {
			http.Error(w, "Could not update project: "+err.Error(), http.StatusBadRequest)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(projectJSON(response.GetProject()))
		return
	}
	response, err := g.trackerClient.GetProject(
		r.Context(),
		&trackerv1.GetProjectRequest{ProjectId: projectID, WorkspaceId: workspaceID},
	)
	if err != nil {
		http.Error(w, "Could not fetch project: "+err.Error(), http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(projectJSON(response.GetProject()))
}

func (g *Gateway) authMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		authHeader := r.Header.Get("Authorization")
		token := ""
		if strings.HasPrefix(authHeader, "Bearer ") {
			token = strings.TrimSpace(strings.TrimPrefix(authHeader, "Bearer "))
		}
		if token == "" {
			if cookie, err := r.Cookie("forge_session"); err == nil {
				token = strings.TrimSpace(cookie.Value)
			}
		}

		if token == "" {
			http.Error(w, "Missing token", http.StatusUnauthorized)
			return
		}

		response, err := g.identityClient.ValidateToken(
			r.Context(),
			&identityv1.ValidateTokenRequest{
				Token: token,
			},
		)

		if err != nil {
			log.Printf("Identity Service error: %v", err)
			http.Error(w, "Authentication service unavailable", http.StatusServiceUnavailable)
			return
		}

		if !response.GetValid() {
			http.Error(w, "Invalid token", http.StatusUnauthorized)
			return
		}

		ctx := context.WithValue(
			r.Context(),
			"member_id",
			response.GetMember().GetId(),
		)
		if requiresWorkspace(r.URL.Path) {
			workspaceID := workspaceIDFromRequest(r)
			if workspaceID == "" {
				http.Error(w, "X-Workspace-ID is required", http.StatusBadRequest)
				return
			}
			access, accessErr := g.identityClient.ValidateWorkspaceAccess(r.Context(), &identityv1.ValidateWorkspaceAccessRequest{MemberId: response.GetMember().GetId(), WorkspaceId: workspaceID})
			if accessErr != nil {
				http.Error(w, "Workspace authorization unavailable", http.StatusServiceUnavailable)
				return
			}
			if !access.GetIsMember() {
				http.Error(w, "Workspace membership required", http.StatusForbidden)
				return
			}
			ctx = context.WithValue(ctx, "workspace_id", workspaceID)
			ctx = context.WithValue(ctx, "workspace_role", access.GetRole())
			ctx = context.WithValue(ctx, "can_create_projects", access.GetCanCreateProjects())
			ctx = context.WithValue(ctx, "can_create_tasks", access.GetCanCreateTasks())
		}

		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

func requiresWorkspace(path string) bool {
	return path == "/projects" || strings.HasPrefix(path, "/projects/") || path == "/tasks" || strings.HasPrefix(path, "/tasks/")
}

func (g *Gateway) tasksHandler(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		g.listTasks(w, r)
	case http.MethodPost:
		g.createTask(w, r)
	default:
		w.Header().Set("Allow", "GET, POST")
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
	}
}

func (g *Gateway) listTasks(w http.ResponseWriter, r *http.Request) {
	response, err := g.trackerClient.ListTasks(
		r.Context(),
		&trackerv1.ListTasksRequest{
			ProjectId:   r.URL.Query().Get("project_id"),
			Status:      r.URL.Query().Get("status"),
			AssigneeId:  r.URL.Query().Get("assignee_id"),
			Query:       r.URL.Query().Get("query"),
			WorkspaceId: workspaceIDFromRequest(r),
		},
	)
	if err != nil {
		http.Error(w, "Could not fetch tasks: "+err.Error(), http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")

	tasks := make([]map[string]string, 0)

	for _, task := range response.GetTasks() {
		tasks = append(tasks, map[string]string{
			"id":          task.GetId(),
			"project_id":  task.GetProjectId(),
			"task_key":    task.GetTaskKey(),
			"title":       task.GetTitle(),
			"description": task.GetDescription(),
			"status":      task.GetStatus(),
			"priority":    task.GetPriority(),
			"assignee_id": task.GetAssigneeId(),
			"due_date":    task.GetDueDate(),
		})
	}

	json.NewEncoder(w).Encode(map[string]interface{}{
		"tasks": tasks,
	})
}

func (g *Gateway) createTask(w http.ResponseWriter, r *http.Request) {
	var request CreateTaskRequest

	if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
		http.Error(w, "Invalid JSON body", http.StatusBadRequest)
		return
	}

	if request.ProjectID == "" || request.Title == "" {
		http.Error(w, "project_id and title are required", http.StatusBadRequest)
		return
	}
	if len(strings.TrimSpace(request.Title)) > 200 || !validPriority(request.Priority) {
		http.Error(w, "Invalid task title or priority", http.StatusBadRequest)
		return
	}
	project, err := g.trackerClient.GetProject(r.Context(), &trackerv1.GetProjectRequest{ProjectId: request.ProjectID, WorkspaceId: workspaceIDFromRequest(r)})
	if err != nil || project.GetProject().GetWorkspaceId() != workspaceIDFromRequest(r) {
		http.Error(w, "Project not found in this workspace", http.StatusNotFound)
		return
	}
	projectAdmin := g.isProjectAdmin(r, request.ProjectID)
	workspaceRole, _ := r.Context().Value("workspace_role").(string)
	if workspaceRole != "ADMIN" && !projectAdmin && !canCreateTasks(r) {
		http.Error(w, "Task creation is disabled for workspace members", http.StatusForbidden)
		return
	}
	if !g.memberInWorkspace(r.Context(), workspaceIDFromRequest(r), request.AssigneeID) {
		http.Error(w, "Assignee must belong to this workspace", http.StatusBadRequest)
		return
	}

	response, err := g.trackerClient.CreateTask(
		r.Context(),
		&trackerv1.CreateTaskRequest{
			ProjectId:   request.ProjectID,
			Title:       request.Title,
			Description: request.Description,
			Priority:    request.Priority,
			AssigneeId:  request.AssigneeID,
			DueDate:     request.DueDate,
			MemberId:    memberIDFromRequest(r),
			WorkspaceId: workspaceIDFromRequest(r),
		},
	)
	if err != nil {
		http.Error(w, "Could not create task: "+err.Error(), http.StatusInternalServerError)
		return
	}

	task := response.GetTask()

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)

	json.NewEncoder(w).Encode(map[string]string{
		"id":          task.GetId(),
		"project_id":  task.GetProjectId(),
		"task_key":    task.GetTaskKey(),
		"title":       task.GetTitle(),
		"description": task.GetDescription(),
		"status":      task.GetStatus(),
		"priority":    task.GetPriority(),
		"assignee_id": task.GetAssigneeId(),
		"due_date":    task.GetDueDate(),
	})
}
func (g *Gateway) taskByIDHandler(w http.ResponseWriter, r *http.Request) {
	parts := strings.Split(strings.Trim(strings.TrimPrefix(r.URL.Path, "/tasks/"), "/"), "/")
	if len(parts) == 2 && parts[0] != "" {
		if parts[1] == "pull-requests" {
			g.taskPullRequestsHandler(w, r, parts[0])
			return
		}
		switch parts[1] {
		case "comments":
			g.taskCommentsHandler(w, r, parts[0])
		case "activity":
			g.taskActivityHandler(w, r, parts[0])
		case "handoff":
			g.taskHandoffHandler(w, r, parts[0])
		default:
			http.NotFound(w, r)
		}
		return
	}
	if len(parts) != 1 {
		http.Error(w, "Invalid task path", http.StatusBadRequest)
		return
	}
	if r.Method != http.MethodPatch && r.Method != http.MethodDelete && r.Method != http.MethodGet {
		w.Header().Set("Allow", "GET, PATCH, DELETE")
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	taskID := parts[0]

	if taskID == "" || strings.Contains(taskID, "/") {
		http.Error(w, "Invalid task ID", http.StatusBadRequest)
		return
	}
	if !g.authorizeTaskWorkspace(w, r, taskID) {
		return
	}
	if r.Method == http.MethodGet {
		response, err := g.trackerClient.GetTask(
			r.Context(),
			&trackerv1.GetTaskRequest{TaskId: taskID},
		)
		if err != nil {
			http.Error(w, "Could not fetch task: "+err.Error(), http.StatusNotFound)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(taskJSON(response.GetTask()))
		return
	}
	if r.Method == http.MethodDelete {
		role, _ := r.Context().Value("workspace_role").(string)
		taskResponse, taskLookupErr := g.trackerClient.GetTask(r.Context(), &trackerv1.GetTaskRequest{TaskId: taskID})
		if taskLookupErr != nil {
			http.Error(w, "Task not found", http.StatusNotFound)
			return
		}
		if role != "ADMIN" && !g.isProjectAdmin(r, taskResponse.GetTask().GetProjectId()) {
			http.Error(w, "Workspace or project administrator permission required to delete tasks", http.StatusForbidden)
			return
		}
		response, err := g.trackerClient.DeleteTask(
			r.Context(),
			&trackerv1.DeleteTaskRequest{
				TaskId: taskID,
			},
		)

		if err != nil {
			http.Error(w, "Could not delete task: "+err.Error(), http.StatusInternalServerError)
			return
		}

		if !response.GetSuccess() {
			http.Error(w, "Could not delete task", http.StatusInternalServerError)
			return
		}

		w.WriteHeader(http.StatusNoContent)
		return
	}

	var request UpdateTaskRequest

	if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
		http.Error(w, "Invalid JSON body", http.StatusBadRequest)
		return
	}

	if request.Title == nil &&
		request.Description == nil &&
		request.Status == nil &&
		request.Priority == nil &&
		request.AssigneeID == nil &&
		request.DueDate == nil {
		http.Error(w, "At least one field is required", http.StatusBadRequest)
		return
	}
	currentResponse, err := g.trackerClient.GetTask(r.Context(), &trackerv1.GetTaskRequest{TaskId: taskID})
	if err != nil {
		http.Error(w, "Task not found", http.StatusNotFound)
		return
	}
	currentTask := currentResponse.GetTask()
	role, _ := r.Context().Value("workspace_role").(string)
	projectAdmin := g.isProjectAdmin(r, currentTask.GetProjectId())
	if role != "ADMIN" && !projectAdmin {
		if currentTask.GetAssigneeId() != memberIDFromRequest(r) {
			http.Error(w, "Only the assigned developer or a workspace administrator may update this task", http.StatusForbidden)
			return
		}
		if request.AssigneeID != nil {
			http.Error(w, "Only a workspace administrator may reassign tasks", http.StatusForbidden)
			return
		}
		if request.Status != nil && (*request.Status == "DONE" || *request.Status == "CANCELLED") {
			http.Error(w, "Assigned developers cannot approve or close their own tasks", http.StatusForbidden)
			return
		}
		if request.Status != nil && *request.Status != "IN_PROGRESS" && *request.Status != "IN_REVIEW" && *request.Status != "BLOCKED" {
			http.Error(w, "Assigned developers may move tasks to In Progress, In Review, or Blocked", http.StatusForbidden)
			return
		}
	}
	if request.Status != nil && !validTaskStatus(*request.Status) {
		http.Error(w, "Invalid task status", http.StatusBadRequest)
		return
	}
	if request.Priority != nil && !validPriority(*request.Priority) {
		http.Error(w, "Invalid task priority", http.StatusBadRequest)
		return
	}
	if request.AssigneeID != nil && !g.memberInWorkspace(r.Context(), workspaceIDFromRequest(r), *request.AssigneeID) {
		http.Error(w, "Assignee must belong to this workspace", http.StatusBadRequest)
		return
	}

	response, err := g.trackerClient.UpdateTask(
		r.Context(),
		&trackerv1.UpdateTaskRequest{
			TaskId:      taskID,
			Title:       request.Title,
			Description: request.Description,
			Status:      request.Status,
			Priority:    request.Priority,
			AssigneeId:  request.AssigneeID,
			DueDate:     request.DueDate,
			MemberId:    memberIDFromRequest(r),
		},
	)

	if err != nil {
		http.Error(w, "Could not update task: "+err.Error(), http.StatusInternalServerError)
		return
	}

	task := response.GetTask()

	w.Header().Set("Content-Type", "application/json")

	json.NewEncoder(w).Encode(map[string]string{
		"id":          task.GetId(),
		"project_id":  task.GetProjectId(),
		"task_key":    task.GetTaskKey(),
		"title":       task.GetTitle(),
		"description": task.GetDescription(),
		"status":      task.GetStatus(),
		"priority":    task.GetPriority(),
		"assignee_id": task.GetAssigneeId(),
		"due_date":    task.GetDueDate(),
	})
}

func commentJSON(comment *trackerv1.Comment) map[string]string {
	return map[string]string{
		"id":         comment.GetId(),
		"task_id":    comment.GetTaskId(),
		"member_id":  comment.GetMemberId(),
		"content":    comment.GetContent(),
		"visibility": comment.GetVisibility(),
		"created_at": comment.GetCreatedAt(),
	}
}

func activityJSON(activity *trackerv1.Activity) map[string]interface{} {
	var details interface{} = map[string]interface{}{}
	if activity.GetDetailsJson() != "" {
		if err := json.Unmarshal([]byte(activity.GetDetailsJson()), &details); err != nil {
			details = map[string]string{"value": activity.GetDetailsJson()}
		}
	}
	return map[string]interface{}{
		"id":         activity.GetId(),
		"task_id":    activity.GetTaskId(),
		"member_id":  activity.GetMemberId(),
		"action":     activity.GetAction(),
		"details":    details,
		"link":       activity.GetLink(),
		"created_at": activity.GetCreatedAt(),
	}
}

func (g *Gateway) taskCommentsHandler(w http.ResponseWriter, r *http.Request, taskID string) {
	switch r.Method {
	case http.MethodGet:
		response, err := g.trackerClient.ListComments(
			r.Context(),
			&trackerv1.ListCommentsRequest{TaskId: taskID},
		)
		if err != nil {
			http.Error(w, "Could not fetch comments: "+err.Error(), http.StatusInternalServerError)
			return
		}
		comments := make([]map[string]string, 0, len(response.GetComments()))
		for _, comment := range response.GetComments() {
			comments = append(comments, commentJSON(comment))
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]interface{}{"comments": comments})
	case http.MethodPost:
		var request CreateCommentRequest
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
			http.Error(w, "Invalid JSON body", http.StatusBadRequest)
			return
		}
		if strings.TrimSpace(request.Content) == "" {
			http.Error(w, "content is required", http.StatusBadRequest)
			return
		}
		response, err := g.trackerClient.CreateComment(
			r.Context(),
			&trackerv1.CreateCommentRequest{
				TaskId:     taskID,
				MemberId:   memberIDFromRequest(r),
				Content:    request.Content,
				Visibility: request.Visibility,
			},
		)
		if err != nil {
			http.Error(w, "Could not create comment: "+err.Error(), http.StatusBadRequest)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusCreated)
		_ = json.NewEncoder(w).Encode(commentJSON(response.GetComment()))
	default:
		w.Header().Set("Allow", "GET, POST")
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
	}
}

func (g *Gateway) taskActivityHandler(w http.ResponseWriter, r *http.Request, taskID string) {
	if r.Method != http.MethodGet {
		w.Header().Set("Allow", "GET")
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	response, err := g.trackerClient.ListActivities(
		r.Context(),
		&trackerv1.ListActivitiesRequest{TaskId: taskID},
	)
	if err != nil {
		http.Error(w, "Could not fetch activity: "+err.Error(), http.StatusInternalServerError)
		return
	}
	activities := make([]map[string]interface{}, 0, len(response.GetActivities()))
	for _, activity := range response.GetActivities() {
		activities = append(activities, activityJSON(activity))
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]interface{}{"activities": activities})
}

func (g *Gateway) taskHandoffHandler(w http.ResponseWriter, r *http.Request, taskID string) {
	if r.Method != http.MethodPost {
		w.Header().Set("Allow", "POST")
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	var request struct {
		AssignedTo string `json:"assigned_to"`
		Note       string `json:"note"`
	}
	if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
		http.Error(w, "Invalid JSON body", http.StatusBadRequest)
		return
	}
	if strings.TrimSpace(request.AssignedTo) == "" {
		http.Error(w, "assigned_to is required", http.StatusBadRequest)
		return
	}
	taskResponse, taskLookupErr := g.trackerClient.GetTask(r.Context(), &trackerv1.GetTaskRequest{TaskId: taskID})
	if taskLookupErr != nil {
		http.Error(w, "Task not found", http.StatusNotFound)
		return
	}
	if role, _ := r.Context().Value("workspace_role").(string); role != "ADMIN" && !g.isProjectAdmin(r, taskResponse.GetTask().GetProjectId()) {
		http.Error(w, "Workspace administrator permission required to hand off tasks", http.StatusForbidden)
		return
	}
	if !g.memberInWorkspace(r.Context(), workspaceIDFromRequest(r), request.AssignedTo) {
		http.Error(w, "Handoff target must belong to this workspace", http.StatusBadRequest)
		return
	}
	response, err := g.trackerClient.HandoffTask(
		r.Context(),
		&trackerv1.HandoffTaskRequest{
			TaskId:     taskID,
			AssignedTo: request.AssignedTo,
			AssignedBy: memberIDFromRequest(r),
			Note:       request.Note,
		},
	)
	if err != nil {
		http.Error(w, "Could not hand off task: "+err.Error(), http.StatusBadRequest)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]interface{}{
		"task":       taskJSON(response.GetTask()),
		"handoff_id": response.GetHandoffId(),
	})
}

func (g *Gateway) authMiddlewareInternal(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		expected := strings.TrimSpace(os.Getenv("FORGE_MCP_INTERNAL_TOKEN"))
		provided := strings.TrimSpace(r.Header.Get("X-Forge-MCP-Internal-Token"))
		if expected == "" || provided != expected {
			http.Error(w, "Internal MCP authorization required", http.StatusUnauthorized)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (g *Gateway) internalProjectIntegrationHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		w.Header().Set("Allow", http.MethodGet)
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	repository := strings.Trim(strings.TrimPrefix(r.URL.Path, "/internal/project-integration/repository/"), "/")
	if repository == "" || strings.Count(repository, "/") != 1 {
		http.Error(w, "Invalid repository", http.StatusBadRequest)
		return
	}
	response, err := g.trackerClient.LookupProjectIntegration(r.Context(), &trackerv1.LookupProjectIntegrationRequest{Repository: repository})
	if err != nil {
		http.Error(w, "Project integration not found", http.StatusNotFound)
		return
	}
	integration := response.GetIntegration()
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"project_id":        integration.GetProjectId(),
		"workspace_id":      integration.GetWorkspaceId(),
		"github_repository": integration.GetGithubRepository(),
		"ai_enabled":        integration.GetAiEnabled(),
		"groq_model":        integration.GetGroqModel(),
		"github_token":      response.GetGithubToken(),
		"webhook_secret":    response.GetWebhookSecret(),
		"groq_api_key":      response.GetGroqApiKey(),
	})
}

func (g *Gateway) projectIntegrationHandler(w http.ResponseWriter, r *http.Request, projectID string) {
	workspaceID := workspaceIDFromRequest(r)
	role, _ := r.Context().Value("workspace_role").(string)
	if role != "ADMIN" && !g.isProjectAdmin(r, projectID) {
		http.Error(w, "Workspace or project administrator permission required", http.StatusForbidden)
		return
	}
	switch r.Method {
	case http.MethodGet:
		response, err := g.trackerClient.GetProjectIntegration(r.Context(), &trackerv1.GetProjectIntegrationRequest{ProjectId: projectID, WorkspaceId: workspaceID})
		if err != nil {
			http.Error(w, "Project integration not found", http.StatusNotFound)
			return
		}
		integration := response.GetIntegration()
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"project_id": integration.GetProjectId(), "github_repository": integration.GetGithubRepository(),
			"ai_enabled": integration.GetAiEnabled(), "groq_model": integration.GetGroqModel(),
			"github_token_configured":   integration.GetGithubTokenConfigured(),
			"webhook_secret_configured": integration.GetWebhookSecretConfigured(),
			"groq_api_key_configured":   integration.GetGroqApiKeyConfigured(),
		})
	case http.MethodPut:
		var input struct {
			GitHubRepository string `json:"github_repository"`
			AIEnabled        bool   `json:"ai_enabled"`
			GroqModel        string `json:"groq_model"`
			GitHubToken      string `json:"github_token"`
			WebhookSecret    string `json:"webhook_secret"`
			GroqAPIKey       string `json:"groq_api_key"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64*1024)).Decode(&input); err != nil {
			http.Error(w, "Invalid JSON body", http.StatusBadRequest)
			return
		}
		response, err := g.trackerClient.UpdateProjectIntegration(r.Context(), &trackerv1.UpdateProjectIntegrationRequest{
			ProjectId: projectID, WorkspaceId: workspaceID, GithubRepository: input.GitHubRepository,
			AiEnabled: input.AIEnabled, GroqModel: input.GroqModel, GithubToken: input.GitHubToken,
			WebhookSecret: input.WebhookSecret, GroqApiKey: input.GroqAPIKey,
		})
		if err != nil {
			http.Error(w, "Could not update project integration", http.StatusBadRequest)
			return
		}
		integration := response.GetIntegration()
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"project_id": integration.GetProjectId(), "github_repository": integration.GetGithubRepository(),
			"ai_enabled": integration.GetAiEnabled(), "groq_model": integration.GetGroqModel(),
			"github_token_configured":   integration.GetGithubTokenConfigured(),
			"webhook_secret_configured": integration.GetWebhookSecretConfigured(),
			"groq_api_key_configured":   integration.GetGroqApiKeyConfigured(),
		})
	default:
		w.Header().Set("Allow", "GET, PUT")
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
	}
}

func (g *Gateway) internalPullRequestHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.Header().Set("Allow", http.MethodPost)
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	var input struct {
		ProjectID         string `json:"project_id"`
		WorkspaceID       string `json:"workspace_id"`
		TaskID            string `json:"task_id"`
		Repository        string `json:"repository"`
		PullRequestNumber int32  `json:"pull_request_number"`
		HeadSHA           string `json:"head_sha"`
		DeliveryID        string `json:"delivery_id"`
		Status            string `json:"status"`
		Summary           string `json:"summary"`
		CommentURL        string `json:"comment_url"`
		ErrorMessage      string `json:"error_message"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64*1024)).Decode(&input); err != nil {
		http.Error(w, "Invalid JSON body", http.StatusBadRequest)
		return
	}
	if input.ProjectID == "" || input.WorkspaceID == "" || input.Repository == "" || input.PullRequestNumber <= 0 || input.HeadSHA == "" {
		http.Error(w, "Invalid pull request record", http.StatusBadRequest)
		return
	}
	if r.URL.Path == "/internal/pull-request/link" {
		response, err := g.trackerClient.LinkPullRequest(r.Context(), &trackerv1.LinkPullRequestRequest{ProjectId: input.ProjectID, WorkspaceId: input.WorkspaceID, TaskId: input.TaskID, Repository: input.Repository, PullRequestNumber: input.PullRequestNumber, HeadSha: input.HeadSHA})
		if err != nil {
			http.Error(w, "Could not link pull request", http.StatusBadRequest)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(response.GetReview())
		return
	}
	if r.URL.Path == "/internal/pull-request/review" {
		response, err := g.trackerClient.UpdatePullRequestReview(r.Context(), &trackerv1.UpdatePullRequestReviewRequest{ProjectId: input.ProjectID, WorkspaceId: input.WorkspaceID, Repository: input.Repository, PullRequestNumber: input.PullRequestNumber, HeadSha: input.HeadSHA, DeliveryId: input.DeliveryID, Status: input.Status, Summary: input.Summary, CommentUrl: input.CommentURL, ErrorMessage: input.ErrorMessage})
		if err != nil {
			http.Error(w, "Could not update pull request review", http.StatusBadRequest)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(response.GetReview())
		return
	}
	http.NotFound(w, r)
}

func (g *Gateway) taskPullRequestsHandler(w http.ResponseWriter, r *http.Request, taskID string) {
	if !g.authorizeTaskWorkspace(w, r, taskID) {
		return
	}
	task, err := g.trackerClient.GetTask(r.Context(), &trackerv1.GetTaskRequest{TaskId: taskID})
	if err != nil {
		http.Error(w, "Task not found", http.StatusNotFound)
		return
	}
	switch r.Method {
	case http.MethodGet:
		response, err := g.trackerClient.ListPullRequestReviews(r.Context(), &trackerv1.ListPullRequestReviewsRequest{ProjectId: task.GetTask().GetProjectId(), WorkspaceId: workspaceIDFromRequest(r), TaskId: taskID})
		if err != nil {
			http.Error(w, "Could not load pull request reviews", http.StatusInternalServerError)
			return
		}
		items := make([]map[string]any, 0, len(response.GetReviews()))
		for _, review := range response.GetReviews() {
			items = append(items, map[string]any{"id": review.GetId(), "project_id": review.GetProjectId(), "task_id": review.GetTaskId(), "repository": review.GetRepository(), "pull_request_number": review.GetPullRequestNumber(), "head_sha": review.GetHeadSha(), "status": review.GetStatus(), "summary": review.GetSummary(), "comment_url": review.GetCommentUrl(), "error_message": review.GetErrorMessage(), "created_at": review.GetCreatedAt(), "updated_at": review.GetUpdatedAt()})
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"reviews": items})
	case http.MethodPost:
		var input struct {
			Repository        string `json:"repository"`
			PullRequestNumber int32  `json:"pull_request_number"`
			HeadSHA           string `json:"head_sha"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16*1024)).Decode(&input); err != nil {
			http.Error(w, "Invalid JSON body", http.StatusBadRequest)
			return
		}
		if input.Repository == "" || input.PullRequestNumber <= 0 || len(input.HeadSHA) != 40 {
			http.Error(w, "Invalid pull request link", http.StatusBadRequest)
			return
		}
		response, err := g.trackerClient.LinkPullRequest(r.Context(), &trackerv1.LinkPullRequestRequest{ProjectId: task.GetTask().GetProjectId(), WorkspaceId: workspaceIDFromRequest(r), TaskId: taskID, Repository: input.Repository, PullRequestNumber: input.PullRequestNumber, HeadSha: input.HeadSHA})
		if err != nil {
			http.Error(w, "Could not link pull request", http.StatusBadRequest)
			return
		}
		review := response.GetReview()
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusCreated)
		_ = json.NewEncoder(w).Encode(map[string]any{"id": review.GetId(), "status": review.GetStatus(), "repository": review.GetRepository(), "pull_request_number": review.GetPullRequestNumber(), "head_sha": review.GetHeadSha()})
	default:
		w.Header().Set("Allow", "GET, POST")
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
	}
}

func (g *Gateway) isProjectAdmin(r *http.Request, projectID string) bool {
	workspaceRole, _ := r.Context().Value("workspace_role").(string)
	if workspaceRole == "ADMIN" {
		return true
	}
	response, err := g.trackerClient.ListProjectMemberships(r.Context(), &trackerv1.ListProjectMembershipsRequest{ProjectId: projectID, WorkspaceId: workspaceIDFromRequest(r)})
	if err != nil {
		return false
	}
	memberID := memberIDFromRequest(r)
	for _, membership := range response.GetMemberships() {
		if membership.GetMemberId() == memberID && membership.GetRole() == "PROJECT_ADMIN" {
			return true
		}
	}
	return false
}

func (g *Gateway) projectMembershipHandler(w http.ResponseWriter, r *http.Request, projectID string) {
	if r.Method == http.MethodGet {
		response, err := g.trackerClient.ListProjectMemberships(r.Context(), &trackerv1.ListProjectMembershipsRequest{ProjectId: projectID, WorkspaceId: workspaceIDFromRequest(r)})
		if err != nil {
			http.Error(w, "Could not load project memberships", http.StatusNotFound)
			return
		}
		items := make([]map[string]any, 0, len(response.GetMemberships()))
		for _, m := range response.GetMemberships() {
			items = append(items, map[string]any{"member_id": m.GetMemberId(), "role": m.GetRole(), "joined_at": m.GetJoinedAt()})
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"memberships": items})
		return
	}
	if r.Method == http.MethodPut || r.Method == http.MethodDelete {
		workspaceRole, _ := r.Context().Value("workspace_role").(string)
		if workspaceRole != "ADMIN" {
			http.Error(w, "Workspace administrator permission required", http.StatusForbidden)
			return
		}
		var input struct {
			MemberID string `json:"member_id"`
			Role     string `json:"role"`
		}
		if r.Method == http.MethodDelete {
			input.Role = "NONE"
		} else if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16*1024)).Decode(&input); err != nil {
			http.Error(w, "Invalid JSON body", http.StatusBadRequest)
			return
		}
		if r.Method == http.MethodDelete {
			input.MemberID = strings.Trim(r.URL.Query().Get("member_id"), " ")
		}
		if input.MemberID == "" {
			http.Error(w, "member_id is required", http.StatusBadRequest)
			return
		}
		if input.Role == "" {
			http.Error(w, "role is required", http.StatusBadRequest)
			return
		}
		response, err := g.trackerClient.UpdateProjectMembership(r.Context(), &trackerv1.UpdateProjectMembershipRequest{ProjectId: projectID, WorkspaceId: workspaceIDFromRequest(r), MemberId: input.MemberID, Role: input.Role})
		if err != nil {
			http.Error(w, "Could not update project membership", http.StatusBadRequest)
			return
		}
		m := response.GetMembership()
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"member_id": m.GetMemberId(), "role": m.GetRole(), "joined_at": m.GetJoinedAt()})
		return
	}
	w.Header().Set("Allow", "GET, PUT, DELETE")
	http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
}
