// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package mdns

import (
	"context"
	"errors"
	"net"
	"strings"
	"testing"
	"time"

	registrypkg "github.com/choysum-dev/choysum/pkg/registry"
	"github.com/grandcat/zeroconf"
	"google.golang.org/grpc/resolver"
)

var errCoverageGuard = errors.New("coverage guard error")

func restoreMdnsCoverageHooks(t *testing.T) {
	t.Helper()
	origNet := netInterfacesFn
	origAddrs := getInterfaceAddrsFn
	origRegister := zeroconfRegisterFn
	origResolver := newZeroconfResolverFn
	origBrowse := zeroconfBrowseFn
	t.Cleanup(func() {
		netInterfacesFn = origNet
		getInterfaceAddrsFn = origAddrs
		zeroconfRegisterFn = origRegister
		newZeroconfResolverFn = origResolver
		zeroconfBrowseFn = origBrowse
	})
}

func TestListMulticastInterfacesNetInterfacesError(t *testing.T) {
	restoreMdnsCoverageHooks(t)
	netInterfacesFn = func() ([]net.Interface, error) {
		return nil, errCoverageGuard
	}
	if got := listMulticastInterfaces(); got != nil {
		t.Fatalf("listMulticastInterfaces() = %#v, want nil on error", got)
	}
}

func TestListMulticastInterfacesSkipsDownAndNonMulticast(t *testing.T) {
	restoreMdnsCoverageHooks(t)
	netInterfacesFn = func() ([]net.Interface, error) {
		return []net.Interface{
			{Name: "down", Flags: 0},
			{Name: "up-plain", Flags: net.FlagUp},
			{Name: "good", Flags: net.FlagUp | net.FlagMulticast},
		}, nil
	}
	got := listMulticastInterfaces()
	if len(got) != 1 || got[0].Name != "good" {
		t.Fatalf("filtered interfaces = %#v", got)
	}
}

func TestGetCurrentInterfacesAddrsError(t *testing.T) {
	restoreMdnsCoverageHooks(t)
	netInterfacesFn = func() ([]net.Interface, error) {
		return []net.Interface{{Name: "eth0", Flags: net.FlagUp | net.FlagMulticast}}, nil
	}
	getInterfaceAddrsFn = func(net.Interface) ([]net.Addr, error) {
		return nil, errCoverageGuard
	}
	_, err := getCurrentInterfaces("10.0.0.1")
	if err == nil || !strings.Contains(err.Error(), "failed to get addresses") {
		t.Fatalf("error = %v", err)
	}
}

func TestGetCurrentInterfacesPrefixMatch(t *testing.T) {
	restoreMdnsCoverageHooks(t)
	netInterfacesFn = func() ([]net.Interface, error) {
		return []net.Interface{{Name: "eth0", Flags: net.FlagUp | net.FlagMulticast}}, nil
	}
	getInterfaceAddrsFn = func(net.Interface) ([]net.Addr, error) {
		return []net.Addr{&net.IPNet{IP: net.ParseIP("10.2.3.4"), Mask: net.CIDRMask(32, 32)}}, nil
	}
	matched, err := getCurrentInterfaces("10.2.3.4")
	if err != nil {
		t.Fatal(err)
	}
	if len(matched) != 1 || matched[0].Name != "eth0" {
		t.Fatalf("matched = %#v", matched)
	}
}

func TestMdnsRegisterZeroconfFailures(t *testing.T) {
	restoreMdnsCoverageHooks(t)
	netInterfacesFn = func() ([]net.Interface, error) {
		return []net.Interface{{Name: "lo", Flags: net.FlagUp | net.FlagMulticast}}, nil
	}
	r := &mdnsRegistry{
		zservers:  make(map[string][]*zeroconf.Server),
		endpoints: make(map[string]*registrypkg.Endpoint),
	}
	registerCalls := 0
	zeroconfRegisterFn = func(instance, service, domain string, port int, text []string, ifaces []net.Interface) (*zeroconf.Server, error) {
		registerCalls++
		if registerCalls == 1 {
			return nil, errCoverageGuard
		}
		s, err := zeroconf.Register(instance, service, domain, port, text, ifaces)
		if err != nil {
			return nil, err
		}
		return s, errCoverageGuard
	}
	_, err := r.Register("svc", &resolver.Address{Addr: "0.0.0.0:19001"})
	if err == nil || !strings.Contains(err.Error(), "failed to register service") {
		t.Fatalf("first register error = %v", err)
	}
	_, err = r.Register("svc2", &resolver.Address{Addr: "0.0.0.0:19002"})
	if err == nil || !strings.Contains(err.Error(), "failed to register service") {
		t.Fatalf("second register error = %v", err)
	}
}

