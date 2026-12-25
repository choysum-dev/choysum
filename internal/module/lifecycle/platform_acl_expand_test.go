// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lifecycle

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"sync/atomic"
	"testing"

	importcaller "github.com/choysum-dev/choysum/internal/import/caller"
	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	"github.com/choysum-dev/choysum/pkg/jsexecutor"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/rs/xid"
)

const platformAclTestPack = `{
  "roles": [{ "xmlId": "auth.role_user", "key": "user" }],
  "fields": [{ "role": "user", "model": "FieldDefault", "op": "read", "allow": true }],
  "methods": [{ "role": "user", "model": "FieldDefault", "methods": ["Get"], "allow": true }]
}`

type platformAclFakeCaller struct {
	next   atomic.Int64
	live   map[string]struct{}
	rows   map[string]map[string]any
	create int
	update int
	delete int
}

func newPlatformAclFakeCaller() *platformAclFakeCaller {
	return &platformAclFakeCaller{live: map[string]struct{}{}, rows: map[string]map[string]any{}}
}

func (c *platformAclFakeCaller) Call(_ context.Context, req importcaller.CallRequest) (any, error) {
	switch req.Method {
	case "Create":
		id := fmt.Sprintf("acl%016d", c.next.Add(1))
		c.live[id] = struct{}{}
		c.rows[id] = platformAclCopyValues(req.Args)
		c.create++
		return map[string]any{"Id": id}, nil
	case "UpdateById":
		id, _ := req.Args[0].(string)
		if len(req.Args) > 1 {
			c.rows[id] = platformAclCopyValues(req.Args[1:])
		}
		c.update++
		return map[string]any{"Id": id}, nil
	case "Search":
		if id := platformAclSearchMatch(c, req.Args); id != "" {
			return map[string]any{"records": []any{map[string]any{"Id": id}}}, nil
		}
		return map[string]any{"records": []any{}}, nil
	case "DeleteById":
		id, _ := req.Args[0].(string)
		delete(c.live, id)
		delete(c.rows, id)
		c.delete++
		return map[string]any{"Id": id}, nil
	default:
		return nil, fmt.Errorf("unexpected method %s", req.Method)
	}
}

func platformAclCopyValues(args []any) map[string]any {
	if len(args) == 0 {
		return map[string]any{}
	}
	src, _ := args[0].(map[string]any)
	out := make(map[string]any, len(src))
	for k, v := range src {
		out[k] = v
	}
	return out
}

func platformAclSearchMatch(c *platformAclFakeCaller, args []any) string {
	if len(args) == 0 {
		return ""
	}
	domain, _ := args[0].(map[string]any)
	and, _ := domain["And"].([]any)
	if len(and) == 0 {
		return ""
	}
	if clause, _ := and[0].([]any); len(clause) >= 3 {
		if field, _ := clause[0].(string); field == "Id" {
			id, _ := clause[2].(string)
			if _, ok := c.live[id]; ok {
				return id
			}
			return ""
		}
	}
	for id := range c.live {
		if platformAclRowMatches(c.rows[id], and) {
			return id
		}
	}
	return ""
}

func platformAclRowMatches(row map[string]any, and []any) bool {
	if row == nil {
		return false
	}
	for _, raw := range and {
		clause, _ := raw.([]any)
		if len(clause) < 3 {
			return false
		}
		field, _ := clause[0].(string)
		op, _ := clause[1].(string)
		got := row[field]
		switch op {
		case "=":
			if fmt.Sprint(got) != fmt.Sprint(clause[2]) {
				return false
			}
		case "is":
			if clause[2] != nil {
				return false
			}
			if got != nil && fmt.Sprint(got) != "" {
				return false
			}
		default:
			return false
		}
	}
	return true
}

func withPlatformAclFakeCaller(t *testing.T, caller importcaller.Caller) {
	t.Helper()
	prev := platformAclORMCaller
	platformAclORMCaller = func(jsexecutor.ScriptExecutor) importcaller.Caller { return caller }
	t.Cleanup(func() { platformAclORMCaller = prev })
}

func seedPlatformAclModule(t *testing.T, runtimeScope scope.Scope, name, application, path string, status meta.Status) *meta.Module {
	t.Helper()
	mod := &meta.Module{
		Name:           name,
		Version:        "1.0.0",
		Status:         status,
		Path:           path,
		ApplicationStr: application,
	}
	mod.Id = sql.NullString{String: xid.New().String(), Valid: true}
	if err := runtimeScope.Session().Create(mod).Error; err != nil {
		t.Fatalf("create module %s: %v", name, err)
	}
	return mod
}

