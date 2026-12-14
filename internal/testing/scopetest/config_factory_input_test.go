// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package scopetest

import (
	"testing"

	"github.com/choysum-dev/choysum/pkg/config"
)

func TestConfigFactoryInput_NilCfgAccessors(t *testing.T) {
	t.Parallel()
	empty := configFactoryInput{}
	if empty.Environment() != "" || empty.ModulesPath() != "" || empty.DistPath() != "" || empty.TmpPath() != "" {
		t.Fatal("nil cfg path accessors")
	}
	if empty.DefaultChoysumPath() != "" || empty.ConfigPath() != "" || empty.ESMUpstreamURL() != "" || empty.NpmRegistryURL() != "" {
		t.Fatal("nil cfg url accessors")
	}
	if empty.CompileConfig() != nil || empty.AuthConfig() != nil || empty.ServerConfig() != nil || empty.TaskConfig() != nil {
		t.Fatal("nil cfg object accessors")
	}
	if empty.LogConfig() != nil || empty.DocumentConfig() != nil || empty.FrontendEnv() != nil || empty.BackendEnv() != nil {
		t.Fatal("nil cfg env accessors")
	}
	if empty.DatabaseDialect() != "" || empty.DatabaseDSN() != "" || empty.DatabaseMaxOpenConns() != 0 || empty.DatabaseMaxIdleConns() != 0 || empty.DatabaseConnMaxLifetimeSeconds() != 0 {
		t.Fatal("nil cfg db accessors")
	}
}

func TestConfigFactoryInput_PopulatedAccessors(t *testing.T) {
	t.Parallel()
	cfg := &config.Config{
		ModulesPath:        "/m",
		DistPath:           "/d",
		TmpPath:            "/t",
		DefaultChoysumPath: "/c",
		ConfigPath:         "/cfg.yaml",
		ESMUpstreamURL:     "https://esm.example",
		NPMRegistryURL:     "https://npm.example",
		Compile:            &config.CompileConfig{BundleMode: "bundle"},
		Auth:               &config.AuthConfig{},
		Server:             &config.ServerConfig{Environment: "default"},
		Task:               &config.TaskConfig{},
		Log:                &config.LogConfig{},
		Document:           &config.DocumentConfig{},
		FrontendEnv:        map[string]any{"a": 1},
		BackendEnv:         map[string]any{"b": 2},
		Db: &config.DbConfig{
			Dialect:         "sqlite",
			DSN:             "file:x",
			MaxOpenConns:    4,
			MaxIdleConns:    2,
			ConnMaxLifetime: 30,
		},
	}
	in := FactoryInputFromConfig(cfg).(configFactoryInput)
	if in.Environment() != "default" {
		t.Fatalf("Environment = %q", in.Environment())
	}
	if in.ModulesPath() != "/m" || in.DistPath() != "/d" || in.TmpPath() != "/t" {
		t.Fatal("path accessors")
	}
	if in.DefaultChoysumPath() != "/c" || in.ConfigPath() != "/cfg.yaml" {
		t.Fatal("choysum/config path")
	}
	if in.ESMUpstreamURL() != "https://esm.example" || in.NpmRegistryURL() != "https://npm.example" {
		t.Fatal("registry urls")
	}
	if in.CompileConfig() != cfg.Compile || in.AuthConfig() != cfg.Auth || in.ServerConfig() != cfg.Server {
		t.Fatal("config object pointers")
	}
	if in.TaskConfig() != cfg.Task || in.LogConfig() != cfg.Log || in.DocumentConfig() != cfg.Document {
		t.Fatal("task/log/document pointers")
	}
	if in.FrontendEnv()["a"] != 1 || in.BackendEnv()["b"] != 2 {
		t.Fatal("env maps")
	}
	if in.DatabaseDialect() != "sqlite" || in.DatabaseDSN() != "file:x" {
		t.Fatal("db identity")
	}
	if in.DatabaseMaxOpenConns() != 4 || in.DatabaseMaxIdleConns() != 2 || in.DatabaseConnMaxLifetimeSeconds() != 30 {
		t.Fatal("db pool")
	}

	noServer := FactoryInputFromConfig(&config.Config{}).(configFactoryInput)
	if noServer.Environment() != "" {
		t.Fatalf("empty server Environment = %q", noServer.Environment())
	}
	noDB := FactoryInputFromConfig(&config.Config{Server: &config.ServerConfig{Environment: "x"}}).(configFactoryInput)
	if noDB.DatabaseDialect() != "" || noDB.DatabaseDSN() != "" || noDB.DatabaseMaxOpenConns() != 0 {
		t.Fatal("nil db accessors with server")
	}
}

func TestConfigFromSnapshot_NilAndNilDB(t *testing.T) {
	t.Parallel()
	if ConfigFromSnapshot(nil) != nil {
		t.Fatal("nil snapshot")
	}
	if cloneConfigSnapshotDbConfig(nil) != nil {
		t.Fatal("nil db clone")
	}
}
