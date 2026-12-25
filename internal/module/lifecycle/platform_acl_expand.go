// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lifecycle

import (
	"context"
	"errors"
	"strings"

	importcaller "github.com/choysum-dev/choysum/internal/import/caller"
	"github.com/choysum-dev/choysum/internal/import/writer/ormupsert"
	"github.com/choysum-dev/choysum/internal/module/evolution/scripts"
	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	"github.com/choysum-dev/choysum/pkg/jsexecutor"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	xfmt "golang.org/x/exp/errors/fmt"
	"gorm.io/gorm"
)

const (
	platformAclAuthModule      = "auth"
	platformAclRecordRuleModel = "auth.RoleRecordRule"
	platformAclFieldRuleModel  = "auth.RoleFieldRule"
	platformAclMethodModel     = "auth.RoleMethodAccess"
)

// expandPlatformAclFn is swapped in tests to skip or fail expansion.
var expandPlatformAclFn = expandPlatformAcl

// resolvePlatformAclHostsFn lists expansion hosts (overridable in tests).
var resolvePlatformAclHostsFn = resolvePlatformAclHosts

// platformAclORMCaller builds the install_mode ORM caller used to write grants.
var platformAclORMCaller = InstallModeORMCaller

type platformAclHost struct {
	moduleName  string
	application string
}

// expandPlatformAcl writes host-owned platform ACL rows after initdata.
// Auth install/upgrade backfills every installed host plus auth itself.
// Later modules expand only themselves. Skips until auth is installed.
func expandPlatformAcl(
	runtimeScope scope.Scope,
	jsExec jsexecutor.ScriptExecutor,
	mod *meta.Module,
) error {
	if runtimeScope == nil || mod == nil {
		return nil
	}
	moduleName := strings.TrimSpace(mod.Name)
	if moduleName == "" {
		return nil
	}
	session := runtimeScope.Session()
	if session == nil || session.DB == nil {
		return nil
	}

	allHosts := moduleName == platformAclAuthModule
	if !allHosts {
		installed, err := moduleIsInstalled(runtimeScope, platformAclAuthModule)
		if err != nil {
			return err
		}
		if !installed {
			return nil
		}
	}

	packPath, err := platformAclPackModulePath(runtimeScope, mod)
	if err != nil {
		return err
	}
	pack, err := loadPlatformAclPack(packPath)
	if err != nil {
		return xfmt.Errorf("platform ACL pack for module %s: %w", moduleName, err)
	}
	if jsExec == nil {
		return xfmt.Errorf("platform ACL expansion requires a JS executor")
	}

	hosts, err := resolvePlatformAclHostsFn(runtimeScope, mod, allHosts)
	if err != nil {
		return err
	}
	if len(hosts) == 0 {
		return nil
	}

	ctx := runtimeScope.Context()
	if ctx == nil {
		ctx = context.Background()
	}
	ctx = scripts.BuildExecContext(ctx, runtimeScope)
	caller := platformAclORMCaller(jsExec)
	if caller == nil {
		return xfmt.Errorf("platform ACL expansion requires an ORM caller")
	}
	roleIDs, err := resolvePlatformAclRoleIDs(session, pack)
	if err != nil {
		return err
	}
	authModels, err := lookupPlatformAclAuthModelIDs(session)
	if err != nil {
		return err
	}
	for _, host := range hosts {
		if err := expandPlatformAclHost(ctx, session, caller, pack, host, roleIDs, authModels); err != nil {
			return xfmt.Errorf("platform ACL expansion for module %s: %w", host.moduleName, err)
		}
	}
	return nil
}

func platformAclGrantRoleID(pack *platformAclPack, roleKey string, roleIDs map[string]string) (string, error) {
	role, ok := pack.roleByKey(roleKey)
	if !ok {
		return "", xfmt.Errorf("platform ACL role key %q is missing", roleKey)
	}
	roleID := strings.TrimSpace(roleIDs[role.XmlID])
	if roleID == "" {
		return "", xfmt.Errorf("platform ACL role %s is missing", role.XmlID)
	}
	return roleID, nil
}

