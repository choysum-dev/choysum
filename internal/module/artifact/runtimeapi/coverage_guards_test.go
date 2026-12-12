// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package runtimeapi

import (
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/pkg/config"
)

func restoreRuntimeAPIHooks(t *testing.T) {
	t.Helper()
	orig := struct {
		stat     func(string) (os.FileInfo, error)
		mkdir    func(string, os.FileMode) error
		walk     func(string, fs.WalkDirFunc) error
		rel      func(string, string) (string, error)
		copy     func(io.Writer, io.Reader) (int64, error)
		open     func(string) (*os.File, error)
		openFile func(string, int, os.FileMode) (*os.File, error)
	}{
		osStatFn,
		osMkdirAllFn,
		filepathWalkDirFn,
		filepathRelFn,
		ioCopyFn,
		osOpenFn,
		osOpenFileFn,
	}
	t.Cleanup(func() {
		osStatFn = orig.stat
		osMkdirAllFn = orig.mkdir
		filepathWalkDirFn = orig.walk
		filepathRelFn = orig.rel
		ioCopyFn = orig.copy
		osOpenFn = orig.open
		osOpenFileFn = orig.openFile
	})
}

func TestSyncMissingProtosStatRuntimeErrors(t *testing.T) {
	restoreRuntimeAPIHooks(t)

	root := t.TempDir()
	distRoot := filepath.Join(root, "dist")
	app := "auth"
	dst := config.APIAppProtoDir(distRoot, app)

	osStatFn = func(path string) (os.FileInfo, error) {
		if path == dst {
			return nil, errors.New("stat runtime proto failed")
		}
		return os.Stat(path)
	}
	if _, err := SyncMissingProtos(distRoot, []string{app}); err == nil || !strings.Contains(err.Error(), "stat runtime api proto") {
		t.Fatalf("stat runtime err = %v", err)
	}
}

func TestSyncMissingProtosMkdirEmptyRuntimeErrors(t *testing.T) {
	restoreRuntimeAPIHooks(t)

	root := t.TempDir()
	distRoot := filepath.Join(root, "dist")
	if err := os.MkdirAll(distRoot, 0o755); err != nil {
		t.Fatal(err)
	}
	app := "core"
	dst := config.APIAppProtoDir(distRoot, app)
	osMkdirAllFn = func(path string, perm os.FileMode) error {
		if path == dst {
			return errors.New("mkdir runtime proto failed")
		}
		return os.MkdirAll(path, perm)
	}
	if _, err := SyncMissingProtos(distRoot, []string{app}); err == nil || !strings.Contains(err.Error(), "create empty runtime api proto") {
		t.Fatalf("mkdir empty err = %v", err)
	}
}

func TestSyncMissingProtosStatGeneratedNonNotExist(t *testing.T) {
	restoreRuntimeAPIHooks(t)

	root := t.TempDir()
	distRoot := filepath.Join(root, "dist")
	app := "meta"
	src := filepath.Join(GeneratedProtoRootFromDist(distRoot), app)
	osStatFn = func(path string) (os.FileInfo, error) {
		if path == src {
			return nil, errors.New("stat generated failed")
		}
		return os.Stat(path)
	}
	if _, err := SyncMissingProtos(distRoot, []string{app}); err == nil || !strings.Contains(err.Error(), "stat generated proto") {
		t.Fatalf("stat generated err = %v", err)
	}
}

func TestSyncMissingProtosCopyDirContentsFailure(t *testing.T) {
	restoreRuntimeAPIHooks(t)

	root := t.TempDir()
	distRoot := filepath.Join(root, "dist")
	genRoot := GeneratedProtoRootFromDist(distRoot)
	app := "task"
	src := filepath.Join(genRoot, app)
	if err := os.MkdirAll(src, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(src, "task.proto"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	dst := config.APIAppProtoDir(distRoot, app)
	filepathWalkDirFn = func(root string, fn fs.WalkDirFunc) error {
		if root == src {
			return errors.New("walk failed")
		}
		return filepath.WalkDir(root, fn)
	}
	if _, err := SyncMissingProtos(distRoot, []string{app}); err == nil || !strings.Contains(err.Error(), "restore runtime api proto") {
		t.Fatalf("copy err = %v", err)
	}
	_ = dst
}

func TestCopyDirContentsRelAndMkdirParentFailures(t *testing.T) {
	restoreRuntimeAPIHooks(t)

	src := t.TempDir()
	if err := os.WriteFile(filepath.Join(src, "a.proto"), []byte("a"), 0o644); err != nil {
		t.Fatal(err)
	}
	filepathRelFn = func(string, string) (string, error) {
		return "", errors.New("rel failed")
	}
	if err := copyDirContents(src, t.TempDir()); err == nil || !strings.Contains(err.Error(), "rel failed") {
		t.Fatalf("rel err = %v", err)
	}
	filepathRelFn = filepath.Rel

	dst := filepath.Join(t.TempDir(), "out")
	if err := os.MkdirAll(filepath.Join(src, "nested"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(src, "nested", "leaf.txt"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	failMkdirParent := false
	filepathWalkDirFn = func(root string, fn fs.WalkDirFunc) error {
		return filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			rel, relErr := filepath.Rel(src, path)
			if relErr == nil && rel != "." && !d.IsDir() {
				failMkdirParent = true
			}
			defer func() { failMkdirParent = false }()
			return fn(path, d, err)
		})
	}
	osMkdirAllFn = func(path string, perm os.FileMode) error {
		if failMkdirParent {
			return errors.New("mkdir parent failed")
		}
		return os.MkdirAll(path, perm)
	}
	if err := copyDirContents(src, dst); err == nil || !strings.Contains(err.Error(), "mkdir parent failed") {
		t.Fatalf("mkdir parent err = %v", err)
	}
}

func TestCopyFileIoCopyFailure(t *testing.T) {
	restoreRuntimeAPIHooks(t)

	src := filepath.Join(t.TempDir(), "src.txt")
	dst := filepath.Join(t.TempDir(), "dst.txt")
	if err := os.WriteFile(src, []byte("payload"), 0o644); err != nil {
		t.Fatal(err)
	}
	ioCopyFn = func(io.Writer, io.Reader) (int64, error) {
		return 0, errors.New("copy failed")
	}
	if err := copyFile(src, dst); err == nil || !strings.Contains(err.Error(), "copy failed") {
		t.Fatalf("copyFile err = %v", err)
	}
}
