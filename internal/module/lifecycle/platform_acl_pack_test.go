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
	if len(pack.Roles) == 0 || len(pack.Records) == 0 || len(pack.Fields) == 0 || len(pack.Methods) == 0 {
		t.Fatalf("auth pack is empty: %+v", pack)
	}
	for _, grant := range pack.Records {
		if grant.Role == "admin" {
			t.Fatal("auth.admin platform record grants belong to the global bootstrap pack")
		}
	}
	for _, grant := range pack.Fields {
		if grant.Role == "admin" {
			t.Fatal("auth.admin platform field grants belong to the global bootstrap pack")
		}
	}
	for _, grant := range pack.Methods {
		if grant.Role == "admin" {
			t.Fatal("auth.admin platform method grants belong to the global bootstrap pack")
		}
	}
	if _, ok := pack.roleByKey("admin"); !ok {
		t.Fatal("admin role key is required so stale host xml_ids can be swept")
	}
}

func TestValidatePlatformAclPack_rejectsUnknownModel(t *testing.T) {
	pack := &platformAclPack{
		Roles:  []platformAclRole{{XmlID: "auth.role_user", Key: "user"}},
		Fields: []platformAclFieldGrant{{Role: "user", Model: "User", Op: "read", Allow: true}},
	}
	err := validatePlatformAclPack(pack)
	if err == nil || !strings.Contains(err.Error(), "not in the platform catalog") {
		t.Fatalf("unknown model: %v", err)
	}
}

func TestPlatformAclPack_isPlatformAclXmlName(t *testing.T) {
	pack := &platformAclPack{
		Roles: []platformAclRole{
			{XmlID: "auth.role_user", Key: "user"},
			{XmlID: "auth.role_admin", Key: "admin"},
		},
	}
	if !pack.isPlatformAclXmlName("rrr_user_property_definition_read") {
		t.Fatal("expected platform record xml name")
	}
	if !pack.isPlatformAclXmlName("rfr_user_field_default_read") {
		t.Fatal("expected platform field xml name")
	}
	if !pack.isPlatformAclXmlName("rma_user_field_default_get") {
		t.Fatal("expected platform method xml name")
	}
	if !pack.isPlatformAclXmlName("rma_admin_field_default_search") {
		t.Fatal("stale auth.admin platform xml name must still match for sweep")
	}
	if pack.isPlatformAclXmlName("rma_user_web_user_filter_search") {
		t.Fatal("domain xml name must stay unmatched")
	}
}

func TestLoadPlatformAclPack_missingFile(t *testing.T) {
	_, err := loadPlatformAclPack(t.TempDir())
	if err == nil {
		t.Fatal("expected missing pack error")
	}
}

func TestLoadPlatformAclPack_emptyPathAndBadJSON(t *testing.T) {
	_, err := loadPlatformAclPack("  ")
	if err == nil || !strings.Contains(err.Error(), "path is empty") {
		t.Fatalf("empty path: %v", err)
	}
	dir := t.TempDir()
	writePlatformAclTestPack(t, dir, `{`)
	_, err = loadPlatformAclPack(dir)
	if err == nil || !strings.Contains(err.Error(), "parse platform ACL pack") {
		t.Fatalf("bad json: %v", err)
	}
}