func platformAclPackModulePath(runtimeScope scope.Scope, mod *meta.Module) (string, error) {
	if strings.TrimSpace(mod.Name) == platformAclAuthModule {
		path := strings.TrimSpace(mod.Path)
		if path == "" {
			return "", xfmt.Errorf("auth module path is empty")
		}
		return path, nil
	}
	var auth meta.Module
	err := runtimeScope.Session().Where("name = ? AND status = ?", platformAclAuthModule, meta.Installed).Take(&auth).Error
	if err != nil {
		return "", xfmt.Errorf("lookup installed auth module: %w", err)
	}
	path := strings.TrimSpace(auth.Path)
	if path == "" {
		return "", xfmt.Errorf("installed auth module path is empty")
	}
	return path, nil
}

func resolvePlatformAclHosts(runtimeScope scope.Scope, mod *meta.Module, allHosts bool) ([]platformAclHost, error) {
	current := platformAclHost{
		moduleName:  strings.TrimSpace(mod.Name),
		application: strings.TrimSpace(mod.ApplicationStr),
	}
	if current.application == "" {
		current.application = current.moduleName
	}
	if !allHosts {
		return []platformAclHost{current}, nil
	}
	var rows []meta.Module
	if err := runtimeScope.Session().Where("status = ?", meta.Installed).Find(&rows).Error; err != nil {
		return nil, xfmt.Errorf("list installed modules for platform ACL: %w", err)
	}
	seen := map[string]struct{}{}
	out := make([]platformAclHost, 0, len(rows)+1)
	appendHost := func(name, application string) {
		name = strings.TrimSpace(name)
		if name == "" {
			return
		}
		if _, ok := seen[name]; ok {
			return
		}
		application = strings.TrimSpace(application)
		if application == "" {
			application = name
		}
		seen[name] = struct{}{}
		out = append(out, platformAclHost{moduleName: name, application: application})
	}
	for _, row := range rows {
		appendHost(row.Name, row.ApplicationStr)
	}
	appendHost(current.moduleName, current.application)
	return out, nil
}

func resolvePlatformAclRoleIDs(session *scope.Session, pack *platformAclPack) (map[string]string, error) {
	out := map[string]string{}
	for _, role := range pack.Roles {
		id, err := lookupMetaModelDataResID(session, role.XmlID)
		if err != nil {
			return nil, err
		}
		if id == "" {
			return nil, xfmt.Errorf("platform ACL role %s is missing", role.XmlID)
		}
		out[role.XmlID] = id
	}
	return out, nil
}

func lookupPlatformAclAuthModelIDs(session *scope.Session) (map[string]string, error) {
	out := map[string]string{}
	for _, name := range []string{"RoleRecordRule", "RoleFieldRule", "RoleMethodAccess"} {
		id, err := lookupMetaModelID(session, platformAclAuthModule, name)
		if err != nil {
			return nil, err
		}
		if id == "" {
			return nil, xfmt.Errorf("platform ACL catalog model auth.%s is missing", name)
		}
		out[name] = id
	}
	return out, nil
}

func expandPlatformAclHost(
	ctx context.Context,
	session *scope.Session,
	caller importcaller.Caller,
	pack *platformAclPack,
	host platformAclHost,
	roleIDs map[string]string,
	authModels map[string]string,
) error {
	desired := map[string]struct{}{}
	for _, grant := range pack.Records {
		modelID, err := lookupMetaModelID(session, host.application, grant.Model)
		if err != nil {
			return err
		}
		if modelID == "" {
			continue
		}
		roleID, err := platformAclGrantRoleID(pack, grant.Role, roleIDs)
		if err != nil {
			return err
		}
		xmlName := platformAclRecordXmlName(grant.Role, grant.Model, grant.Op)
		desired[xmlName] = struct{}{}
		if err := upsertPlatformAclRecordGrant(ctx, session, caller, host, xmlName, roleID, modelID, grant, authModels["RoleRecordRule"]); err != nil {
			return err
		}
	}
	for _, grant := range pack.Fields {
		modelID, err := lookupMetaModelID(session, host.application, grant.Model)
		if err != nil {
			return err
		}
		if modelID == "" {
			continue
		}
		roleID, err := platformAclGrantRoleID(pack, grant.Role, roleIDs)
		if err != nil {
			return err
		}
		xmlName := platformAclFieldXmlName(grant.Role, grant.Model, grant.Op)
		desired[xmlName] = struct{}{}
		if err := upsertPlatformAclFieldGrant(ctx, session, caller, host, xmlName, roleID, modelID, grant, authModels["RoleFieldRule"]); err != nil {
			return err
		}
	}
	for _, grant := range pack.Methods {
		modelID, err := lookupMetaModelID(session, host.application, grant.Model)
		if err != nil {
			return err
		}
		if modelID == "" {
			continue
		}
		roleID, err := platformAclGrantRoleID(pack, grant.Role, roleIDs)
		if err != nil {
			return err
		}
		for _, method := range grant.Methods {
			serviceID, err := lookupMetaServiceID(session, modelID, method)
			if err != nil {
				return err
			}
			if serviceID == "" {
				return xfmt.Errorf("platform ACL service %s.%s/%s is missing", host.application, grant.Model, method)
			}
			xmlName := platformAclMethodXmlName(grant.Role, grant.Model, method)
			desired[xmlName] = struct{}{}
			if err := upsertPlatformAclMethodGrant(ctx, session, caller, host, xmlName, roleID, serviceID, grant.Allow, authModels["RoleMethodAccess"]); err != nil {
				return err
			}
		}
	}
	return sweepStalePlatformAclGrants(ctx, session, caller, pack, host.moduleName, desired)
}

