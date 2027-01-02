FROM golang:1.23-alpine AS builder

WORKDIR /app

COPY go.mod go.sum ./
RUN go mod download

COPY contracts ./contracts
COPY services/identity ./services/identity

RUN CGO_ENABLED=0 GOOS=linux go build \
    -o /out/identity \
    ./services/identity

FROM alpine:3.21

RUN apk add --no-cache ca-certificates

WORKDIR /app

COPY --from=builder /out/identity /app/identity

EXPOSE 50051 50053

CMD ["/app/identity"]
