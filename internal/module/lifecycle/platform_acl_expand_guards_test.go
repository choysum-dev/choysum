// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lifecycle

import (
	"context"
	"errors"
	"strings"
	"testing"

	importcaller "github.com/choysum-dev/choysum/internal/import/caller"
	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	"github.com/choysum-dev/choysum/pkg/jsexecutor"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/rs/xid"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

type platformAclErrCaller struct {
	failMethod string
}

func (c platformAclErrCaller) Call(_ context.Context, req importcaller.CallRequest) (any, error) {
	if c.failMethod == "" || req.Method == c.failMethod {
		return nil, errors.New("orm " + req.Method + " boom")
	}
	if req.Method == "Search" {
		return map[string]any{"records": []any{}}, nil
	}
	return map[string]any{"Id": "aclerr000000000001"}, nil
}

type platformAclNilSessionScope struct {
	scope.Scope
}

func (s platformAclNilSessionScope) Session() *scope.Session { return nil }

type platformAclNilDBScope struct {
	scope.Scope
}

func (s platformAclNilDBScope) Session() *scope.Session { return &scope.Session{} }

func TestExpandPlatformAcl_skipsEmptyNameAndNilSession(t *testing.T) {
	fx := seedPlatformAclFixture(t, meta.ToInstall, true, true)
	if err := expandPlatformAcl(fx.scope, &moduleManagerNoopScriptExecutor{}, &meta.Module{Name: "  "}); err != nil {
		t.Fatalf("empty name: %v", err)
	}
	if err := expandPlatformAcl(platformAclNilSessionScope{Scope: fx.scope}, &moduleManagerNoopScriptExecutor{}, fx.host); err != nil {
		t.Fatalf("nil session: %v", err)
	}
	if err := expandPlatformAcl(platformAclNilDBScope{Scope: fx.scope}, &moduleManagerNoopScriptExecutor{}, fx.host); err != nil {
		t.Fatalf("nil db: %v", err)
	}
}

func TestExpandPlatformAcl_moduleIsInstalledQueryError(t *testing.T) {
	fx := seedPlatformAclFixture(t, meta.ToInstall, true, true)
	sqlDB, err := fx.scope.Session().DB.DB()
	if err != nil {
		t.Fatal(err)
	}
	if err := sqlDB.Close(); err != nil {
		t.Fatal(err)
	}
	err = expandPlatformAcl(fx.scope, &moduleManagerNoopScriptExecutor{}, fx.host)
	if err == nil || !strings.Contains(err.Error(), "lookup installed module") {
		t.Fatalf("installed lookup error: %v", err)
	}
}

func TestPlatformAclPackModulePath_guardErrors(t *testing.T) {
	fx := seedPlatformAclFixture(t, meta.ToInstall, true, true)
	_, err := platformAclPackModulePath(fx.scope, &meta.Module{Name: "auth", Path: "  "})
	if err == nil || !strings.Contains(err.Error(), "auth module path is empty") {
		t.Fatalf("empty auth path: %v", err)
	}

	if err := fx.scope.Session().Model(fx.auth).Update("path", "  ").Error; err != nil {
		t.Fatal(err)
	}
	_, err = platformAclPackModulePath(fx.scope, fx.host)
	if err == nil || !strings.Contains(err.Error(), "installed auth module path is empty") {
		t.Fatalf("empty installed auth path: %v", err)
	}

	if err := fx.scope.Session().Where("name = ?", "auth").Delete(&meta.Module{}).Error; err != nil {
		t.Fatal(err)
	}
	_, err = platformAclPackModulePath(fx.scope, fx.host)
	if err == nil || !strings.Contains(err.Error(), "lookup installed auth module") {
		t.Fatalf("missing installed auth: %v", err)
	}
}

func TestExpandPlatformAcl_authEmptyPathAndMissingInstalledAuth(t *testing.T) {
	fx := seedPlatformAclFixture(t, meta.ToInstall, true, true)
	fx.auth.Path = ""
	err := expandPlatformAcl(fx.scope, &moduleManagerNoopScriptExecutor{}, fx.auth)
	if err == nil || !strings.Contains(err.Error(), "auth module path is empty") {
		t.Fatalf("auth empty path: %v", err)
	}

	if err := fx.scope.Session().Model(fx.auth).Update("path", "").Error; err != nil {
		t.Fatal(err)
	}
	err = expandPlatformAcl(fx.scope, &moduleManagerNoopScriptExecutor{}, fx.host)
	if err == nil || !strings.Contains(err.Error(), "installed auth module path is empty") {
		t.Fatalf("host empty installed path: %v", err)
	}
}

func TestExpandPlatformAcl_requiresORMCaller(t *testing.T) {
	fx := seedPlatformAclFixture(t, meta.ToInstall, true, true)
	prev := platformAclORMCaller
	platformAclORMCaller = func(jsexecutor.ScriptExecutor) importcaller.Caller { return nil }
	t.Cleanup(func() { platformAclORMCaller = prev })
	err := expandPlatformAcl(fx.scope, &moduleManagerNoopScriptExecutor{}, fx.host)
	if err == nil || !strings.Contains(err.Error(), "ORM caller") {
		t.Fatalf("nil caller: %v", err)
	}
}

func TestResolvePlatformAclHosts_emptyApplicationAndListError(t *testing.T) {
	fx := seedPlatformAclFixture(t, meta.Installed, true, true)
	host := &meta.Module{Name: "solo", ApplicationStr: "  "}
	hosts, err := resolvePlatformAclHosts(fx.scope, host, false)
	if err != nil {
		t.Fatalf("single host: %v", err)
	}
	if len(hosts) != 1 || hosts[0].application != "solo" {
		t.Fatalf("fallback hosts = %+v", hosts)
	}

	emptyApp := seedPlatformAclModule(t, fx.scope, "blank_app", "", t.TempDir(), meta.Installed)
	hosts, err = resolvePlatformAclHosts(fx.scope, fx.auth, true)
	if err != nil {
		t.Fatalf("all hosts: %v", err)
	}
	found := false
	for _, h := range hosts {
		if h.moduleName == emptyApp.Name {
			found = true
			if h.application != emptyApp.Name {
				t.Fatalf("blank application fallback = %+v", h)
			}
		}
	}
	if !found {
		t.Fatal("blank application host missing")
	}

	if err := fx.scope.Session().Migrator().DropTable(&meta.Module{}); err != nil {
		t.Fatal(err)
	}
	_, err = resolvePlatformAclHosts(fx.scope, fx.auth, true)
	if err == nil || !strings.Contains(err.Error(), "list installed modules") {
		t.Fatalf("list error: %v", err)
	}
}

func TestExpandPlatformAcl_missingRoleAndCatalogModels(t *testing.T) {
	fx := seedPlatformAclFixture(t, meta.ToInstall, true, true)
	if err := fx.scope.Session().Where("module = ? AND name = ?", "auth", "role_user").Delete(&modmeta.ModelData{}).Error; err != nil {
		t.Fatal(err)
	}
	caller := newPlatformAclFakeCaller()
	withPlatformAclFakeCaller(t, caller)
	err := expandPlatformAcl(fx.scope, &moduleManagerNoopScriptExecutor{}, fx.host)
	if err == nil || !strings.Contains(err.Error(), "platform ACL role auth.role_user is missing") {
		t.Fatalf("missing role: %v", err)
	}

	fx = seedPlatformAclFixture(t, meta.ToInstall, true, true)
	if err := fx.scope.Session().Where("application = ? AND name = ?", "auth", "RoleRecordRule").Delete(&meta.Model{}).Error; err != nil {
		t.Fatal(err)
	}
	withPlatformAclFakeCaller(t, newPlatformAclFakeCaller())
	err = expandPlatformAcl(fx.scope, &moduleManagerNoopScriptExecutor{}, fx.host)
	if err == nil || !strings.Contains(err.Error(), "catalog model auth.RoleRecordRule is missing") {
		t.Fatalf("missing catalog: %v", err)
	}
}

func TestExpandPlatformAcl_invalidRoleXmlID(t *testing.T) {
	fx := seedPlatformAclFixture(t, meta.ToInstall, true, true)
	writePlatformAclTestPack(t, fx.authPath, `{
  "roles": [{ "xmlId": "role_user", "key": "user" }],
  "fields": [{ "role": "user", "model": "FieldDefault", "op": "read", "allow": true }]
}`)
	withPlatformAclFakeCaller(t, newPlatformAclFakeCaller())
	err := expandPlatformAcl(fx.scope, &moduleManagerNoopScriptExecutor{}, fx.host)
	if err == nil || !strings.Contains(err.Error(), "xml_id role_user is invalid") {
		t.Fatalf("invalid xml id: %v", err)
	}
}

func TestExpandPlatformAcl_lookupErrorsAfterDropTables(t *testing.T) {
	fx := seedPlatformAclFixture(t, meta.ToInstall, true, true)
	if err := fx.scope.Session().Migrator().DropTable(&meta.Model{}); err != nil {
		t.Fatal(err)
	}
	_, err := lookupMetaModelID(fx.scope.Session(), "auth", "RoleFieldRule")
	if err == nil || !strings.Contains(err.Error(), "lookup meta model") {
		t.Fatalf("model lookup: %v", err)
	}
	_, err = lookupPlatformAclAuthModelIDs(fx.scope.Session())
	if err == nil || !strings.Contains(err.Error(), "lookup meta model") {
		t.Fatalf("catalog lookup: %v", err)
	}

	fx = seedPlatformAclFixture(t, meta.ToInstall, true, true)
	if err := fx.scope.Session().Migrator().DropTable(&meta.Service{}); err != nil {
		t.Fatal(err)
	}
	_, err = lookupMetaServiceID(fx.scope.Session(), fx.hostModel, "Get")
	if err == nil || !strings.Contains(err.Error(), "lookup meta service") {
		t.Fatalf("service lookup: %v", err)
	}

	fx = seedPlatformAclFixture(t, meta.ToInstall, true, true)
	if err := fx.scope.Session().Migrator().DropTable(&modmeta.ModelData{}); err != nil {
		t.Fatal(err)
	}
	_, err = lookupMetaModelDataResID(fx.scope.Session(), "auth.role_user")
	if err == nil || !strings.Contains(err.Error(), "lookup xml_id") {
		t.Fatalf("xml lookup: %v", err)
	}
	pack, loadErr := loadPlatformAclPack(fx.authPath)
	if loadErr != nil {
		t.Fatal(loadErr)
	}
	_, err = resolvePlatformAclRoleIDs(fx.scope.Session(), pack)
	if err == nil || !strings.Contains(err.Error(), "lookup xml_id") {
		t.Fatalf("role lookup: %v", err)
	}
}

func TestLookupMetaModelDataResID_invalidXmlID(t *testing.T) {
	fx := seedPlatformAclFixture(t, meta.ToInstall, false, false)
	for _, xmlID := range []string{"nodot", ".role", "auth."} {
		_, err := lookupMetaModelDataResID(fx.scope.Session(), xmlID)
		if err == nil || !strings.Contains(err.Error(), "is invalid") {
			t.Fatalf("xmlID %q: %v", xmlID, err)
		}
	}
}

func TestExpandPlatformAcl_staleSweepRecordAndMethodRows(t *testing.T) {
	fx := seedPlatformAclFixture(t, meta.ToInstall, true, true)
	caller := newPlatformAclFakeCaller()
	withPlatformAclFakeCaller(t, caller)
	recordID := "acldeadrecord0001"
	methodID := "acldeadmethod0001"
	caller.live[recordID] = struct{}{}
	caller.rows[recordID] = map[string]any{}
	caller.live[methodID] = struct{}{}
	caller.rows[methodID] = map[string]any{}
	seedPlatformAclMapping(t, fx.scope, "base", "rrr_user_field_default_write", "RoleRecordRule", fx.authRR, recordID)
	seedPlatformAclMapping(t, fx.scope, "base", "rma_user_field_default_search", "RoleMethodAccess", fx.authRMA, methodID)
	if err := expandPlatformAcl(fx.scope, &moduleManagerNoopScriptExecutor{}, fx.host); err != nil {
		t.Fatalf("expand: %v", err)
	}
	if caller.delete != 2 {
		t.Fatalf("deletes = %d, want 2", caller.delete)
	}
	var leftover modmeta.ModelData
	if err := fx.scope.Session().Where("module = ? AND name = ?", "base", "rrr_user_field_default_write").Take(&leftover).Error; err == nil {
		t.Fatal("stale record mapping still present")
	}
	if err := fx.scope.Session().Where("module = ? AND name = ?", "base", "rma_user_field_default_search").Take(&leftover).Error; err == nil {
		t.Fatal("stale method mapping still present")
	}
}

func TestSweepAndMappingHelpers_lookupErrors(t *testing.T) {
	fx := seedPlatformAclFixture(t, meta.ToInstall, true, true)
	pack, err := loadPlatformAclPack(fx.authPath)
	if err != nil {
		t.Fatal(err)
	}
	if err := fx.scope.Session().Migrator().DropTable(&modmeta.ModelData{}); err != nil {
		t.Fatal(err)
	}
	caller := newPlatformAclFakeCaller()
	err = sweepStalePlatformAclGrants(context.Background(), fx.scope.Session(), caller, pack, "base", map[string]struct{}{})
	if err == nil || !strings.Contains(err.Error(), "list platform ACL mappings") {
		t.Fatalf("sweep list: %v", err)
	}
	_, err = platformAclGrantShared(fx.scope.Session(), "resid", "RoleFieldRule", "base", "rfr_user_field_default_read")
	if err == nil || !strings.Contains(err.Error(), "count shared platform ACL mappings") {
		t.Fatalf("shared count: %v", err)
	}
	err = ensurePlatformAclMapping(fx.scope.Session(), "base", "rfr_user_field_default_read", "RoleFieldRule", fx.authFR, xid.New().String())
	if err == nil || !strings.Contains(err.Error(), "lookup platform ACL mapping") {
		t.Fatalf("mapping lookup: %v", err)
	}
}

func TestModuleIsInstalled_nilSessionAndNonTableError(t *testing.T) {
	ok, err := moduleIsInstalled(nil, "auth")
	if err != nil || ok {
		t.Fatalf("nil scope: ok=%v err=%v", ok, err)
	}
	fx := seedPlatformAclFixture(t, meta.ToInstall, false, false)
	ok, err = moduleIsInstalled(platformAclNilSessionScope{Scope: fx.scope}, "auth")
	if err != nil || ok {
		t.Fatalf("nil session: ok=%v err=%v", ok, err)
	}
	ok, err = moduleIsInstalled(platformAclNilDBScope{Scope: fx.scope}, "auth")
	if err != nil || ok {
		t.Fatalf("nil db: ok=%v err=%v", ok, err)
	}
	sqlDB, err := fx.scope.Session().DB.DB()
	if err != nil {
		t.Fatal(err)
	}
	if err := sqlDB.Close(); err != nil {
		t.Fatal(err)
	}
	_, err = moduleIsInstalled(fx.scope, "auth")
	if err == nil || !strings.Contains(err.Error(), "lookup installed module") {
		t.Fatalf("closed db: %v", err)
	}
}

func TestExpandPlatformAcl_nilContextFallback(t *testing.T) {
	fx := seedPlatformAclFixture(t, meta.ToInstall, true, true)
	withPlatformAclFakeCaller(t, newPlatformAclFakeCaller())
	rs := &nilContextLifecycleScope{Scope: fx.scope}
	if err := expandPlatformAcl(rs, &moduleManagerNoopScriptExecutor{}, fx.host); err != nil {
		t.Fatalf("nil ctx: %v", err)
	}
}

func TestModuleIsInstalled_missingTableOnEmptyDB(t *testing.T) {
	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), newModuleSourceSnapshotSyncDB(t))
	ok, err := moduleIsInstalled(runtimeScope, "auth")
	if err != nil || ok {
		t.Fatalf("missing table: ok=%v err=%v", ok, err)
	}
}

