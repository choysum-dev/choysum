// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package config

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	documentconfig "github.com/choysum-dev/choysum/internal/document/documentconfig"
	"github.com/spf13/viper"
)

func TestNewDefaultAuthConfigPanicsWhenDefaultBuilderFails(t *testing.T) {
	homeDir := t.TempDir()
	t.Setenv("HOME", homeDir)

	prev := newDefaultAuthConfigWithChoysumRootFn
	t.Cleanup(func() { newDefaultAuthConfigWithChoysumRootFn = prev })
	newDefaultAuthConfigWithChoysumRootFn = func(string) (*AuthConfig, error) {
		return nil, errors.New("build auth defaults")
	}

	defer func() {
		rec := recover()
		if rec == nil {
			t.Fatal("expected panic")
		}
		if !strings.Contains(fmt.Sprint(rec), "build auth defaults") {
			t.Fatalf("panic = %v", rec)
		}
	}()
	_ = NewDefaultAuthConfig()
}

func TestResolveDefaultTmpAndDistPathsAbsFailure(t *testing.T) {
	prevRoot := resolveDefaultChoysumPathsFn
	prevAbs := filepathAbsFn
	t.Cleanup(func() {
		resolveDefaultChoysumPathsFn = prevRoot
		filepathAbsFn = prevAbs
	})
	resolveDefaultChoysumPathsFn = func() (string, error) { return t.TempDir(), nil }
	filepathAbsFn = func(string) (string, error) { return "", errors.New("abs failed") }

	for name, fn := range map[string]func() (string, error){
		"tmp":  ResolveDefaultTmpPath,
		"dist": ResolveDefaultDistPath,
	} {
		t.Run(name, func(t *testing.T) {
			if _, err := fn(); err == nil || !strings.Contains(err.Error(), "abs failed") {
				t.Fatalf("%s err = %v", name, err)
			}
		})
	}
}

func TestUnmarshalDecodeStageHookFailures(t *testing.T) {
	root := t.TempDir()
	cfgPath := writeTestConfig(t, fmt.Sprintf(`
default_choysum_path: %s
auth:
  internalKey: dev-internal-key
db:
  dialect: postgres
  dsn: postgres://db.example/choysum
`, root))

	prevAuth := applyAuthViperDefaultsFn
	prevServer := applyServerViperDefaultsFn
	prevBind := bindConfigEnvFn
	t.Cleanup(func() {
		applyAuthViperDefaultsFn = prevAuth
		applyServerViperDefaultsFn = prevServer
		bindConfigEnvFn = prevBind
	})

	cfg := &Config{Compile: NewDefaultCompileConfig()}

	applyAuthViperDefaultsFn = func(*viper.Viper) error { return errors.New("auth defaults failed") }
	err := cfg.unmarshal(cfgPath)
	if err == nil || !IsLoadStage(err, LoadStageDecode) || !strings.Contains(err.Error(), "auth defaults failed") {
		t.Fatalf("auth defaults err = %v", err)
	}

	applyAuthViperDefaultsFn = prevAuth
	applyServerViperDefaultsFn = func(*viper.Viper) error { return errors.New("server defaults failed") }
	err = cfg.unmarshal(cfgPath)
	if err == nil || !IsLoadStage(err, LoadStageDecode) || !strings.Contains(err.Error(), "server defaults failed") {
		t.Fatalf("server defaults err = %v", err)
	}

	applyServerViperDefaultsFn = prevServer
	bindConfigEnvFn = func(*viper.Viper) error { return errors.New("bind env failed") }
	err = cfg.unmarshal(cfgPath)
	if err == nil || !IsLoadStage(err, LoadStageDecode) || !strings.Contains(err.Error(), "bind env failed") {
		t.Fatalf("bind env err = %v", err)
	}
}

func TestNewConfigRejectsInvalidOwnerMap(t *testing.T) {
	prev := ensureConfigRootOwnerMapFn
	t.Cleanup(func() { ensureConfigRootOwnerMapFn = prev })
	ensureConfigRootOwnerMapFn = func() error { return errors.New("owner map invalid") }

	_, err := NewConfig("")
	if err == nil || !strings.Contains(err.Error(), "owner map invalid") {
		t.Fatalf("NewConfig() err = %v", err)
	}
}

