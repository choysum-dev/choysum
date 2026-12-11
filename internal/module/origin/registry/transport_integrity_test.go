// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package registry

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"syscall"
	"testing"

	"github.com/choysum-dev/choysum/pkg/config"
)

type timeoutNetErr struct{}

func (timeoutNetErr) Error() string   { return "i/o timeout" }
func (timeoutNetErr) Timeout() bool   { return true }
func (timeoutNetErr) Temporary() bool { return false }

func TestClassifyTransportError(t *testing.T) {
	t.Parallel()

	dnsErr := &net.DNSError{Err: "no such host", Name: "registry.example", IsNotFound: true}
	timeoutErr := timeoutNetErr{}

	tests := []struct {
		name string
		err  error
		want string
	}{
		{name: "nil", err: nil, want: "unknown"},
		{name: "dns error", err: dnsErr, want: "dns"},
		{name: "url wraps dns", err: &url.Error{Op: "Get", URL: "https://registry.example/pkg", Err: dnsErr}, want: "dns"},
		{name: "net timeout", err: timeoutErr, want: "timeout"},
		{name: "url wraps timeout", err: &url.Error{Op: "Get", URL: "https://registry.example/pkg", Err: timeoutErr}, want: "timeout"},
		{name: "tls message", err: errors.New("tls: handshake failure"), want: "tls"},
		{name: "dns message", err: errors.New("dial tcp: lookup registry.example: no such host"), want: "dns"},
		{name: "timeout message", err: errors.New("context deadline exceeded"), want: "timeout"},
		{name: "connection refused", err: errors.New("dial tcp 127.0.0.1:443: connection refused"), want: "connection"},
		{name: "generic network", err: errors.New("unexpected transport fault"), want: "network"},
	}

	for _, tc := range tests {
		tc := tc
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			if got := classifyTransportError(tc.err); got != tc.want {
				t.Fatalf("classifyTransportError(%v) = %q, want %q", tc.err, got, tc.want)
			}
		})
	}
}

func TestExtractTarballURL(t *testing.T) {
	t.Parallel()

	raw := json.RawMessage(`{"dist":{"tarball":"https://registry.npmjs.org/pkg/-/pkg-1.0.0.tgz","integrity":"sha512-abc"}}`)
	url, integrity, err := extractTarballURL(raw)
	if err != nil {
		t.Fatalf("extractTarballURL() error = %v", err)
	}
	if url != "https://registry.npmjs.org/pkg/-/pkg-1.0.0.tgz" || integrity != "sha512-abc" {
		t.Fatalf("unexpected url/integrity: %q %q", url, integrity)
	}
	if _, _, err := extractTarballURL(json.RawMessage(`{"dist":{"integrity":"sha512-x"}}`)); err == nil || !strings.Contains(err.Error(), "no tarball url") {
		t.Fatalf("expected missing tarball error, got %v", err)
	}
}

func TestParseAndVerifyTarballIntegrity(t *testing.T) {
	t.Parallel()

	data := []byte("npm-tarball-payload")
	sha512Integrity := npmSHA512Integrity(data)
	sha256Digest := sha256.Sum256(data)
	sha256Integrity := "sha256-" + base64.StdEncoding.EncodeToString(sha256Digest[:])

	if err := verifyTarballIntegrity(data, ""); err != nil {
		t.Fatalf("verifyTarballIntegrity(empty integrity) error = %v", err)
	}
	if err := verifyTarballIntegrity(data, sha512Integrity); err != nil {
		t.Fatalf("verifyTarballIntegrity(sha512) error = %v", err)
	}
	if err := verifyTarballIntegrity(data, sha256Integrity); err != nil {
		t.Fatalf("verifyTarballIntegrity(sha256) error = %v", err)
	}

	if err := verifyTarballIntegrity([]byte("other"), sha512Integrity); err == nil || !strings.Contains(err.Error(), "integrity mismatch") {
		t.Fatalf("expected integrity mismatch, got %v", err)
	}
	if err := verifyTarballIntegritySums(nil, sha512Integrity); err == nil || !strings.Contains(err.Error(), "missing tarball digest") {
		t.Fatalf("expected missing digest error, got %v", err)
	}

	if _, err := parseTarballIntegrityDigests("sha256-%%%"); err == nil || !strings.Contains(err.Error(), "invalid integrity") {
		t.Fatalf("expected invalid integrity encoding, got %v", err)
	}
	sha1Token := "sha1-" + base64.StdEncoding.EncodeToString([]byte("x"))
	if _, err := parseTarballIntegrityDigests(sha1Token); err != nil {
		t.Fatalf("parseTarballIntegrityDigests(sha1) error = %v", err)
	}
	if err := verifyTarballIntegritySums(&tarballIntegritySums{
		sha256: sha256Digest[:],
		sha512: []byte("wrong"),
	}, "sha1-"+base64.StdEncoding.EncodeToString([]byte("x"))); err == nil || !strings.Contains(err.Error(), "unsupported integrity algorithm") {
		t.Fatalf("expected unsupported algorithm error, got %v", err)
	}

	if digests, err := parseTarballIntegrityDigests(sha512Integrity + " " + sha256Integrity); err != nil || len(digests) != 2 {
		t.Fatalf("parseTarballIntegrityDigests(alternatives) = %v err=%v", digests, err)
	}
}

