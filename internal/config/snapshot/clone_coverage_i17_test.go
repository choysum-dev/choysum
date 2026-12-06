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
	if !reflect.DeepEqual(snap.CopyCompileConfig(), src.Compile) {
		t.Fatalf("compile copy = %#v", snap.CopyCompileConfig())
	}
	auth := snap.CopyAuthConfig()
	if !reflect.DeepEqual(auth, src.Auth) {
		t.Fatalf("auth copy = %#v", auth)
	}
	if !reflect.DeepEqual(snap.CopyAuthHttpAuth(), src.Auth.HttpAuth) {
		t.Fatalf("http auth copy = %#v", snap.CopyAuthHttpAuth())
	}
	if !reflect.DeepEqual(auth.JobTokenAllowedSANs, []string{"worker"}) {
		t.Fatalf("job token SANs = %#v", auth.JobTokenAllowedSANs)
	}
	nilEntry, ok := auth.GrpcEntryPolicy["nilEntry"]
	if !ok || nilEntry != nil {
		t.Fatalf("sparse nil grpc entry = %#v ok=%v", nilEntry, ok)
	}
	method := auth.GrpcEntryPolicy["svc/Method"]
	if method == nil || !method.SkipAuthentication || !reflect.DeepEqual(method.RecordRuleAllow, src.Auth.GrpcEntryPolicy["svc/Method"].RecordRuleAllow) {
		t.Fatalf("grpc method copy = %#v", method)
	}

	server := snap.CopyServerConfig()
	if !reflect.DeepEqual(server, src.Server) {
		t.Fatalf("server copy = %#v", server)
	}
	if server.Security == nil || server.Security.CSP == nil || server.Security.CSRF == nil || server.GrpcClient == nil {
		t.Fatalf("server nested copy = %#v", server)
	}
	if !reflect.DeepEqual(server.Security.CSP.ExcludedPaths, []string{"/static"}) ||
		!reflect.DeepEqual(server.Security.CSP.Development.DefaultSrc, []string{"'self'"}) ||
		!reflect.DeepEqual(server.Security.CSP.Production.ScriptSrc, []string{"'self'"}) ||
		!reflect.DeepEqual(server.Security.CSRF.ExcludedPaths, []string{"/api"}) {
		t.Fatalf("server nested values = %#v", server.Security)
	}

	task := snap.CopyTaskConfig()
	if !reflect.DeepEqual(task, src.Task) {
		t.Fatalf("task copy = %#v", task)
	}
	if task.Retention == nil || task.Retention.TaskJob == nil || task.Dispatch == nil || task.Schedule == nil || task.Worker == nil || task.Sanitize == nil {
		t.Fatalf("task nested copy = %#v", task)
	}
	if task.Retention.TaskJob.SucceededDays != 1 {
		t.Fatalf("task job retention days = %d", task.Retention.TaskJob.SucceededDays)
	}
	sparsePolicy, ok := task.Retention.TaskJob.Overrides["b"]
	if !ok || sparsePolicy != nil {
		t.Fatalf("sparse nil retention override = %#v ok=%v", sparsePolicy, ok)
	}
	if task.Retention.TaskJob.Overrides["a"] == nil || task.Retention.TaskJob.Overrides["a"].SucceededDays != 2 {
		t.Fatalf("populated retention override = %#v", task.Retention.TaskJob.Overrides["a"])
	}

	authAgain := snap.CopyAuthConfig()
	serverAgain := snap.CopyServerConfig()
	taskAgain := snap.CopyTaskConfig()
	auth.JobTokenAllowedSANs[0] = "mutated"
	auth.GrpcEntryPolicy["svc/Method"].RecordRuleAllow[0].Ops[0] = "mutated"
	server.Security.CSP.ExcludedPaths[0] = "mutated"
	task.Retention.TaskJob.Overrides["a"].SucceededDays = 99
	if src.Auth.JobTokenAllowedSANs[0] != "worker" || authAgain.JobTokenAllowedSANs[0] != "worker" {
		t.Fatal("auth clone should deep-copy the SAN allowlist")
	}
	if src.Auth.GrpcEntryPolicy["svc/Method"].RecordRuleAllow[0].Ops[0] != "read" || authAgain.GrpcEntryPolicy["svc/Method"].RecordRuleAllow[0].Ops[0] != "read" {
		t.Fatal("auth clone should deep-copy record-rule ops")
	}
	if src.Server.Security.CSP.ExcludedPaths[0] != "/static" || serverAgain.Security.CSP.ExcludedPaths[0] != "/static" {
		t.Fatal("server clone should deep-copy CSP excluded paths")
	}
	if src.Task.Retention.TaskJob.Overrides["a"].SucceededDays != 2 || taskAgain.Retention.TaskJob.Overrides["a"].SucceededDays != 2 {
		t.Fatal("task clone should deep-copy retention overrides")
	}
	if task.Retention.TaskExecution == nil || task.Retention.TaskExecution.Overrides == nil || len(task.Retention.TaskExecution.Overrides) != 0 {
		t.Fatalf("task execution overrides = %#v", task.Retention.TaskExecution)
	}
	if !reflect.DeepEqual(snap.Db, src.Db) {
		t.Fatalf("db copy = %#v", snap.Db)
	}
	if !reflect.DeepEqual(snap.CopyLogConfig(), src.Log) || snap.CopyLogConfig().Level != "info" {
		t.Fatalf("log copy = %#v", snap.CopyLogConfig())
	}
	feCopy := snap.CopyFrontendEnv()
	if !reflect.DeepEqual(feCopy, src.FrontendEnv) {
		t.Fatalf("frontend env = %#v", feCopy)
	}
	if nilVal, ok := feCopy["nilVal"]; !ok || nilVal != nil {
		t.Fatalf("sparse nil frontend env = %#v ok=%v", nilVal, ok)
	}
	if snap.CopyBackendEnv() != nil {
		t.Fatal("nil backend env should stay nil")
	}

	fe := snap.CopyFrontendEnv()
	nested, ok := fe["nested"].(map[string]any)
	if !ok {
		t.Fatalf("nested env not a map: %#v", fe["nested"])
	}
	list, ok := nested["list"].([]any)
	if !ok || len(list) == 0 {
		t.Fatalf("nested list unexpected: %#v", nested["list"])
	}
	list[0] = "mutated"
	srcNested, ok := src.FrontendEnv["nested"].(map[string]any)
	if !ok {
		t.Fatalf("source nested env not a map: %#v", src.FrontendEnv["nested"])
	}
	srcList, ok := srcNested["list"].([]any)
	if !ok || len(srcList) == 0 || srcList[0] != "a" {
		t.Fatalf("env clone should deep-copy nested list, source list = %#v", srcNested["list"])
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
