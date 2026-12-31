// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package backend

import (
	"context"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"testing"

	_ "github.com/choysum-dev/choysum/internal/defaultengine"
	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/auth"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/jsengine"
	"github.com/choysum-dev/choysum/pkg/jsexecutor"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/rs/xid"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

type unitTxExecuteScope struct {
	ctx context.Context
	db  *gorm.DB
	cfg *config.Config
}

func (s *unitTxExecuteScope) Run(fn func(scope.Scope) error) error { return fn(s) }
func (s *unitTxExecuteScope) Session() *scope.Session {
	if s == nil || s.db == nil {
		return nil
	}
	return &scope.Session{DB: s.db.WithContext(s.Context())}
}
func (s *unitTxExecuteScope) WithContext(ctx context.Context) scope.Scope {
	clone := *s
	clone.ctx = ctx
	return &clone
}
func (s *unitTxExecuteScope) Context() context.Context {
	if s != nil && s.ctx != nil {
		return s.ctx
	}
	return context.Background()
}
func (s *unitTxExecuteScope) Logger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}
func (s *unitTxExecuteScope) Transactor() scope.Transactor {
	return scopetest.NewPassthroughTransactor(s)
}
func (s *unitTxExecuteScope) FactoryInput() scope.FactoryInput {
	return scopetest.FactoryInputFromConfig(s.cfg)
}

