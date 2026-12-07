// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package defaultscope

import (
	"bytes"
	"context"
	"log/slog"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/scope"
)

// envOnlyFactoryInput implements scope.FactoryInput but not scope.DatabaseInput.
type envOnlyFactoryInput struct{}

func (envOnlyFactoryInput) Environment() string { return "default" }

func TestDefaultScopeFactoryUnavailableReasons(t *testing.T) {
	t.Parallel()

	t.Run("database input unavailable", func(t *testing.T) {
		t.Parallel()
		var buffer bytes.Buffer
		logger := slog.New(slog.NewTextHandler(&buffer, nil))

		created := scope.NewScopeByName("default", context.Background(), envOnlyFactoryInput{}, logger)
		if created != nil {
			t.Fatalf("expected nil scope, got %#v", created)
		}
		output := buffer.String()
		if !strings.Contains(output, "database input unavailable") {
			t.Fatalf("expected database input unavailable log, got %q", output)
		}
	})

	t.Run("database input unavailable without logger", func(t *testing.T) {
		t.Parallel()
		created := scope.NewScopeByName("default", context.Background(), envOnlyFactoryInput{}, nil)
		if created != nil {
			t.Fatalf("expected nil scope, got %#v", created)
		}
	})

	t.Run("whitespace dialect and dsn", func(t *testing.T) {
		t.Parallel()
		cfg := &config.Config{Db: &config.DbConfig{Dialect: "  ", DSN: "\t"}}
		got, reason := newDefaultScopeFromInputWithReason(context.Background(), scopetest.FactoryInputFromConfig(cfg), testLogger())
		if got != nil || reason != defaultScopeUnavailableReasonMissingDatabaseConfig {
			t.Fatalf("got scope=%#v reason=%q", got, reason)
		}
	})
}

func TestWithContextNilContextPreservesScopeContext(t *testing.T) {
	t.Parallel()
	parentCtx := context.WithValue(context.Background(), "k", "v")
	runtimeScope := &defaultScope{ctx: parentCtx, logger: testLogger()}
	child := runtimeScope.WithContext(nil).(*defaultScope)
	if child.Context() != parentCtx {
		t.Fatalf("nil ctx override: got %v want parent %v", child.Context(), parentCtx)
	}
}
