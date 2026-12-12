// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package esmresolver

import (
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSplitBarePackageSpecifier_TrailingSlashRoot(t *testing.T) {
	t.Parallel()
	root, sub, ok := splitBarePackageSpecifier("pkg/extra")
	if !ok || root != "pkg" || sub != "extra" {
		t.Fatalf("pkg/extra = (%q,%q,%v)", root, sub, ok)
	}
	if _, _, ok := splitBarePackageSpecifier(" /bad"); ok {
		t.Fatal("leading space bare must fail")
	}
}

func TestShouldSkipTypeFetchSubpathSpecifier_Dayjs(t *testing.T) {
	t.Parallel()
	if !shouldSkipTypeFetchSubpathSpecifier("dayjs/locale/zh-cn") {
		t.Fatal("dayjs locale subpath must be skipped")
	}
	if !shouldSkipTypeFetchSubpathSpecifier("dayjs/plugin/utc") {
		t.Fatal("dayjs plugin subpath must be skipped")
	}
	if shouldSkipTypeFetchSubpathSpecifier("dayjs/esm/index") {
		t.Fatal("non-locale/plugin dayjs subpath must not be skipped")
	}
}

func TestCollectModuleSourceImportSpecifiers_UnreadableFileSkipped(t *testing.T) {
	t.Parallel()
	if os.Geteuid() == 0 {
		t.Skip("root bypasses permission checks")
	}
	root := t.TempDir()
	src := filepath.Join(root, "app.ts")
	if err := os.WriteFile(src, []byte(`import "vue"`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(src, 0o000); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(src, 0o644) })

	got, err := collectModuleSourceImportSpecifiers(root)
	if err != nil {
		t.Fatalf("collect: %v", err)
	}
	if len(got) != 0 {
		t.Fatalf("unreadable source file must be skipped, got %#v", got)
	}
}

func TestResolveTypeImport_ParseErrors(t *testing.T) {
	t.Parallel()
	if _, err := resolveTypeImport("://bad-base", "./x.d.ts"); err == nil || !strings.Contains(err.Error(), "parse base") {
		t.Fatalf("bad base err = %v", err)
	}
	if _, err := resolveTypeImport("https://esm.sh/pkg@1/index.d.ts", "node"); err == nil || !strings.Contains(err.Error(), "unsupported bare type import") {
		t.Fatalf("bare import err = %v", err)
	}
	if got, err := resolveTypeImport("https://esm.sh/pkg@1/index.d.ts", "https://cdn.example/x.d.ts"); err != nil || got != "https://cdn.example/x.d.ts" {
		t.Fatalf("absolute import = %q err=%v", got, err)
	}
}

func TestResolveTypeImport_RelativeResolution(t *testing.T) {
	t.Parallel()
	base := "https://esm.sh/pkg@1.0.0/types/index.d.ts"
	got, err := resolveTypeImport(base, "./child.d.ts")
	if err != nil {
		t.Fatal(err)
	}
	want, _ := url.Parse(base)
	ref, _ := url.Parse("./child.d.ts")
	if got != want.ResolveReference(ref).String() {
		t.Fatalf("resolved = %q", got)
	}
}
