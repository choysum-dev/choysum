// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package local

import (
	"net/url"
	"testing"

	registrypkg "github.com/choysum-dev/choysum/pkg/registry"
	"google.golang.org/grpc/resolver"
)

func TestLocalBuilderBuildResolvesAndCloseIsNoop(t *testing.T) {
	t.Parallel()
	registry := &stubRegistry{endpoints: []*registrypkg.Endpoint{
		{Id: "1", ServiceName: "svc", Address: &resolver.Address{Addr: "127.0.0.1:9090"}},
	}}
	cc := &stubClientConn{}
	builder := NewLocalBuilder(registry)

	got, err := builder.Build(resolver.Target{URL: url.URL{Path: "/svc"}}, cc, resolver.BuildOptions{})
	if err != nil {
		t.Fatalf("Build() error = %v", err)
	}
	if got == nil {
		t.Fatal("Build() returned nil resolver")
	}
	if len(cc.state.Addresses) != 1 || cc.state.Addresses[0].Addr != "127.0.0.1:9090" {
		t.Fatalf("Build ResolveNow addresses = %#v", cc.state.Addresses)
	}

	got.Close()
	got.ResolveNow(resolver.ResolveNowOptions{})
	if len(cc.state.Addresses) != 1 {
		t.Fatalf("ResolveNow after Close addresses = %#v", cc.state.Addresses)
	}
}
