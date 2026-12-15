package server

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
)

func (s *Server) mcp(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "POST only"})
		return
	}
	user, err := s.authenticate(r)
	if err != nil {
		s.internal(w, err)
		return
	}
	if user == nil {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "Unauthorized"})
		return
	}
	if !user.Allows("use_mcp") {
		writeJSON(w, http.StatusForbidden, map[string]any{"error": "Permission denied", "permission": "use_mcp"})
		return
	}
	var req struct {
		JSONRPC string          `json:"jsonrpc"`
		ID      any             `json:"id"`
		Method  string          `json:"method"`
		Params  json.RawMessage `json:"params"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeRPCError(w, nil, -32700, "Parse error")
		return
	}
	if req.ID == nil || strings.HasPrefix(req.Method, "notifications/") {
		w.WriteHeader(http.StatusAccepted)
		return
	}
	switch req.Method {
	case "initialize":
		writeRPC(w, req.ID, map[string]any{
			"protocolVersion": "2025-03-26",
			"capabilities":    map[string]any{"tools": map[string]any{}},
			"serverInfo":      map[string]string{"name": "ipam", "version": s.cfg.Version},
		})
	case "ping":
		writeRPC(w, req.ID, map[string]any{})
	case "tools/list":
		writeRPC(w, req.ID, map[string]any{"tools": mcpTools()})
	case "tools/call":
		var params struct {
			Name      string         `json:"name"`
			Arguments map[string]any `json:"arguments"`
		}
		if len(req.Params) > 0 {
			_ = json.Unmarshal(req.Params, &params)
		}
		text, denied, callErr := s.mcpCall(r, user, params.Name, params.Arguments)
		if callErr != nil {
			writeRPCError(w, req.ID, -32603, callErr.Error())
			return
		}
		writeRPC(w, req.ID, map[string]any{
			"content": []map[string]string{{"type": "text", "text": text}},
			"isError": denied,
		})
	default:
		writeRPCError(w, req.ID, -32601, "Method not found")
	}
}

func (s *Server) mcpCall(r *http.Request, user *currentUser, name string, args map[string]any) (string, bool, error) {
	tool, ok := mcpToolByName(name)
	if !ok {
		return "Unknown tool " + name, true, nil
	}
	if tool.permission != "" && !user.Allows(tool.permission) {
		return "Permission denied: " + tool.permission, true, nil
	}
	payload, err := tool.run(r, s, args)
	if err != nil {
		return "", false, err
	}
	raw, err := json.MarshalIndent(payload, "", "  ")
	if err != nil {
		return "", false, err
	}
	return string(raw), false, nil
}

type mcpTool struct {
	name, description, permission string
	schema                        map[string]any
	run                           func(r *http.Request, s *Server, args map[string]any) (any, error)
}

func mcpTools() []map[string]any {
	out := make([]map[string]any, 0, len(mcpCatalog()))
	for _, tool := range mcpCatalog() {
		out = append(out, map[string]any{
			"name":        tool.name,
			"description": tool.description,
			"inputSchema": tool.schema,
		})
	}
	return out
}

func mcpToolByName(name string) (mcpTool, bool) {
	for _, tool := range mcpCatalog() {
		if tool.name == name {
			return tool, true
		}
	}
	return mcpTool{}, false
}

func mcpCatalog() []mcpTool {
	object := func(props map[string]any, required ...string) map[string]any {
		schema := map[string]any{"type": "object", "properties": props}
		if len(required) > 0 {
			schema["required"] = required
		}
		return schema
	}
	idSchema := object(map[string]any{"id": map[string]string{"type": "integer"}}, "id")
	return []mcpTool{
		{
			name: "list_subnets", description: "List subnets in this workspace.", permission: "view_subnet",
			schema: object(map[string]any{}),
			run: func(r *http.Request, s *Server, _ map[string]any) (any, error) {
				rows, err := s.db.QueryContext(r.Context(), `SELECT id, name, cidr, site FROM Subnet ORDER BY name`)
				if err != nil {
					return nil, err
				}
				defer rows.Close()
				items := []map[string]any{}
				for rows.Next() {
					var id int64
					var name, cidr string
					var site sql.NullString
					if err := rows.Scan(&id, &name, &cidr, &site); err != nil {
						return nil, err
					}
					items = append(items, map[string]any{"id": id, "name": name, "cidr": cidr, "site": strPtr(site)})
				}
				return map[string]any{"items": items}, rows.Err()
			},
		},
		{
			name: "get_subnet", description: "Get one subnet by id.", permission: "view_subnet",
			schema: idSchema,
			run: func(r *http.Request, s *Server, args map[string]any) (any, error) {
				id, ok := intVal(args["id"])
				if !ok {
					return map[string]string{"error": "id is required"}, nil
				}
				var name, cidr string
				var site sql.NullString
				err := s.db.QueryRowContext(r.Context(), `SELECT name, cidr, site FROM Subnet WHERE id = ?`, id).Scan(&name, &cidr, &site)
				if errors.Is(err, sql.ErrNoRows) {
					return map[string]string{"error": "Subnet not found"}, nil
				}
				if err != nil {
					return nil, err
				}
				return map[string]any{"id": id, "name": name, "cidr": cidr, "site": strPtr(site)}, nil
			},
		},
		{
			name: "list_devices", description: "List devices.", permission: "view_devices",
			schema: object(map[string]any{}),
			run: func(r *http.Request, s *Server, _ map[string]any) (any, error) {
				rows, err := s.db.QueryContext(r.Context(), `SELECT id, name, description FROM Device ORDER BY name`)
				if err != nil {
					return nil, err
				}
				defer rows.Close()
				items := []map[string]any{}
				for rows.Next() {
					var id int64
					var name string
					var description sql.NullString
					if err := rows.Scan(&id, &name, &description); err != nil {
						return nil, err
					}
					items = append(items, map[string]any{"id": id, "name": name, "description": strPtr(description)})
				}
				return map[string]any{"items": items}, rows.Err()
			},
		},
		{
			name: "search", description: "Search subnets, devices, and addresses.", permission: "",
			schema: object(map[string]any{"q": map[string]string{"type": "string"}}, "q"),
			run: func(r *http.Request, s *Server, args map[string]any) (any, error) {
				q := strings.TrimSpace(strVal(args["q"]))
				pattern := "%" + q + "%"
				subnets := []map[string]any{}
				rows, err := s.db.QueryContext(r.Context(), `SELECT id, name, cidr FROM Subnet WHERE name LIKE ? OR cidr LIKE ? ORDER BY name LIMIT 20`, pattern, pattern)
				if err != nil {
					return nil, err
				}
				for rows.Next() {
					var id int64
					var name, cidr string
					if err := rows.Scan(&id, &name, &cidr); err != nil {
						rows.Close()
						return nil, err
					}
					subnets = append(subnets, map[string]any{"id": id, "name": name, "cidr": cidr})
				}
				rows.Close()
				devices := []map[string]any{}
				rows, err = s.db.QueryContext(r.Context(), `SELECT id, name FROM Device WHERE name LIKE ? ORDER BY name LIMIT 20`, pattern)
				if err != nil {
					return nil, err
				}
				defer rows.Close()
				for rows.Next() {
					var id int64
					var name string
					if err := rows.Scan(&id, &name); err != nil {
						return nil, err
					}
					devices = append(devices, map[string]any{"id": id, "name": name})
				}
				return map[string]any{"subnets": subnets, "devices": devices}, rows.Err()
			},
		},
	}
}

func writeRPC(w http.ResponseWriter, id, result any) {
	writeJSON(w, http.StatusOK, map[string]any{"jsonrpc": "2.0", "id": id, "result": result})
}

func writeRPCError(w http.ResponseWriter, id any, code int, message string) {
	writeJSON(w, http.StatusOK, map[string]any{
		"jsonrpc": "2.0",
		"id":      id,
		"error":   map[string]any{"code": code, "message": message},
	})
}
