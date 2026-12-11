// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package snapshot

import (
	"reflect"
	"testing"

	"github.com/choysum-dev/choysum/pkg/config"
)

func TestCloneHelperNilInputs(t *testing.T) {
	t.Parallel()
	if cloneAnyMap(nil) != nil {
		t.Fatal("cloneAnyMap(nil) should be nil")
	}
	if cloneAnyValue(nil) != nil {
		t.Fatal("cloneAnyValue(nil) should be nil")
	}
	if got := cloneAnyReflectValue(reflect.Value{}); got.IsValid() {
		t.Fatalf("invalid reflect value = %#v", got)
	}
	if cloneCSPConfig(nil) != nil || cloneHSTSConfig(nil) != nil || cloneCSRFConfig(nil) != nil {
		t.Fatal("security clone nil guards")
	}
	if cloneTaskConfig(nil) != nil {
		t.Fatal("cloneTaskConfig(nil) should be nil")
	}

	src := &config.Config{
		Server: &config.ServerConfig{
			Security: &config.SecurityConfig{
				CSP:  &config.CSPConfig{ExcludedPaths: []string{"/a"}},
				HSTS: &config.HSTSConfig{MaxAge: 1},
				CSRF: &config.CSRFConfig{ExcludedPaths: []string{"/b"}},
			},
		},
	}
	snap := New(src)
	if snap == nil || snap.CopyServerConfig().Security.CSP == nil {
		t.Fatal("expected server security clone")
	}
}