func TestExpandPlatformAcl_authListHostsError(t *testing.T) {
	fx := seedPlatformAclFixture(t, meta.Installed, true, true)
	if err := fx.scope.Session().Migrator().DropTable(&meta.Module{}); err != nil {
		t.Fatal(err)
	}
	err := expandPlatformAcl(fx.scope, &moduleManagerNoopScriptExecutor{}, fx.auth)
	if err == nil || !strings.Contains(err.Error(), "list installed modules") {
		t.Fatalf("list hosts: %v", err)
	}
}

func TestResolvePlatformAclHosts_skipsEmptyModuleName(t *testing.T) {
	fx := seedPlatformAclFixture(t, meta.Installed, false, false)
	if err := fx.scope.Session().Exec(`INSERT INTO meta_module (id, name, status, version) VALUES (?, '', ?, '1.0.0')`, xid.New().String(), meta.Installed).Error; err != nil {
		t.Fatalf("insert empty name: %v", err)
	}
	hosts, err := resolvePlatformAclHosts(fx.scope, &meta.Module{Name: "  "}, true)
	if err != nil {
		t.Fatalf("hosts: %v", err)
	}
	if len(hosts) == 0 {
		t.Fatal("expected remaining named hosts")
	}
	empty, err := resolvePlatformAclHosts(fx.scope, &meta.Module{Name: ""}, true)
	if err != nil {
		t.Fatalf("empty current: %v", err)
	}
	for _, h := range empty {
		if h.moduleName == "" {
			t.Fatal("empty host name must be skipped")
		}
	}
}

