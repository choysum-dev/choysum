// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package middleware

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/scope"
)

type logScope struct {
	buf bytes.Buffer
}

func (e *logScope) Run(fn func(scope.Scope) error) error { return fn(e) }
func (e *logScope) Transactor() scope.Transactor {
	return scopetest.NewPassthroughTransactor(e)
}
func (e *logScope) Session() *scope.Session                 { return nil }
func (e *logScope) WithContext(context.Context) scope.Scope { return e }
func (e *logScope) Context() context.Context                { return context.Background() }
func (e *logScope) Logger() *slog.Logger {
	return slog.New(slog.NewTextHandler(&e.buf, nil))
}
func (e *logScope) Config() *config.Config { return &config.Config{} }
func (e *logScope) FactoryInput() scope.FactoryInput {
	return scopetest.FactoryInputFromConfig(e.Config())
}

type failResponseWriter struct {
	header http.Header
}

func (w *failResponseWriter) Header() http.Header {
	if w.header == nil {
		w.header = http.Header{}
	}
	return w.header
}

func (w *failResponseWriter) Write([]byte) (int, error) {
	return 0, errors.New("write boom")
}

func (w *failResponseWriter) WriteHeader(int) {}

func TestFormatHTTPErrorLogsJSONWriteFailure(t *testing.T) {
	req := httptest.NewRequest(http.MethodGet, "/api/x", nil)
	runtimeScope := &logScope{}
	FormatHTTPError(&failResponseWriter{}, req, errors.New("plain"), JSONResponseFormat, runtimeScope)
	FormatHTTPError(&failResponseWriter{}, req, errors.New("plain"), ResponseFormat(99), runtimeScope)
	if strings.Count(runtimeScope.buf.String(), "json response write failed") != 2 {
		t.Fatalf("logs = %q", runtimeScope.buf.String())
	}
}
