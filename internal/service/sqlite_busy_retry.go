// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package service

import (
	"strings"
	"time"

	"github.com/choysum-dev/choysum/pkg/scope"
)

const sqliteBusyRetryAttempts = 8

// retrySQLiteBusy re-runs a request transaction when SQLite reports a locked
// snapshot. Statement retries cannot refresh a transaction that already read.
func retrySQLiteBusy(runtimeScope scope.Scope, run func() error) error {
	if run == nil {
		return nil
	}
	var err error
	attempts := 1
	if sqliteScope(runtimeScope) {
		attempts = sqliteBusyRetryAttempts
	}
	for attempt := 0; ; attempt++ {
		err = run()
		if err == nil || !sqliteBusy(err) || attempt+1 >= attempts {
			return err
		}
		time.Sleep(time.Duration(attempt+1) * 20 * time.Millisecond)
	}
}

func sqliteScope(runtimeScope scope.Scope) bool {
	if runtimeScope == nil {
		return false
	}
	session := runtimeScope.Session()
	if session == nil || session.DB == nil || session.Dialector == nil {
		return false
	}
	name := strings.ToLower(strings.TrimSpace(session.Dialector.Name()))
	return name == "sqlite" || name == "sqlite3"
}

func sqliteBusy(err error) bool {
	if err == nil {
		return false
	}
	message := strings.ToLower(err.Error())
	return strings.Contains(message, "database is locked") ||
		strings.Contains(message, "database is busy") ||
		strings.Contains(message, "locking protocol")
}