func TestExpandPlatformAclHost_lookupAndGrantErrors(t *testing.T) {
	fx := seedPlatformAclFixture(t, meta.ToInstall, true, true)
	pack, err := loadPlatformAclPack(fx.authPath)
	if err != nil {
		t.Fatal(err)
	}
	roleIDs := map[string]string{"auth.role_user": fx.roleID}
	authModels := map[string]string{
		"RoleRecordRule":   fx.authRR,
		"RoleFieldRule":    fx.authFR,
		"RoleMethodAccess": fx.authRMA,
	}
	host := platformAclHost{moduleName: "base", application: "base"}
	caller := newPlatformAclFakeCaller()

	recordPack := &platformAclPack{
		Roles:   pack.Roles,
		Records: []platformAclRecordGrant{{Role: "user", Model: "FieldDefault", Op: "read", Allow: true}},
	}
	if err := fx.scope.Session().Migrator().DropTable(&meta.Model{}); err != nil {
		t.Fatal(err)
	}
	err = expandPlatformAclHost(context.Background(), fx.scope.Session(), caller, recordPack, host, roleIDs, authModels)
	if err == nil || !strings.Contains(err.Error(), "lookup meta model") {
		t.Fatalf("record lookup: %v", err)
	}

	fx = seedPlatformAclFixture(t, meta.ToInstall, true, true)
	host = platformAclHost{moduleName: "base", application: "base"}
	badRole := &platformAclPack{
		Roles:   []platformAclRole{{XmlID: "auth.role_user", Key: "user"}},
		Records: []platformAclRecordGrant{{Role: "ghost", Model: "FieldDefault", Op: "read", Allow: true}},
		Fields:  []platformAclFieldGrant{{Role: "ghost", Model: "FieldDefault", Op: "read", Allow: true}},
		Methods: []platformAclMethodGrant{{Role: "ghost", Model: "FieldDefault", Methods: []string{"Get"}, Allow: true}},
	}
	err = expandPlatformAclHost(context.Background(), fx.scope.Session(), caller, &platformAclPack{
		Roles:   badRole.Roles,
		Records: badRole.Records,
	}, host, roleIDs, authModels)
	if err == nil || !strings.Contains(err.Error(), "role key") {
		t.Fatalf("record role: %v", err)
	}
	err = expandPlatformAclHost(context.Background(), fx.scope.Session(), caller, &platformAclPack{
		Roles:  badRole.Roles,
		Fields: badRole.Fields,
	}, host, roleIDs, authModels)
	if err == nil || !strings.Contains(err.Error(), "role key") {
		t.Fatalf("field role: %v", err)
	}
	err = expandPlatformAclHost(context.Background(), fx.scope.Session(), caller, &platformAclPack{
		Roles:   badRole.Roles,
		Methods: badRole.Methods,
	}, host, roleIDs, authModels)
	if err == nil || !strings.Contains(err.Error(), "role key") {
		t.Fatalf("method role: %v", err)
	}

	err = expandPlatformAclHost(context.Background(), fx.scope.Session(), platformAclErrCaller{failMethod: "Create"}, recordPack, host, roleIDs, authModels)
	if err == nil || !strings.Contains(err.Error(), "Create boom") {
		t.Fatalf("record upsert: %v", err)
	}
	err = expandPlatformAclHost(context.Background(), fx.scope.Session(), platformAclErrCaller{failMethod: "Create"}, &platformAclPack{
		Roles:  pack.Roles,
		Fields: []platformAclFieldGrant{{Role: "user", Model: "FieldDefault", Op: "read", Allow: true}},
	}, host, roleIDs, authModels)
	if err == nil || !strings.Contains(err.Error(), "Create boom") {
		t.Fatalf("field upsert: %v", err)
	}
	err = expandPlatformAclHost(context.Background(), fx.scope.Session(), platformAclErrCaller{failMethod: "Create"}, &platformAclPack{
		Roles:   pack.Roles,
		Methods: []platformAclMethodGrant{{Role: "user", Model: "FieldDefault", Methods: []string{"Get"}, Allow: true}},
	}, host, roleIDs, authModels)
	if err == nil || !strings.Contains(err.Error(), "Create boom") {
		t.Fatalf("method upsert: %v", err)
	}

	missingModel := &platformAclPack{
		Roles:   pack.Roles,
		Records: []platformAclRecordGrant{{Role: "user", Model: "AppSetting", Op: "read", Allow: true}},
		Fields:  []platformAclFieldGrant{{Role: "user", Model: "AppSetting", Op: "read", Allow: true}},
		Methods: []platformAclMethodGrant{{Role: "user", Model: "AppSetting", Methods: []string{"Get"}, Allow: true}},
	}
	if err := expandPlatformAclHost(context.Background(), fx.scope.Session(), caller, missingModel, host, roleIDs, authModels); err != nil {
		t.Fatalf("missing host model skip: %v", err)
	}

	fxDrop := seedPlatformAclFixture(t, meta.ToInstall, true, true)
	if err := fxDrop.scope.Session().Migrator().DropTable(&meta.Model{}); err != nil {
		t.Fatal(err)
	}
	err = expandPlatformAclHost(context.Background(), fxDrop.scope.Session(), caller, &platformAclPack{
		Roles:  pack.Roles,
		Fields: []platformAclFieldGrant{{Role: "user", Model: "FieldDefault", Op: "read", Allow: true}},
	}, host, roleIDs, authModels)
	if err == nil || !strings.Contains(err.Error(), "lookup meta model") {
		t.Fatalf("field lookup: %v", err)
	}
	methodModelDrop := seedPlatformAclFixture(t, meta.ToInstall, true, true)
	if err := methodModelDrop.scope.Session().Migrator().DropTable(&meta.Model{}); err != nil {
		t.Fatal(err)
	}
	err = expandPlatformAclHost(context.Background(), methodModelDrop.scope.Session(), caller, &platformAclPack{
		Roles:   pack.Roles,
		Methods: []platformAclMethodGrant{{Role: "user", Model: "FieldDefault", Methods: []string{"Get"}, Allow: true}},
	}, host, roleIDs, authModels)
	if err == nil || !strings.Contains(err.Error(), "lookup meta model") {
		t.Fatalf("method model lookup: %v", err)
	}

	if err := fx.scope.Session().Migrator().DropTable(&meta.Service{}); err != nil {
		t.Fatal(err)
	}
	methodPack := &platformAclPack{
		Roles:   pack.Roles,
		Methods: []platformAclMethodGrant{{Role: "user", Model: "FieldDefault", Methods: []string{"Get"}, Allow: true}},
	}
	err = expandPlatformAclHost(context.Background(), fx.scope.Session(), caller, methodPack, host, roleIDs, authModels)
	if err == nil || !strings.Contains(err.Error(), "lookup meta service") {
		t.Fatalf("service lookup: %v", err)
	}
}

