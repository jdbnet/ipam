package ipam

import (
	"fmt"
	"math"
	"net"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

type FieldDef struct {
	Name      string
	FieldType string
	Required  bool
	Rules     map[string]any
}

func ValidateCustomField(def FieldDef, value any) (bool, string) {
	if isEmptyValue(value) {
		if def.Required {
			name := def.Name
			if name == "" {
				name = "Field"
			}
			return false, name + " is required"
		}
		return true, ""
	}
	fieldType := def.FieldType
	if fieldType == "" {
		fieldType = "text"
	}
	rules := def.Rules
	if rules == nil {
		rules = map[string]any{}
	}
	text := pythonStr(value)

	switch fieldType {
	case "ip_address":
		if net.ParseIP(text) == nil {
			return false, "Invalid IP address format: " + text
		}
	case "email":
		if !emailPattern.MatchString(text) {
			return false, "Invalid email format: " + text
		}
	case "url":
		parsed, err := url.Parse(text)
		if err != nil || parsed.Scheme == "" || parsed.Host == "" {
			return false, "Invalid URL format: " + text
		}
	case "date":
		if _, err := time.Parse("2006-01-02", text); err != nil {
			return false, "Invalid date format. Expected YYYY-MM-DD: " + text
		}
	case "datetime":
		if !parseDateTime(text) {
			return false, "Invalid datetime format. Expected ISO format: " + text
		}
	case "number":
		n, ok := asPyInt(value)
		if !ok {
			return false, "Invalid integer: " + text
		}
		if min, ok := ruleFloat(rules, "min_value"); ok && float64(n) < min {
			return false, fmt.Sprintf("Value must be at least %v", rules["min_value"])
		}
		if max, ok := ruleFloat(rules, "max_value"); ok && float64(n) > max {
			return false, fmt.Sprintf("Value must be at most %v", rules["max_value"])
		}
	case "decimal":
		n, ok := asPyFloat(value)
		if !ok {
			return false, "Invalid decimal number: " + text
		}
		if min, ok := ruleFloat(rules, "min_value"); ok && n < min {
			return false, fmt.Sprintf("Value must be at least %v", rules["min_value"])
		}
		if max, ok := ruleFloat(rules, "max_value"); ok && n > max {
			return false, fmt.Sprintf("Value must be at most %v", rules["max_value"])
		}
	case "boolean":
		if !isBoolish(value) {
			return false, "Invalid boolean value: " + text
		}
	case "select":
		if opts, ok := rules["select_options"]; ok {
			options := stringList(opts)
			if !containsString(options, text) {
				return false, "Value must be one of: " + strings.Join(options, ", ")
			}
		}
	}

	if fieldType == "text" || fieldType == "textarea" || fieldType == "ip_address" || fieldType == "email" || fieldType == "url" {
		length := utf8.RuneCountInString(text)
		if min, ok := ruleFloat(rules, "min_length"); ok && float64(length) < min {
			return false, fmt.Sprintf("Value must be at least %v characters", rules["min_length"])
		}
		if max, ok := ruleFloat(rules, "max_length"); ok && float64(length) > max {
			return false, fmt.Sprintf("Value must be at most %v characters", rules["max_length"])
		}
	}
	if pattern, ok := rules["regex_pattern"].(string); ok && pattern != "" {
		re, err := regexp.Compile(pattern)
		if err == nil {
			loc := re.FindStringIndex(text)
			if loc == nil || loc[0] != 0 {
				return false, "Value does not match required pattern"
			}
		}
	}
	return true, ""
}

func ParseCustomField(fieldType string, value any) any {
	if isEmptyValue(value) {
		return nil
	}
	switch fieldType {
	case "number":
		n, ok := asPyInt(value)
		if !ok {
			return nil
		}
		return n
	case "decimal":
		n, ok := asPyFloat(value)
		if !ok {
			return nil
		}
		return n
	case "boolean":
		if b, ok := value.(bool); ok {
			return b
		}
		switch strings.ToLower(pythonStr(value)) {
		case "true", "1", "yes":
			return true
		case "false", "0", "no":
			return false
		default:
			return nil
		}
	case "date", "datetime":
		return pythonStr(value)
	default:
		return pythonStr(value)
	}
}

func ValidateVLAN(raw string) (int64, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return 0, nil
	}
	n, err := strconv.ParseInt(raw, 10, 64)
	if err != nil {
		return 0, E(400, "VLAN ID must be a valid integer")
	}
	if n < 1 || n > 4094 {
		return 0, E(400, "VLAN ID must be between 1 and 4094")
	}
	return n, nil
}

