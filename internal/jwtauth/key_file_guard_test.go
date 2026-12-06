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

func TestFileKeyProviderPublicDirBlockedByFile(t *testing.T) {
	root := t.TempDir()
	privateDir := filepath.Join(root, "private")
	if err := os.Mkdir(privateDir, 0o700); err != nil {
		t.Fatal(err)
	}
	publicParent := filepath.Join(root, "not-a-dir")
	if err := os.WriteFile(publicParent, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	cfg := &config.JWTConfig{
		PrivateKeyFile:   filepath.Join(privateDir, "private.pem"),
		PublicKeyFile:    filepath.Join(publicParent, "public.pem"),
		AutoGenerateKeys: true,
	}
	_, err := NewFileKeyProvider(cfg)
	if err == nil || !autherrors.IsAuthError(err, autherrors.ErrKeyDirectoryCreateFailed) || !strings.Contains(err.Error(), "failed to create public key directory") {
		t.Fatalf("public dir error = %v", err)
	}
}

func skipIfRoot(t *testing.T) {
	t.Helper()
	if os.Geteuid() == 0 {
		t.Skip("permission bits do not constrain root")
	}
}

func TestFileKeyProviderStatErrors(t *testing.T) {
	t.Run("private key directory is not searchable", func(t *testing.T) {
		skipIfRoot(t)
		cfg := newKeysTestConfig(t)
		dir := filepath.Dir(cfg.PrivateKeyFile)
		if err := os.Chmod(dir, 0); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = os.Chmod(dir, 0o700) })
		_, err := NewFileKeyProvider(cfg)
		if err == nil || !autherrors.IsAuthError(err, autherrors.ErrKeyLoadingFailed) || !strings.Contains(err.Error(), "failed to stat private key file") {
			t.Fatalf("private stat error = %v", err)
		}
	})

	t.Run("public key directory is not searchable", func(t *testing.T) {
		skipIfRoot(t)
		root := t.TempDir()
		privateDir := filepath.Join(root, "private")
		publicDir := filepath.Join(root, "public")
		if err := os.Mkdir(privateDir, 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.Mkdir(publicDir, 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.Chmod(publicDir, 0); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = os.Chmod(publicDir, 0o700) })
		cfg := &config.JWTConfig{
			PrivateKeyFile:   filepath.Join(privateDir, "private.pem"),
			PublicKeyFile:    filepath.Join(publicDir, "public.pem"),
			AutoGenerateKeys: false,
		}
		_, err := NewFileKeyProvider(cfg)
		if err == nil || !autherrors.IsAuthError(err, autherrors.ErrKeyLoadingFailed) || !strings.Contains(err.Error(), "failed to stat public key file") {
			t.Fatalf("public stat error = %v", err)
		}
	})
}

func TestFileExistsReturnsStatError(t *testing.T) {
	dir := t.TempDir()
	blocker := filepath.Join(dir, "blocker")
	if err := os.WriteFile(blocker, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	ok, err := fileExists(filepath.Join(blocker, "child"))
	if ok || err == nil || os.IsNotExist(err) {
		t.Fatalf("fileExists = (%v, %v)", ok, err)
	}
}

func TestFileKeyProviderUnreadableAndInvalidKeyFiles(t *testing.T) {
	t.Run("private key is not readable", func(t *testing.T) {
		skipIfRoot(t)
		cfg := newKeysTestConfig(t)
		writeRSAKeyPair(t, cfg.PrivateKeyFile, cfg.PublicKeyFile)
		if err := os.Chmod(cfg.PrivateKeyFile, 0); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = os.Chmod(cfg.PrivateKeyFile, 0o600) })
		_, err := NewFileKeyProvider(cfg)
		if err == nil || !autherrors.IsAuthError(err, autherrors.ErrKeyLoadingFailed) || !strings.Contains(err.Error(), "failed to read private key file") {
			t.Fatalf("private read error = %v", err)
		}
	})

	t.Run("public key is not readable", func(t *testing.T) {
		skipIfRoot(t)
		cfg := newKeysTestConfig(t)
		writeRSAKeyPair(t, cfg.PrivateKeyFile, cfg.PublicKeyFile)
		if err := os.Chmod(cfg.PublicKeyFile, 0); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = os.Chmod(cfg.PublicKeyFile, 0o644) })
		_, err := NewFileKeyProvider(cfg)
		if err == nil || !autherrors.IsAuthError(err, autherrors.ErrKeyLoadingFailed) || !strings.Contains(err.Error(), "failed to read public key file") {
			t.Fatalf("public read error = %v", err)
		}
	})

	t.Run("public key PEM is not PKIX", func(t *testing.T) {
		cfg := newKeysTestConfig(t)
		writeRSAKeyPair(t, cfg.PrivateKeyFile, cfg.PublicKeyFile)
		if err := os.WriteFile(cfg.PublicKeyFile, []byte("-----BEGIN RSA PUBLIC KEY-----\nbm90LWstZXk=\n-----END RSA PUBLIC KEY-----\n"), 0o644); err != nil {
			t.Fatal(err)
		}
		_, err := NewFileKeyProvider(cfg)
		if err == nil || !autherrors.IsAuthError(err, autherrors.ErrInvalidKeyFormat) || !strings.Contains(err.Error(), "failed to parse public key") {
			t.Fatalf("public parse error = %v", err)
		}
	})
}

func TestFileKeyProviderGenerateWriteDenied(t *testing.T) {
	skipIfRoot(t)
	cfg := newKeysTestConfig(t)
	dir := filepath.Dir(cfg.PrivateKeyFile)
	if err := os.Chmod(dir, 0o555); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(dir, 0o700) })
	_, err := NewFileKeyProvider(cfg)
	if err == nil || !autherrors.IsAuthError(err, autherrors.ErrKeyGenerationFailed) || !strings.Contains(err.Error(), "failed to generate key pair") {
		t.Fatalf("generate error = %v", err)
	}
}

func TestEnsureDirectorySymlinkFileAndParentFailures(t *testing.T) {
	root := t.TempDir()
	target := filepath.Join(root, "target")
	if err := os.WriteFile(target, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(root, "link")
	if err := os.Symlink(target, link); err != nil {
		t.Fatal(err)
	}
	if err := ensureDirectory(link, 0o700); err == nil || !strings.Contains(err.Error(), "does not point to a directory") {
		t.Fatalf("symlink error = %v", err)
	}

	blocker := filepath.Join(root, "blocker")
	if err := os.WriteFile(blocker, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := ensureDirectory(filepath.Join(blocker, "child"), 0o700); err == nil || os.IsNotExist(err) {
		t.Fatalf("non-directory parent stat = %v", err)
	}

	t.Run("readonly parent", func(t *testing.T) {
		skipIfRoot(t)
		readonly := filepath.Join(root, "readonly")
		if err := os.Mkdir(readonly, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.Chmod(readonly, 0o555); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = os.Chmod(readonly, 0o700) })
		if err := ensureDirectory(filepath.Join(readonly, "child"), 0o700); err == nil || !strings.Contains(err.Error(), "permission denied") {
			t.Fatalf("mkdir error = %v", err)
		}
		if err := ensureDirectory(filepath.Join(readonly, "missing", "child"), 0o700); err == nil || !strings.Contains(err.Error(), "permission denied") {
			t.Fatalf("parent mkdir error = %v", err)
		}
	})
}