func TestUpsertPlatformAclGrant_ormAndMappingErrors(t *testing.T) {
	fx := seedPlatformAclFixture(t, meta.ToInstall, true, true)
	values := map[string]any{"RoleId": fx.roleID, "Op": "read", "Allow": true}

	err := upsertPlatformAclGrant(context.Background(), fx.scope.Session(), platformAclErrCaller{failMethod: "Create"}, "base", "rfr_user_field_default_read", "RoleFieldRule", platformAclFieldRuleModel, fx.authFR, values)
	if err == nil || !strings.Contains(err.Error(), "Create boom") {
		t.Fatalf("create: %v", err)
	}

	existingID := "acldeadexist000001"
	seedPlatformAclMapping(t, fx.scope, "base", "rfr_user_field_default_read", "RoleFieldRule", fx.authFR, existingID)
	err = upsertPlatformAclGrant(context.Background(), fx.scope.Session(), platformAclErrCaller{failMethod: "Search"}, "base", "rfr_user_field_default_read", "RoleFieldRule", platformAclFieldRuleModel, fx.authFR, values)
	if err == nil || !strings.Contains(err.Error(), "Search boom") {
		t.Fatalf("exists search: %v", err)
	}

	updateCaller := &platformAclSearchLiveErrUpdate{id: existingID}
	err = upsertPlatformAclGrant(context.Background(), fx.scope.Session(), updateCaller, "base", "rfr_user_field_default_read", "RoleFieldRule", platformAclFieldRuleModel, fx.authFR, values)
	if err == nil || !strings.Contains(err.Error(), "UpdateById boom") {
		t.Fatalf("live update: %v", err)
	}

	if err := fx.scope.Session().Unscoped().Where("module = ? AND name = ?", "base", "rfr_user_field_default_read").Delete(&modmeta.ModelData{}).Error; err != nil {
		t.Fatal(err)
	}
	sharedSearchErr := platformAclErrCaller{failMethod: "Search"}
	err = upsertPlatformAclGrant(context.Background(), fx.scope.Session(), sharedSearchErr, "base", "rfr_user_field_default_write", "RoleFieldRule", platformAclFieldRuleModel, fx.authFR, values)
	if err == nil || !strings.Contains(err.Error(), "Search boom") {
		t.Fatalf("shared search: %v", err)
	}

	sharedLive := &platformAclSearchSharedErrUpdate{}
	err = upsertPlatformAclGrant(context.Background(), fx.scope.Session(), sharedLive, "base", "rfr_user_field_default_write", "RoleFieldRule", platformAclFieldRuleModel, fx.authFR, values)
	if err == nil || !strings.Contains(err.Error(), "UpdateById boom") {
		t.Fatalf("shared update: %v", err)
	}

	if id, err := lookupLivePlatformAclGrant(context.Background(), newPlatformAclFakeCaller(), "unknown.Model", values); err != nil || id != "" {
		t.Fatalf("nil domain: id=%s err=%v", id, err)
	}
	if platformAclGrantSearchDomain("unknown.Model", values) != nil {
		t.Fatal("unknown model domain must be nil")
	}

	if err := fx.scope.Session().Migrator().DropTable(&modmeta.ModelData{}); err != nil {
		t.Fatal(err)
	}
	_, err = lookupMetaModelDataResID(fx.scope.Session(), "base.rfr_user_field_default_read")
	if err == nil || !strings.Contains(err.Error(), "lookup xml_id") {
		t.Fatalf("mapping lookup: %v", err)
	}
	err = upsertPlatformAclGrant(context.Background(), fx.scope.Session(), newPlatformAclFakeCaller(), "base", "rfr_user_field_default_read", "RoleFieldRule", platformAclFieldRuleModel, fx.authFR, values)
	if err == nil || !strings.Contains(err.Error(), "lookup xml_id") {
		t.Fatalf("upsert mapping lookup: %v", err)
	}
}

