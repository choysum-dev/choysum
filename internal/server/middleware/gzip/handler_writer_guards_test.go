// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package gzipmiddleware

import (
	"bytes"
	"compress/gzip"
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/scope"
)

type gzipLogScope struct {
	buf bytes.Buffer
}

func (e *gzipLogScope) Run(func(scope.Scope) error) error { return nil }

func (e *gzipLogScope) Transactor() scope.Transactor {
	return scopetest.NewPassthroughTransactor(e)
}

func (e *gzipLogScope) Session() *scope.Session { return nil }

func (e *gzipLogScope) WithContext(context.Context) scope.Scope { return e }

func (e *gzipLogScope) Context() context.Context { return context.Background() }

func (e *gzipLogScope) Logger() *slog.Logger {
	return slog.New(slog.NewTextHandler(&e.buf, nil))
}

func (e *gzipLogScope) Config() *config.Config { return nil }

func (e *gzipLogScope) FactoryInput() scope.FactoryInput {
	return scopetest.FactoryInputFromConfig(e.Config())
}

func TestGzipHandlerFallsBackWhenWriterCreationFails(t *testing.T) {
	orig := newGzipWriterLevel
	newGzipWriterLevel = func(io.Writer, int) (*gzip.Writer, error) {
		return nil, errors.New("gzip writer failed")
	}
	t.Cleanup(func() { newGzipWriterLevel = orig })

	logScope := &gzipLogScope{}
	handler := NewGzipHandler(logScope)
	recorder := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodGet, "/api", nil)
	request.Header.Set("Accept-Encoding", "gzip")

	handler.Handler(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("plain-fallback"))
	})).ServeHTTP(recorder, request)

	if recorder.Header().Get("Content-Encoding") != "" {
		t.Fatalf("Content-Encoding = %q, want empty fallback", recorder.Header().Get("Content-Encoding"))
	}
	if recorder.Body.String() != "plain-fallback" {
		t.Fatalf("body = %q", recorder.Body.String())
	}
	if !strings.Contains(logScope.buf.String(), "gzip writer creation failed") {
		t.Fatalf("logs = %q", logScope.buf.String())
	}
}
