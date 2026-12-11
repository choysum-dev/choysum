// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package gots

import (
	"path/filepath"

	"google.golang.org/protobuf/proto"
)

var (
	protoMarshalFn = proto.Marshal
	filepathRelFn  = filepath.Rel
)
