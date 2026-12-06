// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package snapshot

import (
	"reflect"
	"testing"

	"github.com/choysum-dev/choysum/pkg/config"
)

func TestNew_NilAndSparseNested_I17(t *testing.T) {
	t.Parallel()
	if got := New(nil); got != nil {
		t.Fatalf("New(nil) = %#v", got)
	}

	src := &config.Config{
		ModulesPath: "modules",
		Log:         &config.LogConfig{Level: "info"},
		Compile:     &config.CompileConfig{},
		Auth: &config.AuthConfig{
			JWT: &config.JWTConfig{
				IdentityCache: &config.JWTIdentityCacheConfig{},
			},
			HttpAuth: &config.HttpAuthConfig{
				ExcludedPaths:   []string{"/health"},
				ExcludedRegex:   []string{"^/pub"},
				TokenExtractors: []string{"header"},
			},
			JobTokenAllowedSANs: []string{"worker"},
			GrpcEntryPolicy: map[string]*config.EntryMethodConfig{
				"svc/Method": {
					SkipAuthentication: true,
					RecordRuleAllow: []config.EntryRecordRuleAllow{
						{Model: "m", Ops: []string{"read"}},
					},
				},
				"nilEntry": nil,
			},
		},
		Server: &config.ServerConfig{
			GrpcClient: &config.GrpcClientConfig{},
			Security: &config.SecurityConfig{
				CSP: &config.CSPConfig{
					ExcludedPaths: []string{"/static"},
					Development:   config.CSPDirectives{DefaultSrc: []string{"'self'"}},
					Production:    config.CSPDirectives{ScriptSrc: []string{"'self'"}},
				},
				HSTS: &config.HSTSConfig{},
				CSRF: &config.CSRFConfig{ExcludedPaths: []string{"/api"}},
			},
		},
		Task: &config.TaskConfig{
			Dispatch: &config.TaskDispatchConfig{},
			Schedule: &config.TaskScheduleConfig{},
			Worker:   &config.TaskWorkerConfig{},
			Sanitize: &config.TaskSanitizeConfig{},
			Retention: &config.TaskRetentionConfig{
				TaskJob: &config.TaskRetentionEntry{
					TaskRetentionPolicy: config.TaskRetentionPolicy{SucceededDays: 1},
					Overrides: map[string]*config.TaskRetentionPolicy{
						"a": {SucceededDays: 2},
						"b": nil,
					},
				},
				TaskExecution: &config.TaskRetentionEntry{
					Overrides: map[string]*config.TaskRetentionPolicy{},
				},
			},
		},
		FrontendEnv: map[string]any{
			"plain": "x",
			"nested": map[string]any{
				"list": []any{"a", nil, map[string]any{"k": 1}},
			},
			"nilVal": nil,
		},
		BackendEnv: nil,
		Db:         &config.DbConfig{},
	}

	snap := New(src)
	if snap == nil {
		t.Fatal("expected snapshot")
	}
	if snap.CopyCompileConfig() == nil || snap.CopyAuthConfig() == nil {
		t.Fatal("expected non-nil compile/auth copies")
	}
	if snap.CopyAuthHttpAuth() == nil {
		t.Fatal("expected http auth copy")
	}
	if snap.CopyServerConfig() == nil || snap.CopyTaskConfig() == nil || snap.Db == nil {
		t.Fatal("expected server/task/db copies")
	}
	if snap.CopyLogConfig() == nil {
		t.Fatal("expected log copy")
	}
	if snap.CopyFrontendEnv() == nil {
		t.Fatal("expected frontend env copy")
	}
	if snap.CopyBackendEnv() != nil {
		t.Fatal("nil backend env should stay nil")
	}

	fe := snap.CopyFrontendEnv()
	nested := fe["nested"].(map[string]any)
	nested["list"].([]any)[0] = "mutated"
	if src.FrontendEnv["nested"].(map[string]any)["list"].([]any)[0] != "a" {
		t.Fatal("env clone should deep-copy nested list")
	}

	emptyAuth := New(&config.Config{Auth: &config.AuthConfig{}})
	if emptyAuth.CopyAuthConfig().JWT != nil || emptyAuth.CopyAuthHttpAuth() != nil {
		t.Fatal("nil JWT/HttpAuth should stay nil")
	}
	emptyServer := New(&config.Config{Server: &config.ServerConfig{}})
	if emptyServer.CopyServerConfig().GrpcClient != nil || emptyServer.CopyServerConfig().Security != nil {
		t.Fatal("nil grpc/security should stay nil")
	}
	emptyTask := New(&config.Config{Task: &config.TaskConfig{}})
	if emptyTask.CopyTaskConfig().Retention != nil {
		t.Fatal("nil retention should stay nil")
	}

	if !reflect.DeepEqual(cloneStringSlice(nil), []string(nil)) {
		t.Fatal("empty string slice clone")
	}
}
