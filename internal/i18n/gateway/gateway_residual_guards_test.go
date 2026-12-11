// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package i18ngateway

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func TestInstalledModulesByAppErrorsAndDedupes(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "catalog-err.db")), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&meta.Module{}); err != nil {
		t.Fatal(err)
	}
	rs := &catalogTestScope{
		ctx:     context.Background(),
		logger:  slog.New(slog.NewTextHandler(io.Discard, nil)),
		session: &scope.Session{DB: db},
	}
	prev := queryInstalledModulesFn
	t.Cleanup(func() { queryInstalledModulesFn = prev })
	queryInstalledModulesFn = func(_ *scope.Session) ([]meta.Module, error) {
		return nil, errors.New("list installed modules: forced")
	}
	if _, err := installedModulesByApp(rs); err == nil || err.Error() != "list installed modules: list installed modules: forced" {
		t.Fatalf("installedModulesByApp() = %v", err)
	}

	queryInstalledModulesFn = func(_ *scope.Session) ([]meta.Module, error) {
		return []meta.Module{
			{Name: "auth", ApplicationStr: "", Status: meta.Installed},
			{Name: "", ApplicationStr: "auth", Status: meta.Installed},
			{Name: "auth", ApplicationStr: "auth", Status: meta.Installed},
			{Name: "auth", ApplicationStr: "auth", Status: meta.Installed},
		}, nil
	}
	byApp, err := installedModulesByApp(rs)
	if err != nil {
		t.Fatal(err)
	}
	if len(byApp["auth"]) != 1 {
		t.Fatalf("deduped modules = %#v", byApp["auth"])
	}
}

func TestRegisterHandlersWithRuntimeScope(t *testing.T) {
	mux := http.NewServeMux()
	rs := &catalogTestScope{
		ctx:     context.Background(),
		logger:  slog.New(slog.NewTextHandler(io.Discard, nil)),
		session: &scope.Session{DB: mustGatewaySQLite(t)},
	}
	RegisterHandlers(mux, rs)
	rr := httptest.NewRecorder()
	mux.ServeHTTP(rr, httptest.NewRequest(http.MethodGet, "/web/i18n/translations", nil))
	if rr.Code != http.StatusBadRequest {
		t.Fatalf("status = %d", rr.Code)
	}
}

func TestTranslationsModulesByAppErrorAndAllFetchFail(t *testing.T) {
	h := &handler{
		listModules: func() (map[string][]string, error) {
			return nil, errors.New("modules boom")
		},
	}
	rr := httptest.NewRecorder()
	h.serveTranslations(rr, httptest.NewRequest(http.MethodGet, "/web/i18n/translations?lang=zh_CN", nil))
	if rr.Code != http.StatusInternalServerError {
		t.Fatalf("modules error status = %d body=%s", rr.Code, rr.Body.String())
	}

	h2 := &handler{
		listModules: func() (map[string][]string, error) {
			return map[string][]string{"auth": {"auth"}, "web": {"web"}}, nil
		},
		fetch: func(ctx context.Context, app, lang string, moduleNames []string) (*appTranslations, error) {
			return nil, errors.New("dial " + app)
		},
	}
	rr2 := httptest.NewRecorder()
	h2.serveTranslations(rr2, httptest.NewRequest(http.MethodGet, "/web/i18n/translations?lang=zh_CN", nil))
	if rr2.Code != http.StatusBadGateway {
		t.Fatalf("all fail status = %d body=%s", rr2.Code, rr2.Body.String())
	}
	var body map[string]any
	if err := json.Unmarshal(rr2.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body["error"] == nil {
		t.Fatalf("body = %#v", body)
	}
}

func TestHandlerDefaultPathsAndNilLogger(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "handler.db")), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	rs := &catalogTestScope{
		ctx:     context.Background(),
		logger:  nil,
		session: &scope.Session{DB: db},
	}
	h := &handler{runtimeScope: rs}
	if _, err := h.modulesByApp(); err != nil {
		t.Fatalf("modulesByApp: %v", err)
	}
	if h.logger() == nil {
		t.Fatal("nil scope logger should fall back to slog.Default()")
	}
	withLogger := &catalogTestScope{
		ctx:     context.Background(),
		logger:  slog.New(slog.NewTextHandler(io.Discard, nil)),
		session: &scope.Session{DB: db},
	}
	if got := (&handler{runtimeScope: withLogger}).logger(); got == nil {
		t.Fatal("scope logger should be returned")
	}
	if _, err := h.fetchApp(context.Background(), "auth", "zh_CN", nil); err == nil {
		t.Fatal("fetchApp without gRPC should error")
	}
}

type gatewayPassthroughScope struct {
	catalogTestScope
	transactor scope.Transactor
}

func (s *gatewayPassthroughScope) Transactor() scope.Transactor { return s.transactor }

func mustGatewaySQLite(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "gw.db")), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	return db
}

func TestHandlerListModulesUsesInstalledModules(t *testing.T) {
	db := mustGatewaySQLite(t)
	if err := db.AutoMigrate(&meta.Module{}); err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&meta.Module{Name: "auth", ApplicationStr: "auth", Status: meta.Installed}).Error; err != nil {
		t.Fatal(err)
	}
	base := &catalogTestScope{
		ctx:     context.Background(),
		logger:  slog.New(slog.NewTextHandler(io.Discard, nil)),
		session: &scope.Session{DB: db},
	}
	rs := &gatewayPassthroughScope{
		catalogTestScope: *base,
		transactor:       scopetest.NewPassthroughTransactor(base),
	}
	h := &handler{runtimeScope: rs}
	byApp, err := h.modulesByApp()
	if err != nil || len(byApp["auth"]) != 1 {
		t.Fatalf("byApp = %#v err=%v", byApp, err)
	}
}