func upsertPlatformAclRecordGrant(
	ctx context.Context,
	session *scope.Session,
	caller importcaller.Caller,
	host platformAclHost,
	xmlName, roleID, modelID string,
	grant platformAclRecordGrant,
	authModelID string,
) error {
	values := map[string]any{
		"RoleId":            roleID,
		"Kind":              "grant",
		"MetaApplicationId": nil,
		"MetaModelId":       modelID,
		"Condition":         map[string]any{"And": []any{}},
		"PermRead":          grant.Allow && grant.Op == "read",
		"PermWrite":         grant.Allow && grant.Op == "write",
		"PermCreate":        grant.Allow && grant.Op == "create",
		"PermDelete":        grant.Allow && grant.Op == "delete",
	}
	return upsertPlatformAclGrant(ctx, session, caller, host.moduleName, xmlName, "RoleRecordRule", platformAclRecordRuleModel, authModelID, values)
}

func upsertPlatformAclFieldGrant(
	ctx context.Context,
	session *scope.Session,
	caller importcaller.Caller,
	host platformAclHost,
	xmlName, roleID, modelID string,
	grant platformAclFieldGrant,
	authModelID string,
) error {
	values := map[string]any{
		"RoleId":            roleID,
		"MetaApplicationId": nil,
		"MetaModelId":       modelID,
		"MetaFieldId":       nil,
		"Op":                grant.Op,
		"Allow":             grant.Allow,
	}
	return upsertPlatformAclGrant(ctx, session, caller, host.moduleName, xmlName, "RoleFieldRule", platformAclFieldRuleModel, authModelID, values)
}

func upsertPlatformAclMethodGrant(
	ctx context.Context,
	session *scope.Session,
	caller importcaller.Caller,
	host platformAclHost,
	xmlName, roleID, serviceID string,
	allow bool,
	authModelID string,
) error {
	values := map[string]any{
		"RoleId":            roleID,
		"MetaApplicationId": nil,
		"MetaModelId":       nil,
		"MetaServiceId":     serviceID,
		"Allow":             allow,
	}
	return upsertPlatformAclGrant(ctx, session, caller, host.moduleName, xmlName, "RoleMethodAccess", platformAclMethodModel, authModelID, values)
}

func upsertPlatformAclGrant(
	ctx context.Context,
	session *scope.Session,
	caller importcaller.Caller,
	hostModule, xmlName, modelName, ormModel, authModelID string,
	values map[string]any,
) error {
	existingID, err := lookupMetaModelDataResID(session, hostModule+"."+xmlName)
	if err != nil {
		return err
	}
	if existingID != "" {
		live, err := ormupsert.ExistsByID(ctx, caller, ormModel, existingID)
		if err != nil {
			return err
		}
		if live {
			if err := ormupsert.UpdateById(ctx, caller, ormModel, existingID, values); err != nil {
				return err
			}
			return ensurePlatformAclMapping(session, hostModule, xmlName, modelName, authModelID, existingID)
		}
	}
	// Sibling hosts that share an application resolve the same platform model.
	// RoleFieldRule uniqueness is role + scope + op, so the second host reuses
	// the live row and records its own xml mapping.
	sharedID, err := lookupLivePlatformAclGrant(ctx, caller, ormModel, values)
	if err != nil {
		return err
	}
	if sharedID != "" {
		if err := ormupsert.UpdateById(ctx, caller, ormModel, sharedID, values); err != nil {
			return err
		}
		return ensurePlatformAclMapping(session, hostModule, xmlName, modelName, authModelID, sharedID)
	}
	resID, err := ormupsert.Create(ctx, caller, ormModel, values)
	if err != nil {
		return err
	}
	return ensurePlatformAclMapping(session, hostModule, xmlName, modelName, authModelID, resID)
}

