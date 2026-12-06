// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package registry

import (
	"context"
	"errors"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/pkg/scope"
)

type timeoutNetError struct{}

func (timeoutNetError) Error() string   { return "i/o timeout" }
func (timeoutNetError) Timeout() bool   { return true }
func (timeoutNetError) Temporary() bool { return true }

func TestClassifyTransportError_I11(t *testing.T) {
	t.Parallel()
	if got := classifyTransportError(nil); got != "unknown" {
		t.Fatalf("nil = %q", got)
	}
	if got := classifyTransportError(&url.Error{Err: &net.DNSError{Err: "no such host", Name: "x"}}); got != "dns" {
		t.Fatalf("dns = %q", got)
	}
	if got := classifyTransportError(timeoutNetError{}); got != "timeout" {
		t.Fatalf("timeout = %q", got)
	}
	if got := classifyTransportError(errors.New("TLS handshake failure")); got != "tls" {
		t.Fatalf("tls = %q", got)
	}
	if got := classifyTransportError(errors.New("no such host for registry")); got != "dns" {
		t.Fatalf("msg dns = %q", got)
	}
	if got := classifyTransportError(errors.New("context deadline exceeded")); got != "timeout" {
		t.Fatalf("msg timeout = %q", got)
	}
	if got := classifyTransportError(errors.New("connection refused")); got != "connection" {
		t.Fatalf("connection = %q", got)
	}
	if got := classifyTransportError(errors.New("weird failure")); got != "network" {
		t.Fatalf("network = %q", got)
	}
}

func TestRegistryHostAndIntegrity_I11(t *testing.T) {
	t.Parallel()
	if got := registryHostFromURL(""); got != "" {
		t.Fatalf("empty = %q", got)
	}
	if got := registryHostFromURL("://bad"); got != "://bad" {
		t.Fatalf("parse fail = %q", got)
	}
	if got := registryHostFromURL("https://registry.npmjs.org/pkg"); got != "registry.npmjs.org" {
		t.Fatalf("host = %q", got)
	}

	if digests, err := parseTarballIntegrityDigests("   "); err != nil || digests != nil {
		t.Fatalf("blank integrity = %v err=%v", digests, err)
	}
	if _, err := parseTarballIntegrityDigests("sha512only"); err == nil || !strings.Contains(err.Error(), "invalid integrity format") {
		t.Fatalf("missing dash: %v", err)
	}
	if _, err := parseTarballIntegrityDigests("-deadbeef"); err == nil || !strings.Contains(err.Error(), "invalid integrity format") {
		t.Fatalf("empty algo: %v", err)
	}
}

func TestValidateTarballURLAndSafeJoin_I11(t *testing.T) {
	t.Parallel()
	if err := validateTarballURL("https://example.com/pkg.tar.gz"); err != nil {
		t.Fatalf("tar.gz: %v", err)
	}
	if err := validateTarballURL("not a url:"); err == nil {
		t.Fatal("expected parse error")
	}

	base := t.TempDir()
	if _, err := safeJoin(base, "."); err != nil {
		t.Fatalf("dot path should be safe: %v", err)
	}
	if runtime.GOOS == "windows" {
		if !isUnsafeTarPath("C:escape") {
			t.Fatal("expected windows drive colon unsafe")
		}
	}
}

func TestRuntimeOptionsFromScope_I11(t *testing.T) {
	t.Parallel()
	got := runtimeOptionsFromScope(nil)
	if got.modulesPath != "" || got.npmRegistryURL != "" {
		t.Fatalf("nil scope = %#v", got)
	}
	if opts := newRuntimeOptions(scope.PathsRuntimeOptions{}, false); opts.modulesPath != "" || opts.npmRegistryURL != "" {
		t.Fatalf("no path opts = %#v", opts)
	}
	if opts := newRuntimeOptions(scope.PathsRuntimeOptions{ModulesPath: "/m", NpmRegistryURL: "https://r.example"}, true); opts.modulesPath != "/m" || opts.npmRegistryURL != "https://r.example" {
		t.Fatalf("with path opts = %#v", opts)
	}
}

func TestFindBestPackageJSONPath_I11(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	nested := filepath.Join(root, "package", "package.json")
	if err := os.MkdirAll(filepath.Dir(nested), 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	if err := os.WriteFile(nested, []byte(`{}`), 0o644); err != nil {
		t.Fatalf("write: %v", err)
	}
	authPath := filepath.Join(root, "modules", "auth", "package.json")
	if err := os.MkdirAll(filepath.Dir(authPath), 0o755); err != nil {
		t.Fatalf("mkdir auth: %v", err)
	}
	if err := os.WriteFile(authPath, []byte(`{}`), 0o644); err != nil {
		t.Fatalf("write auth: %v", err)
	}
	got, err := findBestPackageJSONPath(root, "auth")
	if err != nil {
		t.Fatalf("find: %v", err)
	}
	if got != authPath {
		t.Fatalf("best=%q want=%q", got, authPath)
	}
	if _, err := findBestPackageJSONPath(filepath.Join(root, "missing"), "auth"); err == nil {
		t.Fatal("expected missing root error")
	}
}

func TestHTTPGetNilClientUsesShared_I11(t *testing.T) {
	t.Parallel()
	// Cancelled context forces Do to fail quickly without network dependency on success path.
	ctx, cancel := context.WithTimeout(context.Background(), time.Nanosecond)
	defer cancel()
	time.Sleep(time.Millisecond)
	p := &SourceRegistryProvider{}
	_, err := p.httpGet(ctx, "https://example.invalid/pkg")
	if err == nil {
		t.Fatal("expected cancelled/http error")
	}
}
