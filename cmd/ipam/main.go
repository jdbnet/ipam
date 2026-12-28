package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/jdbnet/ipam/internal/config"
	"github.com/jdbnet/ipam/internal/db"
	"github.com/jdbnet/ipam/internal/server"
)

func main() {
	if len(os.Args) > 1 && os.Args[1] == "reset-password" {
		os.Exit(resetPassword(os.Args[2:]))
	}
	if len(os.Args) > 1 && os.Args[1] != "serve" {
		slog.Error("unknown command", "command", os.Args[1])
		os.Exit(2)
	}
	cfg := config.Load()
	if err := cfg.CheckSecretKey(); err != nil {
		slog.Error("invalid configuration", "err", err)
		os.Exit(1)
	}
	database, err := db.Open(cfg)
	if err != nil {
		slog.Error("database connection failed", "err", err)
		os.Exit(1)
	}
	defer database.Close()
	ctx := context.Background()
	if err := db.Init(ctx, database); err != nil {
		slog.Error("database schema failed", "err", err)
		os.Exit(1)
	}
	org, err := db.LoadOrg(ctx, database, cfg.OrgName, cfg.OrgLogo)
	if err != nil {
		slog.Error("organisation settings failed", "err", err)
		os.Exit(1)
	}
	handler := server.New(&cfg, database, org.Name, org.Logo, org.Accent).Handler()
	httpServer := &http.Server{
		Addr:              "0.0.0.0:" + cfg.Port,
		Handler:           handler,
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       60 * time.Second,
		WriteTimeout:      60 * time.Second,
		IdleTimeout:       120 * time.Second,
	}
	go func() {
		slog.Info("listening", "addr", httpServer.Addr)
		if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			slog.Error("server failed", "err", err)
			os.Exit(1)
		}
	}()
	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGINT, syscall.SIGTERM)
	<-stop
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := httpServer.Shutdown(shutdownCtx); err != nil {
		slog.Error("shutdown failed", "err", err)
		os.Exit(1)
	}
}
