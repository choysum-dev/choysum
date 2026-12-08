// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package caller_test

import (
	"context"
	"path/filepath"
	"testing"

	"github.com/choysum-dev/choysum/internal/defaultscope"
	importcaller "github.com/choysum-dev/choysum/internal/import/caller"
	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
)

func TestInstallModeCaller_InjectsAuthUserAdminIdentity(t *testing.T) {
	t.Parallel()
	importcaller.ResetCachedInstallSuperuserForTest()
	t.Cleanup(importcaller.ResetCachedInstallSuperuserForTest)

	runtimeScope := newInstallSuperuserTestScope(t)
	if err := runtimeScope.Session().DB.Create(&modmeta.ModelData{
		Application: "auth",
		Module:      "auth",
		Name:        "user_admin",
		ModelId:     "model-user",
		ModelName:   "User",
		ResID:       "admin-res-id-000001",
		NoUpdate:    true,
	}).Error; err != nil {
		t.Fatalf("seed auth.user_admin: %v", err)
	}

	inner := &captureCaller{}
	ctx := scope.ContextWithScope(context.Background(), runtimeScope)
	got, err := (importcaller.InstallModeCaller{Inner: inner}).Call(ctx, importcaller.CallRequest{
		Model:   "sandbox.SandboxRecord",
		Method:  "UpdateById",
		Context: map[string]any{"lang": "zh_CN"},
	})
	if err != nil || got != "ok" {
		t.Fatalf("Call = %#v %v", got, err)
	}
	identity, _ := inner.last.Context["identity"].(map[string]any)
	if identity == nil || identity["userId"] != "admin-res-id-000001" {
		t.Fatalf("identity = %#v, want auth.user_admin ResID", inner.last.Context["identity"])
	}
	if inner.last.Context["install_mode"] != true {
		t.Fatalf("install_mode missing: %#v", inner.last.Context)
	}
}

func TestInstallModeCaller_PreservesExplicitIdentity(t *testing.T) {
	t.Parallel()
	importcaller.ResetCachedInstallSuperuserForTest()
	t.Cleanup(importcaller.ResetCachedInstallSuperuserForTest)

	runtimeScope := newInstallSuperuserTestScope(t)
	if err := runtimeScope.Session().DB.Create(&modmeta.ModelData{
		Application: "auth",
		Module:      "auth",
		Name:        "user_admin",
		ModelId:     "model-user",
		ModelName:   "User",
		ResID:       "admin-res-id-000001",
		NoUpdate:    true,
	}).Error; err != nil {
		t.Fatalf("seed auth.user_admin: %v", err)
	}

	inner := &captureCaller{}
	ctx := scope.ContextWithScope(context.Background(), runtimeScope)
	_, err := (importcaller.InstallModeCaller{Inner: inner}).Call(ctx, importcaller.CallRequest{
		Model:  "base.Country",
		Method: "Create",
		Context: map[string]any{
			"identity": map[string]any{"userId": "explicit-user"},
		},
	})
	if err != nil {
		t.Fatalf("Call: %v", err)
	}
	identity, _ := inner.last.Context["identity"].(map[string]any)
	if identity["userId"] != "explicit-user" {
		t.Fatalf("explicit identity overwritten: %#v", identity)
	}
}

func TestInstallModeCaller_SkipsIdentityBeforeAuthSeed(t *testing.T) {
	t.Parallel()
	importcaller.ResetCachedInstallSuperuserForTest()
	t.Cleanup(importcaller.ResetCachedInstallSuperuserForTest)

	runtimeScope := newInstallSuperuserTestScope(t)
	inner := &captureCaller{}
	ctx := scope.ContextWithScope(context.Background(), runtimeScope)
	_, err := (importcaller.InstallModeCaller{Inner: inner}).Call(ctx, importcaller.CallRequest{
		Model:  "base.Country",
		Method: "Create",
	})
	if err != nil {
		t.Fatalf("Call: %v", err)
	}
	if _, ok := inner.last.Context["identity"]; ok {
		t.Fatalf("unexpected identity before auth.user_admin exists: %#v", inner.last.Context["identity"])
	}
}

func newInstallSuperuserTestScope(t *testing.T) scope.Scope {
	t.Helper()
	cfg := &config.Config{Db: &config.DbConfig{Dialect: "sqlite", DSN: filepath.Join(t.TempDir(), "install-su.db")}}
	runtimeScope := defaultscope.NewDefaultScope(context.Background(), scopetest.FactoryInputFromConfig(cfg), nil)
	if err := runtimeScope.Session().AutoMigrate(&meta.Module{}, &modmeta.ModelData{}); err != nil {
		t.Fatalf("AutoMigrate: %v", err)
	}
	return runtimeScope
}
