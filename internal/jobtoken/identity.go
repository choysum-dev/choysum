// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package jobtoken

import (
	"database/sql"
	"errors"
	"strings"
	"time"

	"github.com/choysum-dev/choysum/pkg/scope"
	"gorm.io/gorm"
)

// ErrSchedulerUserNotFound is returned when the scheduler user row is absent.
var ErrSchedulerUserNotFound = errors.New("scheduler user not found")

const (
	authUserRoleTable = "auth_user_role"
	authRoleTable     = "auth_role"
	baseCompanyTable  = "base_company"
	baseLanguageTable = "base_language"
	platformAdminRole = "auth.admin"
)

// UserIdentitySnapshot is the login-equivalent identity stamped onto a job token.
type UserIdentitySnapshot struct {
	Language          string
	Timezone          string
	CompanyTimezone   string
	AllowedCompanyIDs []string
	ActiveCompanyID   string
	EnabledCompanyIDs []string
	UserVersion       int64
	PermStateVersion  int64
	Found             bool
}

type userIdentityRow struct {
	CompanyID         string     `gorm:"column:company_id"`
	ActiveCompanyID   string     `gorm:"column:active_company_id"`
	EnabledCompanyIDs []byte     `gorm:"column:enabled_company_ids"`
	LanguageID        string     `gorm:"column:language_id"`
	Timezone          string     `gorm:"column:timezone"`
	UpdatedAt         *time.Time `gorm:"column:updated_at"`
}

// LookupUserIdentitySnapshot loads the scheduler user's login-equivalent identity.
// Missing session or table yields Found=false. A missing user row also yields Found=false.
func LookupUserIdentitySnapshot(runtimeScope scope.Scope, userID string) UserIdentitySnapshot {
	userID = strings.TrimSpace(userID)
	if runtimeScope == nil || userID == "" {
		return UserIdentitySnapshot{}
	}
	session, ok := scope.SessionForScope(runtimeScope.Context(), runtimeScope)
	if !ok || session == nil || session.DB == nil {
		return UserIdentitySnapshot{}
	}
	if !session.Migrator().HasTable(authUserTable) {
		return UserIdentitySnapshot{}
	}

	snap, err := lookupUserIdentitySnapshot(session, userID)
	if err != nil {
		return UserIdentitySnapshot{}
	}
	return snap
}

func lookupUserIdentitySnapshot(session *scope.Session, userID string) (UserIdentitySnapshot, error) {
	row, found, err := loadUserIdentityRow(session, userID)
	if err != nil {
		return UserIdentitySnapshot{}, err
	}
	if !found {
		return UserIdentitySnapshot{}, nil
	}

	allowed, grantsAvailable, err := lookupAllowedCompanyIDs(session, userID)
	if err != nil {
		return UserIdentitySnapshot{}, err
	}
	if !grantsAvailable {
		allowed = storedCompanyFallback(row)
	}
	active, enabled := computeTokenCompanyScope(allowed, row.ActiveCompanyID, parseCompanyIDs(row.EnabledCompanyIDs), row.CompanyID)

	snap := UserIdentitySnapshot{
		AllowedCompanyIDs: allowed,
		ActiveCompanyID:   active,
		EnabledCompanyIDs: enabled,
		Found:             true,
	}
	if tz, ok := normalizeIANATimezone(row.Timezone); ok {
		snap.Timezone = tz
	}
	lang, err := lookupLanguageCode(session, row.LanguageID)
	if err != nil {
		return UserIdentitySnapshot{}, err
	}
	if lang != "" {
		snap.Language = lang
	}
	tz, err := lookupCompanyTimezone(session, active)
	if err != nil {
		return UserIdentitySnapshot{}, err
	}
	if tz != "" {
		snap.CompanyTimezone = tz
	}
	if row.UpdatedAt != nil && !row.UpdatedAt.IsZero() {
		snap.UserVersion = row.UpdatedAt.UnixMilli()
	}
	perm, err := lookupPermStateVersion(session, userID)
	if err != nil {
		return UserIdentitySnapshot{}, err
	}
	snap.PermStateVersion = perm
	return snap, nil
}