type platformAclSearchLiveErrUpdate struct {
	id string
}

func (c *platformAclSearchLiveErrUpdate) Call(_ context.Context, req importcaller.CallRequest) (any, error) {
	if req.Method == "Search" {
		return map[string]any{"records": []any{map[string]any{"Id": c.id}}}, nil
	}
	if req.Method == "UpdateById" {
		return nil, errors.New("UpdateById boom")
	}
	return nil, errors.New("unexpected " + req.Method)
}

type platformAclSearchSharedErrUpdate struct{}

func (c *platformAclSearchSharedErrUpdate) Call(_ context.Context, req importcaller.CallRequest) (any, error) {
	if req.Method == "Search" {
		domain, _ := req.Args[0].(map[string]any)
		and, _ := domain["And"].([]any)
		if len(and) > 0 {
			if clause, _ := and[0].([]any); len(clause) >= 3 {
				if field, _ := clause[0].(string); field == "Id" {
					return map[string]any{"records": []any{}}, nil
				}
			}
		}
		return map[string]any{"records": []any{map[string]any{"Id": "aclsharelive000001"}}}, nil
	}
	if req.Method == "UpdateById" {
		return nil, errors.New("UpdateById boom")
	}
	return nil, errors.New("unexpected " + req.Method)
}

func TestEnsurePlatformAclMapping_createAndUpdateErrors(t *testing.T) {
	fx := seedPlatformAclFixture(t, meta.ToInstall, true, true)
	if err := fx.scope.Session().Exec(`
CREATE TRIGGER block_acl_mapping_insert
BEFORE INSERT ON meta_model_data
BEGIN
  SELECT RAISE(ABORT, 'mapping insert blocked');
END`).Error; err != nil {
		t.Fatal(err)
	}
	err := ensurePlatformAclMapping(fx.scope.Session(), "base", "rfr_user_field_default_read", "RoleFieldRule", fx.authFR, xid.New().String())
	if err == nil || !strings.Contains(err.Error(), "create platform ACL mapping") {
		t.Fatalf("create mapping: %v", err)
	}

	if err := fx.scope.Session().Exec(`DROP TRIGGER block_acl_mapping_insert`).Error; err != nil {
		t.Fatal(err)
	}
	resID := xid.New().String()
	if err := ensurePlatformAclMapping(fx.scope.Session(), "base", "rfr_user_field_default_read", "RoleFieldRule", fx.authFR, resID); err != nil {
		t.Fatalf("seed mapping: %v", err)
	}
	if err := fx.scope.Session().Exec(`
CREATE TRIGGER block_acl_mapping_update
BEFORE UPDATE ON meta_model_data
BEGIN
  SELECT RAISE(ABORT, 'mapping update blocked');
END`).Error; err != nil {
		t.Fatal(err)
	}
	err = ensurePlatformAclMapping(fx.scope.Session(), "base", "rfr_user_field_default_read", "RoleFieldRule", fx.authFR, resID)
	if err == nil {
		t.Fatal("expected mapping update error")
	}

	fxRace := seedPlatformAclFixture(t, meta.ToInstall, true, true)
	raceID := xid.New().String()
	var seq int
	var dbName, dbFile string
	if err := fxRace.scope.Session().Raw(`PRAGMA database_list`).Row().Scan(&seq, &dbName, &dbFile); err != nil {
		t.Fatal(err)
	}
	if err := fxRace.scope.Session().Exec(`
CREATE TRIGGER block_acl_mapping_insert_race
BEFORE INSERT ON meta_model_data
WHEN NEW.module = 'base' AND NEW.name = 'rfr_user_field_default_race'
BEGIN
  SELECT RAISE(ABORT, 'mapping insert blocked');
END`).Error; err != nil {
		t.Fatal(err)
	}
	createCB := fxRace.scope.Session().Callback()
	if err := createCB.Create().After("gorm:create").Register("acl_race_insert", func(tx *gorm.DB) {
		if tx.Error == nil {
			return
		}
		peer, openErr := gorm.Open(sqlite.Open(dbFile), &gorm.Config{})
		if openErr != nil {
			return
		}
		_ = peer.Exec(`DROP TRIGGER IF EXISTS block_acl_mapping_insert_race`).Error
		_ = peer.Exec(`INSERT INTO meta_model_data (id, application, module, name, model_id, model_name, res_id, no_update) VALUES (?, 'auth', 'base', 'rfr_user_field_default_race', ?, 'RoleFieldRule', ?, 0)`, xid.New().String(), fxRace.authFR, raceID).Error
		if sqlDB, dbErr := peer.DB(); dbErr == nil {
			_ = sqlDB.Close()
		}
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = createCB.Create().Remove("acl_race_insert") })
	if err := ensurePlatformAclMapping(fxRace.scope.Session(), "base", "rfr_user_field_default_race", "RoleFieldRule", fxRace.authFR, raceID); err != nil {
		t.Fatalf("race update: %v", err)
	}
}

