// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package compileconfig

import (
	"strings"
	"testing"
)

func TestNormalizeBundleMode(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name    string
		in      string
		want    BundleMode
		wantErr string
	}{
		{name: "empty defaults to bundle", in: "", want: BundleModeBundle},
		{name: "whitespace defaults to bundle", in: "  \t", want: BundleModeBundle},
		{name: "bundle", in: "bundle", want: BundleModeBundle},
		{name: "application mixed case", in: " Application ", want: BundleModeApplication},
		{name: "invalid", in: "module", wantErr: "invalid compile.bundleMode"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			got, err := NormalizeBundleMode(tc.in)
			if tc.wantErr != "" {
				if err == nil || !strings.Contains(err.Error(), tc.wantErr) {
					t.Fatalf("NormalizeBundleMode(%q) err=%v, want containing %q", tc.in, err, tc.wantErr)
				}
				return
			}
			if err != nil {
				t.Fatalf("NormalizeBundleMode(%q) unexpected err: %v", tc.in, err)
			}
			if got != tc.want {
				t.Fatalf("NormalizeBundleMode(%q)=%q, want %q", tc.in, got, tc.want)
			}
		})
	}
}

func TestNewDefaultCompileConfig(t *testing.T) {
	t.Parallel()

	cfg := NewDefaultCompileConfig()
	if cfg == nil {
		t.Fatal("expected non-nil default config")
	}
	if cfg.BundleMode != string(BundleModeBundle) {
		t.Fatalf("BundleMode=%q, want %q", cfg.BundleMode, BundleModeBundle)
	}
	if !cfg.Production || !cfg.Minify || !cfg.TreeShaking {
		t.Fatalf("expected production/minify/treeShaking true, got %+v", cfg)
	}
	if cfg.SourceMap {
		t.Fatal("expected SourceMap false by default")
	}
}
