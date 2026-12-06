// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package generator

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestRuntimeOptionsFromScope_NilAndBundle_I6(t *testing.T) {
	t.Parallel()
	opts := runtimeOptionsFromScope(nil)
	if opts.modulesPath != "" || opts.distPath != "" || opts.defaultChoysumPath != "" {
		t.Fatalf("nil scope paths = %#v", opts)
	}
	// Default compile config uses bundle mode; pin that nil scope still picks it up.
	if !opts.isBundleMode() {
		t.Fatalf("nil scope should inherit default bundle mode: %#v", opts)
	}
	appMode := runtimeOptions{compileBundleMode: "application"}
	if appMode.isBundleMode() {
		t.Fatal("application mode must not report as bundle")
	}
	mixed := runtimeOptions{compileBundleMode: " Bundle "}
	if !mixed.isBundleMode() {
		t.Fatal("expected case/space-insensitive bundle mode")
	}
}

func TestEnsureWorkspaceGeneratedTSConfig_I6(t *testing.T) {
	t.Parallel()
	runtimeScope := newGeneratorScope(t)
	result, err := ensureWorkspaceGeneratedTSConfig(runtimeScope)
	if err != nil {
		t.Fatalf("ensureWorkspaceGeneratedTSConfig: %v", err)
	}
	if result == nil || result.Name != "generated-tsconfig" || len(result.OutPaths) != 1 {
		t.Fatalf("result = %#v", result)
	}
	raw, err := os.ReadFile(result.OutPaths[0])
	if err != nil {
		t.Fatalf("read tsconfig: %v", err)
	}
	if !strings.Contains(string(raw), `"noEmit": true`) {
		t.Fatalf("tsconfig missing noEmit: %s", raw)
	}
	if !strings.Contains(string(raw), `"extends"`) {
		t.Fatalf("tsconfig missing extends: %s", raw)
	}

	if _, err := ensureWorkspaceGeneratedTSConfig(nil); err == nil {
		t.Fatal("nil scope ensure should fail without modules/default paths")
	}
}

func TestCopyEmbeddedProtoFiles_TimestampToggle_I6(t *testing.T) {
	t.Parallel()
	g := &protobufGenerator{}
	withTS := t.TempDir()
	paths, err := g.copyEmbeddedProtoFiles(withTS, true)
	if err != nil {
		t.Fatalf("include timestamp: %v", err)
	}
	if len(paths) == 0 {
		t.Fatal("expected embedded proto files")
	}
	foundTS := false
	for _, p := range paths {
		if strings.HasSuffix(filepath.ToSlash(p), "google/protobuf/timestamp.proto") {
			foundTS = true
			break
		}
	}
	if !foundTS {
		t.Fatalf("timestamp.proto missing when includeTimestamp=true: %#v", paths)
	}

	withoutTS := t.TempDir()
	paths, err = g.copyEmbeddedProtoFiles(withoutTS, false)
	if err != nil {
		t.Fatalf("exclude timestamp: %v", err)
	}
	for _, p := range paths {
		if strings.HasSuffix(filepath.ToSlash(p), "google/protobuf/timestamp.proto") {
			t.Fatalf("timestamp.proto leaked when includeTimestamp=false: %s", p)
		}
	}
	if _, err := os.Stat(filepath.Join(withoutTS, "google", "protobuf", "timestamp.proto")); !os.IsNotExist(err) {
		t.Fatalf("timestamp.proto should not be written, stat=%v", err)
	}
}
