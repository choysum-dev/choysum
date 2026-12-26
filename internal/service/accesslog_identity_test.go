// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package service

import "testing"

func TestObserveAuthenticatedIdentityNilContext(t *testing.T) {
	observeAuthenticatedIdentity(nil)
}