// AttachUserIdentityMetadata copies the scheduler identity snapshot onto job-token metadata.
// A missing user table is a no-op. A missing user returns ErrSchedulerUserNotFound.
// Other identity read failures are returned so callers can retry.
func AttachUserIdentityMetadata(runtimeScope scope.Scope, userID string, metadata map[string]interface{}) error {
	if metadata == nil {
		return nil
	}
	userID = strings.TrimSpace(userID)
	if runtimeScope == nil || userID == "" {
		return nil
	}
	session, ok := scope.SessionForScope(runtimeScope.Context(), runtimeScope)
	if !ok || session == nil || session.DB == nil || !session.Migrator().HasTable(authUserTable) {
		return nil
	}

	snap, err := lookupUserIdentitySnapshot(session, userID)
	if err != nil {
		return err
	}
	if !snap.Found {
		return ErrSchedulerUserNotFound
	}
	if snap.Language != "" {
		metadata["language"] = snap.Language
	}
	if snap.Timezone != "" {
		metadata["timezone"] = snap.Timezone
	}
	if snap.CompanyTimezone != "" {
		metadata["companyTimezone"] = snap.CompanyTimezone
	}
	if snap.ActiveCompanyID != "" {
		metadata["activeCompanyId"] = snap.ActiveCompanyID
	}
	if len(snap.EnabledCompanyIDs) > 0 {
		metadata["enabledCompanyIds"] = append([]string(nil), snap.EnabledCompanyIDs...)
	}
	if len(snap.AllowedCompanyIDs) > 0 {
		metadata["allowedCompanyIds"] = append([]string(nil), snap.AllowedCompanyIDs...)
	}
	if snap.UserVersion > 0 {
		metadata["userVersion"] = snap.UserVersion
	}
	if snap.PermStateVersion > 0 {
		metadata["permStateVersion"] = snap.PermStateVersion
	}
	return nil
}

func loadUserIdentityRow(session *scope.Session, userID string) (userIdentityRow, bool, error) {
	cols := []string{"company_id", "active_company_id", "enabled_company_ids"}
	if session.Migrator().HasColumn(authUserTable, "language_id") {
		cols = append(cols, "language_id")
	}
	if session.Migrator().HasColumn(authUserTable, "timezone") {
		cols = append(cols, "timezone")
	}
	if session.Migrator().HasColumn(authUserTable, "updated_at") {
		cols = append(cols, "updated_at")
	}
	var row userIdentityRow
	if err := session.Table(authUserTable).Select(cols).Where("id = ?", userID).Take(&row).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return userIdentityRow{}, false, nil
		}
		return userIdentityRow{}, false, err
	}
	return row, true, nil
}

func lookupAllowedCompanyIDs(session *scope.Session, userID string) ([]string, bool, error) {
	if session == nil || session.DB == nil {
		return nil, false, nil
	}
	if !session.Migrator().HasTable(authUserRoleTable) {
		return nil, false, nil
	}

	ids := make([]string, 0)
	seen := map[string]struct{}{}
	appendID := func(id string) {
		id = strings.TrimSpace(id)
		if id == "" {
			return
		}
		if _, ok := seen[id]; ok {
			return
		}
		seen[id] = struct{}{}
		ids = append(ids, id)
	}

	adminGrant, err := hasPlatformAdminGrant(session, userID)
	if err != nil {
		return nil, false, err
	}
	if adminGrant && session.Migrator().HasTable(baseCompanyTable) {
		q := session.Table(baseCompanyTable).Select("id")
		if session.Migrator().HasColumn(baseCompanyTable, "deleted_at") {
			q = q.Where("deleted_at IS NULL")
		}
		if session.Migrator().HasColumn(baseCompanyTable, "is_active") {
			q = q.Where("is_active = ?", true)
		}
		var companyIDs []string
		if err := q.Pluck("id", &companyIDs).Error; err != nil {
			return nil, false, err
		}
		for _, id := range companyIDs {
			appendID(id)
		}
	}

	q := session.Table(authUserRoleTable).
		Select("grant_company_id").
		Where("user_id = ?", userID).
		Where("grant_company_id IS NOT NULL").
		Where("grant_company_id <> ?", "")
	if session.Migrator().HasColumn(authUserRoleTable, "deleted_at") {
		q = q.Where("deleted_at IS NULL")
	}
	if session.Migrator().HasColumn(authUserRoleTable, "grant_all_companies") {
		q = q.Where("grant_all_companies = ?", false)
	}
	var grantIDs []string
	if err := q.Pluck("grant_company_id", &grantIDs).Error; err != nil {
		return nil, false, err
	}
	for _, id := range grantIDs {
		appendID(id)
	}
	return ids, true, nil
}

func hasPlatformAdminGrant(session *scope.Session, userID string) (bool, error) {
	if !session.Migrator().HasTable(authRoleTable) {
		return false, nil
	}
	q := session.Table(authUserRoleTable+" AS ur").
		Joins("INNER JOIN "+authRoleTable+" AS r ON r.id = ur.role_id").
		Where("ur.user_id = ?", userID).
		Where("ur.grant_all_companies = ?", true).
		Where("r.code = ?", platformAdminRole)
	if session.Migrator().HasColumn(authUserRoleTable, "deleted_at") {
		q = q.Where("ur.deleted_at IS NULL")
	}
	if session.Migrator().HasColumn(authRoleTable, "deleted_at") {
		q = q.Where("r.deleted_at IS NULL")
	}
	var count int64
	if err := q.Count(&count).Error; err != nil {
		return false, err
	}
	return count > 0, nil
}

