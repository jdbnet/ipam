package ipam

import "fmt"

type Error struct {
	Status  int
	Message string
}

func (e *Error) Error() string { return e.Message }

func E(status int, message string) *Error {
	return &Error{Status: status, Message: message}
}

func Errorf(status int, format string, args ...any) *Error {
	return E(status, fmt.Sprintf(format, args...))
}
