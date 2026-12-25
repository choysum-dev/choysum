// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package authoptions

// EntryMethodConfig defines auth gates that can be bypassed for a gRPC entrypoint.
type EntryMethodConfig struct {
	SkipAuthentication bool                   `mapstructure:"skipAuthentication"`
	SkipMethodAccess   bool                   `mapstructure:"skipMethodAccess"`
	SkipCompanyFilter  bool                   `mapstructure:"skipCompanyFilter"`
	SkipFieldRule      bool                   `mapstructure:"skipFieldRule"`
	SkipRecordRule     bool                   `mapstructure:"skipRecordRule"`
	RecordRuleAllow    []EntryRecordRuleAllow `mapstructure:"recordRuleAllow"`
}

// EntryRecordRuleAllow grants record-rule operations for a model on an entrypoint.
type EntryRecordRuleAllow struct {
	Model string   `mapstructure:"model"`
	Ops   []string `mapstructure:"ops"`
}

func defaultGrpcEntryPolicy() map[string]*EntryMethodConfig {
	return map[string]*EntryMethodConfig{
		"auth.User/Register": {
			SkipAuthentication: true,
			SkipMethodAccess:   true,
			SkipCompanyFilter:  true,
			RecordRuleAllow: []EntryRecordRuleAllow{{
				Model: "auth.User",
				Ops:   []string{"read", "create", "write"},
			},
				{Model: "base.Company", Ops: []string{"read"}},
				{Model: "auth.Role", Ops: []string{"read", "create"}},
				{Model: "auth.UserRole", Ops: []string{"read", "create"}},
				{Model: "auth.RoleMethodAccess", Ops: []string{"read", "create", "write"}},
				{Model: "meta.MetaModel", Ops: []string{"read"}},
				{Model: "meta.MetaService", Ops: []string{"read"}},
			},
			SkipFieldRule: true,
		},
		// First-run setup: update seed admin + write auth.AppSetting setup.completed_at,
		// after base.Company/ApplyInitialSetup writes the main company and activates its currency.
		"auth.User/CompleteInitialSetup": {
			SkipAuthentication: true,
			SkipMethodAccess:   true,
			SkipCompanyFilter:  true,
			RecordRuleAllow: []EntryRecordRuleAllow{
				{Model: "auth.User", Ops: []string{"read", "write"}},
				{Model: "auth.AppSetting", Ops: []string{"read", "write", "create"}},
				{Model: "meta.MetaModelData", Ops: []string{"read"}},
				// Drop any pre-setup seed-admin sessions after credential rotation.
				{Model: "auth.Session", Ops: []string{"read", "write"}},
				{Model: "base.Company", Ops: []string{"read", "write"}},
				{Model: "base.Currency", Ops: []string{"read", "write"}},
				{Model: "base.Country", Ops: []string{"read"}},
				{Model: "base.Language", Ops: []string{"read"}},
			},
			SkipFieldRule: true,
		},
		// Anonymous setup-form choices; setupgate only admits it while setup is pending.
		"base.Company/GetInitialSetupOptions": {
			SkipAuthentication: true,
			SkipMethodAccess:   true,
			SkipCompanyFilter:  true,
			RecordRuleAllow: []EntryRecordRuleAllow{
				{Model: "base.Company", Ops: []string{"read"}},
				{Model: "base.Country", Ops: []string{"read"}},
				{Model: "base.Currency", Ops: []string{"read"}},
				{Model: "base.Language", Ops: []string{"read"}},
				{Model: "meta.MetaModelData", Ops: []string{"read"}},
			},
			SkipFieldRule: true,
		},
		// Anonymous SetupPending/Ready probe for /web/setup routing.
		"auth.User/GetInitialSetupState": {
			SkipAuthentication: true,
			SkipMethodAccess:   true,
			SkipCompanyFilter:  true,
			SkipRecordRule:     true,
			SkipFieldRule:      true,
		},
		// Anonymous public auth policy for login/register/setup and password forms.
		"auth.User/GetPublicAuthPolicy": {
			SkipAuthentication: true,
			SkipMethodAccess:   true,
			SkipCompanyFilter:  true,
			SkipRecordRule:     true,
			SkipFieldRule:      true,
		},
		"auth.User/Login": {
			SkipAuthentication: true,
			SkipCompanyFilter:  true,
			SkipMethodAccess:   true,
			RecordRuleAllow: []EntryRecordRuleAllow{
				{Model: "auth.User", Ops: []string{"read", "write"}},
				// Login creates the token pair, then stamps sessionId onto those rows.
				{Model: "auth.Token", Ops: []string{"create", "read", "write"}},
				{Model: "auth.Session", Ops: []string{"create", "read"}},
				{Model: "base.Company", Ops: []string{"read"}},
				// extractUserMetadata resolves User.LanguageId → terminology Code.
				{Model: "base.Language", Ops: []string{"read"}},
				{Model: "document.AttachmentBinding", Ops: []string{"read"}},
			},
			SkipFieldRule: true,
		},
		"auth.User/RefreshTokens": {
			SkipAuthentication: true,
			SkipCompanyFilter:  true,
			SkipMethodAccess:   true,
			RecordRuleAllow: []EntryRecordRuleAllow{
				{Model: "auth.User", Ops: []string{"read"}},
				// Refresh creates replacement tokens, then restamps sessionId and session expiry.
				{Model: "auth.Token", Ops: []string{"create", "read", "write"}},
				{Model: "auth.Session", Ops: []string{"read", "write"}},
				{Model: "base.Company", Ops: []string{"read"}},
				// Same LanguageId → Code enrichment as Login.
				{Model: "base.Language", Ops: []string{"read"}},
				{Model: "document.AttachmentBinding", Ops: []string{"read"}},
			},
			SkipFieldRule: true,
		},
		// Session teardown stays authenticated; any signed-in user may revoke
		// their own tokens without a RoleMethodAccess grant or company scope.
		"auth.User/Logout": {
			SkipMethodAccess:  true,
			SkipCompanyFilter: true,
		},
		"auth.User/CheckMethodAccess": {
			SkipMethodAccess:  true,
			SkipCompanyFilter: true,
			RecordRuleAllow: []EntryRecordRuleAllow{
				{Model: "meta.MetaModel", Ops: []string{"read"}},
				{Model: "meta.MetaService", Ops: []string{"read"}},
				{Model: "auth.User", Ops: []string{"read"}},
				{Model: "auth.UserRole", Ops: []string{"read"}},
				{Model: "auth.Role", Ops: []string{"read"}},
				{Model: "auth.RoleInheritance", Ops: []string{"read"}},
				{Model: "auth.RoleMethodAccess", Ops: []string{"read"}},
			},
			SkipFieldRule: true,
		},
		"auth.User/GetRecordRuleCondition": {
			SkipMethodAccess:  true,
			SkipCompanyFilter: true,
			RecordRuleAllow: []EntryRecordRuleAllow{
				{Model: "meta.MetaModel", Ops: []string{"read"}},
				{Model: "auth.UserRole", Ops: []string{"read"}},
				{Model: "auth.Role", Ops: []string{"read"}},
				{Model: "auth.RoleInheritance", Ops: []string{"read"}},
				{Model: "auth.RoleRecordRule", Ops: []string{"read"}},
			},
			SkipFieldRule: true,
		},
		"base.Language/GetActiveLanguages": {
			SkipAuthentication: true,
			SkipMethodAccess:   true,
			SkipCompanyFilter:  true,
			RecordRuleAllow: []EntryRecordRuleAllow{
				{Model: "base.Language", Ops: []string{"read"}},
			},
			SkipFieldRule: true,
		},
	}
}
