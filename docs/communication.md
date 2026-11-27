# Forge – Inter-Service Communication

Forge uses REST, gRPC, WebSockets and asynchronous events for communication between its frontend, API Gateway and backend microservices.

Each communication method serves a different purpose.

## 1. Communication Overview

| Communication Method | Used Between | Purpose |
|---|---|---|
| REST | React Frontend ↔ API Gateway | Handles frontend requests and responses |
| gRPC | Backend Services ↔ Backend Services | Synchronous service-to-service communication |
| WebSockets | React Frontend ↔ Chat Service | Real-time messaging and presence |
| Asynchronous Events | Backend Services ↔ Event Broker | Distributes updates without waiting for consumers |
| GitHub Webhooks | GitHub → AI/MCP Service | Notifies Forge about pull request and CI events |

Protocol Buffers define the gRPC service interfaces and message structures.

NATS or RabbitMQ will be selected as the event broker during implementation.

---

## 2. REST Communication – Frontend and API Gateway

The React frontend communicates with the API Gateway through REST APIs over HTTP.

The API Gateway acts as the single public entry point for frontend requests.

It is responsible for:

- Routing requests to the appropriate backend service.
- Authenticating incoming requests.
- Validating access permissions where appropriate.
- Combining responses from multiple services when required.
- Returning responses to the frontend.

### Example: User Login

1. The user enters their email and password in the React frontend.
2. The frontend sends a login request to the API Gateway.
3. The Gateway forwards the authentication request to the Identity Service.
4. Identity validates the credentials.
5. Identity returns an authentication result and token.
6. The Gateway returns the result to the frontend.
7. The frontend maintains the authenticated session.

Channel i OAuth authentication will follow the OAuth flow, with the Gateway and Identity Service handling the relevant authentication exchange.

### Example: Opening a Project

1. The frontend requests project details through the API Gateway.
2. The Gateway authenticates the request.
3. The request is forwarded to the Tracker Service.
4. Tracker retrieves the project information from its database.
5. The response is returned through the Gateway to the frontend.

---

## 3. gRPC Communication – Backend Services

gRPC is used for synchronous communication between backend services when an immediate response is required.

Protocol Buffers define the request and response messages.

### Main gRPC Connections

| Calling Service | Receiving Service | Purpose |
|---|---|---|
| API Gateway | Identity | Authentication and member information |
| API Gateway | Tracker | Projects, tasks and project information |
| API Gateway | Chat | Conversation and message operations |
| Tracker | Identity | Retrieve member information when required |
| Chat | Identity | Retrieve member information when required |
| AI/MCP | Tracker | Read and modify project and task information |
| AI/MCP | Identity | Validate user identity and permissions |
| Tracker | Chat | No direct synchronous dependency planned; project channel creation is triggered through events |

### Example: Assigning a Task

1. A user assigns a task to another member through the frontend.
2. The request reaches the API Gateway.
3. The Gateway authenticates the user and forwards the request to Tracker.
4. Tracker checks project membership and assignment permissions.
5. Tracker requests member information from Identity if required.
6. Tracker updates the task in its database.
7. Tracker returns the updated task to the Gateway.
8. The Gateway returns the result to the frontend.

### Example: MCP Task Creation

1. An authenticated user asks an AI assistant to create a task.
2. The request reaches the AI/MCP Service through an MCP tool.
3. The service validates the user's identity and permissions.
4. AI/MCP sends a gRPC request to Tracker.
5. Tracker validates the request and creates the task.
6. Tracker returns the created task.
7. AI/MCP returns the result to the assistant.

### gRPC Design Principles

- Use Protocol Buffers to define service contracts.
- Use gRPC for operations requiring an immediate response.
- Apply authentication and authorization to internal service calls.
- Use deadlines and timeouts to avoid indefinitely waiting requests.
- Handle service failures and unavailable dependencies gracefully.
- Avoid direct database access across service boundaries.

---

## 4. WebSocket Communication – Real-Time Chat

WebSockets provide persistent, bidirectional communication between the frontend and Chat Service.

Unlike ordinary HTTP requests, a WebSocket connection remains open so that messages can be delivered without repeatedly polling the server.

### Connection Flow

1. The user opens a project chat or direct message.
2. The frontend establishes a WebSocket connection through the API Gateway to Chat.
3. The connection is authenticated using the user's session or token.
4. Chat verifies the user's access to the requested conversation.
5. The connection remains open while the user is connected.

### Message Sending Flow

1. A user types and sends a message.
2. The frontend sends the message over the WebSocket connection.
3. Chat validates the sender and conversation membership.
4. Chat stores the message in its PostgreSQL database.
5. Chat delivers the message to other connected conversation members.
6. The sender and recipients receive the appropriate delivery response or update.

### Presence Flow

1. A user establishes a WebSocket connection.
2. Chat marks the user as online.
3. Other relevant conversation members receive a presence update.
4. When the user disconnects, Chat updates their presence status.

### WebSocket Features

- Real-time project messaging.
- Direct messages.
- Online and offline presence.
- Message delivery updates.
- Notifications for new messages.
- Task and pull request links shared in conversations.

Message history is retrieved through Chat APIs, while new messages and presence updates are delivered through WebSockets.

---

## 5. Asynchronous Event Communication

