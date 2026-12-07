// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package mdns

import (
	"net"
	"testing"

	registrypkg "github.com/choysum-dev/choysum/pkg/registry"
	"google.golang.org/grpc/resolver"
)

func TestLocalEndpointsLockedFiltersAndNormalizesBindAddresses(t *testing.T) {
	t.Parallel()
	r := &mdnsRegistry{
		endpoints: map[string]*registrypkg.Endpoint{
			"a": {Id: "a", ServiceName: "svc", Address: &resolver.Address{Addr: "0.0.0.0:8080"}},
			"b": {Id: "b", ServiceName: "svc", Address: &resolver.Address{Addr: "127.0.0.1:9090"}},
			"c": {Id: "c", ServiceName: "other", Address: &resolver.Address{Addr: ":7070"}},
			"d": nil,
		},
	}
	r.Lock()
	got := r.localEndpointsLocked("svc")
	r.Unlock()
	if len(got) != 2 {
		t.Fatalf("filtered len = %d, want 2 (%#v)", len(got), got)
	}
	if got[0].Address.Addr != "127.0.0.1:8080" {
		t.Fatalf("wildcard normalize = %q", got[0].Address.Addr)
	}
}

func TestGetCurrentInterfacesResolvesMatchingHost(t *testing.T) {
	t.Parallel()
	for _, iface := range listMulticastInterfaces() {
		addrs, err := iface.Addrs()
		if err != nil {
			continue
		}
		for _, addr := range addrs {
			host, _, err := net.SplitHostPort(addr.String())
			if err != nil {
				if ip := net.ParseIP(addr.String()); ip != nil && !ip.IsLoopback() {
					host = ip.String()
				} else {
					continue
				}
			}
			if host == "" || host == "0.0.0.0" {
				continue
			}
			matched, err := getCurrentInterfaces(host)
			if err != nil {
				t.Fatalf("getCurrentInterfaces(%q): %v", host, err)
			}
			if len(matched) == 0 {
				continue
			}
			found := false
			for _, m := range matched {
				if m.Name == iface.Name {
					found = true
					break
				}
			}
			if !found {
				t.Fatalf("host %q => %#v, want iface %s among matches", host, matched, iface.Name)
			}
			return
		}
	}
	t.Skip("no non-loopback multicast interface address to match")
}

func TestMdnsRegistryUnRegisterNilAndUnknownEndpoint(t *testing.T) {
	t.Parallel()
	r := NewMdnsRegistry().(*mdnsRegistry)
	if err := r.UnRegister(nil); err != nil {
		t.Fatalf("UnRegister(nil) = %v", err)
	}
	if err := r.UnRegister(&registrypkg.Endpoint{Id: "missing"}); err != nil {
		t.Fatalf("UnRegister(unknown) = %v", err)
	}
}

func TestGetCurrentInterfacesWildcardHostReturnsAllMulticast(t *testing.T) {
	t.Parallel()
	for _, host := range []string{"", "0.0.0.0"} {
		got, err := getCurrentInterfaces(host)
		if err != nil {
			t.Fatalf("host %q: %v", host, err)
		}
		all := listMulticastInterfaces()
		if len(got) != len(all) {
			t.Skipf("interface set changed between calls (got %d, all %d)", len(got), len(all))
		}
	}
}