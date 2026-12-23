// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package service

import (
	"context"
	"database/sql"
	"io"
	"log/slog"
	"path/filepath"
	"testing"

	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/rs/xid"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

type setupIdentityScope struct {
	ctx     context.Context
	session *scope.Session
}

func (s *setupIdentityScope) Run(fn func(scope.Scope) error) error { return fn(s) }
func (s *setupIdentityScope) Transactor() scope.Transactor {
	return scopetest.NewPassthroughTransactor(s)
}
func (s *setupIdentityScope) Session() *scope.Session { return s.session }
func (s *setupIdentityScope) WithContext(ctx context.Context) scope.Scope {
	return &setupIdentityScope{ctx: ctx, session: s.session}
}
func (s *setupIdentityScope) Context() context.Context {
	if s.ctx != nil {
		return s.ctx
	}
	return context.Background()
}
func (s *setupIdentityScope) Logger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}
func (s *setupIdentityScope) Config() *config.Config { return &config.Config{} }
func (s *setupIdentityScope) FactoryInput() scope.FactoryInput {
	return scopetest.FactoryInputFromConfig(s.Config())
}

func seedSetupChoybot(t *testing.T) (scope.Scope, string) {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "setup-id.sqlite")), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if err := db.AutoMigrate(&meta.Module{}, &modmeta.ModelData{}, &meta.Model{}); err != nil {
		t.Fatalf("AutoMigrate: %v", err)
	}
	userID := "choybot-" + xid.New().String()
	companyID := "co-" + xid.New().String()
	if err := db.Create(&meta.Module{Name: "auth", Status: meta.Installed, Version: "1.0.0"}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&modmeta.ModelData{
		Module: "auth", Name: "user_choybot", Application: "auth",
		ModelName: "User", ModelId: xid.New().String(), ResID: userID,
	}).Error; err != nil {
		t.Fatal(err)
	}
	table := "auth_user_setup_id"
	if err := db.Create(&meta.Model{
		BaseModel:   meta.BaseModel{Id: sql.NullString{String: xid.New().String(), Valid: true}},
		Name:        "User",
		Application: "auth",
		ModelTable:  table,
		Path:        "@/auth/service/models/user.ts",
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`CREATE TABLE "` + table + `" (id TEXT PRIMARY KEY, company_id TEXT)`).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`INSERT INTO "`+table+`" (id, company_id) VALUES (?, ?)`, userID, companyID).Error; err != nil {
		t.Fatal(err)
	}
	return &setupIdentityScope{ctx: context.Background(), session: &scope.Session{DB: db}}, userID
}

func TestInjectAnonymousSetupIdentityStampsCompleteInitialSetup(t *testing.T) {
	runtimeScope, userID := seedSetupChoybot(t)
	jsCtx := map[string]any{
		"identity": map[string]any{},
		"ctx":      map[string]any{},
	}
	injectAnonymousSetupIdentity(context.Background(), runtimeScope, jsCtx, "/auth.User/CompleteInitialSetup")
	identity := jsCtx["identity"].(map[string]any)
	if identity["userId"] != userID {
		t.Fatalf("identity = %#v, want %s", identity, userID)
	}
}

func TestInjectAnonymousSetupIdentitySkipsLogin(t *testing.T) {
	runtimeScope, _ := seedSetupChoybot(t)
	jsCtx := map[string]any{
		"identity": map[string]any{},
		"ctx":      map[string]any{},
	}
	injectAnonymousSetupIdentity(context.Background(), runtimeScope, jsCtx, "/auth.User/Login")
	identity := jsCtx["identity"].(map[string]any)
	if _, ok := identity["userId"]; ok && identity["userId"] != "" && identity["userId"] != nil {
		t.Fatalf("login must stay anonymous, got %#v", identity)
	}
}

func TestInjectAnonymousSetupIdentityPreservesSession(t *testing.T) {
	runtimeScope, _ := seedSetupChoybot(t)
	jsCtx := map[string]any{
		"identity": map[string]any{"userId": "human-1"},
		"ctx":      map[string]any{},
	}
	injectAnonymousSetupIdentity(context.Background(), runtimeScope, jsCtx, "/auth.User/CompleteInitialSetup")
	identity := jsCtx["identity"].(map[string]any)
	if identity["userId"] != "human-1" {
		t.Fatalf("session identity overwritten: %#v", identity)
	}
}
