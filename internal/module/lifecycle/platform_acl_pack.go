// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lifecycle

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"unicode"

	injectappmodel "github.com/choysum-dev/choysum/internal/module/artifact/build/injectappmodel"
	xfmt "golang.org/x/exp/errors/fmt"
)

const platformAclPackRelPath = "data/platform_acl.json"

type platformAclPack struct {
	Roles   []platformAclRole        `json:"roles"`
	Records []platformAclRecordGrant `json:"records"`
	Fields  []platformAclFieldGrant  `json:"fields"`
	Methods []platformAclMethodGrant `json:"methods"`
}

type platformAclRole struct {
	XmlID string `json:"xmlId"`
	Key   string `json:"key"`
}

type platformAclRecordGrant struct {
	Role  string `json:"role"`
	Model string `json:"model"`
	Op    string `json:"op"`
	Allow bool   `json:"allow"`
}

type platformAclFieldGrant struct {
	Role  string `json:"role"`
	Model string `json:"model"`
	Op    string `json:"op"`
	Allow bool   `json:"allow"`
}

type platformAclMethodGrant struct {
	Role    string   `json:"role"`
	Model   string   `json:"model"`
	Methods []string `json:"methods"`
	Allow   bool     `json:"allow"`
}

func loadPlatformAclPack(modulePath string) (*platformAclPack, error) {
	modulePath = strings.TrimSpace(modulePath)
	if modulePath == "" {
		return nil, xfmt.Errorf("platform ACL pack path is empty")
	}
	raw, err := os.ReadFile(filepath.Join(modulePath, platformAclPackRelPath))
	if err != nil {
		return nil, xfmt.Errorf("read platform ACL pack: %w", err)
	}
	var pack platformAclPack
	if err := json.Unmarshal(raw, &pack); err != nil {
		return nil, xfmt.Errorf("parse platform ACL pack: %w", err)
	}
	if err := validatePlatformAclPack(&pack); err != nil {
		return nil, err
	}
	return &pack, nil
}

func validatePlatformAclPack(pack *platformAclPack) error {
	if pack == nil {
		return xfmt.Errorf("platform ACL pack is nil")
	}
	catalog := platformAclCatalogModels()
	roles := map[string]platformAclRole{}
	for i, role := range pack.Roles {
		role.XmlID = strings.TrimSpace(role.XmlID)
		role.Key = strings.TrimSpace(role.Key)
		pack.Roles[i] = role
		if role.XmlID == "" || role.Key == "" {
			return xfmt.Errorf("platform ACL role[%d] requires xmlId and key", i)
		}
		if _, exists := roles[role.Key]; exists {
			return xfmt.Errorf("platform ACL role key %s is duplicated", role.Key)
		}
		roles[role.Key] = role
	}
	if len(roles) == 0 {
		return xfmt.Errorf("platform ACL pack has no roles")
	}
	for i, grant := range pack.Records {
		grant.Role = strings.TrimSpace(grant.Role)
		grant.Model = strings.TrimSpace(grant.Model)
		grant.Op = strings.TrimSpace(grant.Op)
		pack.Records[i] = grant
		if _, ok := roles[grant.Role]; !ok {
			return xfmt.Errorf("platform ACL record grant role %s is missing", grant.Role)
		}
		if _, ok := catalog[grant.Model]; !ok {
			return xfmt.Errorf("platform ACL policy model %s is not in the platform catalog", grant.Model)
		}
		if grant.Op != "read" && grant.Op != "write" && grant.Op != "create" && grant.Op != "delete" {
			return xfmt.Errorf("platform ACL record grant op %s is invalid", grant.Op)
		}
	}
	for i, grant := range pack.Fields {
		grant.Role = strings.TrimSpace(grant.Role)
		grant.Model = strings.TrimSpace(grant.Model)
		grant.Op = strings.TrimSpace(grant.Op)
		pack.Fields[i] = grant
		if _, ok := roles[grant.Role]; !ok {
			return xfmt.Errorf("platform ACL field grant role %s is missing", grant.Role)
		}
		if _, ok := catalog[grant.Model]; !ok {
			return xfmt.Errorf("platform ACL policy model %s is not in the platform catalog", grant.Model)
		}
		if grant.Op != "read" && grant.Op != "write" {
			return xfmt.Errorf("platform ACL field grant op %s is invalid", grant.Op)
		}
	}
	for i, grant := range pack.Methods {
		grant.Role = strings.TrimSpace(grant.Role)
		grant.Model = strings.TrimSpace(grant.Model)
		pack.Methods[i] = grant
		if _, ok := roles[grant.Role]; !ok {
			return xfmt.Errorf("platform ACL method grant role %s is missing", grant.Role)
		}
		if _, ok := catalog[grant.Model]; !ok {
			return xfmt.Errorf("platform ACL policy model %s is not in the platform catalog", grant.Model)
		}
		if len(grant.Methods) == 0 {
			return xfmt.Errorf("platform ACL method grant %s.%s has no methods", grant.Role, grant.Model)
		}
		for j, method := range grant.Methods {
			method = strings.TrimSpace(method)
			pack.Methods[i].Methods[j] = method
			if method == "" {
				return xfmt.Errorf("platform ACL method grant %s.%s has an empty method", grant.Role, grant.Model)
			}
		}
	}
	return nil
}

