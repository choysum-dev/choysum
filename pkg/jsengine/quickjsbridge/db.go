// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package quickjsbridge

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"log/slog"
	"strconv"
	"strings"
	"time"

	"github.com/buke/quickjs-go"
	"github.com/choysum-dev/choysum/pkg/jsengine"
	"github.com/choysum-dev/choysum/pkg/jsengine/quickjsengine"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/shopspring/decimal"
	"gorm.io/gorm"
)

// Tests may override DB scan/exec and deadlock wait to force retry branches.
var (
	dbSessionRawScan = func(session *scope.Session, dest any, sql string, params ...interface{}) error {
		return session.Raw(sql, params...).Scan(dest).Error
	}
	dbSessionExec = func(session *scope.Session, sql string, params ...interface{}) *gorm.DB {
		return session.Exec(sql, params...)
	}
	dbWaitForDeadlockRetry = waitForDeadlockRetry
	dbJSONMarshal          = json.Marshal
)

func normalizeDBParams(params []interface{}) ([]interface{}, error) {
	for i, value := range params {
		objectValue, ok := value.(map[string]interface{})
		if !ok {
			continue
		}

		if stringValue, ok := objectValue["$bigint"].(string); ok {
			bigIntValue, err := strconv.ParseInt(stringValue, 10, 64)
			if err != nil {
				return nil, err
			}
			params[i] = bigIntValue
			continue
		}
		if stringValue, ok := objectValue["$bigdecimal"].(string); ok {
			decimalValue, err := decimal.NewFromString(stringValue)
			if err != nil {
				return nil, err
			}
			params[i] = decimalValue
			continue
		}

		if stringValue, ok := objectValue["$bytesBase64"].(string); ok {
			decoded, err := decodeBase64DBParam(stringValue)
			if err != nil {
				return nil, err
			}
			params[i] = decoded
			continue
		}

		serialized, err := json.Marshal(objectValue)
		if err != nil {
			return nil, err
		}
		params[i] = string(serialized)
	}

	return params, nil
}

func decodeBase64DBParam(input string) ([]byte, error) {
	trimmed := strings.TrimSpace(input)
	if trimmed == "" {
		return []byte{}, nil
	}

	compact := strings.Map(func(r rune) rune {
		switch r {
		case '\r', '\n', '\t', ' ':
			return -1
		default:
			return r
		}
	}, trimmed)

	decoders := []*base64.Encoding{
		base64.StdEncoding,
		base64.RawStdEncoding,
		base64.URLEncoding,
		base64.RawURLEncoding,
	}

	for _, decoder := range decoders {
		decoded, err := decoder.DecodeString(compact)
		if err == nil {
			return decoded, nil
		}
	}

	return nil, fmt.Errorf("invalid $bytesBase64 parameter")
}

// dbErrorValue builds a rejectable JS Error with a stable message.
// Prefer NewError over ThrowError: rejecting a ThrowError result from NewPromise
// can surface message "[uninitialized]" to TypeScript (see grpc unary reject path).
func dbErrorValue(ctx *quickjs.Context, err error) *quickjs.Value {
	if err == nil {
		return ctx.NewError(fmt.Errorf("unknown db error"))
	}
	return ctx.NewError(err)
}

func getExecSession(ctx *quickjs.Context, engine *quickjsengine.QuickjsEngine, logger *slog.Logger) (*scope.Session, *quickjs.Value) {
	execCtx := engine.ExecContext()
	session, ok := scope.SessionFromContext(execCtx)
	if !ok {
		logger.Error("missing db session in exec context")
		return nil, dbErrorValue(ctx, fmt.Errorf("missing db session in exec context"))
	}
	return session, nil
}

