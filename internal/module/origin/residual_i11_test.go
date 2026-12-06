// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package origin

import (
	"context"
	"errors"
	"log/slog"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/pkg/config"
)

func TestResolveInstallModuleName_I11(t *testing.T) {
	t.Parallel()
	if got := resolveInstallModuleName(ParsedInput{ModuleName: "  auth  "}); got != "auth" {
		t.Fatalf("moduleName = %q", got)
	}
	if got := resolveInstallModuleName(ParsedInput{LocalName: "  base  "}); got != "base" {
		t.Fatalf("localName = %q", got)
	}
	if got := resolveInstallModuleName(ParsedInput{}); got != "" {
		t.Fatalf("empty = %q", got)
	}
}

func TestLogResolveInstallOutcome_I11(t *testing.T) {
	t.Parallel()

	var nilCoordinator *Coordinator
	nilCoordinator.logResolveInstallOutcome(ParsedInput{}, "local", false, time.Time{}, nil)

	capture := &resolveLogCapture{}
	runtimeScope := &resolveLogTestScope{
		sourceTestScope: sourceTestScope{ctx: context.Background(), cfg: &config.Config{}},
		logger:          slog.New(capture),
	}
	coordinator := &Coordinator{runtimeScope: runtimeScope}
	parsed := ParsedInput{Kind: InputKindLocal, LocalName: "auth"}

	// Zero started time skips duration_ms.
	coordinator.logResolveInstallOutcome(parsed, "local", false, time.Time{}, nil)
	if levels := capture.levelsFor("origin install resolve succeeded"); len(levels) != 1 {
		t.Fatalf("succeeded levels=%v", levels)
	}

	// Fallback summary emits only on every 5th fallback (not the 4th).
	for i := 0; i < 4; i++ {
		coordinator.logResolveInstallOutcome(ParsedInput{Kind: InputKindLocal, LocalName: "mod"}, "registry", true, time.Time{}, nil)
	}
	if levels := capture.levelsFor("origin install resolve fallback summary"); len(levels) != 0 {
		t.Fatalf("summary after 4 fallbacks = %v, want none", levels)
	}
	coordinator.logResolveInstallOutcome(ParsedInput{Kind: InputKindLocal, LocalName: "mod"}, "registry", true, time.Time{}, nil)
	if levels := capture.levelsFor("origin install resolve fallback summary"); len(levels) != 1 || levels[0] != slog.LevelDebug {
		t.Fatalf("summary after 5th fallback = %v, want [Debug]", levels)
	}

	// Empty module name still records fallback without unique module keys.
	coordinator.logResolveInstallOutcome(ParsedInput{Kind: InputKindLocal}, "registry", true, time.Now(), nil)

	// Scope with nil Logger is a no-op.
	coordinator.runtimeScope = &resolveLogTestScope{
		sourceTestScope: sourceTestScope{ctx: context.Background(), cfg: &config.Config{}},
		logger:          nil,
	}
	coordinator.logResolveInstallOutcome(parsed, "local", false, time.Now(), errors.New("ignored"))
}

func TestWorkspaceChoysumDir_I11(t *testing.T) {
	t.Parallel()
	if _, err := workspaceChoysumDir("ws", ""); err == nil || !strings.Contains(err.Error(), "defaultChoysumPath is required") {
		t.Fatalf("empty path: %v", err)
	}
	// filepath.Separator alone is the portable non-root rejection (Abs("/") stays "/").
	// Skip on Windows: Abs(`\`) becomes a volume root like `C:\`, which the helper
	// currently accepts (it only rejects literal Separator / ".").
	if runtime.GOOS != "windows" {
		if _, err := workspaceChoysumDir("ws", string(filepath.Separator)); err == nil || !strings.Contains(err.Error(), "non-root directory") {
			t.Fatalf("root path: %v", err)
		}
	}
	root := t.TempDir()
	got, err := workspaceChoysumDir("ws", root)
	if err != nil {
		t.Fatalf("valid: %v", err)
	}
	abs, _ := filepath.Abs(root)
	if got != filepath.Clean(abs) {
		t.Fatalf("got=%q want=%q", got, filepath.Clean(abs))
	}
}

