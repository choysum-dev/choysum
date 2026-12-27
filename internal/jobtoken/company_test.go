// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package jobtoken

import (
	"context"
	"io"
	"log/slog"
	"path/filepath"
	"testing"

	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/grpc/converter"
	"github.com/choysum-dev/choysum/pkg/scope"
	"google.golang.org/grpc/metadata"
	"google.golang.org/protobuf/types/dynamicpb"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

type companyDBScope struct {
	ctx    context.Context
	cfg    *config.Config
	logger *slog.Logger
	db     *gorm.DB
}

func (e *companyDBScope) Run(fn func(scope.Scope) error) error { return fn(e) }
func (e *companyDBScope) Transactor() scope.Transactor {
	return scopetest.NewPassthroughTransactor(e)
}
func (e *companyDBScope) Session() *scope.Session { return &scope.Session{DB: e.db} }
func (e *companyDBScope) WithContext(ctx context.Context) scope.Scope {
	clone := *e
	if ctx == nil {
		ctx = e.ctx
	}
	clone.ctx = ctx
	return &clone
}
func (e *companyDBScope) Context() context.Context {
	if e.ctx != nil {
		return e.ctx
	}
	return context.Background()
}
func (e *companyDBScope) Logger() *slog.Logger   { return e.logger }
func (e *companyDBScope) Config() *config.Config { return e.cfg }
func (e *companyDBScope) FactoryInput() scope.FactoryInput {
	return scopetest.FactoryInputFromConfig(e.cfg)
}

func newCompanyDBScope(t *testing.T) *companyDBScope {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "jobtoken-company.sqlite")), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if err := db.Exec(`CREATE TABLE auth_user (
		id TEXT PRIMARY KEY,
		company_id TEXT,
		active_company_id TEXT,
		enabled_company_ids TEXT
	)`).Error; err != nil {
		t.Fatalf("create auth_user: %v", err)
	}
	cfg := &config.Config{
		Server: config.NewDefaultServerConfig(),
		Auth:   config.NewDefaultAuthConfig(),
		Log:    config.NewDefaultLogConfig(),
	}
	cfg.Auth.InternalKey = "secret"
	return &companyDBScope{
		ctx:    context.Background(),
		cfg:    cfg,
		logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		db:     db,
	}
}

func TestLookupUserCompanyScope(t *testing.T) {
	if active, enabled := LookupUserCompanyScope(nil, "u1"); active != "" || enabled != nil {
		t.Fatalf("nil scope = %q %#v", active, enabled)
	}
	empty := newJobTokenScope("development")
	if active, enabled := LookupUserCompanyScope(empty, "u1"); active != "" || enabled != nil {
		t.Fatalf("missing session = %q %#v", active, enabled)
	}
	if active, enabled := LookupUserCompanyScope(empty, "  "); active != "" || enabled != nil {
		t.Fatalf("blank user = %q %#v", active, enabled)
	}

	noTable := newCompanyDBScope(t)
	if err := noTable.db.Exec(`DROP TABLE auth_user`).Error; err != nil {
		t.Fatal(err)
	}
	if active, enabled := LookupUserCompanyScope(noTable, "u1"); active != "" || enabled != nil {
		t.Fatalf("missing table = %q %#v", active, enabled)
	}

	runtimeScope := newCompanyDBScope(t)
	if active, enabled := LookupUserCompanyScope(runtimeScope, "missing"); active != "" || enabled != nil {
		t.Fatalf("missing user = %q %#v", active, enabled)
	}

	if err := runtimeScope.db.Exec(
		`INSERT INTO auth_user (id, company_id, active_company_id, enabled_company_ids) VALUES (?, ?, ?, ?)`,
		"u-active", "co-home", "co-active", `["co-active","co-home"]`,
	).Error; err != nil {
		t.Fatal(err)
	}
	active, enabled := LookupUserCompanyScope(runtimeScope, "u-active")
	if active != "co-active" || len(enabled) != 2 || enabled[0] != "co-active" || enabled[1] != "co-home" {
		t.Fatalf("active scope = %q %#v", active, enabled)
	}

	if err := runtimeScope.db.Exec(
		`INSERT INTO auth_user (id, company_id, active_company_id, enabled_company_ids) VALUES (?, ?, ?, ?)`,
		"u-home", "co-home", "", `[]`,
	).Error; err != nil {
		t.Fatal(err)
	}
	active, enabled = LookupUserCompanyScope(runtimeScope, "u-home")
	if active != "co-home" || len(enabled) != 1 || enabled[0] != "co-home" {
		t.Fatalf("fallback company = %q %#v", active, enabled)
	}
}

func TestAttachUserCompanyMetadataAndIssue(t *testing.T) {
	AttachUserCompanyMetadata(nil, "u1", nil)

	runtimeScope := newCompanyDBScope(t)
	if err := runtimeScope.db.Exec(
		`INSERT INTO auth_user (id, company_id, active_company_id, enabled_company_ids) VALUES (?, ?, ?, ?)`,
		"u-1", "co-1", "co-1", `["co-1"]`,
	).Error; err != nil {
		t.Fatal(err)
	}

	meta := map[string]interface{}{"purpose": "task_job"}
	AttachUserCompanyMetadata(runtimeScope, "u-1", meta)
	if meta["activeCompanyId"] != "co-1" {
		t.Fatalf("metadata = %#v", meta)
	}
	AttachUserCompanyMetadata(runtimeScope, "missing", meta)
	if meta["activeCompanyId"] != "co-1" {
		t.Fatalf("missing user mutated metadata: %#v", meta)
	}

	methodDesc, err := MethodDesc()
	if err != nil {
		t.Fatalf("MethodDesc: %v", err)
	}
	fakeAuth := &fakeAuthenticator{issueToken: "issued", issueExp: 999}
	handler := NewService(runtimeScope, fakeAuth).unaryHandler(methodDesc)
	req := dynamicpb.NewMessage(methodDesc.Input())
	if err := converter.MapToMessage(map[string]interface{}{
		"job_id":               "job-1",
		"target_app":           "meta",
		"full_method":          "meta.MetaModuleOperation/Execute",
		"scheduler_user_id":    "u-1",
		"triggered_by_user_id": "u-2",
		"attempt":              int64(1),
		"ttl_ms":               int64(5000),
	}, req); err != nil {
		t.Fatalf("MapToMessage: %v", err)
	}
	if _, err := handler(metadata.NewIncomingContext(context.Background(), metadata.Pairs(internalKeyHeader, "secret")), req); err != nil {
		t.Fatalf("unaryHandler: %v", err)
	}
	if fakeAuth.lastMeta["activeCompanyId"] != "co-1" {
		t.Fatalf("issued metadata = %#v", fakeAuth.lastMeta)
	}
}

func TestParseCompanyIDsGuards(t *testing.T) {
	if got := parseCompanyIDs(nil); got != nil {
		t.Fatalf("nil = %#v", got)
	}
	if got := parseCompanyIDs([]byte("null")); got != nil {
		t.Fatalf("null = %#v", got)
	}
	if got := parseCompanyIDs([]byte(`[" a ", "", "a", 1]`)); len(got) != 1 || got[0] != "a" {
		t.Fatalf("mixed = %#v", got)
	}
	if got := parseCompanyIDs([]byte(`{"no":"array"}`)); got != nil {
		t.Fatalf("object = %#v", got)
	}
}