func performQuery(ctx *quickjs.Context, engine *quickjsengine.QuickjsEngine, args []*quickjs.Value, logger *slog.Logger) *quickjs.Value {
	if len(args) < 2 {
		return dbErrorValue(ctx, fmt.Errorf("need 2 args: sql, parametersJSON"))
	}
	session, errValue := getExecSession(ctx, engine, logger)
	if errValue != nil {
		return errValue
	}
	dialect := strings.ToLower(strings.TrimSpace(session.Dialector.Name()))

	sql := args[0].String()
	paramsJSON := args[1].String()

	var params []interface{}
	if err := json.Unmarshal([]byte(paramsJSON), &params); err != nil {
		logger.Error("db params unmarshal failed", "error", err)
		return dbErrorValue(ctx, err)
	}
	params, err := normalizeDBParams(params)
	if err != nil {
		logger.Error("db params normalize failed", "error", err)
		return dbErrorValue(ctx, err)
	}

	var results []map[string]interface{}
	maxDeadlockRetries := maxDeadlockRetriesForDialect(dialect)
	for attempt := 0; attempt < maxDeadlockRetries; attempt++ {
		err := dbSessionRawScan(session, &results, sql, params...)
		if err == nil {
			break
		}
		if !isDeadlockErr(err, dialect) || attempt == maxDeadlockRetries-1 {
			logDBOpFailure(logger, "db query failed", err, sql)
			return dbErrorValue(ctx, err)
		}
		sleep := deadlockRetrySleep(dialect, attempt)
		logger.Warn("db query deadlock retry", "error", err, "attempt", attempt+1, "sleep", sleep)
		if waitErr := dbWaitForDeadlockRetry(session, sleep); waitErr != nil {
			logger.Warn("db query deadlock retry canceled", "error", waitErr, "attempt", attempt+1)
			return dbErrorValue(ctx, waitErr)
		}
	}
	if results == nil {
		// json.Marshal(nil slice) is "null"; callers expect a JSON array.
		results = []map[string]interface{}{}
	}

	jsonData, err := dbJSONMarshal(results)
	if err != nil {
		logger.Error("db query result marshal failed", "error", err)
		return dbErrorValue(ctx, err)
	}

	return ctx.String(string(jsonData))
}

func settleDBPromise(resolve, reject func(*quickjs.Value), ret *quickjs.Value) {
	defer ret.Free()
	if ret.IsError() || ret.IsException() {
		reject(ret)
		return
	}
	resolve(ret)
}

func queryAsyncFactory(engine *quickjsengine.QuickjsEngine, logger *slog.Logger) func(ctx *quickjs.Context, this *quickjs.Value, args []*quickjs.Value) *quickjs.Value {
	return func(ctx *quickjs.Context, this *quickjs.Value, args []*quickjs.Value) *quickjs.Value {
		return ctx.NewPromise(func(resolve, reject func(*quickjs.Value)) {
			settleDBPromise(resolve, reject, performQuery(ctx, engine, args, logger))
		})
	}
}

func performExecute(ctx *quickjs.Context, engine *quickjsengine.QuickjsEngine, args []*quickjs.Value, logger *slog.Logger) *quickjs.Value {
	if len(args) < 2 {
		return dbErrorValue(ctx, fmt.Errorf("need 2 args: sql, parametersJSON"))
	}
	session, errValue := getExecSession(ctx, engine, logger)
	if errValue != nil {
		return errValue
	}
	dialect := strings.ToLower(strings.TrimSpace(session.Dialector.Name()))

	sql := args[0].String()
	paramsJSON := args[1].String()
	var params []interface{}
	if err := json.Unmarshal([]byte(paramsJSON), &params); err != nil {
		logger.Error("db params unmarshal failed", "error", err)
		return dbErrorValue(ctx, err)
	}
	params, err := normalizeDBParams(params)
	if err != nil {
		logger.Error("db params normalize failed", "error", err)
		return dbErrorValue(ctx, err)
	}

	var rowsAffected int64
	maxDeadlockRetries := maxDeadlockRetriesForDialect(dialect)
	for attempt := 0; attempt < maxDeadlockRetries; attempt++ {
		tx := dbSessionExec(session, sql, params...)
		if tx.Error == nil {
			rowsAffected = tx.RowsAffected
			break
		}
		if !isDeadlockErr(tx.Error, dialect) || attempt == maxDeadlockRetries-1 {
			logDBOpFailure(logger, "db execute failed", tx.Error, sql)
			return dbErrorValue(ctx, tx.Error)
		}
		sleep := deadlockRetrySleep(dialect, attempt)
		logger.Warn("db execute deadlock retry", "error", tx.Error, "attempt", attempt+1, "sleep", sleep)
		if waitErr := dbWaitForDeadlockRetry(session, sleep); waitErr != nil {
			logger.Warn("db execute deadlock retry canceled", "error", waitErr, "attempt", attempt+1)
			return dbErrorValue(ctx, waitErr)
		}
	}

	jsonData, err := dbJSONMarshal(map[string]interface{}{"LastInsertId": nil, "RowsAffected": rowsAffected})
	if err != nil {
		logger.Error("db execute result marshal failed", "error", err)
		return dbErrorValue(ctx, err)
	}

	return ctx.String(string(jsonData))
}

func executeAsyncFactory(engine *quickjsengine.QuickjsEngine, logger *slog.Logger) func(ctx *quickjs.Context, this *quickjs.Value, args []*quickjs.Value) *quickjs.Value {
	return func(ctx *quickjs.Context, this *quickjs.Value, args []*quickjs.Value) *quickjs.Value {
		return ctx.NewPromise(func(resolve, reject func(*quickjs.Value)) {
			settleDBPromise(resolve, reject, performExecute(ctx, engine, args, logger))
		})
	}
}