func TestRunOneAppBackendTestsUnitTxSessionBranches(t *testing.T) {
	saveRunOneAppBackendHooks(t)
	oldAuth := newQuickJSAuthenticatorHook
	t.Cleanup(func() { newQuickJSAuthenticatorHook = oldAuth })

	okReport := map[string]any{"total": 1, "passed": 1, "failed": 0, "cases": []any{map[string]any{"name": "ok", "ok": true, "durationMs": 1}}}
	engineName := testEngineName(t, "unit-tx-session")
	registerTestJsEngineFactory(engineName, func() (jsengine.JsEngine, error) {
		return &testReportJsEngine{result: okReport}, nil
	})

	openScope := func(t *testing.T, authEnabled bool) *unitTxExecuteScope {
		t.Helper()
		db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "unit-tx-exec.sqlite")), &gorm.Config{})
		if err != nil {
			t.Fatalf("open sqlite: %v", err)
		}
		dist := filepath.Join(t.TempDir(), "dist")
		writeFileOrFatal(t, filepath.Join(dist, "apps", "auth", "index.js"), "// app")
		writeFileOrFatal(t, filepath.Join(dist, "apps", "auth", "tests.js"), "// tests")
		cfg := &config.Config{
			ModulesPath: t.TempDir(),
			DistPath:    dist,
			Compile:     &config.CompileConfig{BundleMode: "application"},
			Server:      &config.ServerConfig{JsEngineFactory: engineName},
		}
		if authEnabled {
			cfg.Auth = &config.AuthConfig{Enabled: true}
		}
		return &unitTxExecuteScope{ctx: context.Background(), db: db, cfg: cfg}
	}

	prepare := func(runtimeScope *unitTxExecuteScope) {
		executeBackendHook = nil
		startInProcessGrpcHarnessHook = func(context.Context, scope.Scope) (*inProcessGrpcHarness, error) {
			return &inProcessGrpcHarness{}, nil
		}
		prepareBackendHook = func(context.Context, scope.Scope, string, string, bool, jsexecutor.JsExecutor) (func(), error) {
			return func() {}, nil
		}
		useTestScope(runtimeScope)
	}

	t.Run("auth disabled uses dummy token", func(t *testing.T) {
		runtimeScope := openScope(t, false)
		prepare(runtimeScope)
		failed, err := RunOneAppBackendTests(context.Background(), runtimeScope, "auth", t.TempDir(), "sqlite", "", "", false, "", "", false, false)
		if failed || err != nil {
			t.Fatalf("expected success, failed=%v err=%v", failed, err)
		}
	})

	t.Run("auth enabled mints bootstrap admin company claims", func(t *testing.T) {
		runtimeScope := openScope(t, true)
		prepare(runtimeScope)
		if err := runtimeScope.db.AutoMigrate(&meta.Module{}, &modmeta.ModelData{}, &meta.Model{}); err != nil {
			t.Fatalf("AutoMigrate: %v", err)
		}
		seedAuthInstalled(t, runtimeScope.db)
		userID := xid.New().String()
		companyID := xid.New().String()
		seedUserAdminMapping(t, runtimeScope.db, userID)
		table := "auth_user_unit_tx"
		seedAuthUserModel(t, runtimeScope.db, table)
		createUserTable(t, runtimeScope.db, table)
		if err := runtimeScope.db.Exec(`INSERT INTO "`+table+`" (id, company_id) VALUES (?, ?)`, userID, companyID).Error; err != nil {
			t.Fatalf("insert user: %v", err)
		}

		var gotUser string
		var gotMeta map[string]interface{}
		newQuickJSAuthenticatorHook = func(scope.Scope) (auth.Authenticator, error) {
			return &fakeAuthenticator{createTokensFn: func(_ context.Context, userID string, metadata map[string]interface{}) (*auth.TokenPair, error) {
				gotUser = userID
				gotMeta = metadata
				return &auth.TokenPair{AccessToken: "admin-token"}, nil
			}}, nil
		}
		failed, err := RunOneAppBackendTests(context.Background(), runtimeScope, "auth", t.TempDir(), "sqlite", "", "", false, "", "", false, false)
		if failed || err != nil {
			t.Fatalf("expected success, failed=%v err=%v", failed, err)
		}
		if gotUser != userID {
			t.Fatalf("token user = %s, want %s", gotUser, userID)
		}
		if gotMeta["activeCompanyId"] != companyID {
			t.Fatalf("company meta = %#v", gotMeta)
		}
	})

	t.Run("auth identity lookup error is returned", func(t *testing.T) {
		runtimeScope := openScope(t, true)
		prepare(runtimeScope)
		if err := runtimeScope.db.Exec(`CREATE TABLE meta_module (id TEXT)`).Error; err != nil {
			t.Fatalf("create broken module table: %v", err)
		}
		newQuickJSAuthenticatorHook = func(scope.Scope) (auth.Authenticator, error) {
			return &fakeAuthenticator{}, nil
		}
		_, err := RunOneAppBackendTests(context.Background(), runtimeScope, "auth", t.TempDir(), "sqlite", "", "", false, "", "", false, false)
		if err == nil {
			t.Fatal("expected identity lookup failure")
		}
	})

	t.Run("begin unit tx error is wrapped", func(t *testing.T) {
		runtimeScope := openScope(t, false)
		prepare(runtimeScope)
		sqlDB, err := runtimeScope.db.DB()
		if err != nil {
			t.Fatalf("sql db: %v", err)
		}
		if err := sqlDB.Close(); err != nil {
			t.Fatalf("close: %v", err)
		}
		failed, err := RunOneAppBackendTests(context.Background(), runtimeScope, "auth", t.TempDir(), "sqlite", "", "", false, "", "", false, false)
		if failed || err == nil {
			t.Fatalf("expected begin error, failed=%v err=%v", failed, err)
		}
	})

	t.Run("execute error after unit tx is wrapped", func(t *testing.T) {
		runtimeScope := openScope(t, false)
		prepare(runtimeScope)
		engineNameErr := testEngineName(t, "unit-tx-exec-err")
		registerTestJsEngineFactory(engineNameErr, func() (jsengine.JsEngine, error) {
			return &testReportJsEngine{executeErr: os.ErrInvalid}, nil
		})
		runtimeScope.cfg.Server.JsEngineFactory = engineNameErr
		failed, err := RunOneAppBackendTests(context.Background(), runtimeScope, "auth", t.TempDir(), "sqlite", "", "", false, "", "", false, false)
		if !failed || err == nil {
			t.Fatalf("expected execute error, failed=%v err=%v", failed, err)
		}
	})

	t.Run("quickjs engine registers restart helper", func(t *testing.T) {
		runtimeScope := openScope(t, true)
		prepare(runtimeScope)
		runtimeScope.cfg.Server.JsEngineFactory = "quickjs"
		newQuickJSAuthenticatorHook = func(scope.Scope) (auth.Authenticator, error) {
			return &fakeAuthenticator{}, nil
		}
		writeFileOrFatal(t, filepath.Join(runtimeScope.cfg.DistPath, "apps", "auth", "index.js"), "")
		writeFileOrFatal(t, filepath.Join(runtimeScope.cfg.DistPath, "apps", "auth", "tests.js"), `
globalThis.__tests__ = {
  Run: async (options) => globalThis.__choysum_test_run__(options),
};
test('unit-tx-ok', async () => {
  await $choysum.unit.restartTransaction();
});
`)
		failed, err := RunOneAppBackendTests(context.Background(), runtimeScope, "auth", t.TempDir(), "sqlite", "", "", false, "", "", false, false)
		if failed || err != nil {
			t.Fatalf("expected quickjs success, failed=%v err=%v", failed, err)
		}
	})

	t.Run("quickjs engine restarts without auth", func(t *testing.T) {
		runtimeScope := openScope(t, false)
		prepare(runtimeScope)
		runtimeScope.cfg.Server.JsEngineFactory = "quickjs"
		writeFileOrFatal(t, filepath.Join(runtimeScope.cfg.DistPath, "apps", "auth", "index.js"), "")
		writeFileOrFatal(t, filepath.Join(runtimeScope.cfg.DistPath, "apps", "auth", "tests.js"), `
globalThis.__tests__ = {
  Run: async (options) => globalThis.__choysum_test_run__(options),
};
test('unit-tx-ok', async () => {
  await $choysum.unit.restartTransaction();
});
`)
		failed, err := RunOneAppBackendTests(context.Background(), runtimeScope, "auth", t.TempDir(), "sqlite", "", "", false, "", "", false, false)
		if failed || err != nil {
			t.Fatalf("expected quickjs success, failed=%v err=%v", failed, err)
		}
	})
}