func platformAclCatalogModels() map[string]struct{} {
	out := map[string]struct{}{}
	for _, spec := range injectappmodel.DefaultSpecs() {
		name := strings.TrimSpace(spec.ModelName)
		if name != "" {
			out[name] = struct{}{}
		}
	}
	return out
}

func (p *platformAclPack) roleByKey(key string) (platformAclRole, bool) {
	if p == nil {
		return platformAclRole{}, false
	}
	for _, role := range p.Roles {
		if role.Key == key {
			return role, true
		}
	}
	return platformAclRole{}, false
}

func platformAclXmlToken(value string) string {
	value = strings.TrimSpace(value)
	if value == "" {
		return ""
	}
	var b strings.Builder
	runes := []rune(value)
	for i, r := range runes {
		if i > 0 && unicode.IsUpper(r) {
			prev := runes[i-1]
			if unicode.IsLower(prev) || unicode.IsDigit(prev) {
				b.WriteByte('_')
			}
		}
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			b.WriteRune(unicode.ToLower(r))
			continue
		}
		b.WriteByte('_')
	}
	token := b.String()
	for strings.Contains(token, "__") {
		token = strings.ReplaceAll(token, "__", "_")
	}
	return strings.Trim(token, "_")
}

func platformAclRecordXmlName(roleKey, modelName, op string) string {
	return "rrr_" + roleKey + "_" + platformAclXmlToken(modelName) + "_" + platformAclXmlToken(op)
}

func platformAclFieldXmlName(roleKey, modelName, op string) string {
	return "rfr_" + roleKey + "_" + platformAclXmlToken(modelName) + "_" + platformAclXmlToken(op)
}

func platformAclMethodXmlName(roleKey, modelName, method string) string {
	return "rma_" + roleKey + "_" + platformAclXmlToken(modelName) + "_" + platformAclXmlToken(method)
}

func (p *platformAclPack) isPlatformAclXmlName(name string) bool {
	if p == nil {
		return false
	}
	raw := strings.TrimSpace(name)
	rest := ""
	switch {
	case strings.HasPrefix(raw, "rrr_"):
		rest = strings.TrimPrefix(raw, "rrr_")
	case strings.HasPrefix(raw, "rfr_"):
		rest = strings.TrimPrefix(raw, "rfr_")
	case strings.HasPrefix(raw, "rma_"):
		rest = strings.TrimPrefix(raw, "rma_")
	default:
		return false
	}
	roleKey := ""
	for _, role := range p.Roles {
		prefix := role.Key + "_"
		if strings.HasPrefix(rest, prefix) && len(role.Key) > len(roleKey) {
			roleKey = role.Key
		}
	}
	if roleKey == "" {
		return false
	}
	rest = strings.TrimPrefix(rest, roleKey+"_")
	for model := range platformAclCatalogModels() {
		token := platformAclXmlToken(model)
		if rest == token || strings.HasPrefix(rest, token+"_") {
			return true
		}
	}
	return false
}