func TestMdnsRegisterSecondBrowseRecordFailureRollsBack(t *testing.T) {
	restoreMdnsCoverageHooks(t)
	r := &mdnsRegistry{
		zservers:  make(map[string][]*zeroconf.Server),
		endpoints: make(map[string]*registrypkg.Endpoint),
	}
	registerCalls := 0
	zeroconfRegisterFn = func(instance, service, domain string, port int, text []string, ifaces []net.Interface) (*zeroconf.Server, error) {
		registerCalls++
		if registerCalls == 2 {
			return nil, errCoverageGuard
		}
		return zeroconf.Register(instance, service, domain, port, text, ifaces)
	}
	_, err := r.Register("rollback-svc", &resolver.Address{Addr: "0.0.0.0:19094"})
	if err == nil || !strings.Contains(err.Error(), "failed to register service") {
		t.Fatalf("rollback register error = %v", err)
	}
	if len(r.zservers) != 0 || len(r.endpoints) != 0 {
		t.Fatalf("expected rollback to leave maps empty, zservers=%d endpoints=%d", len(r.zservers), len(r.endpoints))
	}
}

func TestMdnsGetServiceResolverCreateError(t *testing.T) {
	restoreMdnsCoverageHooks(t)
	r := &mdnsRegistry{endpoints: make(map[string]*registrypkg.Endpoint)}
	newZeroconfResolverFn = func(...zeroconf.ClientOption) (*zeroconf.Resolver, error) {
		return nil, errCoverageGuard
	}
	if _, err := r.GetService("svc"); err == nil || !strings.Contains(err.Error(), "failed to create zeroconf resolver") {
		t.Fatalf("resolver error = %v", err)
	}
}

func TestMdnsGetServiceBrowseError(t *testing.T) {
	restoreMdnsCoverageHooks(t)
	r := &mdnsRegistry{endpoints: make(map[string]*registrypkg.Endpoint)}
	newZeroconfResolverFn = zeroconf.NewResolver
	zeroconfBrowseFn = func(_ *zeroconf.Resolver, ctx context.Context, service, domain string, entries chan *zeroconf.ServiceEntry) error {
		close(entries)
		return errCoverageGuard
	}
	if _, err := r.GetService("svc"); err == nil || !strings.Contains(err.Error(), "failed to browse service") {
		t.Fatalf("browse error = %v", err)
	}
}

func TestMdnsGetServiceBrowseCollectsEntries(t *testing.T) {
	restoreMdnsCoverageHooks(t)
	r := &mdnsRegistry{endpoints: make(map[string]*registrypkg.Endpoint)}
	newZeroconfResolverFn = zeroconf.NewResolver
	zeroconfBrowseFn = func(_ *zeroconf.Resolver, ctx context.Context, service, domain string, entries chan *zeroconf.ServiceEntry) error {
		entries <- &zeroconf.ServiceEntry{Instance: "remote-a", Port: 8080}
		entries <- &zeroconf.ServiceEntry{
			Instance: "remote-b",
			Port:     8081,
			AddrIPv4: []net.IP{net.ParseIP("192.0.2.1")},
		}
		entries <- &zeroconf.ServiceEntry{Instance: "remote-b", Port: 8082, AddrIPv4: []net.IP{net.ParseIP("192.0.2.2")}}
		close(entries)
		return nil
	}
	endpoints, err := r.GetService("svc")
	if err != nil {
		t.Fatal(err)
	}
	if len(endpoints) != 2 {
		t.Fatalf("endpoints = %#v, want 2 unique ids", endpoints)
	}
}