func TestDefaultConfigPathAbsFailure(t *testing.T) {
	lockProcessWorkingDir(t)
	dir := t.TempDir()
	cfgPath := filepath.Join(dir, "config.yaml")
	if err := os.WriteFile(cfgPath, []byte("default_choysum_path: ./.choysum\n"), 0o644); err != nil {
		t.Fatalf("write config: %v", err)
	}
	origWD, wdErr := os.Getwd()
	if wdErr != nil {
		t.Fatalf("getwd: %v", wdErr)
	}
	t.Cleanup(func() { _ = os.Chdir(origWD) })
	if err := os.Chdir(dir); err != nil {
		t.Fatalf("chdir: %v", err)
	}

	prev := filepathAbsFn
	t.Cleanup(func() { filepathAbsFn = prev })
	filepathAbsFn = func(string) (string, error) { return "", errors.New("abs failed") }

	_, err := DefaultConfigPath()
	if err == nil || !strings.Contains(err.Error(), "get abs path failed") || !strings.Contains(err.Error(), "abs failed") {
		t.Fatalf("DefaultConfigPath() err = %v", err)
	}
}

func TestApplyPathInvariantsRejectsBlankPathsAfterClean(t *testing.T) {
	marker := filepath.Join(t.TempDir(), "blank")
	prevClean := filepathCleanFn
	t.Cleanup(func() { filepathCleanFn = prevClean })
	filepathCleanFn = func(path string) string {
		if path == marker {
			return ""
		}
		return filepath.Clean(path)
	}

	postgres := &DbConfig{Dialect: "postgres", DSN: "postgres://db.example/choysum"}
	base := t.TempDir()

	cases := []struct {
		name string
		cfg  *Config
		want string
	}{
		{
			name: "default_choysum_path",
			cfg:  &Config{DefaultChoysumPath: marker, Db: postgres},
			want: "default_choysum_path must not be empty",
		},
		{
			name: "tmp_path",
			cfg: &Config{
				DefaultChoysumPath: base,
				TmpPath:            marker,
				Db:                 postgres,
			},
			want: "tmp_path must not be empty",
		},
		{
			name: "modules_path",
			cfg: &Config{
				DefaultChoysumPath: base,
				TmpPath:            filepath.Join(base, "tmp"),
				ModulesPath:        marker,
				Db:                 postgres,
			},
			want: "modules_path must not be empty",
		},
		{
			name: "dist_path",
			cfg: &Config{
				DefaultChoysumPath: base,
				TmpPath:            filepath.Join(base, "tmp"),
				ModulesPath:        filepath.Join(base, "modules"),
				DistPath:           marker,
				Db:                 postgres,
			},
			want: "dist_path must not be empty",
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := tc.cfg.applyPathInvariants()
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("applyPathInvariants() err = %v", err)
			}
		})
	}
}

func TestMergeDocumentConfigDelegates(t *testing.T) {
	defaults := NewDefaultDocumentConfig()
	if got := MergeDocumentConfig(nil, defaults); got == nil || got.Attachment == nil {
		t.Fatalf("MergeDocumentConfig(nil, defaults) = %#v", got)
	}
}

func TestNormalizeAndValidateDocumentAttachmentMissingAttachment(t *testing.T) {
	prev := mergeDocumentConfigFn
	t.Cleanup(func() { mergeDocumentConfigFn = prev })
	mergeDocumentConfigFn = func(*DocumentConfig, *DocumentConfig) *DocumentConfig {
		return &documentconfig.DocumentConfig{}
	}

	err := (&Config{}).normalizeAndValidateDocumentAttachmentConfig(viper.New())
	if err == nil || !strings.Contains(err.Error(), "document.attachment is required") {
		t.Fatalf("normalizeAndValidateDocumentAttachmentConfig() err = %v", err)
	}
}

func TestBindStructEnvPropagatesNestedAndBindErrors(t *testing.T) {
	prev := viperBindEnvFn
	t.Cleanup(func() { viperBindEnvFn = prev })

	type child struct {
		Leaf string `mapstructure:"leaf"`
	}
	type root struct {
		Group child  `mapstructure:"group"`
		Top   string `mapstructure:"top"`
	}

	v := viper.New()
	v.SetEnvPrefix("CFGHOOK")
	viperBindEnvFn = func(_ *viper.Viper, key, env string) error {
		if key == "group.leaf" {
			return errors.New("bind leaf failed")
		}
		return nil
	}
	if err := bindStructEnv(v, reflect.TypeOf(root{}), nil); err == nil || !strings.Contains(err.Error(), "bind leaf failed") {
		t.Fatalf("nested bind err = %v", err)
	}

	viperBindEnvFn = func(*viper.Viper, string, string) error { return errors.New("bind top failed") }
	if err := bindStructEnv(v, reflect.TypeOf(root{}), nil); err == nil || !strings.Contains(err.Error(), "bind top failed") {
		t.Fatalf("top bind err = %v", err)
	}
}
