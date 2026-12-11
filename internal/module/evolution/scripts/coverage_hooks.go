// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package scripts

import (
	"os"

	"go.opentelemetry.io/otel/trace"
)

var (
	osReadFileFn               = os.ReadFile
	spanFromContextFn          = trace.SpanFromContext
	runtimeCompileBundleMode   string
	runtimeCompileBundleModeOK bool
)

func init() {
	resetScriptsCoverageHookDefaults()
}

func resetScriptsCoverageHookDefaults() {
	osReadFileFn = os.ReadFile
	spanFromContextFn = trace.SpanFromContext
	runtimeCompileBundleMode = ""
	runtimeCompileBundleModeOK = false
}