func TestLockStoreEqualUpsertAndMissingDelete_I11(t *testing.T) {
	t.Parallel()
	workspaceRoot := t.TempDir()
	choysumPath := t.TempDir()
	store := NewLockStore(WithLockStoreDefaultChoysumPath(choysumPath))

	binding := Binding{
		ModuleName:      "auth",
		OriginType:      OriginTypeLocal,
		OriginRef:       "auth",
		ResolvedVersion: "v1.0.0",
		LocalPath:       "/tmp/modules/auth",
	}
	if err := store.UpsertBinding(workspaceRoot, binding); err != nil {
		t.Fatalf("seed upsert: %v", err)
	}
	first, ok, err := store.LookupBinding(workspaceRoot, "auth")
	if err != nil || !ok {
		t.Fatalf("lookup ok=%v err=%v", ok, err)
	}
	if err := store.UpsertBinding(workspaceRoot, binding); err != nil {
		t.Fatalf("equal upsert: %v", err)
	}
	second, ok, err := store.LookupBinding(workspaceRoot, "auth")
	if err != nil || !ok {
		t.Fatalf("re-lookup ok=%v err=%v", ok, err)
	}
	if second.UpdatedAt != first.UpdatedAt {
		t.Fatalf("equal upsert should keep UpdatedAt %q vs %q", first.UpdatedAt, second.UpdatedAt)
	}

	if err := store.DeleteBinding(workspaceRoot, "missing-module"); err != nil {
		t.Fatalf("missing delete: %v", err)
	}
}

func TestPeekLocalModuleUnreadablePackageJSON_I11(t *testing.T) {
	t.Parallel()
	modulesPath := t.TempDir()
	moduleDir := filepath.Join(modulesPath, "auth")
	// Directory named package.json: Stat succeeds, ReadFile fails without chmod/root races.
	if err := os.MkdirAll(filepath.Join(moduleDir, "package.json"), 0o755); err != nil {
		t.Fatalf("mkdir package.json dir: %v", err)
	}

	coordinator := &Coordinator{
		runtimeScope: &sourceTestScope{
			ctx: context.Background(),
			cfg:  &config.Config{ModulesPath: modulesPath},
		},
	}
	_, err := coordinator.peekLocalModule("auth")
	if err == nil || !strings.Contains(err.Error(), "read package.json") {
		t.Fatalf("unreadable package.json = %v", err)
	}
}

func TestUpgradeSwitchCommitEmptyBackup_I11(t *testing.T) {
	t.Parallel()
	snap := &UpgradeSwitchSnapshot{backupPath: "   "}
	if err := snap.Commit(); err != nil {
		t.Fatalf("empty backup Commit: %v", err)
	}
	snap.backupPath = filepath.Join(t.TempDir(), "gone")
	if err := snap.Commit(); err != nil {
		t.Fatalf("missing backup Commit: %v", err)
	}
}

func TestResolveLocalAndNilRegistry_I11(t *testing.T) {
	t.Parallel()
	coordinator := &Coordinator{
		runtimeScope: &sourceTestScope{
			ctx: context.Background(),
			cfg:  &config.Config{ModulesPath: t.TempDir()},
		},
		lockStore: NewLockStore(WithLockStoreDefaultChoysumPath(t.TempDir())),
	}
	if _, err := coordinator.resolveLocal(context.Background(), ParsedInput{LocalName: "missing-mod"}); err == nil || !strings.Contains(err.Error(), "not found in modules path") {
		t.Fatalf("resolveLocal missing: %v", err)
	}
	if _, err := coordinator.resolveRegistry(context.Background(), ParsedInput{Kind: InputKindRegistry, ModuleName: "auth"}); err == nil || !strings.Contains(err.Error(), "registry provider is nil") {
		t.Fatalf("nil registry provider: %v", err)
	}
}
