// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package payload

import (
	"errors"
	"fmt"
	"strings"
	"testing"
)

func TestPayloadErrorNilReceiver(t *testing.T) {
	var err *Error
	if got := err.Error(); got != string(CodeInternal) {
		t.Fatalf("nil Error.Error() = %q, want %q", got, CodeInternal)
	}
	if err.Unwrap() != nil {
		t.Fatalf("nil Error.Unwrap() = %v, want nil", err.Unwrap())
	}
}

func TestPayloadErrorMessageAndCause(t *testing.T) {
	cause := fmt.Errorf("root cause")
	err := InternalWrap("operation failed", cause)

	if !strings.Contains(err.Error(), "operation failed") {
		t.Fatalf("Error() = %q, want message", err.Error())
	}
	if !strings.Contains(err.Error(), "root cause") {
		t.Fatalf("Error() = %q, want cause text", err.Error())
	}

	var payloadErr *Error
	if !errors.As(err, &payloadErr) {
		t.Fatal("errors.As should find *Error")
	}
	if payloadErr.Unwrap() != cause {
		t.Fatalf("Unwrap() = %v, want cause", payloadErr.Unwrap())
	}
}

func TestPayloadErrorEmptyMessageFallsBackToCode(t *testing.T) {
	err := newCodeError(CodeNotFound, "  ", nil)
	if err.Error() != string(CodeNotFound) {
		t.Fatalf("Error() = %q, want code string", err.Error())
	}
}

func TestCodeOf(t *testing.T) {
	cases := []struct {
		name   string
		err    error
		code   Code
		wantOK bool
	}{
		{"nil", nil, "", false},
		{"plain", fmt.Errorf("plain"), "", false},
		{"invalid_argument", InvalidArgument("bad input"), CodeInvalidArgument, true},
		{"invalid_argument_wrap", InvalidArgumentWrap("parse", fmt.Errorf("json")), CodeInvalidArgument, true},
		{"failed_precondition", FailedPrecondition("state"), CodeFailedPrecondition, true},
		{"failed_precondition_wrap", FailedPreconditionWrap("state", fmt.Errorf("x")), CodeFailedPrecondition, true},
		{"not_found", NotFound("missing"), CodeNotFound, true},
		{"not_found_wrap", NotFoundWrap("missing", fmt.Errorf("x")), CodeNotFound, true},
		{"internal", Internal("boom"), CodeInternal, true},
		{"internal_wrap", InternalWrap("boom", fmt.Errorf("x")), CodeInternal, true},
		{"wrapped_chain", fmt.Errorf("outer: %w", NotFound("inner")), CodeNotFound, true},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			code, ok := CodeOf(tc.err)
			if ok != tc.wantOK || code != tc.code {
				t.Fatalf("CodeOf() = (%q, %v), want (%q, %v)", code, ok, tc.code, tc.wantOK)
			}
		})
	}
}

func TestCodeOfIgnoresNilPayloadErrorInChain(t *testing.T) {
	var nilPayload *Error
	wrapped := fmt.Errorf("wrap: %w", nilPayload)
	if code, ok := CodeOf(wrapped); ok || code != "" {
		t.Fatalf("CodeOf(nil *Error in chain) = (%q, %v), want (_, false)", code, ok)
	}
}