An event broker enables services to publish updates without requiring other services to respond immediately.

NATS or RabbitMQ will be used as the message broker. One will be selected during implementation.

### General Event Flow

1. A service performs an operation and updates its own database.
2. The service publishes an event describing the change.
3. The event broker receives the event.
4. Relevant services subscribe to the event.
5. Each consumer processes the event independently.
6. Consumers update their local data or trigger the required operation.

The publisher does not need to wait for every consumer to finish processing the event.

### Event Flow Diagram

```mermaid
flowchart TD
    A[Service performs operation] --> B[Update own database]
    B --> C[Publish event]
    C --> D[Event Broker]

    D --> E[Consumer Service 1]
    D --> F[Consumer Service 2]
    D --> G[Consumer Service 3]

    E --> H[Process event]
    F --> I[Process event]
    G --> J[Process event]
```

### Event List

| Event | Publisher | Consumers | Purpose |
|---|---|---|---|
| member.created | Identity | Tracker, Chat | A new member is registered |
| member.updated | Identity | Tracker, Chat | Member profile information changes |
| member.deactivated | Identity | Tracker, Chat | A member account is deactivated |
| project.created | Tracker | Chat | Chat can initialise a project channel |
| project.updated | Tracker | Chat | Update relevant project channel information |
| task.created | Tracker | AI/MCP | Notify agents about a new task |
| task.updated | Tracker | AI/MCP | Trigger relevant agent workflows |
| task.handed_off | Tracker | AI/MCP | Notify agents about responsibility changes |
| task.submitted_for_review | Tracker | AI/MCP | Trigger the review workflow |
| review.completed | AI/MCP | Tracker | Store review results against the task |

### Example: Member Update

1. A member changes their profile information.
2. Identity updates the Member record.
3. Identity publishes `member.updated`.
4. The event broker distributes the event.
5. Tracker and Chat consume the event.
6. Both services update their local MemberCache.

This avoids repeated synchronous requests to Identity for basic member information.

### Example: Task Submitted for Review

1. A developer submits a task for review.
2. Tracker updates the task status.
3. Tracker publishes `task.submitted_for_review`.
4. AI/MCP consumes the event.
5. The Review Agent retrieves the linked pull request and relevant task requirements.
6. The Review Agent requests a code review from Claude.
7. AI/MCP processes the review result.
8. AI/MCP publishes `review.completed`.
9. Tracker consumes the event and records the review result against the task.

---

## 6. GitHub Integration Communication

GitHub communicates with Forge through webhooks and API requests.

### Pull Request Flow

1. A developer pushes code and opens a pull request on GitHub.
2. GitHub sends a webhook notification to the AI/MCP Service.
3. AI/MCP identifies the repository, pull request and linked task.
4. The Review Agent retrieves relevant task information from Tracker using gRPC.
5. The Review Agent sends the code changes and task requirements to Claude.
6. Claude returns review feedback.
7. AI/MCP processes and stores the review result.
8. AI/MCP publishes a `review.completed` event.
9. Tracker updates the task's review information.
10. The frontend displays the review result and timeline.

### CI Status Flow

1. GitHub Actions executes the configured CI workflow.
2. GitHub sends a webhook containing the CI status.
3. AI/MCP processes the notification and identifies the associated pull request.
4. The relevant CI information is made available to the frontend through the API Gateway.
5. Users can view build and test results inside Forge.

---

## 7. Event Structure

Events should follow a common structure so that different services can process them consistently.

Each event should contain:

- event_id: Unique event identifier.
- event_type: Name of the event.
- timestamp: Time at which the event occurred.
- source_service: Service that published the event.
- entity_id: Identifier of the affected entity.
- event_data: Relevant event information.

Example:

```json
{
  "event_id": "unique-event-id",
  "event_type": "member.updated",
  "timestamp": "2026-11-08T12:00:00Z",
  "source_service": "identity",
  "entity_id": "member-123",
  "event_data": {
    "member_id": "member-123",
    "name": "Updated Name",
    "avatar_url": "profile-image-url"
  }
}
```

---

## 8. Reliability and Security

- All external API requests must be authenticated.
- Internal service communication must enforce appropriate permissions.
- WebSocket connections must authenticate users and verify conversation access.
- Event consumers should handle duplicate events safely.
- Failed event processing should support retries.
- Events should not expose unnecessary private information.
- Services should not directly access another service's database.
- Appropriate timeouts should be configured for gRPC calls.
- Important operations should be logged for debugging and auditing.
- Event publishing should be designed to avoid losing events when a database update succeeds but publishing fails.

---

## 9. Communication Summary

| Requirement | Communication Method |
|---|---|
| Login and authentication | REST + gRPC |
| Workspace and project operations | REST + gRPC |
| Task creation and assignment | REST + gRPC |
| Internal member information lookup | gRPC |
| AI/MCP task operations | MCP + gRPC |
| Real-time messaging | WebSockets |
| Online/offline presence | WebSockets |
| Member cache updates | Asynchronous events |
| Project channel initialisation | Asynchronous events |
| Task review triggers | Asynchronous events |
| GitHub pull request notifications | Webhooks |
| Claude code review | AI/MCP Service + Claude API |

The combination of these communication methods allows Forge to maintain independent services while supporting real-time collaboration and asynchronous workflows.