func buildTarGzWithTypes(t *testing.T, files map[string]struct {
	content string
	isDir   bool
}) []byte {
	t.Helper()
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	names := make([]string, 0, len(files))
	for name := range files {
		names = append(names, name)
	}
	sort.Slice(names, func(i, j int) bool {
		di, dj := files[names[i]].isDir, files[names[j]].isDir
		if di != dj {
			return di
		}
		return names[i] < names[j]
	})
	for _, name := range names {
		spec := files[name]
		typeflag := tar.TypeReg
		size := int64(len(spec.content))
		if spec.isDir {
			typeflag = tar.TypeDir
			size = 0
		}
		hdr := &tar.Header{Name: name, Mode: 0o755, Size: size, Typeflag: byte(typeflag)}
		if err := tw.WriteHeader(hdr); err != nil {
			t.Fatalf("write tar header: %v", err)
		}
		if !spec.isDir {
			if _, err := tw.Write([]byte(spec.content)); err != nil {
				t.Fatalf("write tar content: %v", err)
			}
		}
	}
	if err := tw.Close(); err != nil {
		t.Fatalf("close tar writer: %v", err)
	}
	if err := gz.Close(); err != nil {
		t.Fatalf("close gzip writer: %v", err)
	}
	return buf.Bytes()
}

func TestExtractTarballFromReaderIntegrityPaths(t *testing.T) {
	t.Parallel()

	t.Run("directory and file extraction", func(t *testing.T) {
		raw := buildTarGzWithTypes(t, map[string]struct {
			content string
			isDir   bool
		}{
			"package/":                {isDir: true},
			"package/hello.txt":       {content: "hello"},
			"package/nested/":         {isDir: true},
			"package/nested/deep.txt": {content: "deep"},
		})
		target := t.TempDir()
		if err := extractTarballFromReader(bytes.NewReader(raw), target); err != nil {
			t.Fatalf("extractTarballFromReader() error = %v", err)
		}
		got, err := os.ReadFile(filepath.Join(target, "package", "nested", "deep.txt"))
		if err != nil {
			t.Fatalf("ReadFile: %v", err)
		}
		if string(got) != "deep" {
			t.Fatalf("extracted = %q, want deep", string(got))
		}
	})

	t.Run("rejects symlink entry", func(t *testing.T) {
		var buf bytes.Buffer
		gz := gzip.NewWriter(&buf)
		tw := tar.NewWriter(gz)
		hdr := &tar.Header{Name: "package/link", Typeflag: tar.TypeSymlink, Linkname: "/etc/passwd", Mode: 0o777}
		if err := tw.WriteHeader(hdr); err != nil {
			t.Fatalf("WriteHeader: %v", err)
		}
		if err := tw.Close(); err != nil {
			t.Fatalf("close tar writer: %v", err)
		}
		if err := gz.Close(); err != nil {
			t.Fatalf("close gzip writer: %v", err)
		}
		if err := extractTarballFromReader(bytes.NewReader(buf.Bytes()), t.TempDir()); err == nil || !strings.Contains(err.Error(), "link entry not allowed") {
			t.Fatalf("expected symlink rejection, got %v", err)
		}
	})

	t.Run("invalid gzip", func(t *testing.T) {
		if err := extractTarballFromReader(bytes.NewReader([]byte("not-gzip")), t.TempDir()); err == nil || !strings.Contains(err.Error(), "gzip reader") {
			t.Fatalf("expected gzip reader error, got %v", err)
		}
	})
}