func TestSweepStalePlatformAclGrants_deleteErrors(t *testing.T) {
	fx := seedPlatformAclFixture(t, meta.ToInstall, true, true)
	pack, err := loadPlatformAclPack(fx.authPath)
	if err != nil {
		t.Fatal(err)
	}
	seedPlatformAclMapping(t, fx.scope, "base", "rfr_user_field_default_write", "RoleFieldRule", fx.authFR, "acldeletesweep0001")
	err = sweepStalePlatformAclGrants(context.Background(), fx.scope.Session(), platformAclErrCaller{failMethod: "DeleteById"}, pack, "base", map[string]struct{}{})
	if err == nil || !strings.Contains(err.Error(), "DeleteById boom") {
		t.Fatalf("delete row: %v", err)
	}

	if err := fx.scope.Session().Unscoped().Where("module = ?", "base").Delete(&modmeta.ModelData{}).Error; err != nil {
		t.Fatal(err)
	}
	seedPlatformAclMapping(t, fx.scope, "base", "rrr_user_field_default_write", "RoleRecordRule", fx.authRR, "acldeleterecord0001")
	err = sweepStalePlatformAclGrants(context.Background(), fx.scope.Session(), platformAclErrCaller{failMethod: "DeleteById"}, pack, "base", map[string]struct{}{})
	if err == nil || !strings.Contains(err.Error(), "DeleteById boom") {
		t.Fatalf("delete record: %v", err)
	}

	if err := fx.scope.Session().Unscoped().Where("module = ?", "base").Delete(&modmeta.ModelData{}).Error; err != nil {
		t.Fatal(err)
	}
	seedPlatformAclMapping(t, fx.scope, "base", "rma_user_field_default_search", "RoleMethodAccess", fx.authRMA, "acldeletemethod0001")
	err = sweepStalePlatformAclGrants(context.Background(), fx.scope.Session(), platformAclErrCaller{failMethod: "DeleteById"}, pack, "base", map[string]struct{}{})
	if err == nil || !strings.Contains(err.Error(), "DeleteById boom") {
		t.Fatalf("delete method: %v", err)
	}

	if shared, err := platformAclGrantShared(fx.scope.Session(), "", "RoleFieldRule", "base", "x"); err != nil || shared {
		t.Fatalf("empty shared: %v %v", shared, err)
	}

	if err := fx.scope.Session().Unscoped().Where("module = ?", "base").Delete(&modmeta.ModelData{}).Error; err != nil {
		t.Fatal(err)
	}
	seedPlatformAclMapping(t, fx.scope, "base", "rfr_user_field_default_write", "RoleFieldRule", fx.authFR, "   ")
	caller := newPlatformAclFakeCaller()
	if err := fx.scope.Session().Exec(`
CREATE TRIGGER block_acl_mapping_delete
BEFORE UPDATE ON meta_model_data
BEGIN
  SELECT RAISE(ABORT, 'mapping delete blocked');
END`).Error; err != nil {
		t.Fatal(err)
	}
	err = sweepStalePlatformAclGrants(context.Background(), fx.scope.Session(), caller, pack, "base", map[string]struct{}{})
	if err == nil || !strings.Contains(err.Error(), "delete platform ACL mapping") {
		t.Fatalf("delete mapping: %v", err)
	}

	fx = seedPlatformAclFixture(t, meta.ToInstall, true, true)
	pack, err = loadPlatformAclPack(fx.authPath)
	if err != nil {
		t.Fatal(err)
	}
	seedPlatformAclMapping(t, fx.scope, "base", "rfr_user_field_default_write", "RoleFieldRule", fx.authFR, "aclsharedcount0001")
	queries := 0
	cb := fx.scope.Session().Callback()
	if err := cb.Query().After("gorm:query").Register("acl_count_fail", func(tx *gorm.DB) {
		queries++
		if queries == 1 {
			_ = tx.Exec(`DROP TABLE meta_model_data`).Error
		}
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = cb.Query().Remove("acl_count_fail") })
	err = sweepStalePlatformAclGrants(context.Background(), fx.scope.Session(), newPlatformAclFakeCaller(), pack, "base", map[string]struct{}{})
	if err == nil || !strings.Contains(err.Error(), "count shared platform ACL mappings") {
		t.Fatalf("shared count: %v", err)
	}
}

func TestExpandPlatformAcl_emptyHostsNoop(t *testing.T) {
	fx := seedPlatformAclFixture(t, meta.ToInstall, true, true)
	prev := resolvePlatformAclHostsFn
	resolvePlatformAclHostsFn = func(scope.Scope, *meta.Module, bool) ([]platformAclHost, error) {
		return nil, nil
	}
	t.Cleanup(func() { resolvePlatformAclHostsFn = prev })
	if err := expandPlatformAcl(fx.scope, &moduleManagerNoopScriptExecutor{}, fx.host); err != nil {
		t.Fatalf("empty hosts: %v", err)
	}
}

func TestPlatformAclGrantRoleID_missingKey(t *testing.T) {
	pack := &platformAclPack{Roles: []platformAclRole{{XmlID: "auth.role_user", Key: "user"}}}
	_, err := platformAclGrantRoleID(pack, "ghost", map[string]string{"auth.role_user": "rid"})
	if err == nil || !strings.Contains(err.Error(), "role key") {
		t.Fatalf("missing key: %v", err)
	}
	_, err = platformAclGrantRoleID(pack, "user", map[string]string{})
	if err == nil || !strings.Contains(err.Error(), "is missing") {
		t.Fatalf("missing role id: %v", err)
	}
}
