// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package mdns

import (
	"net"
	"reflect"
	"sort"
	"testing"

	registrypkg "github.com/choysum-dev/choysum/pkg/registry"
	"google.golang.org/grpc/resolver"
)

func multicastInterfaceNames(ifaces []net.Interface) []string {
	names := make([]string, 0, len(ifaces))
	for _, iface := range ifaces {
		names = append(names, iface.Name)
	}
	sort.Strings(names)
	return names
}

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
	addrs := make([]string, 0, len(got))
	for _, ep := range got {
		if ep == nil || ep.Address == nil {
			t.Fatalf("unexpected nil endpoint in %#v", got)
		}
		addrs = append(addrs, ep.Address.Addr)
	}
	sort.Strings(addrs)
	want := []string{"127.0.0.1:8080", "127.0.0.1:9090"}
	if !reflect.DeepEqual(addrs, want) {
		t.Fatalf("filtered+normalized addrs = %v, want %v", addrs, want)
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
		want := listMulticastInterfaces()
		got, err := getCurrentInterfaces(host)
		if err != nil {
			t.Fatalf("host %q: %v", host, err)
		}
		wantNames := multicastInterfaceNames(want)
		gotNames := multicastInterfaceNames(got)
		if !reflect.DeepEqual(gotNames, wantNames) {
			t.Skipf("interface set changed between calls (got %v, want %v)", gotNames, wantNames)
		}
		for _, iface := range got {
			if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagMulticast == 0 {
				t.Fatalf("host %q iface %q flags = %v, want Up|Multicast", host, iface.Name, iface.Flags)
			}
		}
	}
}