func seedPlatformAclMetaModel(t *testing.T, runtimeScope scope.Scope, application, name string) string {
	t.Helper()
	row := &meta.Model{Name: name, Path: "models/" + name + ".ts", Application: application}
	row.Id = sql.NullString{String: xid.New().String(), Valid: true}
	if err := runtimeScope.Session().Create(row).Error; err != nil {
		t.Fatalf("create model %s.%s: %v", application, name, err)
	}
	return row.Id.String
}

func seedPlatformAclService(t *testing.T, runtimeScope scope.Scope, modelID, name string) {
	t.Helper()
	row := &meta.Service{
		Name:    name,
		ModelId: sql.NullString{String: modelID, Valid: true},
	}
	row.Id = sql.NullString{String: xid.New().String(), Valid: true}
	if err := runtimeScope.Session().Create(row).Error; err != nil {
		t.Fatalf("create service %s: %v", name, err)
	}
}

func seedPlatformAclMapping(t *testing.T, runtimeScope scope.Scope, module, name, modelName, modelID, resID string) {
	t.Helper()
	row := &modmeta.ModelData{
		Application: platformAclAuthModule,
		Module:      module,
		Name:        name,
		ModelId:     modelID,
		ModelName:   modelName,
		ResID:       resID,
	}
	row.Id = sql.NullString{String: xid.New().String(), Valid: true}
	if err := runtimeScope.Session().Create(row).Error; err != nil {
		t.Fatalf("create mapping %s.%s: %v", module, name, err)
	}
}

type platformAclFixture struct {
	scope     scope.Scope
	authPath  string
	auth      *meta.Module
	host      *meta.Module
	hostModel string
	authRR    string
	authFR    string
	authRMA   string
	roleID    string
}

func seedPlatformAclFixture(t *testing.T, hostStatus meta.Status, withFieldDefault, withGet bool) *platformAclFixture {
	t.Helper()
	runtimeScope := newLifecycleCommitTestScope(t)
	authPath := t.TempDir()
	writePlatformAclTestPack(t, authPath, platformAclTestPack)
	auth := seedPlatformAclModule(t, runtimeScope, "auth", "auth", authPath, meta.Installed)
	host := seedPlatformAclModule(t, runtimeScope, "base", "base", t.TempDir(), hostStatus)
	authRR := seedPlatformAclMetaModel(t, runtimeScope, "auth", "RoleRecordRule")
	authFR := seedPlatformAclMetaModel(t, runtimeScope, "auth", "RoleFieldRule")
	authRMA := seedPlatformAclMetaModel(t, runtimeScope, "auth", "RoleMethodAccess")
	roleID := xid.New().String()
	seedPlatformAclMapping(t, runtimeScope, "auth", "role_user", "Role", authFR, roleID)
	fx := &platformAclFixture{
		scope:    runtimeScope,
		authPath: authPath,
		auth:     auth,
		host:     host,
		authRR:   authRR,
		authFR:   authFR,
		authRMA:  authRMA,
		roleID:   roleID,
	}
	if withFieldDefault {
		fx.hostModel = seedPlatformAclMetaModel(t, runtimeScope, "base", "FieldDefault")
		if withGet {
			seedPlatformAclService(t, runtimeScope, fx.hostModel, "Get")
		}
	}
	return fx
}

func TestExpandPlatformAcl_skipsUntilAuthInstalled(t *testing.T) {
	runtimeScope := newLifecycleCommitTestScope(t)
	mod := &meta.Module{Name: "base", Path: t.TempDir(), ApplicationStr: "base"}
	if err := expandPlatformAcl(runtimeScope, &moduleManagerNoopScriptExecutor{}, mod); err != nil {
		t.Fatalf("skip before auth: %v", err)
	}
}

func TestExpandPlatformAcl_requiresExecutorWhenAuthInstalled(t *testing.T) {
	fx := seedPlatformAclFixture(t, meta.ToInstall, true, true)
	err := expandPlatformAcl(fx.scope, nil, fx.host)
	if err == nil || !strings.Contains(err.Error(), "JS executor") {
		t.Fatalf("expected executor error, got %v", err)
	}
}

func TestExpandPlatformAcl_noopEmpty(t *testing.T) {
	if err := expandPlatformAcl(nil, nil, nil); err != nil {
		t.Fatalf("empty: %v", err)
	}
}

