// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lifecycle

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestPlatformAclXmlToken(t *testing.T) {
	cases := map[string]string{
		"FieldDefault":       "field_default",
		"AppSetting":         "app_setting",
		"PropertyDefinition": "property_definition",
		"TranslationTerm":    "translation_term",
		"Get":                "get",
		"CreateMany":         "create_many",
		"UpdateById":         "update_by_id",
		"read":               "read",
	}
	for in, want := range cases {
		if got := platformAclXmlToken(in); got != want {
			t.Fatalf("platformAclXmlToken(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestLoadPlatformAclPack_authModuleValid(t *testing.T) {
	root := findLifecycleRepoRoot(t)
	pack, err := loadPlatformAclPack(filepath.Join(root, "modules", "auth"))
	if err != nil {
		t.Fatalf("load auth pack: %v", err)
	}
	if len(pack.Roles) == 0 || len(pack.Fields) == 0 || len(pack.Methods) == 0 {
		t.Fatalf("auth pack is empty: %+v", pack)
	}
}

func TestValidatePlatformAclPack_rejectsUnknownModel(t *testing.T) {
	pack := &platformAclPack{
		Roles:  []platformAclRole{{XmlID: "auth.role_base_user", Key: "base_user"}},
		Fields: []platformAclFieldGrant{{Role: "base_user", Model: "User", Op: "read", Allow: true}},
	}
	err := validatePlatformAclPack(pack)
	if err == nil || !strings.Contains(err.Error(), "not in the platform catalog") {
		t.Fatalf("unknown model: %v", err)
	}
}

func TestPlatformAclPack_isPlatformAclXmlName(t *testing.T) {
	pack := &platformAclPack{
		Roles: []platformAclRole{{XmlID: "auth.role_base_user", Key: "base_user"}},
	}
	if !pack.isPlatformAclXmlName("rfr_base_user_field_default_read") {
		t.Fatal("expected platform field xml name")
	}
	if !pack.isPlatformAclXmlName("rma_base_user_field_default_get") {
		t.Fatal("expected platform method xml name")
	}
	if pack.isPlatformAclXmlName("rma_base_user_web_user_filter_search") {
		t.Fatal("domain xml name must stay unmatched")
	}
}

func TestLoadPlatformAclPack_missingFile(t *testing.T) {
	_, err := loadPlatformAclPack(t.TempDir())
	if err == nil {
		t.Fatal("expected missing pack error")
	}
}

func writePlatformAclTestPack(t *testing.T, dir, body string) {
	t.Helper()
	dataDir := filepath.Join(dir, "data")
	if err := os.MkdirAll(dataDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dataDir, "platform_acl.json"), []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
}

func findLifecycleRepoRoot(t *testing.T) string {
	t.Helper()
	dir, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	for {
		if _, err := os.Stat(filepath.Join(dir, "modules", "auth", "data", "platform_acl.json")); err == nil {
			return dir
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			t.Fatal("repo root with modules/auth/data/platform_acl.json not found")
		}
		dir = parent
	}
}
