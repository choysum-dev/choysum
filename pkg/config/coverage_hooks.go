// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package config

import (
	"path/filepath"

	documentconfig "github.com/choysum-dev/choysum/internal/document/documentconfig"
	"github.com/spf13/viper"
)

var (
	resolveDefaultChoysumPathsFn          = ResolveDefaultChoysumPaths
	filepathAbsFn                         = filepath.Abs
	filepathCleanFn                       = filepath.Clean
	applyAuthViperDefaultsFn              = applyAuthViperDefaults
	applyServerViperDefaultsFn            = applyServerViperDefaults
	bindConfigEnvFn                       = bindConfigEnv
	ensureConfigRootOwnerMapFn            = ensureConfigRootOwnerMap
	newDefaultAuthConfigWithChoysumRootFn = NewDefaultAuthConfigWithChoysumRoot
	mergeDocumentConfigFn                 = documentconfig.MergeDocumentConfig
	viperBindEnvFn                        = func(v *viper.Viper, key, env string) error { return v.BindEnv(key, env) }
)