func TestValidatePlatformAclPack_rejectsGuardCases(t *testing.T) {
	if err := validatePlatformAclPack(nil); err == nil || !strings.Contains(err.Error(), "pack is nil") {
		t.Fatalf("nil pack: %v", err)
	}

	cases := []struct {
		name string
		pack *platformAclPack
		want string
	}{
		{
			name: "missing xmlId",
			pack: &platformAclPack{Roles: []platformAclRole{{Key: "user"}}},
			want: "requires xmlId and key",
		},
		{
			name: "missing key",
			pack: &platformAclPack{Roles: []platformAclRole{{XmlID: "auth.role_user"}}},
			want: "requires xmlId and key",
		},
		{
			name: "duplicate key",
			pack: &platformAclPack{Roles: []platformAclRole{
				{XmlID: "auth.role_user", Key: "user"},
				{XmlID: "auth.role_user2", Key: "user"},
			}},
			want: "is duplicated",
		},
		{
			name: "no roles",
			pack: &platformAclPack{},
			want: "has no roles",
		},
		{
			name: "record missing role",
			pack: &platformAclPack{
				Roles:   []platformAclRole{{XmlID: "auth.role_user", Key: "user"}},
				Records: []platformAclRecordGrant{{Role: "ghost", Model: "FieldDefault", Op: "read"}},
			},
			want: "record grant role ghost is missing",
		},
		{
			name: "record unknown model",
			pack: &platformAclPack{
				Roles:   []platformAclRole{{XmlID: "auth.role_user", Key: "user"}},
				Records: []platformAclRecordGrant{{Role: "user", Model: "User", Op: "read"}},
			},
			want: "not in the platform catalog",
		},
		{
			name: "record invalid op",
			pack: &platformAclPack{
				Roles:   []platformAclRole{{XmlID: "auth.role_user", Key: "user"}},
				Records: []platformAclRecordGrant{{Role: "user", Model: "FieldDefault", Op: "upsert"}},
			},
			want: "record grant op upsert is invalid",
		},
		{
			name: "field missing role",
			pack: &platformAclPack{
				Roles:  []platformAclRole{{XmlID: "auth.role_user", Key: "user"}},
				Fields: []platformAclFieldGrant{{Role: "ghost", Model: "FieldDefault", Op: "read"}},
			},
			want: "field grant role ghost is missing",
		},
		{
			name: "field invalid op",
			pack: &platformAclPack{
				Roles:  []platformAclRole{{XmlID: "auth.role_user", Key: "user"}},
				Fields: []platformAclFieldGrant{{Role: "user", Model: "FieldDefault", Op: "create"}},
			},
			want: "field grant op create is invalid",
		},
		{
			name: "method missing role",
			pack: &platformAclPack{
				Roles:   []platformAclRole{{XmlID: "auth.role_user", Key: "user"}},
				Methods: []platformAclMethodGrant{{Role: "ghost", Model: "FieldDefault", Methods: []string{"Get"}}},
			},
			want: "method grant role ghost is missing",
		},
		{
			name: "method unknown model",
			pack: &platformAclPack{
				Roles:   []platformAclRole{{XmlID: "auth.role_user", Key: "user"}},
				Methods: []platformAclMethodGrant{{Role: "user", Model: "User", Methods: []string{"Get"}}},
			},
			want: "not in the platform catalog",
		},
		{
			name: "method empty methods",
			pack: &platformAclPack{
				Roles:   []platformAclRole{{XmlID: "auth.role_user", Key: "user"}},
				Methods: []platformAclMethodGrant{{Role: "user", Model: "FieldDefault"}},
			},
			want: "has no methods",
		},
		{
			name: "method empty method name",
			pack: &platformAclPack{
				Roles:   []platformAclRole{{XmlID: "auth.role_user", Key: "user"}},
				Methods: []platformAclMethodGrant{{Role: "user", Model: "FieldDefault", Methods: []string{"  "}}},
			},
			want: "has an empty method",
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := validatePlatformAclPack(tc.pack)
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("got %v, want %q", err, tc.want)
			}
		})
	}
}

func TestPlatformAclPack_roleByKeyNilAndMiss(t *testing.T) {
	var pack *platformAclPack
	if _, ok := pack.roleByKey("user"); ok {
		t.Fatal("nil pack must miss")
	}
	pack = &platformAclPack{Roles: []platformAclRole{{XmlID: "auth.role_user", Key: "user"}}}
	if _, ok := pack.roleByKey("admin"); ok {
		t.Fatal("unknown key must miss")
	}
	role, ok := pack.roleByKey("user")
	if !ok || role.XmlID != "auth.role_user" {
		t.Fatalf("role = %+v ok=%v", role, ok)
	}
}

func TestPlatformAclXmlToken_emptyNonAlnumAndCollapse(t *testing.T) {
	if got := platformAclXmlToken("  "); got != "" {
		t.Fatalf("empty token = %q", got)
	}
	if got := platformAclXmlToken("foo.bar"); got != "foo_bar" {
		t.Fatalf("dot token = %q", got)
	}
	if got := platformAclXmlToken("***"); got != "" {
		t.Fatalf("non-alnum token = %q", got)
	}
	if got := platformAclXmlToken("foo--bar"); got != "foo_bar" {
		t.Fatalf("collapsed token = %q", got)
	}
	if got := platformAclXmlToken("_Get_"); got != "get" {
		t.Fatalf("trimmed token = %q", got)
	}
}

func TestPlatformAclPack_isPlatformAclXmlNameRejectsUnknown(t *testing.T) {
	var pack *platformAclPack
	if pack.isPlatformAclXmlName("rrr_user_field_default_read") {
		t.Fatal("nil pack must reject")
	}
	pack = &platformAclPack{
		Roles: []platformAclRole{{XmlID: "auth.role_user", Key: "user"}},
	}
	if pack.isPlatformAclXmlName("acl_user_field_default_read") {
		t.Fatal("unknown prefix must reject")
	}
	if pack.isPlatformAclXmlName("rrr_admin_field_default_read") {
		t.Fatal("unknown role must reject")
	}
	if pack.isPlatformAclXmlName("rrr_user_not_a_platform_model") {
		t.Fatal("unknown model token must reject")
	}
	if !pack.isPlatformAclXmlName("rrr_user_field_default") {
		t.Fatal("model-only rest must match catalog token")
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
