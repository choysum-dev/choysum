// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package mdns

import (
	"testing"
)

func TestGetCurrentInterfaces_WildcardHostsReturnMulticastSet(t *testing.T) {
	t.Parallel()
	for _, host := range []string{"", "0.0.0.0"} {
		ifaces, err := getCurrentInterfaces(host)
		if err != nil {
			t.Fatalf("getCurrentInterfaces(%q): %v", host, err)
		}
		if len(ifaces) == 0 {
			t.Fatalf("getCurrentInterfaces(%q) returned no multicast interfaces", host)
		}
	}
}