func TestExpandPlatformAcl_hostWritesOwnXmlIds(t *testing.T) {
	fx := seedPlatformAclFixture(t, meta.ToInstall, true, true)
	caller := newPlatformAclFakeCaller()
	withPlatformAclFakeCaller(t, caller)
	if err := expandPlatformAcl(fx.scope, &moduleManagerNoopScriptExecutor{}, fx.host); err != nil {
		t.Fatalf("expand host: %v", err)
	}
	if caller.create != 2 {
		t.Fatalf("creates = %d, want 2", caller.create)
	}
	var fieldMap, methodMap modmeta.ModelData
	if err := fx.scope.Session().Where("module = ? AND name = ?", "base", "rfr_user_field_default_read").Take(&fieldMap).Error; err != nil {
		t.Fatalf("field mapping: %v", err)
	}
	if fieldMap.Application != "auth" || fieldMap.ModelName != "RoleFieldRule" || fieldMap.NoUpdate {
		t.Fatalf("field mapping = %+v", fieldMap)
	}
	if err := fx.scope.Session().Where("module = ? AND name = ?", "base", "rma_user_field_default_get").Take(&methodMap).Error; err != nil {
		t.Fatalf("method mapping: %v", err)
	}
}

func TestExpandPlatformAcl_authBackfillIncludesSelf(t *testing.T) {
	fx := seedPlatformAclFixture(t, meta.Installed, true, true)
	authModel := seedPlatformAclMetaModel(t, fx.scope, "auth", "FieldDefault")
	seedPlatformAclService(t, fx.scope, authModel, "Get")
	fx.auth.Status = meta.ToInstall
	caller := newPlatformAclFakeCaller()
	withPlatformAclFakeCaller(t, caller)
	if err := expandPlatformAcl(fx.scope, &moduleManagerNoopScriptExecutor{}, fx.auth); err != nil {
		t.Fatalf("expand auth: %v", err)
	}
	var baseMap, authMap modmeta.ModelData
	if err := fx.scope.Session().Where("module = ? AND name = ?", "base", "rfr_user_field_default_read").Take(&baseMap).Error; err != nil {
		t.Fatalf("base mapping: %v", err)
	}
	if err := fx.scope.Session().Where("module = ? AND name = ?", "auth", "rfr_user_field_default_read").Take(&authMap).Error; err != nil {
		t.Fatalf("auth mapping: %v", err)
	}
}

func TestExpandPlatformAcl_missingModelSkips(t *testing.T) {
	fx := seedPlatformAclFixture(t, meta.ToInstall, false, false)
	caller := newPlatformAclFakeCaller()
	withPlatformAclFakeCaller(t, caller)
	if err := expandPlatformAcl(fx.scope, &moduleManagerNoopScriptExecutor{}, fx.host); err != nil {
		t.Fatalf("missing model: %v", err)
	}
	if caller.create != 0 {
		t.Fatalf("creates = %d, want 0", caller.create)
	}
}

func TestExpandPlatformAcl_missingMethodFails(t *testing.T) {
	fx := seedPlatformAclFixture(t, meta.ToInstall, true, false)
	caller := newPlatformAclFakeCaller()
	withPlatformAclFakeCaller(t, caller)
	err := expandPlatformAcl(fx.scope, &moduleManagerNoopScriptExecutor{}, fx.host)
	if err == nil || !strings.Contains(err.Error(), "service base.FieldDefault/Get is missing") {
		t.Fatalf("missing method: %v", err)
	}
}

func TestExpandPlatformAcl_idempotentUpdate(t *testing.T) {
	fx := seedPlatformAclFixture(t, meta.ToInstall, true, true)
	caller := newPlatformAclFakeCaller()
	withPlatformAclFakeCaller(t, caller)
	if err := expandPlatformAcl(fx.scope, &moduleManagerNoopScriptExecutor{}, fx.host); err != nil {
		t.Fatalf("first expand: %v", err)
	}
	if err := expandPlatformAcl(fx.scope, &moduleManagerNoopScriptExecutor{}, fx.host); err != nil {
		t.Fatalf("second expand: %v", err)
	}
	if caller.create != 2 || caller.update != 2 {
		t.Fatalf("create=%d update=%d, want 2/2", caller.create, caller.update)
	}
}

