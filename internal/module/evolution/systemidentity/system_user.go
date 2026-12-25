// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package systemidentity

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"strings"
	"sync"
	"time"

	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/rs/xid"
	"golang.org/x/crypto/bcrypt"
	xfmt "golang.org/x/exp/errors/fmt"
	"gorm.io/gorm"
)

var (
	systemUserCryptoMu     sync.Mutex
	systemUserRandRead     = rand.Read
	systemUserHashPassword = bcrypt.GenerateFromPassword
)

const (
	systemUserXMLModule = "auth"
	systemUserXMLName   = "user_choybot"
	systemUserUsername  = "choybot"
)

// SystemUser is the seeded auth.user_choybot principal (User.Id + company).
type SystemUser struct {
	UserID    string
	CompanyID string
}

// ResolveSystemUser returns auth.user_choybot (+ company) when the mapping exists.
func ResolveSystemUser(ctx context.Context, runtimeScope scope.Scope) (SystemUser, bool, error) {
	user, ok, _, err := resolveSystemUser(ctx, runtimeScope)
	return user, ok, err
}

func resolveSystemUser(ctx context.Context, runtimeScope scope.Scope) (out SystemUser, ok bool, authInstalled bool, err error) {
	if runtimeScope == nil {
		return out, false, false, nil
	}
	if ctx == nil {
		ctx = context.Background()
	}

	txRoot := runtimeScope.WithContext(ctx)
	if txRoot == nil {
		txRoot = runtimeScope
	}
	transactor := txRoot.Transactor()
	if transactor == nil {
		return out, false, false, nil
	}
	err = transactor.Required(ctx, func(txScope scope.Scope, _ scope.Transaction) error {
		session := txScope.Session()
		if session == nil || session.DB == nil {
			return nil
		}
		if !session.Migrator().HasTable((&meta.Module{}).TableName()) {
			return nil
		}

		var authMod meta.Module
		if takeErr := session.Select("id", "status").Where("name = ?", "auth").Take(&authMod).Error; takeErr != nil {
			if errors.Is(takeErr, gorm.ErrRecordNotFound) {
				return nil
			}
			return xfmt.Errorf("load auth module for system user identity: %w", takeErr)
		}
		if authMod.Status == meta.Installed {
			authInstalled = true
		}

		userID, lookupErr := lookupSystemUserID(session)
		if lookupErr != nil {
			return lookupErr
		}
		if userID == "" {
			return nil
		}

		companyID, companyErr := lookupUserCompanyID(session, userID)
		if companyErr != nil {
			return companyErr
		}
		out = SystemUser{UserID: userID, CompanyID: companyID}
		return nil
	})
	if err != nil {
		return SystemUser{}, false, false, err
	}
	return out, out.UserID != "", authInstalled, nil
}

// LookupSystemUserID returns auth.user_choybot ResID when the xml mapping exists.
// Auth need not be Installed yet: schema-first install creates the mapping before data.
func LookupSystemUserID(ctx context.Context, runtimeScope scope.Scope) string {
	if runtimeScope == nil {
		if ctx != nil {
			if sess, ok := scope.SessionFromContext(ctx); ok && sess != nil {
				id, _ := lookupSystemUserID(sess)
				return id
			}
		}
		return ""
	}
	session := runtimeScope.Session()
	if session == nil && ctx != nil {
		if sess, ok := scope.SessionFromContext(ctx); ok {
			session = sess
		}
	}
	id, _ := lookupSystemUserID(session)
	return id
}

func lookupSystemUserID(session *scope.Session) (string, error) {
	if session == nil || session.DB == nil {
		return "", nil
	}
	if !session.Migrator().HasTable((&modmeta.ModelData{}).TableName()) {
		return "", nil
	}
	var userData modmeta.ModelData
	if takeErr := session.Select("res_id").Where("module = ? AND name = ?", systemUserXMLModule, systemUserXMLName).Take(&userData).Error; takeErr != nil {
		if errors.Is(takeErr, gorm.ErrRecordNotFound) {
			return "", nil
		}
		return "", xfmt.Errorf("load auth.user_choybot mapping: %w", takeErr)
	}
	return strings.TrimSpace(userData.ResID), nil
}

// SystemUserPresent reports whether auth.user_choybot maps to an existing user row.
func SystemUserPresent(ctx context.Context, runtimeScope scope.Scope) bool {
	id := LookupSystemUserID(ctx, runtimeScope)
	if id == "" {
		return false
	}
	session := (*scope.Session)(nil)
	if runtimeScope != nil {
		session = runtimeScope.Session()
	}
	if session == nil && ctx != nil {
		if sess, ok := scope.SessionFromContext(ctx); ok {
			session = sess
		}
	}
	table, _, err := lookupAuthUserTable(session)
	if err != nil || table == "" {
		return false
	}
	var n int64
	if countErr := session.Table(table).Where("id = ?", id).Count(&n).Error; countErr != nil {
		return false
	}
	return n > 0
}

