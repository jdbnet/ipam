package main

import (
	"context"
	"database/sql"
	"errors"
	"flag"
	"fmt"
	"os"
	"strings"

	"github.com/jdbnet/ipam/internal/auth"
	"github.com/jdbnet/ipam/internal/config"
	"github.com/jdbnet/ipam/internal/db"
	"golang.org/x/term"
)

func resetPassword(args []string) int {
	fs := flag.NewFlagSet("reset-password", flag.ContinueOnError)
	password := fs.String("password", "", "New password (prompted securely if omitted)")
	fs.StringVar(password, "p", "", "New password (prompted securely if omitted)")
	generate := fs.Bool("generate", false, "Generate a random password and print it")
	fs.BoolVar(generate, "g", false, "Generate a random password and print it")
	fs.Usage = func() {
		fmt.Fprintln(os.Stderr, "Usage: ipam reset-password EMAIL [--password|-p PASSWORD] [--generate|-g]")
	}
	if err := fs.Parse(args); err != nil {
		return 2
	}
	if fs.NArg() < 1 {
		fmt.Fprintln(os.Stderr, "Email is required.")
		return 1
	}
	email := fs.Arg(0)
	if strings.TrimSpace(email) == "" {
		fmt.Fprintln(os.Stderr, "Email is required.")
		return 1
	}
	if *password != "" && *generate {
		fmt.Fprintln(os.Stderr, "Use either --password or --generate, not both.")
		return 1
	}
	var next string
	var err error
	switch {
	case *generate:
		next, err = auth.TokenURLSafe(16)
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			return 1
		}
	case *password != "":
		next = *password
	default:
		fmt.Fprint(os.Stderr, "New password: ")
		entered, readErr := term.ReadPassword(int(os.Stdin.Fd()))
		fmt.Fprintln(os.Stderr)
		if readErr != nil {
			fmt.Fprintln(os.Stderr, "Password cannot be empty.")
			return 1
		}
		fmt.Fprint(os.Stderr, "Confirm password: ")
		confirm, readErr := term.ReadPassword(int(os.Stdin.Fd()))
		fmt.Fprintln(os.Stderr)
		if readErr != nil || string(entered) != string(confirm) {
			fmt.Fprintln(os.Stderr, "Passwords do not match.")
			return 1
		}
		next = string(entered)
	}
	if next == "" {
		fmt.Fprintln(os.Stderr, "Password cannot be empty.")
		return 1
	}
	cfg := config.Load()
	database, err := db.Open(cfg)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	defer database.Close()
	name, err := updatePassword(context.Background(), database, strings.TrimSpace(email), next)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	fmt.Printf("Password reset for %s (%s).\n", name, email)
	if *generate {
		fmt.Printf("Generated password: %s\n", next)
	}
	return 0
}

func updatePassword(ctx context.Context, database *sql.DB, email, password string) (string, error) {
	var id int64
	var name string
	err := database.QueryRowContext(ctx, `SELECT id, name FROM User WHERE email = ?`, email).Scan(&id, &name)
	if errors.Is(err, sql.ErrNoRows) {
		return "", fmt.Errorf("No user found with email: %s", email)
	}
	if err != nil {
		return "", err
	}
	hash, err := auth.HashPassword(password)
	if err != nil {
		return "", err
	}
	if _, err := database.ExecContext(ctx, `UPDATE User SET password = ? WHERE id = ?`, hash, id); err != nil {
		return "", err
	}
	return name, nil
}