var emailPattern = regexp.MustCompile(`^[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}$`)

func isEmptyValue(v any) bool {
	if v == nil {
		return true
	}
	s, ok := v.(string)
	return ok && s == ""
}

func pythonStr(v any) string {
	switch t := v.(type) {
	case nil:
		return ""
	case string:
		return t
	case bool:
		if t {
			return "True"
		}
		return "False"
	case int:
		return strconv.Itoa(t)
	case int64:
		return strconv.FormatInt(t, 10)
	case float64:
		if t == math.Trunc(t) {
			return strconv.FormatInt(int64(t), 10)
		}
		return strconv.FormatFloat(t, 'f', -1, 64)
	default:
		if n, ok := t.(interface{ String() string }); ok {
			return n.String()
		}
		return fmt.Sprint(t)
	}
}

func asPyInt(v any) (int64, bool) {
	switch t := v.(type) {
	case int:
		return int64(t), true
	case int64:
		return t, true
	case bool:
		if t {
			return 1, true
		}
		return 0, true
	case float64:
		if t != math.Trunc(t) {
			return 0, false
		}
		return int64(t), true
	case string:
		n, err := strconv.ParseInt(strings.TrimSpace(t), 10, 64)
		return n, err == nil
	default:
		s, ok := v.(interface{ String() string })
		if !ok {
			return 0, false
		}
		n, err := strconv.ParseInt(s.String(), 10, 64)
		return n, err == nil
	}
}

func asPyFloat(v any) (float64, bool) {
	switch t := v.(type) {
	case float64:
		return t, true
	case int:
		return float64(t), true
	case int64:
		return float64(t), true
	case bool:
		if t {
			return 1, true
		}
		return 0, true
	case string:
		n, err := strconv.ParseFloat(strings.TrimSpace(t), 64)
		return n, err == nil
	default:
		s, ok := v.(interface{ String() string })
		if !ok {
			return 0, false
		}
		n, err := strconv.ParseFloat(s.String(), 64)
		return n, err == nil
	}
}

func isBoolish(v any) bool {
	switch t := v.(type) {
	case bool:
		return true
	case string:
		return t == "true" || t == "false" || t == "1" || t == "0"
	case int:
		return t == 0 || t == 1
	case int64:
		return t == 0 || t == 1
	case float64:
		return t == 0 || t == 1
	default:
		s, ok := v.(interface{ String() string })
		if !ok {
			return false
		}
		return s.String() == "0" || s.String() == "1"
	}
}

func ruleFloat(rules map[string]any, key string) (float64, bool) {
	v, ok := rules[key]
	if !ok || v == nil {
		return 0, false
	}
	return asPyFloat(v)
}

func stringList(v any) []string {
	switch t := v.(type) {
	case []string:
		return t
	case []any:
		out := make([]string, 0, len(t))
		for _, item := range t {
			out = append(out, pythonStr(item))
		}
		return out
	default:
		return nil
	}
}

func containsString(list []string, value string) bool {
	for _, item := range list {
		if item == value {
			return true
		}
	}
	return false
}

func parseDateTime(value string) bool {
	value = strings.ReplaceAll(value, "Z", "+00:00")
	layouts := []string{
		time.RFC3339,
		time.RFC3339Nano,
		"2006-01-02T15:04:05Z07:00",
		"2006-01-02T15:04:05.999999Z07:00",
		"2006-01-02T15:04:05",
		"2006-01-02T15:04:05.999999",
		"2006-01-02 15:04:05",
		"2006-01-02 15:04:05Z07:00",
	}
	for _, layout := range layouts {
		if _, err := time.Parse(layout, value); err == nil {
			return true
		}
	}
	return false
}