func lookupUserCompanyID(session *scope.Session, userID string) (string, error) {
	var userModel meta.Model
	if lookupErr := session.DB.Where("application = ? AND name = ?", "auth", "User").First(&userModel).Error; lookupErr != nil {
		if errors.Is(lookupErr, gorm.ErrRecordNotFound) {
			return "", nil
		}
		return "", xfmt.Errorf("lookup auth.User for system user identity: %w", lookupErr)
	}
	table := strings.TrimSpace(userModel.ModelTable)
	if table == "" || !session.Migrator().HasTable(table) {
		return "", nil
	}
	var row struct {
		CompanyID string `gorm:"column:company_id"`
	}
	qErr := session.Table(table).Select("company_id").Where("id = ?", userID).Take(&row).Error
	if qErr != nil {
		if errors.Is(qErr, gorm.ErrRecordNotFound) {
			return "", nil
		}
		return "", xfmt.Errorf("load auth.user_choybot row: %w", qErr)
	}
	companyID := strings.TrimSpace(row.CompanyID)
	if companyID != "" {
		return companyID, nil
	}
	if !session.Migrator().HasTable((&modmeta.ModelData{}).TableName()) {
		return "", nil
	}
	var companyData modmeta.ModelData
	if takeErr := session.Select("res_id").Where("module = ? AND name = ?", "base", "company_main").Take(&companyData).Error; takeErr != nil {
		if errors.Is(takeErr, gorm.ErrRecordNotFound) {
			return "", nil
		}
		return "", xfmt.Errorf("load base.company_main mapping for system user identity: %w", takeErr)
	}
	return strings.TrimSpace(companyData.ResID), nil
}

// EnsureSystemUser creates auth.user_choybot when the auth.User table exists.
// The row is inactive, has no usable password, and is mapped to xml id auth.user_choybot.
// When the row is newly created, empty CreatedUid/UpdatedUid on existing tables are stamped.
func EnsureSystemUser(ctx context.Context, runtimeScope scope.Scope) (string, error) {
	if runtimeScope == nil {
		return "", nil
	}
	if ctx == nil {
		ctx = context.Background()
	}
	txRoot := runtimeScope.WithContext(ctx)
	if txRoot == nil {
		txRoot = runtimeScope
	}
	if transactor := txRoot.Transactor(); transactor != nil {
		var userID string
		err := transactor.Required(ctx, func(txScope scope.Scope, _ scope.Transaction) error {
			id, ensureErr := ensureSystemUserOnScope(txScope)
			userID = id
			return ensureErr
		})
		return userID, err
	}
	return ensureSystemUserOnScope(txRoot)
}

func ensureSystemUserOnScope(runtimeScope scope.Scope) (string, error) {
	if runtimeScope == nil {
		return "", nil
	}
	session := runtimeScope.Session()
	if session == nil || session.DB == nil {
		return "", nil
	}

	userTable, modelID, err := lookupAuthUserTable(session)
	if err != nil || userTable == "" {
		return "", err
	}

	if id, lookupErr := lookupSystemUserID(session); lookupErr != nil {
		return "", lookupErr
	} else if id != "" {
		if bindErr := bindSystemUserCompany(session, userTable, id); bindErr != nil {
			return "", bindErr
		}
		return id, nil
	}

	if !session.Migrator().HasColumn(userTable, "username") {
		return "", nil
	}

	userID := xid.New().String()
	hash, hashErr := unusablePasswordHash()
	if hashErr != nil {
		return "", hashErr
	}
	now := time.Now().UTC()
	row := map[string]any{
		"id":                  userID,
		"created_at":          now,
		"updated_at":          now,
		"username":            systemUserUsername,
		"password_hash":       hash,
		"has_usable_password": false,
		"is_active":           false,
		"created_uid":         userID,
		"updated_uid":         userID,
	}
	if createErr := session.Table(userTable).Create(row).Error; createErr != nil {
		return "", xfmt.Errorf("insert auth.user_choybot: %w", createErr)
	}

	mapping := modmeta.ModelData{
		Application: "auth",
		Module:      systemUserXMLModule,
		Name:        systemUserXMLName,
		ModelId:     modelID,
		ModelName:   "User",
		ResID:       userID,
		NoUpdate:    true,
	}
	if createErr := session.Create(&mapping).Error; createErr != nil {
		return "", xfmt.Errorf("map auth.user_choybot: %w", createErr)
	}

	if stampErr := stampEmptyAuditActors(session, userID); stampErr != nil {
		return "", stampErr
	}
	if bindErr := bindSystemUserCompany(session, userTable, userID); bindErr != nil {
		return "", bindErr
	}
	return userID, nil
}

