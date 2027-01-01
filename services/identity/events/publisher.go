package events

import (
	"encoding/json"
	"log"

	amqp "github.com/rabbitmq/amqp091-go"
)

type MemberEvent struct {
	EventType string `json:"event_type"`
	MemberID  string `json:"member_id"`
	Email     string `json:"email"`
	Name      string `json:"name"`
	AvatarURL string `json:"avatar_url"`
	IsActive  bool   `json:"is_active"`
}

type WorkspaceMembershipEvent struct {
	EventType   string `json:"event_type"`
	WorkspaceID string `json:"workspace_id"`
	MemberID    string `json:"member_id"`
}

type WorkspaceDeletedEvent struct {
	EventType   string `json:"event_type"`
	WorkspaceID string `json:"workspace_id"`
}

type Publisher struct {
	channel *amqp.Channel
}

func NewPublisher(url string) (*Publisher, error) {
	conn, err := amqp.Dial(url)
	if err != nil {
		return nil, err
	}

	channel, err := conn.Channel()
	if err != nil {
		conn.Close()
		return nil, err
	}

	err = channel.ExchangeDeclare(
		"forge.events",
		"topic",
		true,
		false,
		false,
		false,
		nil,
	)
	if err != nil {
		channel.Close()
		conn.Close()
		return nil, err
	}

	return &Publisher{channel: channel}, nil
}

func (p *Publisher) PublishMemberEvent(event MemberEvent) error {
	body, err := json.Marshal(event)
	if err != nil {
		return err
	}

	return p.channel.Publish(
		"forge.events",
		"member.updated",
		false,
		false,
		amqp.Publishing{
			ContentType:  "application/json",
			DeliveryMode: amqp.Persistent,
			Body:         body,
		},
	)
}

func (p *Publisher) PublishWorkspaceMembershipRevoked(event WorkspaceMembershipEvent) error {
	body, err := json.Marshal(event)
	if err != nil {
		return err
	}
	return p.channel.Publish("forge.events", "workspace.membership.revoked", false, false, amqp.Publishing{ContentType: "application/json", DeliveryMode: amqp.Persistent, Body: body})
}

func (p *Publisher) PublishWorkspaceDeleted(event WorkspaceDeletedEvent) error {
	body, err := json.Marshal(event)
	if err != nil {
		return err
	}
	return p.channel.Publish("forge.events", "workspace.deleted", false, false, amqp.Publishing{ContentType: "application/json", DeliveryMode: amqp.Persistent, Body: body})
}

func (p *Publisher) Close() {
	if p != nil && p.channel != nil {
		if err := p.channel.Close(); err != nil {
			log.Printf("Could not close RabbitMQ channel: %v", err)
		}
	}
}
