// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package backend

import (
	"time"

	"github.com/choysum-dev/choysum/internal/provision"
	"github.com/choysum-dev/choysum/pkg/auth"
	"github.com/choysum-dev/choysum/pkg/scope"
	"gorm.io/gorm"
)

// unitTestAuthToken is a test-only mapping of auth_token. Production JWT store
// code must not create this table; unit shards that do not install auth still
// enable JWT with the default database revocation store.
type unitTestAuthToken struct {
	ID               string         `gorm:"column:id;type:char(20);primaryKey"`
	CreatedAt        time.Time      `gorm:"column:created_at"`
	UpdatedAt        time.Time      `gorm:"column:updated_at"`
	DeletedAt        gorm.DeletedAt `gorm:"column:deleted_at"`
	CreatedUid       string         `gorm:"column:created_uid;type:char(20)"`
	UpdatedUid       string         `gorm:"column:updated_uid;type:char(20)"`
	DeletedUid       string         `gorm:"column:deleted_uid;type:char(20)"`
	UserID           string         `gorm:"column:user_id;type:char(20)"`
	TokenID          string         `gorm:"column:token_id;type:varchar(36);not null;uniqueIndex"`
	TokenType        string         `gorm:"column:token_type;type:varchar(16);not null"`
	Revoked          bool           `gorm:"column:revoked"`
	RevokedAt        time.Time      `gorm:"column:revoked_at"`
	RevocationReason string         `gorm:"column:revocation_reason;type:varchar(255)"`
	ExpiresAt        time.Time      `gorm:"column:expires_at;not null"`
	Metadata         string         `gorm:"column:metadata"`
}

func (unitTestAuthToken) TableName() string {
	return "auth_token"
}

func newUnitTestAuthenticator(runtimeScope scope.Scope) (auth.Authenticator, error) {
	if err := ensureUnitTestAuthTokenTable(runtimeScope); err != nil {
		return nil, err
	}
	return auth.NewAuthenticator(runtimeScope)
}

// ensureUnitTestAuthTokenTable creates auth_token when the unit shard has not
// installed auth. If auth is already provisioned, the table must come from the
// auth module schema.
func ensureUnitTestAuthTokenTable(runtimeScope scope.Scope) error {
	if runtimeScope == nil {
		return nil
	}
	session := runtimeScope.Session()
	if session == nil || session.DB == nil {
		return nil
	}
	phase, err := provision.Resolve(runtimeScope)
	if err != nil || phase != provision.PhaseEmpty {
		return nil
	}
	if session.Migrator().HasTable("auth_token") {
		return nil
	}
	return session.Migrator().CreateTable(&unitTestAuthToken{})
}