func isDeadlockErr(err error, dialect string) bool {
	if err == nil {
		return false
	}
	message := strings.ToLower(err.Error())
	if strings.Contains(message, "deadlock detected") {
		return true
	}
	if strings.Contains(message, "sqlstate 40p01") {
		return true
	}
	switch dialect {
	case "mysql", "mariadb":
		return strings.Contains(message, "errno 1213") ||
			strings.Contains(message, "error 1213") ||
			strings.Contains(message, "1213") && strings.Contains(message, "deadlock") ||
			strings.Contains(message, "sqlstate 40001")
	case "sqlite", "sqlite3":
		return strings.Contains(message, "database is locked") ||
			strings.Contains(message, "database is busy") ||
			strings.Contains(message, "locking protocol")
	default:
		// postgres/postgresql deadlock forms are handled by the global checks above.
		return false
	}
}

// isUniqueConstraintErr reports row uniqueness violations that application code often
// handles as idempotency / race outcomes (ledger replay, one-reference-per-category).
func isUniqueConstraintErr(err error) bool {
	if err == nil {
		return false
	}
	message := strings.ToLower(err.Error())
	return strings.Contains(message, "unique constraint failed") ||
		strings.Contains(message, "violates unique constraint") ||
		strings.Contains(message, "duplicate key") ||
		strings.Contains(message, "duplicate entry") ||
		strings.Contains(message, "sqlstate 23505")
}

func isIndexDDL(sql string) bool {
	fields := strings.Fields(strings.ToLower(strings.TrimSpace(sql)))
	if len(fields) < 2 || fields[0] != "create" {
		return false
	}
	if fields[1] == "index" {
		return true
	}
	return len(fields) > 2 && fields[1] == "unique" && fields[2] == "index"
}

func isDDLStmt(sql string) bool {
	s := strings.ToLower(strings.TrimSpace(sql))
	return strings.HasPrefix(s, "create ") ||
		strings.HasPrefix(s, "alter ") ||
		strings.HasPrefix(s, "drop ")
}

// isExpectedDDLNameCollisionErr is true for object-name collisions (IF NOT EXISTS
// races / concurrent create), not for uniqueness failures caused by existing rows.
func isExpectedDDLNameCollisionErr(err error) bool {
	if err == nil {
		return false
	}
	message := strings.ToLower(err.Error())
	return strings.Contains(message, "already exists") ||
		strings.Contains(message, "duplicate key name")
}

// shouldWarnDBOpFailure keeps expected DML uniqueness races and index-name
// collisions at Warn. Other DDL failures (including duplicate-data uniqueness)
// stay at Error.
func shouldWarnDBOpFailure(err error, sql string) bool {
	if err == nil {
		return false
	}
	if isIndexDDL(sql) {
		return isExpectedDDLNameCollisionErr(err)
	}
	if isDDLStmt(sql) {
		// Non-index DDL "already exists" / uniqueness failures are real schema issues.
		return false
	}
	return isUniqueConstraintErr(err)
}

// logDBOpFailure logs expected uniqueness races / index-name collisions at Warn and
// other DB failures (including unexpected DDL uniqueness) at Error.
func logDBOpFailure(logger *slog.Logger, msg string, err error, sql string) {
	if logger == nil {
		return
	}
	if shouldWarnDBOpFailure(err, sql) {
		logger.Warn(msg, "error", err, "expected", true)
		return
	}
	logger.Error(msg, "error", err)
}

func maxDeadlockRetriesForDialect(dialect string) int {
	if dialect == "sqlite" || dialect == "sqlite3" {
		return 8
	}
	return 3
}

func deadlockRetrySleep(dialect string, attempt int) time.Duration {
	base := 80 * time.Millisecond
	if dialect == "sqlite" || dialect == "sqlite3" {
		base = 150 * time.Millisecond
	}
	return time.Duration(attempt+1) * base
}

func waitForDeadlockRetry(session *scope.Session, sleep time.Duration) error {
	if sleep <= 0 {
		return nil
	}
	if session == nil || session.Statement == nil || session.Statement.Context == nil {
		time.Sleep(sleep)
		return nil
	}

	timer := time.NewTimer(sleep)
	defer timer.Stop()

	select {
	case <-session.Statement.Context.Done():
		return session.Statement.Context.Err()
	case <-timer.C:
		return nil
	}
}

func performSavepoint(ctx *quickjs.Context, engine *quickjsengine.QuickjsEngine, args []*quickjs.Value, logger *slog.Logger) *quickjs.Value {
	if len(args) < 1 {
		return dbErrorValue(ctx, fmt.Errorf("savepoint requires a name"))
	}
	session, errValue := getExecSession(ctx, engine, logger)
	if errValue != nil {
		return errValue
	}

	savepointName := args[0].String()
	if err := session.Savepoint(savepointName); err != nil {
		logger.Error("savepoint creation failed", "name", savepointName, "error", err)
		return dbErrorValue(ctx, err)
	}

	return ctx.String(savepointName)
}

