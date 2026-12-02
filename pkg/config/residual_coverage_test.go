// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package config

import (
	"errors"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func TestLoadStageErrorHelpers(t *testing.T) {
	var nilErr *LoadStageError
	if got := nilErr.Error(); got != "config load failed" {
		t.Fatalf("nil Error() = %q", got)
	}
	if got := nilErr.Unwrap(); got != nil {
		t.Fatalf("nil Unwrap() = %v", got)
	}
	if got := (&LoadStageError{}).Error(); got != "config load failed" {
		t.Fatalf("empty Error() = %q", got)
	}

	inner := errors.New("boom")
	staged := &LoadStageError{Stage: LoadStageValidate, Err: inner}
	if got := staged.Error(); got != "validate stage failed: boom" {
		t.Fatalf("Error() = %q", got)
	}
	if !errors.Is(staged, inner) {
		t.Fatal("Unwrap should expose inner error")
	}

	if err := stageError(LoadStageDecode, nil); err != nil {
		t.Fatalf("stageError(nil) = %v", err)
	}
	if err := stageError(LoadStageApply, staged); err != staged {
		t.Fatalf("stageError(existing) = %#v, want same pointer", err)
	}
	wrapped := stageError(LoadStageDecode, inner)
	if !IsLoadStage(wrapped, LoadStageDecode) {
		t.Fatalf("IsLoadStage(decode) = false for %v", wrapped)
	}
	if IsLoadStage(wrapped, LoadStageValidate) {
		t.Fatal("IsLoadStage(validate) should be false for decode error")
	}
	if IsLoadStage(inner, LoadStageDecode) {
		t.Fatal("IsLoadStage(plain error) should be false")
	}
	if IsLoadStage(nil, LoadStageDecode) {
		t.Fatal("IsLoadStage(nil) should be false")
	}
}

func TestNewDefaultGrpcClientConfig(t *testing.T) {
	cfg := NewDefaultGrpcClientConfig()
	if cfg == nil {
		t.Fatal("NewDefaultGrpcClientConfig() = nil")
	}
	if cfg.MaxCachedConns != 128 {
		t.Fatalf("MaxCachedConns = %d, want 128", cfg.MaxCachedConns)
	}
}

func TestNormalizeAndMergeTaskConfigNilPaths(t *testing.T) {
	(*Config)(nil).normalizeAndMergeTaskConfig()

	cfg := &Config{}
	cfg.normalizeAndMergeTaskConfig()
	if cfg.Task == nil || cfg.Task.Dispatch == nil {
		t.Fatalf("expected default task config, got %#v", cfg.Task)
	}

	defaults := NewDefaultTaskConfig()
	custom := &TaskConfig{Dispatch: &TaskDispatchConfig{MaxConcurrency: 7}}
	cfg = &Config{Task: custom}
	cfg.normalizeAndMergeTaskConfig()
	if cfg.Task.Dispatch.MaxConcurrency != 7 {
		t.Fatalf("explicit MaxConcurrency lost: %#v", cfg.Task.Dispatch)
	}
	if cfg.Task.Worker == nil {
		t.Fatal("expected worker defaults after merge")
	}
	if cfg.Task.Worker.HeartbeatIntervalMs != defaults.Worker.HeartbeatIntervalMs {
		t.Fatalf("worker HeartbeatIntervalMs = %d, want %d", cfg.Task.Worker.HeartbeatIntervalMs, defaults.Worker.HeartbeatIntervalMs)
	}
	if cfg.Task.Dispatch.FetchBatchSize != defaults.Dispatch.FetchBatchSize {
		t.Fatalf("dispatch FetchBatchSize = %d, want %d", cfg.Task.Dispatch.FetchBatchSize, defaults.Dispatch.FetchBatchSize)
	}
}

func TestDefaultSQLiteDSNEmptyRoot(t *testing.T) {
	if got := DefaultSQLiteDSN(""); got != "" {
		t.Fatalf("DefaultSQLiteDSN(\"\") = %q, want empty", got)
	}
	if got := DefaultSQLiteDSN("   "); got != "" {
		t.Fatalf("DefaultSQLiteDSN(whitespace) = %q, want empty", got)
	}
}

func TestIsRootPathAndNormalizePathRelativeToConfig(t *testing.T) {
	if isRootPath("") || isRootPath("   ") || isRootPath(".") {
		t.Fatal("empty/dot paths must not be treated as root")
	}
	root := string(filepath.Separator)
	if !isRootPath(root) {
		t.Fatalf("expected %q to be root", root)
	}
	if isRootPath(filepath.Join(root, "tmp", "choysum")) {
		t.Fatal("non-root path must not be root")
	}

	configPath := filepath.Join(t.TempDir(), "cfg", "dir", "config.yaml")
	if got := normalizePathRelativeToConfig(configPath, ""); got != "" {
		t.Fatalf("empty path = %q", got)
	}
	absPath := filepath.Join(t.TempDir(), "abs", "path")
	if got := normalizePathRelativeToConfig(configPath, absPath); got != absPath {
		t.Fatalf("abs path = %q, want %q", got, absPath)
	}
	got := normalizePathRelativeToConfig("", "rel/path")
	want, err := filepath.Abs(filepath.Join(".", "rel/path"))
	if err != nil {
		t.Fatalf("Abs: %v", err)
	}
	if got != want {
		t.Fatalf("relative with empty configPath = %q, want %q", got, want)
	}
}

func TestApplyDatabaseInvariants(t *testing.T) {
	choysumState := filepath.Join(t.TempDir(), "choysum-state")
	cfg := &Config{DefaultChoysumPath: choysumState}
	cfg.applyDatabaseInvariants()
	if cfg.Db == nil {
		t.Fatal("expected Db defaults")
	}
	if cfg.Db.Dialect != defaultDbDialect {
		t.Fatalf("dialect = %q, want %q", cfg.Db.Dialect, defaultDbDialect)
	}
	if cfg.Db.DSN != DefaultSQLiteDSN(cfg.DefaultChoysumPath) {
		t.Fatalf("dsn = %q", cfg.Db.DSN)
	}

	cfg = &Config{Db: &DbConfig{Dialect: "  Postgres  ", DSN: "host=db"}}
	cfg.applyDatabaseInvariants()
	if cfg.Db.Dialect != "postgres" {
		t.Fatalf("dialect = %q, want postgres", cfg.Db.Dialect)
	}
	if cfg.Db.DSN != "host=db" {
		t.Fatalf("explicit dsn mutated: %q", cfg.Db.DSN)
	}

	cfg = &Config{DefaultChoysumPath: choysumState, Db: &DbConfig{Dialect: "   "}}
	cfg.applyDatabaseInvariants()
	if cfg.Db.Dialect != defaultDbDialect {
		t.Fatalf("blank dialect = %q, want %q", cfg.Db.Dialect, defaultDbDialect)
	}
	if cfg.Db.DSN != DefaultSQLiteDSN(cfg.DefaultChoysumPath) {
		t.Fatalf("blank dialect dsn = %q", cfg.Db.DSN)
	}

	barePath := filepath.Join(choysumState, "bare.sqlite")
	cfg = &Config{Db: &DbConfig{Dialect: "sqlite", DSN: barePath}}
	cfg.applyDatabaseInvariants()
	if !strings.HasPrefix(cfg.Db.DSN, "file:") {
		t.Fatalf("bare sqlite dsn must become file: URI, got %q", cfg.Db.DSN)
	}
	if !strings.Contains(strings.ToLower(cfg.Db.DSN), "_journal_mode=wal") {
		t.Fatalf("bare sqlite dsn must gain WAL pragma, got %q", cfg.Db.DSN)
	}
}

func TestNormalizeJWTKeyPathsNilAuth(t *testing.T) {
	cfg := &Config{}
	cfg.normalizeJWTKeyPaths()
	if cfg.Auth != nil {
		t.Fatalf("nil Auth should stay nil, got %#v", cfg.Auth)
	}

	cfg = &Config{Auth: &AuthConfig{}}
	cfg.normalizeJWTKeyPaths()
	if cfg.Auth == nil {
		t.Fatal("empty Auth should remain non-nil")
	}
	if cfg.Auth.JWT != nil {
		t.Fatalf("empty Auth without JWT should stay JWT-nil, got %#v", cfg.Auth.JWT)
	}
}

func TestNormalizeAndMergeAuthConfigNilReceiver(t *testing.T) {
	err := (*Config)(nil).normalizeAndMergeAuthConfig()
	if err == nil || !strings.Contains(err.Error(), "config is required") {
		t.Fatalf("nil receiver error = %v", err)
	}
}

func TestValidateRootOwnerMapResidualEdges(t *testing.T) {
	if err := validateRootOwnerMap(reflect.TypeOf(&Config{}), configRootOwnerMap); err != nil {
		t.Fatalf("pointer Config type: %v", err)
	}
	if err := validateRootOwnerMap(reflect.TypeOf(""), map[string]ConfigRootOwner{"x": testOwner("d")}); err == nil || !strings.Contains(err.Error(), "requires a struct type") {
		t.Fatalf("non-struct error = %v", err)
	}
	if err := validateRootOwnerMap(reflect.TypeOf(struct{}{}), map[string]ConfigRootOwner{}); err == nil || !strings.Contains(err.Error(), "owner map is empty") {
		t.Fatalf("empty owners error = %v", err)
	}

	type withSkip struct {
		Visible string `mapstructure:"visible"`
		hidden  string `mapstructure:"hidden"`
		Dash    string `mapstructure:"-"`
	}
	if err := validateRootOwnerMap(reflect.TypeOf(withSkip{}), map[string]ConfigRootOwner{
		"visible": testOwner("test"),
	}); err != nil {
		t.Fatalf("skip unexported/dash fields: %v", err)
	}

	if err := validateRootOwnerMap(reflect.TypeOf(struct {
		First string `mapstructure:"first"`
	}{}), map[string]ConfigRootOwner{
		"":      testOwner("test"),
		"first": testOwner("test"),
	}); err == nil || !strings.Contains(err.Error(), "empty key") {
		t.Fatalf("empty owner key error = %v", err)
	}

	// Valid "first" satisfies the field; spaced "first " is only visited in the
	// second owner-map loop (after TrimSpace) and fails metadata validation.
	if err := validateRootOwnerMap(reflect.TypeOf(struct {
		First string `mapstructure:"first"`
	}{}), map[string]ConfigRootOwner{
		"first":  testOwner("test"),
		"first ": {Domain: "d", PackagePath: "p", OptionsType: ""},
	}); err == nil || !strings.Contains(err.Error(), "invalid owner metadata") {
		t.Fatalf("spaced owner-map key metadata error = %v", err)
	}

	if err := validateOwnerSpec("ok", ConfigRootOwner{Domain: "d", PackagePath: "", OptionsType: "T"}); err == nil || !strings.Contains(err.Error(), "empty package") {
		t.Fatalf("empty package error = %v", err)
	}
	if err := validateOwnerSpec("ok", ConfigRootOwner{Domain: "d", PackagePath: "p", OptionsType: ""}); err == nil || !strings.Contains(err.Error(), "empty options type") {
		t.Fatalf("empty options error = %v", err)
	}
	if err := validateOwnerSpec("bad key", testOwner("d")); err == nil || !strings.Contains(err.Error(), "invalid key") {
		t.Fatalf("spaced key error = %v", err)
	}

	if got := rootMapstructureKey(""); got != "" {
		t.Fatalf("empty tag = %q", got)
	}
	if got := rootMapstructureKey("-"); got != "" {
		t.Fatalf("dash tag = %q", got)
	}
	if got := rootMapstructureKey("-,squash"); got != "" {
		t.Fatalf("dash-prefix tag = %q", got)
	}
	if got := rootMapstructureKey("name,omitempty"); got != "name" {
		t.Fatalf("omitempty tag = %q", got)
	}
	if got := rootMapstructureKey(" ,omitempty"); got != "" {
		t.Fatalf("blank key tag = %q", got)
	}
}

func TestBindConfigEnvNilAndSegmentHelpers(t *testing.T) {
	if err := bindConfigEnv(nil); err != nil {
		t.Fatalf("bindConfigEnv(nil) = %v", err)
	}
	if err := bindStructEnv(nil, reflect.TypeOf(""), nil); err != nil {
		t.Fatalf("bindStructEnv(non-struct) = %v", err)
	}
	if got := envNameForPath("", []string{"", "httpAuth"}); got != "HTTP_AUTH" {
		t.Fatalf("envNameForPath = %q", got)
	}
	if got := envSegmentName(""); got != "" {
		t.Fatalf("envSegmentName(empty) = %q", got)
	}
	if got := envSegmentName("max-upload bytes!"); got != "MAX_UPLOAD_BYTES" {
		t.Fatalf("envSegmentName specials = %q, want MAX_UPLOAD_BYTES", got)
	}
	if shouldInsertEnvUnderscore([]rune("AB"), 0) {
		t.Fatal("index 0 must be false")
	}
	if shouldInsertEnvUnderscore([]rune("A"), 1) {
		t.Fatal("out of range must be false")
	}
	if shouldInsertEnvUnderscore([]rune("_B"), 1) {
		t.Fatal("prev underscore must be false")
	}
}

func TestApplyPathInvariantsRejectsRootTmp(t *testing.T) {
	cfg := &Config{
		DefaultChoysumPath: t.TempDir(),
		TmpPath:            string(filepath.Separator),
		DistPath:           filepath.Join(t.TempDir(), "dist"),
		ModulesPath:        filepath.Join(t.TempDir(), "modules"),
		Db:                 &DbConfig{Dialect: "sqlite", DSN: "file:x"},
	}
	err := cfg.applyPathInvariants()
	if err == nil || !strings.Contains(err.Error(), "tmp_path must be a non-root directory") {
		t.Fatalf("applyPathInvariants root tmp = %v", err)
	}

	cfg.TmpPath = filepath.Join(t.TempDir(), "tmp")
	if err := cfg.applyPathInvariants(); err != nil {
		t.Fatalf("applyPathInvariants valid config = %v", err)
	}
}
