FROM golang:1.23-alpine AS builder

WORKDIR /app

COPY go.mod go.sum ./
COPY services/gateway/go.mod services/gateway/go.sum ./services/gateway/

RUN cd services/gateway && go mod download

COPY contracts ./contracts
COPY services/gateway ./services/gateway

WORKDIR /app/services/gateway

RUN CGO_ENABLED=0 GOOS=linux go build \
    -o /out/gateway \
    .

FROM alpine:3.21

RUN apk add --no-cache ca-certificates

WORKDIR /app

COPY --from=builder /out/gateway /app/gateway

EXPOSE 8080

CMD ["/app/gateway"]