func savepointAsyncFactoryWithEngine(engine *quickjsengine.QuickjsEngine, logger *slog.Logger) func(ctx *quickjs.Context, this *quickjs.Value, args []*quickjs.Value) *quickjs.Value {
	return func(ctx *quickjs.Context, this *quickjs.Value, args []*quickjs.Value) *quickjs.Value {
		return ctx.NewPromise(func(resolve, reject func(*quickjs.Value)) {
			settleDBPromise(resolve, reject, performSavepoint(ctx, engine, args, logger))
		})
	}
}

func performRollbackToSavepoint(ctx *quickjs.Context, engine *quickjsengine.QuickjsEngine, args []*quickjs.Value, logger *slog.Logger) *quickjs.Value {
	if len(args) < 1 {
		return dbErrorValue(ctx, fmt.Errorf("rollbackToSavepoint requires a name"))
	}
	session, errValue := getExecSession(ctx, engine, logger)
	if errValue != nil {
		return errValue
	}

	savepointName := args[0].String()
	if err := session.RollbackToSavepoint(savepointName); err != nil {
		logger.Error("savepoint rollback failed", "name", savepointName, "error", err)
		return dbErrorValue(ctx, err)
	}

	return ctx.Null()
}

func rollbackToSavepointAsyncFactoryWithEngine(engine *quickjsengine.QuickjsEngine, logger *slog.Logger) func(ctx *quickjs.Context, this *quickjs.Value, args []*quickjs.Value) *quickjs.Value {
	return func(ctx *quickjs.Context, this *quickjs.Value, args []*quickjs.Value) *quickjs.Value {
		return ctx.NewPromise(func(resolve, reject func(*quickjs.Value)) {
			settleDBPromise(resolve, reject, performRollbackToSavepoint(ctx, engine, args, logger))
		})
	}
}

func performReleaseSavepoint(ctx *quickjs.Context, engine *quickjsengine.QuickjsEngine, args []*quickjs.Value, logger *slog.Logger) *quickjs.Value {
	if len(args) < 1 {
		return dbErrorValue(ctx, fmt.Errorf("releaseSavepoint requires a name"))
	}
	session, errValue := getExecSession(ctx, engine, logger)
	if errValue != nil {
		return errValue
	}

	savepointName := args[0].String()
	if err := session.ReleaseSavepoint(savepointName); err != nil {
		logger.Error("savepoint release failed", "name", savepointName, "dialect", session.Dialector.Name(), "error", err)
		return dbErrorValue(ctx, err)
	}

	return ctx.Null()
}

func releaseSavepointAsyncFactoryWithEngine(engine *quickjsengine.QuickjsEngine, logger *slog.Logger) func(ctx *quickjs.Context, this *quickjs.Value, args []*quickjs.Value) *quickjs.Value {
	return func(ctx *quickjs.Context, this *quickjs.Value, args []*quickjs.Value) *quickjs.Value {
		return ctx.NewPromise(func(resolve, reject func(*quickjs.Value)) {
			settleDBPromise(resolve, reject, performReleaseSavepoint(ctx, engine, args, logger))
		})
	}
}

func WithDb(dialect string, logger *slog.Logger) jsengine.JsEngineOption {
	return func(jsEngine jsengine.JsEngine) error {
		engine := jsEngine.(*quickjsengine.QuickjsEngine)
		globalsObj := engine.Ctx.Globals()

		choysumObj := globalsObj.Get("$choysum")
		if choysumObj.IsUndefined() {
			choysumObj = engine.Ctx.Object()
		}

		dbObj := engine.Ctx.Object()
		dbObj.Set("query", engine.Ctx.NewFunction(queryAsyncFactory(engine, logger)))
		dbObj.Set("execute", engine.Ctx.NewFunction(executeAsyncFactory(engine, logger)))
		dbObj.Set("savepoint", engine.Ctx.NewFunction(savepointAsyncFactoryWithEngine(engine, logger)))
		dbObj.Set("rollbackToSavepoint", engine.Ctx.NewFunction(rollbackToSavepointAsyncFactoryWithEngine(engine, logger)))
		dbObj.Set("releaseSavepoint", engine.Ctx.NewFunction(releaseSavepointAsyncFactoryWithEngine(engine, logger)))

		dbObj.Set("dialectName", engine.Ctx.String(dialect))

		choysumObj.Set("db", dbObj)
		globalsObj.Set("$choysum", choysumObj)
		return nil
	}
}