func TestDownloadTarballToFileAndExtractTarballToDir(t *testing.T) {
	t.Parallel()

	pkgJSON := buildPackageJSON(t, "auth", "1.0.0", map[string]string{"service": "./service/main.ts"})
	tarball := buildTarGz(t, map[string]string{
		"package/package.json":    pkgJSON,
		"package/service/main.ts": "export {}",
	})
	integrity := npmSHA512Integrity(tarball)
	tarballURL := "https://registry.npmjs.org/@choysum-dev/auth/-/auth-1.0.0.tgz"

	runtimeScope := &providerTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir()}}
	client := &http.Client{Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
		if req.URL.String() != tarballURL {
			t.Fatalf("unexpected download url: %s", req.URL.String())
		}
		return &http.Response{
			StatusCode:    http.StatusOK,
			Status:        "200 OK",
			Header:        make(http.Header),
			Body:          io.NopCloser(bytes.NewReader(tarball)),
			ContentLength: int64(len(tarball)),
		}, nil
	})}
	provider := NewProvider(runtimeScope, WithHTTPClient(client))

	tmpFile := filepath.Join(t.TempDir(), "dl.tgz")
	sums, err := provider.downloadTarballToFile(context.Background(), tarballURL, tmpFile)
	if err != nil {
		t.Fatalf("downloadTarballToFile() error = %v", err)
	}
	if sums == nil {
		t.Fatal("expected non-nil integrity sums")
	}
	if err := verifyTarballIntegritySums(sums, integrity); err != nil {
		t.Fatalf("verifyTarballIntegritySums(downloaded) error = %v", err)
	}

	targetDir := t.TempDir()
	if err := provider.extractTarballToDir(context.Background(), tarballURL, targetDir); err != nil {
		t.Fatalf("extractTarballToDir() error = %v", err)
	}
	if _, err := os.Stat(filepath.Join(targetDir, "package", "package.json")); err != nil {
		t.Fatalf("expected extracted package.json, stat err = %v", err)
	}
}

func TestDownloadTarballToFileErrorBranches(t *testing.T) {
	t.Parallel()

	runtimeScope := &providerTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir()}}
	tarballURL := "https://registry.npmjs.org/pkg/-/pkg-1.0.0.tgz"

	t.Run("transport error classifies", func(t *testing.T) {
		client := &http.Client{Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
			return nil, &url.Error{Op: "Get", URL: tarballURL, Err: syscall.ECONNREFUSED}
		})}
		provider := NewProvider(runtimeScope, WithHTTPClient(client))
		if _, err := provider.downloadTarballToFile(context.Background(), tarballURL, filepath.Join(t.TempDir(), "x.tgz")); err == nil || !strings.Contains(err.Error(), "download tarball network error") {
			t.Fatalf("expected transport error, got %v", err)
		}
	})

	t.Run("non-200 response", func(t *testing.T) {
		client := &http.Client{Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
			return httpResponse(http.StatusNotFound, []byte(`not found`)), nil
		})}
		provider := NewProvider(runtimeScope, WithHTTPClient(client))
		if _, err := provider.downloadTarballToFile(context.Background(), tarballURL, filepath.Join(t.TempDir(), "x.tgz")); err == nil || !strings.Contains(err.Error(), "http error") {
			t.Fatalf("expected http error, got %v", err)
		}
	})

	t.Run("invalid tarball url", func(t *testing.T) {
		provider := NewProvider(runtimeScope)
		_, err := provider.downloadTarballToFile(context.Background(), "ftp://bad.example/pkg.zip", filepath.Join(t.TempDir(), "x.tgz"))
		if err == nil || !strings.Contains(err.Error(), "invalid url scheme") {
			t.Fatalf("expected invalid url scheme error, got %v", err)
		}
	})
}

func TestExtractTarballToDirInvalidURL(t *testing.T) {
	t.Parallel()
	provider := NewProvider(&providerTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir()}})
	err := provider.extractTarballToDir(context.Background(), "https://example.com/archive.zip", t.TempDir())
	if err == nil || !strings.Contains(err.Error(), "invalid file type") {
		t.Fatalf("expected invalid file type validation error, got %v", err)
	}
}
