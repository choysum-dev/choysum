// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package config

import (
	"fmt"
	"net/url"
	"path/filepath"
	"strings"
)

const defaultDbDialect = "sqlite"
const defaultSQLiteDSNParams = "mode=rwc&_fk=1&_busy_timeout=60000&_journal_mode=WAL"

type DbConfig struct {
	Dialect         string `mapstructure:"dialect"`
	DSN             string `mapstructure:"dsn"`
	MaxOpenConns    int    `mapstructure:"maxOpenConns"`
	MaxIdleConns    int    `mapstructure:"maxIdleConns"`
	ConnMaxLifetime int    `mapstructure:"connMaxLifetime"`
}

func NewDefaultDbConfig() *DbConfig {
	// Pool sizes stay 0 ("omitted") so defaultscope can choose by dialect:
	// sqlite → open=4/idle=2 (clamped), MySQL/Postgres → ServerDbPoolDefaults().
	// Explicit positive yaml/env values are preserved for every dialect.
	return &DbConfig{
		Dialect:         defaultDbDialect,
		MaxIdleConns:    0,
		MaxOpenConns:    0,
		ConnMaxLifetime: 60 * 60 * 1, // 1 hour,
	}
}

// ServerDbPoolDefaults returns GOMAXPROCS-scaled open/idle sizes for MySQL/Postgres.
func ServerDbPoolDefaults() (maxOpen, maxIdle int) {
	return 4 * maxProcs, 2 * maxProcs
}

func DefaultSQLitePath(defaultChoysumPath string) string {
	root := strings.TrimSpace(defaultChoysumPath)
	if root == "" {
		return ""
	}
	return filepath.Clean(filepath.Join(root, "choysum.sqlite"))
}

func DefaultSQLiteDSN(defaultChoysumPath string) string {
	path := DefaultSQLitePath(defaultChoysumPath)
	if path == "" {
		return ""
	}
	// Encode via url.Values so the query matches EnsureSQLiteDSNDefaults
	// (sorted keys) after applyPathInvariants runs twice.
	query, err := url.ParseQuery(defaultSQLiteDSNParams)
	if err != nil {
		return fmt.Sprintf("file:%s?%s", filepath.ToSlash(path), defaultSQLiteDSNParams)
	}
	return fmt.Sprintf("file:%s?%s", filepath.ToSlash(path), query.Encode())
}

// EnsureSQLiteDSNDefaults fills missing sqlite driver pragmas (mode/_fk/
// _busy_timeout/_journal_mode=WAL) on bare paths and file: URIs. Explicit query
// values are kept; :memory: and non-file schemes are left unchanged.
func EnsureSQLiteDSNDefaults(dsn string) string {
	trimmed := strings.TrimSpace(dsn)
	if trimmed == "" || strings.EqualFold(trimmed, ":memory:") {
		return trimmed
	}

	defaults, err := url.ParseQuery(defaultSQLiteDSNParams)
	if err != nil {
		return trimmed
	}

	lower := strings.ToLower(trimmed)
	if strings.Contains(trimmed, "://") && !strings.HasPrefix(lower, "file:") {
		return trimmed
	}

	path := trimmed
	query := url.Values{}
	switch {
	case strings.HasPrefix(lower, "file:"):
		parsed, parseErr := url.Parse(trimmed)
		if parseErr != nil {
			return trimmed
		}
		path = parsed.Path
		if path == "" {
			path = parsed.Opaque
		}
		query = parsed.Query()
	default:
		if idx := strings.Index(trimmed, "?"); idx >= 0 {
			path = trimmed[:idx]
			parsedQuery, parseErr := url.ParseQuery(trimmed[idx+1:])
			if parseErr != nil {
				return trimmed
			}
			query = parsedQuery
		}
	}
	path = strings.TrimSpace(path)
	if path == "" || strings.EqualFold(path, ":memory:") {
		return trimmed
	}

	for key, values := range defaults {
		if strings.TrimSpace(query.Get(key)) != "" {
			continue
		}
		for _, value := range values {
			query.Set(key, value)
		}
	}
	return fmt.Sprintf("file:%s?%s", filepath.ToSlash(path), query.Encode())
}
