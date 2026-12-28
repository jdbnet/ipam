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
# Pick up security fixes published since the base image was built.
RUN apk upgrade --no-cache
RUN apk add --no-cache ca-certificates \
	&& adduser -D -H -u 65532 -s /sbin/nologin nonroot
WORKDIR /app
COPY --from=build /out/ipam /app/ipam
COPY openapi.json /app/openapi.json
COPY static/swagger.html /app/static/swagger.html
COPY --from=frontend /app/static/dist /app/static/dist
# SQLite database, used when MYSQL_HOST is not set.
RUN mkdir /app/data && chown nonroot:nonroot /app/data && chmod 700 /app/data
VOLUME ["/app/data"]
ARG VERSION=unknown
ENV VERSION=${VERSION}
EXPOSE 5000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
	CMD wget -q --spider "http://127.0.0.1:5000/api/v3/auth/capabilities" || exit 1
USER nonroot
ENTRYPOINT ["/app/ipam"]
