// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package grpcwebplugin

import "testing"

func TestGrpcWebPluginName(t *testing.T) {
	t.Parallel()
	p := NewGrpcWebPlugin(&stubScope{})
	if got := p.Name(); got != "grpc-web" {
		t.Fatalf("Name() = %q, want grpc-web", got)
	}
}
