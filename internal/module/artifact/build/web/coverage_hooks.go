// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package webmodulebuilder

import (
	"encoding/json"
	"os"
	"path/filepath"

	"github.com/choysum-dev/choysum/internal/parser/vueparser/vuesfchtmlparser"
)

var (
	webOsMkdirTempFn              = os.MkdirTemp
	webOsReadFileFn               = os.ReadFile
	webOsStatFn                   = os.Stat
	webFilepathRelFn              = filepath.Rel
	webJSONMarshalFn              = json.Marshal
	webRenderVueSfcFromHtmlNodeFn = vuesfchtmlparser.RenderVueSfcFromHtmlNode
)