func TestMdnsGetServiceBrowseTimerCancel(t *testing.T) {
	restoreMdnsCoverageHooks(t)
	r := &mdnsRegistry{endpoints: make(map[string]*registrypkg.Endpoint)}
	newZeroconfResolverFn = zeroconf.NewResolver
	zeroconfBrowseFn = func(_ *zeroconf.Resolver, ctx context.Context, service, domain string, entries chan *zeroconf.ServiceEntry) error {
		time.Sleep(120 * time.Millisecond)
		close(entries)
		return nil
	}
	endpoints, err := r.GetService("timer-svc")
	if err != nil {
		t.Fatal(err)
	}
	if len(endpoints) != 0 {
		t.Fatalf("expected empty endpoints after timer browse, got %#v", endpoints)
	}
}

func TestMdnsListServicesResolverCreateError(t *testing.T) {
	restoreMdnsCoverageHooks(t)
	r := &mdnsRegistry{endpoints: make(map[string]*registrypkg.Endpoint)}
	newZeroconfResolverFn = func(...zeroconf.ClientOption) (*zeroconf.Resolver, error) {
		return nil, errCoverageGuard
	}
	if _, err := r.ListServices(); err == nil || !strings.Contains(err.Error(), "failed to create zeroconf resolver") {
		t.Fatalf("resolver error = %v", err)
	}
}

func TestMdnsListServicesBrowseError(t *testing.T) {
	restoreMdnsCoverageHooks(t)
	r := &mdnsRegistry{endpoints: make(map[string]*registrypkg.Endpoint)}
	newZeroconfResolverFn = zeroconf.NewResolver
	zeroconfBrowseFn = func(_ *zeroconf.Resolver, ctx context.Context, service, domain string, entries chan *zeroconf.ServiceEntry) error {
		close(entries)
		return errCoverageGuard
	}
	if _, err := r.ListServices(); err == nil || !strings.Contains(err.Error(), "failed to browse service") {
		t.Fatalf("browse error = %v", err)
	}
}

func TestMdnsListServicesBrowseCollectsEntries(t *testing.T) {
	restoreMdnsCoverageHooks(t)
	r := &mdnsRegistry{endpoints: make(map[string]*registrypkg.Endpoint)}
	newZeroconfResolverFn = zeroconf.NewResolver
	zeroconfBrowseFn = func(_ *zeroconf.Resolver, ctx context.Context, service, domain string, entries chan *zeroconf.ServiceEntry) error {
		entries <- &zeroconf.ServiceEntry{Instance: "malformed", Port: 1}
		entries <- &zeroconf.ServiceEntry{
			Instance: "choysum:list-svc:endpoint-1",
			Port:     9090,
			AddrIPv4: []net.IP{net.ParseIP("198.51.100.2")},
		}
		close(entries)
		return nil
	}
	endpoints, err := r.ListServices()
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, ep := range endpoints {
		if ep != nil && ep.ServiceName == "list-svc" && ep.Id == "endpoint-1" {
			found = true
		}
	}
	if !found {
		t.Fatalf("expected list-svc endpoint, got %#v", endpoints)
	}
}

func TestMdnsUnregisterKnownEndpoint(t *testing.T) {
	r := NewMdnsRegistry().(*mdnsRegistry)
	ep, err := r.Register("unregister-one", &resolver.Address{Addr: "0.0.0.0:19095"})
	if err != nil {
		t.Fatalf("Register: %v", err)
	}
	if err := r.UnRegister(ep); err != nil {
		t.Fatal(err)
	}
	if len(r.zservers) != 0 || len(r.endpoints) != 0 {
		t.Fatalf("expected maps empty after UnRegister, got zservers=%d endpoints=%d", len(r.zservers), len(r.endpoints))
	}
}

func TestMdnsUnregisterAllWithRegisteredServers(t *testing.T) {
	r := NewMdnsRegistry().(*mdnsRegistry)
	ep, err := r.Register("shutdown-all", &resolver.Address{Addr: "0.0.0.0:19093"})
	if err != nil {
		t.Fatalf("Register: %v", err)
	}
	if ep == nil {
		t.Fatal("expected endpoint")
	}
	if err := r.UnRegisterAll(); err != nil {
		t.Fatal(err)
	}
	if len(r.zservers) != 0 || len(r.endpoints) != 0 {
		t.Fatalf("maps not cleared: zservers=%d endpoints=%d", len(r.zservers), len(r.endpoints))
	}
}