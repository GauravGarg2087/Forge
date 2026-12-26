package main

import (
	"context"
	"database/sql"
	"log"
	"net"
	"os"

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
	devToken := os.Getenv("FORGE_DEV_TOKEN")
	if devToken == "" {
		devToken = "local-dev-token"
	}

	if req.GetToken() != devToken {
		return &identityv1.ValidateTokenResponse{Valid: false}, nil
	}

	member, err := s.getMember("member-001")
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

	_, err = db.Exec(`
		INSERT INTO members (id, email, name, avatar_url, is_active)
		VALUES ('member-001', 'developer@img.com', 'Sample Developer', '', TRUE)
		ON CONFLICT (id) DO NOTHING
	`)
	if err != nil {
		log.Fatalf("Could not create sample member: %v", err)
	}

	_, err = db.Exec(`
		INSERT INTO member_roles (member_id, role, project_id)
		VALUES ('member-001', 'DEVELOPER', '')
		ON CONFLICT (member_id, role, project_id) DO NOTHING
	`)
	if err != nil {
		log.Fatalf("Could not create sample role: %v", err)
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

	member, err := (&identityServer{db: db}).getMember("member-001")
	if err != nil {
		log.Fatalf("Could not fetch sample member: %v", err)
	}

	err = publisher.PublishMemberEvent(events.MemberEvent{
		EventType: "MemberUpdated",
		MemberID:  member.GetId(),
		Email:     member.GetEmail(),
		Name:      member.GetName(),
		AvatarURL: member.GetAvatarUrl(),
		IsActive:  member.GetIsActive(),
	})
	if err != nil {
		log.Fatalf("Could not publish member event: %v", err)
	}

	log.Println("Published initial member event")

	listener, err := net.Listen("tcp", ":50051")
	if err != nil {
		log.Fatalf("Could not start listener: %v", err)
	}

	server := grpc.NewServer()

	identityv1.RegisterIdentityServiceServer(
		server,
		&identityServer{
			db:        db,
			publisher: publisher,
		},
	)

	log.Println("Identity Service is running on port 50051")

	if err := server.Serve(listener); err != nil {
		log.Fatalf("Identity Service stopped: %v", err)
	}
}
// this comment is just to check pr handling lol