func storedCompanyFallback(row userIdentityRow) []string {
	enabled := parseCompanyIDs(row.EnabledCompanyIDs)
	active := strings.TrimSpace(row.ActiveCompanyID)
	if active == "" {
		active = strings.TrimSpace(row.CompanyID)
	}
	if active != "" && !containsCompanyID(enabled, active) {
		enabled = append([]string{active}, enabled...)
	}
	return enabled
}

func computeTokenCompanyScope(allowed []string, storedActive string, storedEnabled []string, homeCompany string) (string, []string) {
	allowed = uniqueCompanyIDs(allowed)
	storedActive = strings.TrimSpace(storedActive)
	homeCompany = strings.TrimSpace(homeCompany)

	active := ""
	if storedActive != "" && containsCompanyID(allowed, storedActive) {
		active = storedActive
	} else if homeCompany != "" && containsCompanyID(allowed, homeCompany) {
		active = homeCompany
	} else if len(allowed) > 0 {
		active = allowed[0]
	}

	enabled := make([]string, 0, len(storedEnabled))
	for _, id := range storedEnabled {
		id = strings.TrimSpace(id)
		if id != "" && containsCompanyID(allowed, id) {
			enabled = append(enabled, id)
		}
	}
	enabled = uniqueCompanyIDs(enabled)
	if len(enabled) == 0 && active != "" {
		enabled = []string{active}
	}
	if active != "" && !containsCompanyID(enabled, active) {
		enabled = append([]string{active}, enabled...)
	}
	return active, enabled
}

func lookupLanguageCode(session *scope.Session, languageID string) (string, error) {
	languageID = strings.TrimSpace(languageID)
	if languageID == "" || session == nil || !session.Migrator().HasTable(baseLanguageTable) {
		return "", nil
	}
	q := session.Table(baseLanguageTable).Select("code", "is_active").Where("id = ?", languageID)
	var row struct {
		Code     string `gorm:"column:code"`
		IsActive *bool  `gorm:"column:is_active"`
	}
	if err := q.Take(&row).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return "", nil
		}
		return "", err
	}
	if row.IsActive != nil && !*row.IsActive {
		return "", nil
	}
	return strings.TrimSpace(row.Code), nil
}

func lookupCompanyTimezone(session *scope.Session, companyID string) (string, error) {
	companyID = strings.TrimSpace(companyID)
	if companyID == "" || session == nil || !session.Migrator().HasTable(baseCompanyTable) {
		return "", nil
	}
	if !session.Migrator().HasColumn(baseCompanyTable, "timezone") {
		return "", nil
	}
	var tz string
	q := session.Table(baseCompanyTable).Select("timezone").Where("id = ?", companyID)
	if session.Migrator().HasColumn(baseCompanyTable, "deleted_at") {
		q = q.Where("deleted_at IS NULL")
	}
	if err := q.Take(&tz).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return "", nil
		}
		return "", err
	}
	normalized, ok := normalizeIANATimezone(tz)
	if !ok {
		return "", nil
	}
	return normalized, nil
}

func lookupPermStateVersion(session *scope.Session, userID string) (int64, error) {
	if session == nil || !session.Migrator().HasTable(authUserRoleTable) {
		return 0, nil
	}
	if !session.Migrator().HasColumn(authUserRoleTable, "updated_at") {
		return 0, nil
	}
	var maxUpdated sql.NullString
	q := session.Table(authUserRoleTable).Select("MAX(updated_at)").Where("user_id = ?", userID)
	if session.Migrator().HasColumn(authUserRoleTable, "deleted_at") {
		q = q.Where("deleted_at IS NULL")
	}
	if err := q.Scan(&maxUpdated).Error; err != nil {
		return 0, err
	}
	if !maxUpdated.Valid {
		return 0, nil
	}
	return unixMilliFromTimestamp(maxUpdated.String), nil
}

func unixMilliFromTimestamp(value string) int64 {
	value = strings.TrimSpace(value)
	if value == "" {
		return 0
	}
	for _, layout := range []string{time.RFC3339Nano, time.RFC3339, "2006-01-02 15:04:05.999999999-07:00", "2006-01-02 15:04:05"} {
		if parsed, err := time.Parse(layout, value); err == nil {
			return parsed.UnixMilli()
		}
	}
	return 0
}

func uniqueCompanyIDs(ids []string) []string {
	out := make([]string, 0, len(ids))
	seen := map[string]struct{}{}
	for _, id := range ids {
		id = strings.TrimSpace(id)
		if id == "" {
			continue
		}
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		out = append(out, id)
	}
	return out
}

func normalizeIANATimezone(value string) (string, bool) {
	normalized := strings.TrimSpace(value)
	if normalized == "" || len(normalized) > 64 {
		return "", false
	}
	if strings.EqualFold(normalized, "Local") {
		return "", false
	}
	if _, err := time.LoadLocation(normalized); err != nil {
		return "", false
	}
	return normalized, true
}