func lookupAuthUserTable(session *scope.Session) (table string, modelID string, err error) {
	if session == nil || session.DB == nil {
		return "", "", nil
	}
	if !session.Migrator().HasTable((&meta.Model{}).TableName()) {
		return "", "", nil
	}
	var userModel meta.Model
	if lookupErr := session.DB.Where("application = ? AND name = ?", "auth", "User").First(&userModel).Error; lookupErr != nil {
		if errors.Is(lookupErr, gorm.ErrRecordNotFound) {
			return "", "", nil
		}
		return "", "", xfmt.Errorf("lookup auth.User for system user ensure: %w", lookupErr)
	}
	table = strings.TrimSpace(userModel.ModelTable)
	if table == "" || !session.Migrator().HasTable(table) {
		return "", "", nil
	}
	modelID = strings.TrimSpace(userModel.Id.String)
	if modelID == "" {
		return "", "", xfmt.Errorf("auth.User model id is empty")
	}
	return table, modelID, nil
}

func bindSystemUserCompany(session *scope.Session, userTable, userID string) error {
	if session == nil || userTable == "" || userID == "" {
		return nil
	}
	if !session.Migrator().HasColumn(userTable, "company_id") {
		return nil
	}
	var row struct {
		CompanyID sql.NullString `gorm:"column:company_id"`
	}
	if err := session.Table(userTable).Select("company_id").Where("id = ?", userID).Take(&row).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil
		}
		return xfmt.Errorf("read choybot company: %w", err)
	}
	if strings.TrimSpace(row.CompanyID.String) != "" {
		return nil
	}
	companyID, err := lookupMainCompanyID(session)
	if err != nil || companyID == "" {
		return err
	}
	updates := map[string]any{"company_id": companyID}
	if session.Migrator().HasColumn(userTable, "active_company_id") {
		updates["active_company_id"] = companyID
	}
	if err := session.Table(userTable).Where("id = ?", userID).Updates(updates).Error; err != nil {
		return xfmt.Errorf("bind choybot company: %w", err)
	}
	return nil
}

func lookupMainCompanyID(session *scope.Session) (string, error) {
	if !session.Migrator().HasTable((&modmeta.ModelData{}).TableName()) {
		return "", nil
	}
	var companyData modmeta.ModelData
	if takeErr := session.Select("res_id").Where("module = ? AND name = ?", "base", "company_main").Take(&companyData).Error; takeErr != nil {
		if errors.Is(takeErr, gorm.ErrRecordNotFound) {
			return "", nil
		}
		return "", xfmt.Errorf("load base.company_main mapping: %w", takeErr)
	}
	return strings.TrimSpace(companyData.ResID), nil
}

func stampEmptyAuditActors(session *scope.Session, userID string) error {
	if session == nil || session.DB == nil || strings.TrimSpace(userID) == "" {
		return nil
	}
	tables, err := session.Migrator().GetTables()
	if err != nil {
		return xfmt.Errorf("list tables for system user stamp: %w", err)
	}
	for _, table := range tables {
		table = strings.TrimSpace(table)
		if table == "" || !session.Migrator().HasColumn(table, "created_uid") {
			continue
		}
		updates := map[string]any{"created_uid": userID}
		if session.Migrator().HasColumn(table, "updated_uid") {
			updates["updated_uid"] = userID
		}
		q := session.Table(table).Where("created_uid IS NULL OR created_uid = ''")
		if err := q.Updates(updates).Error; err != nil {
			return xfmt.Errorf("stamp empty audit actors on %s: %w", table, err)
		}
		if session.Migrator().HasColumn(table, "updated_uid") {
			if err := session.Table(table).
				Where("(updated_uid IS NULL OR updated_uid = '') AND created_uid = ?", userID).
				Update("updated_uid", userID).Error; err != nil {
				return xfmt.Errorf("stamp empty updated_uid on %s: %w", table, err)
			}
		}
	}
	return nil
}

func unusablePasswordHash() (string, error) {
	systemUserCryptoMu.Lock()
	randRead := systemUserRandRead
	hashPassword := systemUserHashPassword
	systemUserCryptoMu.Unlock()
	buf := make([]byte, 32)
	if _, err := randRead(buf); err != nil {
		return "", xfmt.Errorf("generate choybot password secret: %w", err)
	}
	hashed, err := hashPassword([]byte(hex.EncodeToString(buf)), 10)
	if err != nil {
		return "", xfmt.Errorf("hash choybot password: %w", err)
	}
	return string(hashed), nil
}