func lookupLivePlatformAclGrant(ctx context.Context, caller importcaller.Caller, ormModel string, values map[string]any) (string, error) {
	domain := platformAclGrantSearchDomain(ormModel, values)
	if domain == nil {
		return "", nil
	}
	return ormupsert.SearchID(ctx, caller, ormModel, domain)
}

func platformAclGrantSearchDomain(ormModel string, values map[string]any) map[string]any {
	switch ormModel {
	case platformAclFieldRuleModel:
		return map[string]any{"And": []any{
			[]any{"RoleId", "=", values["RoleId"]},
			[]any{"Op", "=", values["Op"]},
			platformAclRefClause("MetaApplicationId", values["MetaApplicationId"]),
			platformAclRefClause("MetaModelId", values["MetaModelId"]),
			platformAclRefClause("MetaFieldId", values["MetaFieldId"]),
		}}
	case platformAclRecordRuleModel:
		and := []any{
			platformAclRefClause("RoleId", values["RoleId"]),
			[]any{"Kind", "=", values["Kind"]},
			platformAclRefClause("MetaApplicationId", values["MetaApplicationId"]),
			platformAclRefClause("MetaModelId", values["MetaModelId"]),
			[]any{"PermRead", "=", values["PermRead"]},
			[]any{"PermWrite", "=", values["PermWrite"]},
			[]any{"PermCreate", "=", values["PermCreate"]},
			[]any{"PermDelete", "=", values["PermDelete"]},
			[]any{"Condition", "=", values["Condition"]},
		}
		return map[string]any{"And": and}
	case platformAclMethodModel:
		return map[string]any{"And": []any{
			[]any{"RoleId", "=", values["RoleId"]},
			platformAclRefClause("MetaServiceId", values["MetaServiceId"]),
			[]any{"Allow", "=", values["Allow"]},
		}}
	default:
		return nil
	}
}

func platformAclRefClause(field string, value any) []any {
	if s, ok := value.(string); ok && strings.TrimSpace(s) != "" {
		return []any{field, "=", strings.TrimSpace(s)}
	}
	return []any{field, "is", nil}
}

func sweepStalePlatformAclGrants(
	ctx context.Context,
	session *scope.Session,
	caller importcaller.Caller,
	pack *platformAclPack,
	hostModule string,
	desired map[string]struct{},
) error {
	var rows []modmeta.ModelData
	if err := session.Where("module = ?", hostModule).Find(&rows).Error; err != nil {
		return xfmt.Errorf("list platform ACL mappings for %s: %w", hostModule, err)
	}
	for _, row := range rows {
		name := strings.TrimSpace(row.Name)
		if !pack.isPlatformAclXmlName(name) {
			continue
		}
		if _, ok := desired[name]; ok {
			continue
		}
		resID := strings.TrimSpace(row.ResID)
		keepShared, err := platformAclGrantShared(session, resID, strings.TrimSpace(row.ModelName), hostModule, name)
		if err != nil {
			return err
		}
		if !keepShared {
			switch strings.TrimSpace(row.ModelName) {
			case "RoleRecordRule":
				if resID != "" {
					if err := deletePlatformAclRow(ctx, caller, platformAclRecordRuleModel, resID); err != nil {
						return err
					}
				}
			case "RoleFieldRule":
				if resID != "" {
					if err := deletePlatformAclRow(ctx, caller, platformAclFieldRuleModel, resID); err != nil {
						return err
					}
				}
			case "RoleMethodAccess":
				if resID != "" {
					if err := deletePlatformAclRow(ctx, caller, platformAclMethodModel, resID); err != nil {
						return err
					}
				}
			}
		}
		if id := strings.TrimSpace(row.Id.String); id != "" {
			if err := session.Where("id = ?", id).Delete(&modmeta.ModelData{}).Error; err != nil {
				return xfmt.Errorf("delete platform ACL mapping %s.%s: %w", hostModule, name, err)
			}
		}
	}
	return nil
}

