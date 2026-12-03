// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package jwtauth

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/pkg/auth/autherrors"
	"github.com/choysum-dev/choysum/pkg/config"
)

func TestResolveJWTKeyFilePathsRejectsPublicRootPath(t *testing.T) {
	cfg := &config.JWTConfig{
		PrivateKeyFile: filepath.Join(t.TempDir(), "private.pem"),
		PublicKeyFile:  "/",
	}
	if _, _, err := resolveJWTKeyFilePaths(cfg); err == nil || !strings.Contains(err.Error(), "jwt.publicKeyFile must be a non-root file path") {
		t.Fatalf("expected public root path error, got %v", err)
	}
}

func TestFileKeyProviderInitializeRejectsIncompleteKeyFiles(t *testing.T) {
	cfg := newKeysTestConfig(t)
	cfg.AutoGenerateKeys = false
	writeRSAKeyPair(t, cfg.PrivateKeyFile, cfg.PublicKeyFile)
	if err := os.Remove(cfg.PublicKeyFile); err != nil {
		t.Fatalf("remove public key: %v", err)
	}
	_, err := NewFileKeyProvider(cfg)
	if err == nil || !autherrors.IsAuthError(err, autherrors.ErrKeyLoadingFailed) {
		t.Fatalf("expected incomplete key pair error, got %v", err)
	}
	if !strings.Contains(err.Error(), "key files are incomplete") {
		t.Fatalf("unexpected error: %v", err)
	}
}

func TestEnsureDirectoryRejectsExistingFile(t *testing.T) {
	blocker := filepath.Join(t.TempDir(), "blocker")
	if err := os.WriteFile(blocker, []byte("x"), 0o600); err != nil {
		t.Fatalf("write blocker: %v", err)
	}
	if err := ensureDirectory(blocker, 0o700); err == nil || !strings.Contains(err.Error(), "is not a directory") {
		t.Fatalf("expected not-a-directory error, got %v", err)
	}
}

func TestEnsureDirectoryNoOpForDot(t *testing.T) {
	if err := ensureDirectory(".", 0o700); err != nil {
		t.Fatalf("ensureDirectory dot: %v", err)
	}
}

func TestEnsureDirectoryCreatesNestedPath(t *testing.T) {
	root := t.TempDir()
	nested := filepath.Join(root, "a", "b", "c")
	if err := ensureDirectory(nested, 0o700); err != nil {
		t.Fatalf("ensure nested directory: %v", err)
	}
	info, err := os.Stat(nested)
	if err != nil || !info.IsDir() {
		t.Fatalf("nested dir missing: %v", err)
	}
}

func TestEnsureDirectoryRejectsBrokenSymlink(t *testing.T) {
	root := t.TempDir()
	link := filepath.Join(root, "broken-link")
	if err := os.Symlink(filepath.Join(root, "missing-target"), link); err != nil {
		t.Skipf("symlink unavailable: %v", err)
	}
	if err := ensureDirectory(link, 0o700); err == nil || !strings.Contains(err.Error(), "does not resolve to a directory") {
		t.Fatalf("expected broken symlink error, got %v", err)
	}
}