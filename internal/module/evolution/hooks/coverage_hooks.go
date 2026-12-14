// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package hooks

// Test seams for hard-to-reach runtime branches (empty bundle mode, retry count).
var (
	runtimeCompileBundleMode   string
	runtimeCompileBundleModeOK bool
	hookRetryOverride          int
	hookRetryOverrideOK        bool
)

func init() {
	resetHooksCoverageHookDefaults()
}

func resetHooksCoverageHookDefaults() {
	runtimeCompileBundleMode = ""
	runtimeCompileBundleModeOK = false
	hookRetryOverride = 0
	hookRetryOverrideOK = false
}
