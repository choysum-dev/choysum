// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package esmresolver

import (
	"encoding/json"
	"net/http"
	"os"
	"strings"
)

// esmTempFile is the minimal temp-writer surface used by atomic write paths.
type esmTempFile interface {
	Name() string
	Write([]byte) (int, error)
	Close() error
}

var (
	jsonMarshalIndentLockfileFn          = json.MarshalIndent
	osRenameEsmFn                        = os.Rename
	osStatEsmFn                          = os.Stat
	osCreateTempEsmFn                    = defaultOsCreateTempEsm
	osChmodEsmFn                         = os.Chmod
	osRemoveEsmFn                        = os.Remove
	osMkdirAllEsmFn                      = os.MkdirAll
	osWriteFileEsmFn                     = os.WriteFile
	osReadFileEsmFn                      = os.ReadFile
	httpNewRequestWithContextTypeFetchFn = http.NewRequestWithContext
	typeFetchRetryNormalizeAttemptsFn    = defaultTypeFetchRetryNormalizeAttempts
	resolverUpstreamInternalPathPartsFn  = defaultResolverUpstreamInternalPathParts
)

func defaultResolverUpstreamInternalPathParts(path string) []string {
	return strings.SplitN(strings.TrimPrefix(path, "/"), "/", 2)
}

func defaultTypeFetchRetryNormalizeAttempts(attempts int) int {
	if attempts <= 0 {
		return 1
	}
	return attempts
}

func defaultOsCreateTempEsm(dir, pattern string) (esmTempFile, error) {
	return os.CreateTemp(dir, pattern)
}

func init() {
	resetEsmresolverCoverageHookDefaults()
}

func resetEsmresolverCoverageHookDefaults() {
	jsonMarshalIndentLockfileFn = json.MarshalIndent
	osRenameEsmFn = os.Rename
	osStatEsmFn = os.Stat
	osCreateTempEsmFn = defaultOsCreateTempEsm
	osChmodEsmFn = os.Chmod
	osRemoveEsmFn = os.Remove
	osMkdirAllEsmFn = os.MkdirAll
	osWriteFileEsmFn = os.WriteFile
	osReadFileEsmFn = os.ReadFile
	httpNewRequestWithContextTypeFetchFn = http.NewRequestWithContext
	typeFetchRetryNormalizeAttemptsFn = defaultTypeFetchRetryNormalizeAttempts
	resolverUpstreamInternalPathPartsFn = defaultResolverUpstreamInternalPathParts
}
