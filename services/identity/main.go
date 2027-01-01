package main

import (
	"context"
	"database/sql"
	_ "embed"
	"log"
	"net"
	"net/http"
	"os"
	"strings"

	"forge/services/identity/events"

	identityv1 "forge/contracts/proto/identity/v1"

	_ "github.com/jackc/pgx/v5/stdlib"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

type identityServer struct {
	identityv1.UnimplementedIdentityServiceServer
	db        *sql.DB
	publisher *events.Publisher
}

//go:embed database/schema.sql
var identitySchema string

func (s *identityServer) getMember(memberID string) (*identityv1.Member, error) {
	member := &identityv1.Member{}

	err := s.db.QueryRow(
		`SELECT id, email, name, avatar_url, is_active
		 FROM members WHERE id = $1`,
		memberID,
	).Scan(
		&member.Id,
		&member.Email,
		&member.Name,
		&member.AvatarUrl,
		&member.IsActive,
	)

	if err == sql.ErrNoRows {
		return nil, status.Error(codes.NotFound, "member not found")
	}

	if err != nil {
		return nil, status.Error(codes.Internal, "could not fetch member")
	}

	return member, nil
}

func (s *identityServer) GetMember(
	ctx context.Context,
	req *identityv1.GetMemberRequest,
) (*identityv1.GetMemberResponse, error) {
	member, err := s.getMember(req.GetMemberId())
	if err != nil {
		return nil, err
	}

	return &identityv1.GetMemberResponse{Member: member}, nil
}

func (s *identityServer) ValidateToken(
	ctx context.Context,
	req *identityv1.ValidateTokenRequest,
) (*identityv1.ValidateTokenResponse, error) {
	token := strings.TrimSpace(req.GetToken())
	if token == "" {
		return &identityv1.ValidateTokenResponse{Valid: false}, nil
	}
	var memberID string
	lookupErr := s.db.QueryRowContext(ctx,
		`SELECT s.member_id FROM auth_sessions s JOIN members m ON m.id=s.member_id WHERE s.token_hash = $1 AND s.expires_at > NOW() AND m.is_active = TRUE`, tokenHash(token),
	).Scan(&memberID)
	if lookupErr != nil && lookupErr != sql.ErrNoRows {
		return nil, status.Error(codes.Unavailable, "could not validate session")
	}
	if memberID == "" {
		devToken := os.Getenv("FORGE_DEV_TOKEN")
		devMemberID := os.Getenv("FORGE_DEV_MEMBER_ID")
		if devToken == "" || devMemberID == "" || token != devToken {
			return &identityv1.ValidateTokenResponse{Valid: false}, nil
		}
		memberID = devMemberID
	}

	member, err := s.getMember(memberID)
	if err != nil {
		return nil, err
	}

	rows, err := s.db.Query(
		`SELECT role, project_id FROM member_roles WHERE member_id = $1`,
		member.GetId(),
	)
	if err != nil {
		return nil, status.Error(codes.Internal, "could not fetch member roles")
	}
	defer rows.Close()

	var roles []*identityv1.MemberRole

	for rows.Next() {
		var roleName, projectID string

		if err := rows.Scan(&roleName, &projectID); err != nil {
			return nil, status.Error(codes.Internal, "could not read member roles")
		}

		var role identityv1.Role

		switch roleName {
		case "ADMIN":
			role = identityv1.Role_ROLE_ADMIN
		case "MENTOR":
			role = identityv1.Role_ROLE_MENTOR
		case "DEVELOPER":
			role = identityv1.Role_ROLE_DEVELOPER
		default:
			continue
		}

		roles = append(roles, &identityv1.MemberRole{
			MemberId:  member.GetId(),
			Role:      role,
			ProjectId: projectID,
		})
	}

	if err := rows.Err(); err != nil {
		return nil, status.Error(codes.Internal, "could not read member roles")
	}

	return &identityv1.ValidateTokenResponse{
		Valid:  true,
		Member: member,
		Roles:  roles,
	}, nil
}

func (s *identityServer) ValidateWorkspaceAccess(ctx context.Context, req *identityv1.ValidateWorkspaceAccessRequest) (*identityv1.ValidateWorkspaceAccessResponse, error) {
	result := &identityv1.ValidateWorkspaceAccessResponse{}
	err := s.db.QueryRowContext(ctx, `SELECT wm.role, w.allow_member_project_creation, w.allow_member_task_creation FROM workspace_members wm JOIN workspaces w ON w.id=wm.workspace_id WHERE wm.workspace_id=$1::uuid AND wm.member_id=$2`, req.GetWorkspaceId(), req.GetMemberId()).Scan(&result.Role, &result.CanCreateProjects, &result.CanCreateTasks)
	if err == sql.ErrNoRows {
		return result, nil
	}
	if err != nil {
		return nil, status.Error(codes.InvalidArgument, "invalid workspace or membership")
	}
	result.IsMember = true
	return result, nil
}

func main() {
	databaseURL := os.Getenv("FORGE_IDENTITY_DATABASE_URL")
	if databaseURL == "" {
		databaseURL = "host=localhost port=5432 user=forge password=forge_dev_password dbname=forge_identity sslmode=disable"
	}

	db, err := sql.Open("pgx", databaseURL)
	if err != nil {
		log.Fatalf("Could not open database: %v", err)
	}
	defer db.Close()

	if err := db.Ping(); err != nil {
		log.Fatalf("Could not connect to Identity database: %v", err)
	}

	log.Println("Connected to Identity PostgreSQL database")
	if _, err := db.Exec(identitySchema); err != nil {
		log.Fatalf("Could not apply additive Identity schema: %v", err)
	}

	if strings.EqualFold(os.Getenv("FORGE_DEV_SEED"), "true") {
		_, err = db.Exec(`
		INSERT INTO members (id, email, name, avatar_url, is_active)
		VALUES ('member-001', 'developer@img.com', 'Sample Developer', '', TRUE)
		ON CONFLICT (id) DO NOTHING
	`)
		if err != nil {
			log.Fatalf("Could not create optional development member: %v", err)
		}

		_, err = db.Exec(`
		INSERT INTO member_roles (member_id, role, project_id)
		VALUES ('member-001', 'DEVELOPER', '')
		ON CONFLICT (member_id, role, project_id) DO NOTHING
	`)
		if err != nil {
			log.Fatalf("Could not create optional development role: %v", err)
		}
		_, err = db.Exec(`INSERT INTO workspace_members(workspace_id,member_id,role) VALUES('00000000-0000-4000-8000-000000000001','member-001','ADMIN') ON CONFLICT DO NOTHING`)
		if err != nil {
			log.Fatalf("Could not add optional development member to legacy workspace: %v", err)
		}
	}

	rabbitURL := os.Getenv("FORGE_RABBITMQ_URL")
	if rabbitURL == "" {
		rabbitURL = "amqp://forge:forge_dev_password@localhost:5672/"
	}

	publisher, err := events.NewPublisher(rabbitURL)
	if err != nil {
		log.Fatalf("Could not connect to RabbitMQ: %v", err)
	}
	defer publisher.Close()

	log.Println("Connected to RabbitMQ")

	if strings.EqualFold(os.Getenv("FORGE_DEV_SEED"), "true") {
		member, memberErr := (&identityServer{db: db}).getMember("member-001")
		if memberErr != nil {
			log.Fatalf("Could not fetch development member: %v", memberErr)
		}
		if err = publisher.PublishMemberEvent(events.MemberEvent{EventType: "MemberUpdated", MemberID: member.GetId(), Email: member.GetEmail(), Name: member.GetName(), AvatarURL: member.GetAvatarUrl(), IsActive: member.GetIsActive()}); err != nil {
			log.Fatalf("Could not publish initial development member event: %v", err)
		}
	}

	identity := &identityServer{db: db, publisher: publisher}
	httpMux := http.NewServeMux()
	authAPI := newAuthHTTP(db, publisher)
	authAPI.register(httpMux)
	authAPI.registerWorkspaces(httpMux)
	httpAddr := os.Getenv("FORGE_IDENTITY_HTTP_ADDR")
	if httpAddr == "" {
		httpAddr = "127.0.0.1:50053"
	}
	go func() {
		log.Printf("Identity account API listening on %s", httpAddr)
		if serveErr := http.ListenAndServe(httpAddr, httpMux); serveErr != nil {
			log.Fatalf("Identity HTTP API stopped: %v", serveErr)
		}
	}()

	listener, err := net.Listen("tcp", ":50051")
	if err != nil {
		log.Fatalf("Could not start listener: %v", err)
	}

	server := grpc.NewServer()

	identityv1.RegisterIdentityServiceServer(
		server,
		identity,
	)

	log.Println("Identity Service is running on port 50051")

	if err := server.Serve(listener); err != nil {
		log.Fatalf("Identity Service stopped: %v", err)
	}
}

// this comment is just to check pr handling lol
