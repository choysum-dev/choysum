// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package origin

import (
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestAcquireModulesLockLeaseGuards(t *testing.T) {
	_, err := AcquireModulesLockLease(t.TempDir(), "install", "  ")
	if err == nil || !strings.Contains(err.Error(), "resolve workspace modules lock lease path failed") {
		t.Fatalf("blank choysum path = %v", err)
	}

	blocker := filepath.Join(t.TempDir(), "not-a-dir")
	if err := os.WriteFile(blocker, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	_, err = AcquireModulesLockLease(t.TempDir(), "install", filepath.Join(blocker, "choysum"))
	if err == nil || !strings.Contains(err.Error(), "create workspace .choysum dir failed") {
		t.Fatalf("mkdir = %v", err)
	}

	root := t.TempDir()
	choysumDir := filepath.Join(root, "choysum")
	release, err := AcquireModulesLockLease(root, "  ", choysumDir)
	if err != nil {
		t.Fatal(err)
	}
	payload, err := os.ReadFile(filepath.Join(choysumDir, "modules.lock.json.lock"))
	if err != nil {
		t.Fatal(err)
	}
	var lease ModulesLockLease
	if err := json.Unmarshal(payload, &lease); err != nil {
		t.Fatal(err)
	}
	if lease.Operation != "modules-lock-write" {
		t.Fatalf("operation = %q", lease.Operation)
	}
	if err := release(); err != nil {
		t.Fatal(err)
	}
	if err := release(); err != nil {
		t.Fatalf("second release = %v", err)
	}

	if os.Geteuid() == 0 {
		t.Skip("directory mode 0555 does not block root")
	}
	t.Cleanup(func() { _ = os.Chmod(choysumDir, 0o755) })
	if err := os.Chmod(choysumDir, 0o555); err != nil {
		t.Fatal(err)
	}
	probe := filepath.Join(choysumDir, "probe")
	if writeErr := os.WriteFile(probe, []byte("x"), 0o644); writeErr == nil {
		_ = os.Remove(probe)
		t.Skip("directory mode 0555 does not block writes in this environment")
	}
	_, err = AcquireModulesLockLease(root, "install", choysumDir)
	if err == nil || !strings.Contains(err.Error(), "acquire workspace modules lock failed") {
		t.Fatalf("readonly dir = %v", err)
	}
}

func TestReleaseModulesLockReportsRemoveError(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("directory mode 0555 does not block root")
	}
	root := t.TempDir()
	choysumDir := filepath.Join(root, "choysum")
	release, err := AcquireModulesLockLease(root, "install", choysumDir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(choysumDir, 0o755) })
	if err := os.Chmod(choysumDir, 0o555); err != nil {
		t.Fatal(err)
	}
	probe := filepath.Join(choysumDir, "probe")
	if writeErr := os.WriteFile(probe, []byte("x"), 0o644); writeErr == nil {
		_ = os.Remove(probe)
		t.Skip("directory mode 0555 does not block writes in this environment")
	}
	err = release()
	if err == nil || !strings.Contains(err.Error(), "release workspace modules lock failed") {
		t.Fatalf("release = %v", err)
	}
}

func TestWriteLeaseFileExclusiveMissingParent(t *testing.T) {
	path := filepath.Join(t.TempDir(), "missing", "modules.lock.json.lock")
	err := writeLeaseFileExclusive(path, ModulesLockLease{Operation: "install"})
	if err == nil || !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("write = %v", err)
	}
}
