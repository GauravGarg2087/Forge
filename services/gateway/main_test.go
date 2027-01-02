package main

import (
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"testing"

	identityv1 "forge/contracts/proto/identity/v1"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/status"
)

type fakeIdentity struct {
	identityv1.UnimplementedIdentityServiceServer
}

func (fakeIdentity) ValidateToken(_ context.Context, request *identityv1.ValidateTokenRequest) (*identityv1.ValidateTokenResponse, error) {
	if request.GetToken() != "test-session-token" {
		return &identityv1.ValidateTokenResponse{Valid: false}, nil
	}
	return &identityv1.ValidateTokenResponse{Valid: true, Member: &identityv1.Member{Id: "FRG-TESTMEMBER", Name: "Workspace Test", IsActive: true}}, nil
}

func (fakeIdentity) ValidateWorkspaceAccess(_ context.Context, request *identityv1.ValidateWorkspaceAccessRequest) (*identityv1.ValidateWorkspaceAccessResponse, error) {
	if request.GetWorkspaceId() != "00000000-0000-4000-8000-000000000001" {
		return &identityv1.ValidateWorkspaceAccessResponse{IsMember: false}, nil
	}
	if request.GetMemberId() != "FRG-TESTMEMBER" {
		return nil, status.Error(codes.Internal, "unexpected test identity")
	}
	return &identityv1.ValidateWorkspaceAccessResponse{IsMember: true, Role: "MEMBER", CanCreateTasks: true}, nil
}

func gatewayWithFakeIdentity(t *testing.T) *Gateway {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	server := grpc.NewServer()
	identityv1.RegisterIdentityServiceServer(server, fakeIdentity{})
	go func() { _ = server.Serve(listener) }()
	connection, err := grpc.NewClient(listener.Addr().String(), grpc.WithTransportCredentials(insecure.NewCredentials()))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { server.Stop(); _ = connection.Close() })
	return &Gateway{identityClient: identityv1.NewIdentityServiceClient(connection)}
}

func TestGatewayRequiresSessionAndWorkspaceMembership(t *testing.T) {
	gateway := gatewayWithFakeIdentity(t)
	next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusNoContent) })
	handler := gateway.authMiddleware(next)

	request := httptest.NewRequest(http.MethodGet, "/tasks", nil)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusUnauthorized {
		t.Fatalf("missing session status=%d", response.Code)
	}

	request = httptest.NewRequest(http.MethodGet, "/tasks", nil)
	request.Header.Set("Authorization", "Bearer invalid")
	response = httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusUnauthorized {
		t.Fatalf("invalid session status=%d", response.Code)
	}

	request = httptest.NewRequest(http.MethodGet, "/tasks", nil)
	request.AddCookie(&http.Cookie{Name: "forge_session", Value: "test-session-token"})
	response = httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusBadRequest {
		t.Fatalf("unscoped request status=%d", response.Code)
	}

	request = httptest.NewRequest(http.MethodGet, "/tasks", nil)
	request.AddCookie(&http.Cookie{Name: "forge_session", Value: "test-session-token"})
	request.Header.Set("X-Workspace-ID", "00000000-0000-4000-8000-000000000099")
	response = httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusForbidden {
		t.Fatalf("non-member workspace status=%d", response.Code)
	}

	request = httptest.NewRequest(http.MethodGet, "/tasks", nil)
	request.AddCookie(&http.Cookie{Name: "forge_session", Value: "test-session-token"})
	request.Header.Set("X-Workspace-ID", "00000000-0000-4000-8000-000000000001")
	response = httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusNoContent {
		t.Fatalf("authorized workspace status=%d", response.Code)
	}
}

func TestTaskStateAndPriorityValidation(t *testing.T) {
	for _, status := range []string{"BACKLOG", "TODO", "IN_PROGRESS", "IN_REVIEW", "BLOCKED", "DONE", "CANCELLED"} {
		if !validTaskStatus(status) {
			t.Errorf("valid status rejected: %s", status)
		}
	}
	for _, status := range []string{"done", "UNKNOWN", ""} {
		if validTaskStatus(status) {
			t.Errorf("invalid status accepted: %s", status)
		}
	}
	for _, priority := range []string{"", "URGENT", "HIGH", "MEDIUM", "LOW"} {
		if !validPriority(priority) {
			t.Errorf("valid priority rejected: %s", priority)
		}
	}
	if validPriority("P0") {
		t.Fatal("unsupported priority accepted")
	}
}

func TestProjectMutationsRequireWorkspaceAdministrator(t *testing.T) {
	gateway := &Gateway{}
	for _, method := range []string{http.MethodPatch, http.MethodDelete} {
		t.Run(method, func(t *testing.T) {
			request := httptest.NewRequest(method, "/projects/project-1", nil)
			request = request.WithContext(context.WithValue(request.Context(), "workspace_role", "MEMBER"))
			response := httptest.NewRecorder()
			gateway.projectByIDHandler(response, request)
			if response.Code != http.StatusForbidden {
				t.Fatalf("project %s for member returned status %d, want %d", method, response.Code, http.StatusForbidden)
			}
		})
	}
}
