// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package mdns

import (
	"net/url"
	"testing"

	registrypkg "github.com/choysum-dev/choysum/pkg/registry"
	"google.golang.org/grpc/resolver"
)

func TestMdnsResolverCloseIsIdempotent(t *testing.T) {
	t.Parallel()

	registry := &stubRegistry{endpoints: []*registrypkg.Endpoint{
		{Id: "1", ServiceName: "svc", Address: &resolver.Address{Addr: "127.0.0.1:8080"}},
	}}
	cc := &stubClientConn{}
	builder := NewMdnsBuilder(registry)
	r, err := builder.Build(resolver.Target{URL: url.URL{Path: "/svc"}}, cc, resolver.BuildOptions{})
	if err != nil {
		t.Fatalf("Build: %v", err)
	}
	r.Close()
	r.Close()
}

func TestGetCurrentInterfaces_NoMatchReturnsError(t *testing.T) {
	t.Parallel()
	_, err := getCurrentInterfaces("203.0.113.250")
	if err == nil || err.Error() == "" {
		t.Fatalf("expected no interface error, got %v", err)
	}
}
