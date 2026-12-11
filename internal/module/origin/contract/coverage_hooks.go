// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package contract

import "encoding/json"

type jsonMarshalFn func(v any) ([]byte, error)

var (
	jsonMarshalDependsFn        jsonMarshalFn = json.Marshal
	jsonMarshalEntryPointsFn    jsonMarshalFn = json.Marshal
	jsonMarshalDataFn           jsonMarshalFn = json.Marshal
	jsonMarshalDemoFn           jsonMarshalFn = json.Marshal
	jsonMarshalExternalDepsFn   jsonMarshalFn = json.Marshal
	validatePackageJSONFn                     = ValidatePackageJSON
	normalizeVersionForModuleFn               = NormalizeVersion
)