func TestExpandPlatformAcl_writesPropertyDefinitionRecordGrant(t *testing.T) {
	fx := seedPlatformAclFixture(t, meta.ToInstall, false, false)
	writePlatformAclTestPack(t, fx.authPath, `{
  "roles": [{ "xmlId": "auth.role_user", "key": "user" }],
  "records": [{ "role": "user", "model": "PropertyDefinition", "op": "read", "allow": true }],
  "fields": [{ "role": "user", "model": "PropertyDefinition", "op": "read", "allow": true }],
  "methods": [{ "role": "user", "model": "PropertyDefinition", "methods": ["Search"], "allow": true }]
}`)
	fx.hostModel = seedPlatformAclMetaModel(t, fx.scope, "base", "PropertyDefinition")
	seedPlatformAclService(t, fx.scope, fx.hostModel, "Search")
	caller := newPlatformAclFakeCaller()
	withPlatformAclFakeCaller(t, caller)
	if err := expandPlatformAcl(fx.scope, &moduleManagerNoopScriptExecutor{}, fx.host); err != nil {
		t.Fatalf("expand property definition: %v", err)
	}
	if caller.create != 3 {
		t.Fatalf("creates = %d, want 3", caller.create)
	}
	var recordMap modmeta.ModelData
	if err := fx.scope.Session().Where("module = ? AND name = ?", "base", "rrr_user_property_definition_read").Take(&recordMap).Error; err != nil {
		t.Fatalf("record mapping: %v", err)
	}
	if recordMap.Application != "auth" || recordMap.ModelName != "RoleRecordRule" || recordMap.NoUpdate {
		t.Fatalf("record mapping = %+v", recordMap)
	}
}

func TestExpandPlatformAcl_staleSweep(t *testing.T) {
	fx := seedPlatformAclFixture(t, meta.ToInstall, true, true)
	caller := newPlatformAclFakeCaller()
	withPlatformAclFakeCaller(t, caller)
	staleID := "acldead0000000001"
	caller.live[staleID] = struct{}{}
	caller.rows[staleID] = map[string]any{}
	seedPlatformAclMapping(t, fx.scope, "base", "rfr_user_field_default_write", "RoleFieldRule", fx.authFR, staleID)
	seedPlatformAclMapping(t, fx.scope, "base", "rma_user_web_user_filter_search", "RoleMethodAccess", fx.authRMA, xid.New().String())
	if err := expandPlatformAcl(fx.scope, &moduleManagerNoopScriptExecutor{}, fx.host); err != nil {
		t.Fatalf("expand: %v", err)
	}
	var stale modmeta.ModelData
	if err := fx.scope.Session().Where("module = ? AND name = ?", "base", "rfr_user_field_default_write").Take(&stale).Error; err == nil {
		t.Fatal("stale platform mapping still present")
	}
	var domain modmeta.ModelData
	if err := fx.scope.Session().Where("module = ? AND name = ?", "base", "rma_user_web_user_filter_search").Take(&domain).Error; err != nil {
		t.Fatalf("domain mapping should remain: %v", err)
	}
	if caller.delete != 1 {
		t.Fatalf("deletes = %d, want 1", caller.delete)
	}
}

func TestExpandPlatformAcl_sharedApplicationReusesGrant(t *testing.T) {
	fx := seedPlatformAclFixture(t, meta.ToInstall, true, true)
	sibling := seedPlatformAclModule(t, fx.scope, "base_ext", "base", t.TempDir(), meta.ToInstall)
	caller := newPlatformAclFakeCaller()
	withPlatformAclFakeCaller(t, caller)
	if err := expandPlatformAcl(fx.scope, &moduleManagerNoopScriptExecutor{}, fx.host); err != nil {
		t.Fatalf("expand host: %v", err)
	}
	if err := expandPlatformAcl(fx.scope, &moduleManagerNoopScriptExecutor{}, sibling); err != nil {
		t.Fatalf("expand sibling: %v", err)
	}
	if caller.create != 2 {
		t.Fatalf("creates = %d, want 2", caller.create)
	}
	var hostMap, siblingMap modmeta.ModelData
	if err := fx.scope.Session().Where("module = ? AND name = ?", "base", "rfr_user_field_default_read").Take(&hostMap).Error; err != nil {
		t.Fatalf("host mapping: %v", err)
	}
	if err := fx.scope.Session().Where("module = ? AND name = ?", "base_ext", "rfr_user_field_default_read").Take(&siblingMap).Error; err != nil {
		t.Fatalf("sibling mapping: %v", err)
	}
	if hostMap.ResID == "" || hostMap.ResID != siblingMap.ResID {
		t.Fatalf("shared res id host=%s sibling=%s", hostMap.ResID, siblingMap.ResID)
	}
}

