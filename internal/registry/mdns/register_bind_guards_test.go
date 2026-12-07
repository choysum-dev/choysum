// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package mdns

import (
	"testing"

	"google.golang.org/grpc/resolver"
)

func TestMdnsRegisterRejectsUnknownBindHost(t *testing.T) {
	t.Parallel()
	r := NewMdnsRegistry().(*mdnsRegistry)
	t.Cleanup(func() { _ = r.UnRegisterAll() })

	_, err := r.Register("copilot-guard", &resolver.Address{Addr: "203.0.113.50:19150"})
	if err == nil {
		t.Fatal("expected register failure for unknown bind host")
	}
}