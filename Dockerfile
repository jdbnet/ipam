FROM node:26-alpine AS frontend
WORKDIR /app
COPY frontend/package.json frontend/package-lock.json* ./frontend/
RUN cd frontend && npm install
COPY frontend/ ./frontend/
RUN cd frontend && npm run build

FROM golang:1.27-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -o /out/ipam ./cmd/ipam

FROM alpine:latest
RUN apk add --no-cache ca-certificates \
	&& adduser -D -H -u 65532 -s /sbin/nologin nonroot
WORKDIR /app
COPY --from=build /out/ipam /app/ipam
COPY openapi.json /app/openapi.json
COPY static/swagger.html /app/static/swagger.html
COPY --from=frontend /app/static/dist /app/static/dist
ARG VERSION=unknown
ENV VERSION=${VERSION}
EXPOSE 5000
USER nonroot
ENTRYPOINT ["/app/ipam"]