func TestExpandPlatformAcl_staleSweepKeepsSharedGrant(t *testing.T) {
	fx := seedPlatformAclFixture(t, meta.ToInstall, true, true)
	caller := newPlatformAclFakeCaller()
	withPlatformAclFakeCaller(t, caller)
	sharedID := "aclshare000000001"
	caller.live[sharedID] = struct{}{}
	caller.rows[sharedID] = map[string]any{}
	seedPlatformAclMapping(t, fx.scope, "base", "rfr_user_field_default_write", "RoleFieldRule", fx.authFR, sharedID)
	seedPlatformAclMapping(t, fx.scope, "base_ext", "rfr_user_field_default_write", "RoleFieldRule", fx.authFR, sharedID)
	if err := expandPlatformAcl(fx.scope, &moduleManagerNoopScriptExecutor{}, fx.host); err != nil {
		t.Fatalf("expand: %v", err)
	}
	if _, ok := caller.live[sharedID]; !ok {
		t.Fatal("shared grant row was deleted")
	}
	if caller.delete != 0 {
		t.Fatalf("deletes = %d, want 0", caller.delete)
	}
	var kept modmeta.ModelData
	if err := fx.scope.Session().Where("module = ? AND name = ?", "base_ext", "rfr_user_field_default_write").Take(&kept).Error; err != nil {
		t.Fatalf("sibling mapping should remain: %v", err)
	}
}

func TestExpandPlatformAcl_invalidPackModelFails(t *testing.T) {
	fx := seedPlatformAclFixture(t, meta.ToInstall, true, true)
	writePlatformAclTestPack(t, fx.authPath, `{
  "roles": [{ "xmlId": "auth.role_user", "key": "user" }],
  "fields": [{ "role": "user", "model": "User", "op": "read", "allow": true }],
  "methods": []
}`)
	caller := newPlatformAclFakeCaller()
	withPlatformAclFakeCaller(t, caller)
	err := expandPlatformAcl(fx.scope, &moduleManagerNoopScriptExecutor{}, fx.host)
	if err == nil || !strings.Contains(err.Error(), "not in the platform catalog") {
		t.Fatalf("invalid pack: %v", err)
	}
}

func TestModuleIsInstalled_missingTable(t *testing.T) {
	runtimeScope := newLifecycleCommitTestScope(t)
	ok, err := moduleIsInstalled(runtimeScope, "auth")
	if err != nil {
		t.Fatalf("missing table: %v", err)
	}
	if ok {
		t.Fatal("expected auth not installed")
	}
}

func TestCommitInstall_expandPlatformAclError(t *testing.T) {
	runtimeScope := newLifecycleCommitTestScope(t)
	prev := expandPlatformAclFn
	expandPlatformAclFn = func(scope.Scope, jsexecutor.ScriptExecutor, *meta.Module) error {
		return errString("expand boom")
	}
	t.Cleanup(func() { expandPlatformAclFn = prev })
	mod, _ := lifecycleCommitModule(t, "demo_expand_err")
	installer := &moduleInstaller{
		module:        mod,
		runtimeScope:  runtimeScope,
		moduleManager: &ModuleManager{runtimeScope: runtimeScope, compilerExecutor: &moduleManagerNoopScriptExecutor{}},
		ctx:           newOpContext(),
	}
	_, err := installer.commitInstall(nil, false)
	if err == nil || !strings.Contains(err.Error(), "error expanding platform ACL") {
		t.Fatalf("commitInstall expand error = %v", err)
	}
}

func TestCommitUpgrade_expandPlatformAclError(t *testing.T) {
	runtimeScope := newLifecycleCommitTestScope(t)
	prev := expandPlatformAclFn
	expandPlatformAclFn = func(scope.Scope, jsexecutor.ScriptExecutor, *meta.Module) error {
		return errString("expand boom")
	}
	t.Cleanup(func() { expandPlatformAclFn = prev })
	mod, modulePath := lifecycleCommitModule(t, "demo_upgrade_expand_err")
	mod.Status = meta.Installed
	if err := runtimeScope.Session().Create(mod).Error; err != nil {
		t.Fatalf("create module: %v", err)
	}
	target := &meta.Module{
		Name: mod.Name, Version: "2.0.0", Status: meta.Installed,
		Path: modulePath, ApplicationStr: mod.ApplicationStr,
	}
	target.Id = mod.Id
	upgrader := &moduleUpgrader{
		runtimeScope:  runtimeScope,
		module:        mod,
		moduleManager: &ModuleManager{runtimeScope: runtimeScope, compilerExecutor: &moduleManagerNoopScriptExecutor{}},
		ctx:           newOpContext(),
	}
	installer := &moduleInstaller{
		module:        target,
		runtimeScope:  runtimeScope,
		moduleManager: upgrader.moduleManager,
		ctx:           upgrader.ctx,
	}
	_, err := upgrader.commitUpgrade(installer, "1.0.0", nil, false)
	if err == nil || !strings.Contains(err.Error(), "error expanding platform ACL") {
		t.Fatalf("commitUpgrade expand error = %v", err)
	}
}

type errString string

func (e errString) Error() string { return string(e) }
