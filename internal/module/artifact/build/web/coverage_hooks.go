// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package webmodulebuilder

import (
	"encoding/json"
	"os"
	"path/filepath"
)

var (
	webOsMkdirTempFn = os.MkdirTemp
	webOsStatFn      = os.Stat
	webFilepathRelFn = filepath.Rel
	webJSONMarshalFn = json.Marshal
)
