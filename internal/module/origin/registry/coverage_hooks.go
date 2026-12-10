// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package registry

import (
	"encoding/json"
	cp "github.com/otiai10/copy"
	"net/http"
	"os"
)

var (
	httpNewRequestWithContextFn   = http.NewRequestWithContext
	jsonMarshalNormalizedAuthorFn = func(v any) ([]byte, error) { return json.Marshal(v) }
	osMkdirTempFn                 = os.MkdirTemp
	copyModuleSourceFn            = func(from, to string) error {
		return cp.Copy(from, to, cp.Options{
			Skip: func(srcinfo os.FileInfo, src, dest string) (bool, error) {
				if srcinfo.IsDir() && srcinfo.Name() == ".git" {
					return true, nil
				}
				return false, nil
			},
		})
	}
)