func platformAclGrantShared(session *scope.Session, resID, modelName, hostModule, name string) (bool, error) {
	if resID == "" || modelName == "" {
		return false, nil
	}
	var n int64
	err := session.Model(&modmeta.ModelData{}).
		Where("res_id = ? AND model_name = ? AND NOT (module = ? AND name = ?)", resID, modelName, hostModule, name).
		Count(&n).Error
	if err != nil {
		return false, xfmt.Errorf("count shared platform ACL mappings for %s: %w", resID, err)
	}
	return n > 0, nil
}

func deletePlatformAclRow(ctx context.Context, caller importcaller.Caller, model, id string) error {
	_, err := caller.Call(ctx, importcaller.CallRequest{
		Model:  model,
		Method: "DeleteById",
		Args:   []any{id},
	})
	return err
}

func ensurePlatformAclMapping(session *scope.Session, hostModule, name, modelName, modelID, resID string) error {
	var existing modmeta.ModelData
	err := session.Where("module = ? AND name = ?", hostModule, name).Take(&existing).Error
	values := map[string]any{
		"application": platformAclAuthModule,
		"model_id":    modelID,
		"model_name":  modelName,
		"res_id":      resID,
		"no_update":   false,
	}
	if err == nil {
		return session.Model(&existing).Updates(values).Error
	}
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		return xfmt.Errorf("lookup platform ACL mapping %s.%s: %w", hostModule, name, err)
	}
	mapping := &modmeta.ModelData{
		Application: platformAclAuthModule,
		Module:      hostModule,
		Name:        name,
		ModelId:     modelID,
		ModelName:   modelName,
		ResID:       resID,
		NoUpdate:    false,
	}
	if createErr := session.Create(mapping).Error; createErr != nil {
		var raced modmeta.ModelData
		if takeErr := session.Where("module = ? AND name = ?", hostModule, name).Take(&raced).Error; takeErr != nil {
			return xfmt.Errorf("create platform ACL mapping %s.%s: %w", hostModule, name, createErr)
		}
		return session.Model(&raced).Updates(values).Error
	}
	return nil
}

func lookupMetaModelID(session *scope.Session, application, modelName string) (string, error) {
	var row meta.Model
	err := session.Where("application = ? AND name = ?", application, modelName).Take(&row).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return "", nil
		}
		return "", xfmt.Errorf("lookup meta model %s.%s: %w", application, modelName, err)
	}
	return strings.TrimSpace(row.Id.String), nil
}

func lookupMetaServiceID(session *scope.Session, modelID, methodName string) (string, error) {
	var row meta.Service
	err := session.Where("model_id = ? AND name = ?", modelID, methodName).Take(&row).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return "", nil
		}
		return "", xfmt.Errorf("lookup meta service %s/%s: %w", modelID, methodName, err)
	}
	return strings.TrimSpace(row.Id.String), nil
}

func lookupMetaModelDataResID(session *scope.Session, xmlID string) (string, error) {
	xmlID = strings.TrimSpace(xmlID)
	dot := strings.Index(xmlID, ".")
	if dot <= 0 || dot == len(xmlID)-1 {
		return "", xfmt.Errorf("platform ACL xml_id %s is invalid", xmlID)
	}
	var row modmeta.ModelData
	err := session.Where("module = ? AND name = ?", xmlID[:dot], xmlID[dot+1:]).Take(&row).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return "", nil
		}
		return "", xfmt.Errorf("lookup xml_id %s: %w", xmlID, err)
	}
	return strings.TrimSpace(row.ResID), nil
}

func moduleIsInstalled(runtimeScope scope.Scope, name string) (bool, error) {
	if runtimeScope == nil {
		return false, nil
	}
	session := runtimeScope.Session()
	if session == nil || session.DB == nil {
		return false, nil
	}
	var row meta.Module
	err := session.Where("name = ? AND status = ?", name, meta.Installed).Take(&row).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return false, nil
		}
		msg := strings.ToLower(err.Error())
		if strings.Contains(msg, "no such table") || strings.Contains(msg, "does not exist") {
			return false, nil
		}
		return false, xfmt.Errorf("lookup installed module %s: %w", name, err)
	}
	return true, nil
}
