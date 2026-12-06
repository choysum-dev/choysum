// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package mdns

import (
	"testing"
	"time"

	"github.com/choysum-dev/choysum/pkg/registry"
)

func TestAppendEndpointIfNew(t *testing.T) {
	t.Parallel()
	var endpoints []*registry.Endpoint
	seen := map[string]struct{}{}
	appendEndpointIfNew(&endpoints, seen, nil)
	if len(endpoints) != 0 {
		t.Fatal("nil endpoint must be ignored")
	}
	first := &registry.Endpoint{Id: "a"}
	appendEndpointIfNew(&endpoints, seen, first)
	appendEndpointIfNew(&endpoints, seen, &registry.Endpoint{Id: "a"})
	appendEndpointIfNew(&endpoints, seen, &registry.Endpoint{Id: "b"})
	if len(endpoints) != 2 || endpoints[0] != first || endpoints[1].Id != "b" {
		t.Fatalf("endpoints = %#v", endpoints)
	}
}

func TestResetBrowseTimer(t *testing.T) {
	t.Parallel()
	resetBrowseTimer(nil, time.Millisecond)
	timer := time.NewTimer(time.Hour)
	t.Cleanup(func() {
		if !timer.Stop() {
			select {
			case <-timer.C:
			default:
			}
		}
	})
	resetBrowseTimer(timer, 5*time.Millisecond)
	select {
	case <-timer.C:
	case <-time.After(time.Second):
		select {
		case <-timer.C:
		default:
			t.Fatal("timer should fire after reset")
		}
	}
}

func TestMdnsResolverCloseIsNoop(t *testing.T) {
	t.Parallel()
	(&mdnsResolver{}).Close()
}
