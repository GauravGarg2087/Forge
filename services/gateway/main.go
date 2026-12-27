package main

import (
	"context"
	"encoding/json"
	"log"
	"net/http"
	"strings"

	identityv1 "forge/contracts/proto/identity/v1"
	trackerv1 "forge/contracts/proto/tracker/v1"

	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
)

type Gateway struct {
	identityClient identityv1.IdentityServiceClient
	trackerClient  trackerv1.TrackerServiceClient
}

type CreateTaskRequest struct {
	ProjectID   string `json:"project_id"`
	Title       string `json:"title"`
	Description string `json:"description"`
	Priority    string `json:"priority"`
	AssigneeID  string `json:"assignee_id"`
}
type UpdateTaskRequest struct {
	Title       string `json:"title"`
	Description string `json:"description"`
	Status      string `json:"status"`
	Priority    string `json:"priority"`
	AssigneeID  string `json:"assignee_id"`
}

func main() {
	identityConn, err := grpc.NewClient(
		"localhost:50051",
		grpc.WithTransportCredentials(insecure.NewCredentials()),
	)
	if err != nil {
		log.Fatalf("Could not connect to Identity: %v", err)
	}
	defer identityConn.Close()

	trackerConn, err := grpc.NewClient(
		"localhost:50052",
		grpc.WithTransportCredentials(insecure.NewCredentials()),
	)
	if err != nil {
		log.Fatalf("Could not connect to Tracker: %v", err)
	}
	defer trackerConn.Close()

	gateway := &Gateway{
		identityClient: identityv1.NewIdentityServiceClient(identityConn),
		trackerClient:  trackerv1.NewTrackerServiceClient(trackerConn),
	}

	http.HandleFunc("/health", gateway.healthHandler)
	http.Handle("/tasks", gateway.authMiddleware(http.HandlerFunc(gateway.tasksHandler)))
	http.Handle(
		"/tasks/",
		gateway.authMiddleware(http.HandlerFunc(gateway.taskByIDHandler)),
	)
	log.Println("API Gateway is running on port 8080")
	log.Fatal(http.ListenAndServe(":8080", nil))
}

func (g *Gateway) healthHandler(w http.ResponseWriter, r *http.Request) {
	w.WriteHeader(http.StatusOK)
	w.Write([]byte("Forge API Gateway is running"))
}

func (g *Gateway) authMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		authHeader := r.Header.Get("Authorization")

		if !strings.HasPrefix(authHeader, "Bearer ") {
			http.Error(w, "Missing or invalid authorization header", http.StatusUnauthorized)
			return
		}

		token := strings.TrimSpace(strings.TrimPrefix(authHeader, "Bearer "))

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

		next.ServeHTTP(w, r.WithContext(ctx))
	})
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
		&trackerv1.ListTasksRequest{},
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

	response, err := g.trackerClient.CreateTask(
		r.Context(),
		&trackerv1.CreateTaskRequest{
			ProjectId:   request.ProjectID,
			Title:       request.Title,
			Description: request.Description,
			Priority:    request.Priority,
			AssigneeId:  request.AssigneeID,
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
	})
}
func (g *Gateway) taskByIDHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPatch && r.Method != http.MethodDelete {
		w.Header().Set("Allow", "PATCH, DELETE")
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	taskID := strings.TrimPrefix(r.URL.Path, "/tasks/")

	if taskID == "" || strings.Contains(taskID, "/") {
		http.Error(w, "Invalid task ID", http.StatusBadRequest)
		return
	}
	if r.Method == http.MethodDelete {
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

	if request.Title == "" &&
		request.Description == "" &&
		request.Status == "" &&
		request.Priority == "" &&
		request.AssigneeID == "" {
		http.Error(w, "At least one field is required", http.StatusBadRequest)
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
	})
}
