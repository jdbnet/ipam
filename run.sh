#!/bin/bash
set -e

echo "Building frontend UI..."
cd frontend
npm install
npm run build
cd ..

echo "Building server..."
go build -o ipam ./cmd/ipam

echo "Starting server..."
./ipam
