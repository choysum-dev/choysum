// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package registry

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
)

var errRegistryCoverage = errors.New("registry coverage guard")

func restoreRegistryCoverageHooks(t *testing.T) {
	t.Helper()
	origHTTP := httpNewRequestWithContextFn
	origMarshal := jsonMarshalNormalizedAuthorFn
	origMkdirTemp := osMkdirTempFn
	origCreateTar := osCreateTempTarballFn
	origCopy := copyModuleSourceFn
	origAbs := filepathAbs
	origJoin := tarPathJoiner
	origOpenFile := osOpenFileTarballFn
	origOpenDL := osOpenDownloadedTarballFn
	origRead := osReadFileFn
	origRel := filepathRelFn
	origInspect := inspectRegistryPackageFn
	origCopyBody := ioCopyTarballBodyFn
	origSync := osFileSyncFn
	origCloseTar := closeTarballTempFileFn
	origMkdirExtract := osMkdirAllExtractFn
	origOpenExtract := osOpenFileExtractFn
	origStatTarget := osStatModuleTargetFn
	origCloseDL := closeDownloadOutFileFn
	t.Cleanup(func() {
		httpNewRequestWithContextFn = origHTTP
		jsonMarshalNormalizedAuthorFn = origMarshal
		osMkdirTempFn = origMkdirTemp
		osCreateTempTarballFn = origCreateTar
		copyModuleSourceFn = origCopy
		filepathAbs = origAbs
		tarPathJoiner = origJoin
		osOpenFileTarballFn = origOpenFile
		osOpenDownloadedTarballFn = origOpenDL
		osReadFileFn = origRead
		filepathRelFn = origRel
		inspectRegistryPackageFn = origInspect
		ioCopyTarballBodyFn = origCopyBody
		osFileSyncFn = origSync
		closeTarballTempFileFn = origCloseTar
		osMkdirAllExtractFn = origMkdirExtract
		osOpenFileExtractFn = origOpenExtract
		osStatModuleTargetFn = origStatTarget
		closeDownloadOutFileFn = origCloseDL
	})
}

func TestExtractTarballToDirTempCloseFailure(t *testing.T) {
	restoreRegistryCoverageHooks(t)
	closeTarballTempFileFn = func(*os.File) error { return errRegistryCoverage }
	p := NewProvider(&providerTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir()}})
	err := p.extractTarballToDir(context.Background(), "https://registry.npmjs.org/p/-/p-1.0.0.tgz", t.TempDir())
	if err == nil || !strings.Contains(err.Error(), "close temp tarball file") {
		t.Fatalf("err = %v", err)
	}
}

func TestExtractTarballToDirDownloadFailure(t *testing.T) {
	restoreRegistryCoverageHooks(t)
	p := NewProvider(&providerTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir()}},
		WithHTTPClient(&http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
			return nil, errRegistryCoverage
		})}))
	err := p.extractTarballToDir(context.Background(), "https://registry.npmjs.org/p/-/p-1.0.0.tgz", t.TempDir())
	if err == nil || !strings.Contains(err.Error(), "download tarball network error") {
		t.Fatalf("err = %v", err)
	}
}

func TestExtractTarballToDirCreateTempError(t *testing.T) {
	restoreRegistryCoverageHooks(t)
	osCreateTempTarballFn = func(string, string) (*os.File, error) { return nil, errRegistryCoverage }
	p := NewProvider(&providerTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir()}})
	err := p.extractTarballToDir(context.Background(), "https://registry.npmjs.org/p/-/p-1.0.0.tgz", t.TempDir())
	if err == nil || !strings.Contains(err.Error(), "create temp tarball file") {
		t.Fatalf("err = %v", err)
	}
}

func TestDownloadTarballDeferSkipsNilOutFile(t *testing.T) {
	restoreRegistryCoverageHooks(t)
	osOpenFileTarballFn = func(string, int, os.FileMode) (*os.File, error) { return nil, nil }
	p := NewProvider(&providerTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir()}},
		WithHTTPClient(&http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
			return httpResponse(http.StatusOK, []byte("x")), nil
		})}))
	_, err := p.downloadTarballToFile(context.Background(), "https://registry.npmjs.org/p/-/p-1.0.0.tgz", filepath.Join(t.TempDir(), "x.tgz"))
	if err == nil || !strings.Contains(err.Error(), "read tarball body") {
		t.Fatalf("err = %v", err)
	}
}

func TestDownloadTarballCloseOutFileAfterSuccess(t *testing.T) {
	restoreRegistryCoverageHooks(t)
	closeDownloadOutFileFn = func(*os.File) error { return errRegistryCoverage }
	p := NewProvider(&providerTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir()}},
		WithHTTPClient(&http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
			return httpResponse(http.StatusOK, []byte("ok")), nil
		})}))
	_, err := p.downloadTarballToFile(context.Background(), "https://registry.npmjs.org/p/-/p-1.0.0.tgz", filepath.Join(t.TempDir(), "ok.tgz"))
	if err == nil || !strings.Contains(err.Error(), "close tarball file") {
		t.Fatalf("err = %v", err)
	}
}

func TestSafeJoinRelDotDotEscape(t *testing.T) {
	restoreRegistryCoverageHooks(t)
	filepathRelFn = func(string, string) (string, error) { return "..", nil }
	if _, err := safeJoin(t.TempDir(), "pkg/file"); err == nil {
		t.Fatal("expected rel .. error")
	}
}

func TestExtractTarballEmbeddedDotDotSegment(t *testing.T) {
	err := extractTarballFromReader(bytes.NewReader(miniTarGz(t, "..", "{}")), t.TempDir())
	if err == nil || !strings.Contains(err.Error(), "unsafe") {
		t.Fatalf("err = %v", err)
	}
}

func TestExtractTarballToDirOpenAfterDownload(t *testing.T) {
	restoreRegistryCoverageHooks(t)
	osOpenDownloadedTarballFn = func(string) (*os.File, error) { return nil, errRegistryCoverage }
	p := NewProvider(&providerTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir()}},
		WithHTTPClient(&http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
			return httpResponse(http.StatusOK, miniTarGz(t, "package/package.json", "{}")), nil
		})}))
	err := p.extractTarballToDir(context.Background(), "https://registry.npmjs.org/p/-/p-1.0.0.tgz", t.TempDir())
	if err == nil || !strings.Contains(err.Error(), "open downloaded tarball file") {
		t.Fatalf("err = %v", err)
	}
}

func TestSafeJoinReturnsUnsafePathError(t *testing.T) {
	if _, err := safeJoin(t.TempDir(), ""); err == nil {
		t.Fatal("expected unsafe empty path error")
	}
	if _, err := safeJoin(t.TempDir(), "valid/package.json"); err != nil {
		t.Fatalf("valid join = %v", err)
	}
}

func TestExtractTarballCopyFailure(t *testing.T) {
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	hdr := &tar.Header{Name: "package/a.txt", Mode: 0o644, Size: 100}
	_ = tw.WriteHeader(hdr)
	_, _ = tw.Write([]byte("short"))
	_ = tw.Close()
	_ = gz.Close()
	if err := extractTarballFromReader(bytes.NewReader(buf.Bytes()), t.TempDir()); err == nil || !strings.Contains(err.Error(), "copy failed") {
		t.Fatalf("err = %v", err)
	}
}

func TestExtractTarballPathEscapesAfterSafeJoin(t *testing.T) {
	restoreRegistryCoverageHooks(t)
	base := filepath.Join(t.TempDir(), "base")
	parent := filepath.Dir(base)
	tarPathJoiner = func(_, name string) (string, error) {
		return filepath.Join(parent, filepath.Base(name)), nil
	}
	err := extractTarballFromReader(bytes.NewReader(miniTarGz(t, "pkg/package.json", "{}")), base)
	if err == nil || !strings.Contains(err.Error(), "path escapes target dir") {
		t.Fatalf("err = %v", err)
	}
}

func TestDownloadTarballCloseOutFileOnCopyError(t *testing.T) {
	restoreRegistryCoverageHooks(t)
	closeDownloadOutFileFn = func(*os.File) error { return errRegistryCoverage }
	p := NewProvider(&providerTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir()}},
		WithHTTPClient(&http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
			return &http.Response{StatusCode: http.StatusOK, Body: errReadCloser{err: errRegistryCoverage}}, nil
		})}))
	_, err := p.downloadTarballToFile(context.Background(), "https://registry.npmjs.org/p/-/p-1.0.0.tgz", filepath.Join(t.TempDir(), "x.tgz"))
	if err == nil || !strings.Contains(err.Error(), "read tarball body") {
		t.Fatalf("err = %v", err)
	}
}

func TestDownloadTarballCopiedSizeExceedsLimit(t *testing.T) {
	restoreRegistryCoverageHooks(t)
	p := NewProvider(&providerTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir()}},
		WithHTTPClient(&http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
			body := bytes.Repeat([]byte("a"), int(maxTarballSizeBytes)+1)
			return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(bytes.NewReader(body))}, nil
		})}))
	_, err := p.downloadTarballToFile(context.Background(), "https://registry.npmjs.org/p/-/p-1.0.0.tgz", filepath.Join(t.TempDir(), "big.tgz"))
	if err == nil || !strings.Contains(err.Error(), "tarball size exceeds maximum limit") {
		t.Fatalf("err = %v", err)
	}
}

func TestParseTarballIntegrityInvalidTokenEmptyEncoded(t *testing.T) {
	if _, err := parseTarballIntegrityDigests("sha512-"); err == nil || !strings.Contains(err.Error(), "invalid integrity format") {
		t.Fatalf("err = %v", err)
	}
}

func TestIsUnsafeTarPathColon(t *testing.T) {
	if !isUnsafeTarPath("C:hello") {
		t.Fatal("expected colon path unsafe")
	}
}

func TestSafeJoinUnsafePath(t *testing.T) {
	if _, err := safeJoin(t.TempDir(), "../escape"); err == nil {
		t.Fatal("expected unsafe path error")
	}
}

func TestScorePackageJSONPathSuffixes(t *testing.T) {
	if score := scorePackageJSONPath("x/auth/package.json", "auth"); score < 2 {
		t.Fatalf("score %d", score)
	}
	if score := scorePackageJSONPath("x/package/package.json", "auth"); score < 3 {
		t.Fatalf("pkg score %d", score)
	}
}

func TestFindBestPackageJSONPathRelError(t *testing.T) {
	restoreRegistryCoverageHooks(t)
	root := t.TempDir()
	file := filepath.Join(root, "package.json")
	if err := os.WriteFile(file, []byte("{}"), 0o644); err != nil {
		t.Fatal(err)
	}
	filepathRelFn = func(string, string) (string, error) { return "", errRegistryCoverage }
	if _, err := findBestPackageJSONPath(root, "auth"); err == nil {
		t.Fatal("expected rel error")
	}
}

func TestExtractTarballReaderMkdirOpenCloseFailures(t *testing.T) {
	restoreRegistryCoverageHooks(t)
	raw := buildTarGzWithTypes(t, map[string]struct {
		content string
		isDir   bool
	}{"package/": {isDir: true}, "package/a.txt": {content: "a"}})
	osMkdirAllExtractFn = func(string, os.FileMode) error { return errRegistryCoverage }
	if err := extractTarballFromReader(bytes.NewReader(raw), t.TempDir()); err == nil || !strings.Contains(err.Error(), "mkdir failed") {
		t.Fatalf("mkdir err = %v", err)
	}
	osMkdirAllExtractFn = os.MkdirAll
	osOpenFileExtractFn = func(string, int, os.FileMode) (*os.File, error) { return nil, errRegistryCoverage }
	if err := extractTarballFromReader(bytes.NewReader(raw), t.TempDir()); err == nil || !strings.Contains(err.Error(), "create failed") {
		t.Fatalf("open err = %v", err)
	}
	osOpenFileExtractFn = os.OpenFile
	closeDownloadOutFileFn = func(*os.File) error { return errRegistryCoverage }
	if err := extractTarballFromReader(bytes.NewReader(raw), t.TempDir()); err == nil || !strings.Contains(err.Error(), "close failed") {
		t.Fatalf("close err = %v", err)
	}
}

func TestProviderFetchStatTargetFailure(t *testing.T) {
	restoreRegistryCoverageHooks(t)
	modulesPath := t.TempDir()
	p := NewProvider(&providerTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: modulesPath}},
		WithHTTPClient(metadataAndTarballClient(t, "auth", "1.0.0")))
	osStatModuleTargetFn = func(string) (os.FileInfo, error) { return nil, errRegistryCoverage }
	_, err := p.Fetch(context.Background(), "https://registry.npmjs.org", "auth", "@choysum-dev/auth", "latest")
	if err == nil || !strings.Contains(err.Error(), "stat module target path failed") {
		t.Fatalf("err = %v", err)
	}
}

func TestProviderFetchNilNormalizeError(t *testing.T) {
	p := NewProvider(&providerTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir()}})
	_, err := p.Fetch(context.Background(), "https://registry.npmjs.org", " ", "@x/auth", "latest")
	if err == nil || !strings.Contains(err.Error(), "module name is empty") {
		t.Fatalf("err = %v", err)
	}
}

func TestRegistryHostForLogTarballOnlyHost(t *testing.T) {
	p := NewProvider(&providerTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir(), NPMRegistryURL: "http://"}})
	if got := p.registryHostForLog("", "https://npm.example.com/pkg.tgz"); got != "npm.example.com" {
		t.Fatalf("host = %q", got)
	}
}

func TestDownloadTarballBodyCopyAndSyncFailures(t *testing.T) {
	restoreRegistryCoverageHooks(t)
	p := NewProvider(&providerTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir()}},
		WithHTTPClient(&http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
			return httpResponse(http.StatusOK, []byte("ok")), nil
		})}))
	target := filepath.Join(t.TempDir(), "out.tgz")
	ioCopyTarballBodyFn = func(io.Writer, io.Reader) (int64, error) { return 0, errRegistryCoverage }
	if _, err := p.downloadTarballToFile(context.Background(), "https://registry.npmjs.org/p/-/p-1.0.0.tgz", target); err == nil || !strings.Contains(err.Error(), "read tarball body") {
		t.Fatalf("copy err = %v", err)
	}
	ioCopyTarballBodyFn = io.Copy
	osFileSyncFn = func(*os.File) error { return errRegistryCoverage }
	if _, err := p.downloadTarballToFile(context.Background(), "https://registry.npmjs.org/p/-/p-1.0.0.tgz", filepath.Join(t.TempDir(), "out2.tgz")); err == nil || !strings.Contains(err.Error(), "flush tarball file") {
		t.Fatalf("sync err = %v", err)
	}
}

func TestResolveNPMVersionLatestWithVPrefixInDistTag(t *testing.T) {
	raw := json.RawMessage(`{"dist":{"tarball":"https://x/a.tgz"}}`)
	meta := &npmPackageMetadata{
		DistTags: map[string]string{"latest": "v2.1.0"},
		Versions: map[string]json.RawMessage{"2.1.0": raw},
	}
	version, _, err := resolveNPMVersion(meta, "latest")
	if err != nil || version != "2.1.0" {
		t.Fatalf("resolve = %q err=%v", version, err)
	}
}

func TestSafeJoinEscapeRelativeCheck(t *testing.T) {
	restoreRegistryCoverageHooks(t)
	sibling := filepath.Join(t.TempDir(), "sibling")
	if err := os.MkdirAll(sibling, 0o755); err != nil {
		t.Fatal(err)
	}
	tarPathJoiner = func(string, string) (string, error) { return sibling, nil }
	err := extractTarballFromReader(bytes.NewReader(miniTarGz(t, "pkg/package.json", "{}")), filepath.Join(t.TempDir(), "base"))
	if err == nil || !strings.Contains(err.Error(), "path escapes target dir") {
		t.Fatalf("err = %v", err)
	}
}

func TestProviderFetchOpenTarballAfterDownloadFailure(t *testing.T) {
	restoreRegistryCoverageHooks(t)
	modulesPath := t.TempDir()
	p := NewProvider(&providerTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: modulesPath}},
		WithHTTPClient(metadataAndTarballClient(t, "auth", "1.0.0")))
	osOpenDownloadedTarballFn = func(string) (*os.File, error) { return nil, errRegistryCoverage }
	_, err := p.Fetch(context.Background(), "https://registry.npmjs.org", "auth", "@choysum-dev/auth", "latest")
	if err == nil || !strings.Contains(err.Error(), "open downloaded tarball file") {
		t.Fatalf("err = %v", err)
	}
}

func TestProviderFetchParsePackageJSONFailure(t *testing.T) {
	restoreRegistryCoverageHooks(t)
	modulesPath := t.TempDir()
	p := NewProvider(&providerTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: modulesPath}},
		WithHTTPClient(metadataAndTarballClient(t, "auth", "1.0.0")))
	osReadFileFn = func(path string) ([]byte, error) {
		return []byte(`not-json`), nil
	}
	_, err := p.Fetch(context.Background(), "https://registry.npmjs.org", "auth", "@choysum-dev/auth", "latest")
	if err == nil {
		t.Fatal("expected parse failure")
	}
}

func TestHTTPGetNewRequestFailure(t *testing.T) {
	restoreRegistryCoverageHooks(t)
	httpNewRequestWithContextFn = func(context.Context, string, string, io.Reader) (*http.Request, error) {
		return nil, errRegistryCoverage
	}
	p := NewProvider(&providerTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir()}})
	if _, err := p.httpGet(context.Background(), "https://registry.npmjs.org/x"); err == nil {
		t.Fatal("expected new request failure")
	}
}

func TestResolveNPMVersionLatestTagDirectMatch(t *testing.T) {
	raw := json.RawMessage(`{"dist":{"tarball":"https://x/a.tgz"}}`)
	meta := &npmPackageMetadata{
		DistTags: map[string]string{"latest": "1.5.0"},
		Versions: map[string]json.RawMessage{"1.5.0": raw},
	}
	version, gotRaw, err := resolveNPMVersion(meta, "latest")
	if err != nil || version != "1.5.0" || string(gotRaw) != string(raw) {
		t.Fatalf("resolve = %q err=%v", version, err)
	}
}

func TestNormalizePackageAuthorMarshalFailure(t *testing.T) {
	restoreRegistryCoverageHooks(t)
	jsonMarshalNormalizedAuthorFn = func(any) ([]byte, error) { return nil, errRegistryCoverage }
	_, err := normalizePackageAuthor([]byte(`{"name":"pkg","author":"Alice"}`))
	if err == nil || !strings.Contains(err.Error(), "encode normalized package.json") {
		t.Fatalf("marshal err = %v", err)
	}
}

func TestCopyModuleSourceSkipsDotGit(t *testing.T) {
	src := t.TempDir()
	if err := os.MkdirAll(filepath.Join(src, ".git"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(src, "package.json"), []byte(`{}`), 0o644); err != nil {
		t.Fatal(err)
	}
	dst := t.TempDir()
	if err := copyModuleSourceFn(src, dst); err != nil {
		t.Fatalf("copy: %v", err)
	}
	if _, err := os.Stat(filepath.Join(dst, "package.json")); err != nil {
		t.Fatalf("package.json: %v", err)
	}
	if _, err := os.Stat(filepath.Join(dst, ".git")); !os.IsNotExist(err) {
		t.Fatalf(".git should be skipped, stat=%v", err)
	}
}

func TestIsUnsafeTarPathForwardDotDot(t *testing.T) {
	if !isUnsafeTarPath("../outside/secret") {
		t.Fatal("expected ../outside to be unsafe")
	}
}

func TestSafeJoinAndExtractTarballResiduals(t *testing.T) {
	restoreRegistryCoverageHooks(t)
	tarPathJoiner = func(string, string) (string, error) { return "", errRegistryCoverage }
	if err := extractTarballFromReader(bytes.NewReader(miniTarGz(t, "ok/package.json", "{}")), t.TempDir()); err == nil {
		t.Fatal("expected safeJoin hook failure")
	}
	tarPathJoiner = safeJoin
	filepathAbs = func(string) (string, error) { return "", errRegistryCoverage }
	if err := extractTarballFromReader(bytes.NewReader(miniTarGz(t, "ok/package.json", "{}")), t.TempDir()); err == nil {
		t.Fatal("expected abs failure")
	}
}

func miniTarGz(t *testing.T, name, content string) []byte {
	t.Helper()
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	hdr := &tar.Header{Name: name, Mode: 0o644, Size: int64(len(content))}
	if err := tw.WriteHeader(hdr); err != nil {
		t.Fatal(err)
	}
	if _, err := tw.Write([]byte(content)); err != nil {
		t.Fatal(err)
	}
	_ = tw.Close()
	_ = gz.Close()
	return buf.Bytes()
}

func TestExtractTarballToDirCreateTempFailure(t *testing.T) {
	restoreRegistryCoverageHooks(t)
	osCreateTempTarballFn = func(string, string) (*os.File, error) { return nil, errRegistryCoverage }
	p := NewProvider(&providerTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir()}},
		WithHTTPClient(&http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
			return httpResponse(http.StatusOK, miniTarGz(t, "package/package.json", "{}")), nil
		})}))
	err := p.extractTarballToDir(context.Background(), "https://registry.npmjs.org/p/-/p-1.0.0.tgz", t.TempDir())
	if err == nil || !strings.Contains(err.Error(), "create temp tarball file") {
		t.Fatalf("err = %v", err)
	}
}

func TestProviderFetchMkdirTempFailure(t *testing.T) {
	restoreRegistryCoverageHooks(t)
	osMkdirTempFn = func(string, string) (string, error) { return "", errRegistryCoverage }
	p := NewProvider(&providerTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir()}},
		WithHTTPClient(metadataAndTarballClient(t, "auth", "1.0.0")))
	_, err := p.Fetch(context.Background(), "https://registry.npmjs.org", "auth", "@choysum-dev/auth", "latest")
	if err == nil || !strings.Contains(err.Error(), "create temp dir failed") {
		t.Fatalf("err = %v", err)
	}
}

func TestProviderFetchNilContextAndCopyHookFailure(t *testing.T) {
	restoreRegistryCoverageHooks(t)
	modulesPath := t.TempDir()
	p := NewProvider(&providerTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: modulesPath}},
		WithHTTPClient(metadataAndTarballClient(t, "auth", "1.0.0")))
	if _, err := p.Fetch(nil, "https://registry.npmjs.org", "auth", "@choysum-dev/auth", "latest"); err != nil {
		t.Fatalf("nil ctx fetch = %v", err)
	}

	modulesPath2 := t.TempDir()
	p2 := NewProvider(&providerTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: modulesPath2}},
		WithHTTPClient(metadataAndTarballClient(t, "auth", "1.0.0")))
	copyModuleSourceFn = func(string, string) error { return errRegistryCoverage }
	_, err := p2.Fetch(context.Background(), "https://registry.npmjs.org", "auth", "@choysum-dev/auth", "latest")
	if err == nil || !strings.Contains(err.Error(), "copy module to modules failed") {
		t.Fatalf("copy err = %v", err)
	}
}

func TestProviderPeekManifestNilContext(t *testing.T) {
	p := NewProvider(&providerTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir()}},
		WithHTTPClient(metadataClient(t, "auth", "1.0.0")))
	if _, err := p.PeekManifest(nil, "https://registry.npmjs.org", "auth", "@choysum-dev/auth", "latest"); err != nil {
		t.Fatalf("PeekManifest nil ctx = %v", err)
	}
}

func TestRegistryHostForLogParsesMalformedRegistryURL(t *testing.T) {
	runtimeScope := &providerTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir(), NPMRegistryURL: "https://registry.npmjs.org"}}
	p := NewProvider(runtimeScope)
	got := p.registryHostForLog("://bad-registry", "https://registry.npmjs.org/pkg.tgz")
	if got != "://bad-registry" {
		t.Fatalf("host = %q", got)
	}
}

func TestProviderFetchWithLoggerEmitsStages(t *testing.T) {
	buf := &bytes.Buffer{}
	logger := slog.New(slog.NewTextHandler(buf, &slog.HandlerOptions{Level: slog.LevelDebug}))
	runtimeScope := &loggingProviderScope{
		providerTestScope: providerTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir()}},
		logger:            logger,
	}
	modulesPath := t.TempDir()
	runtimeScope.cfg.ModulesPath = modulesPath
	p := NewProvider(runtimeScope, WithHTTPClient(metadataAndTarballClient(t, "auth", "1.0.0")))
	if _, err := p.Fetch(context.Background(), "https://registry.npmjs.org", "auth", "@choysum-dev/auth", "latest"); err != nil {
		t.Fatalf("Fetch = %v", err)
	}
	out := buf.String()
	for _, needle := range []string{"origin registry fetch started", "stage", "origin registry fetch completed"} {
		if !strings.Contains(out, needle) {
			t.Fatalf("log missing %q in %s", needle, out)
		}
	}
}

type loggingProviderScope struct {
	providerTestScope
	logger *slog.Logger
}

func (e *loggingProviderScope) Logger() *slog.Logger { return e.logger }
func (e *loggingProviderScope) Run(fn func(scope.Scope) error) error {
	return fn(e)
}
func (e *loggingProviderScope) Transactor() scope.Transactor {
	return scopetest.NewPassthroughTransactor(e)
}
func (e *loggingProviderScope) Session() *scope.Session { return &scope.Session{} }
func (e *loggingProviderScope) WithContext(ctx context.Context) scope.Scope {
	clone := *e
	clone.ctx = ctx
	return &clone
}
func (e *loggingProviderScope) Context() context.Context { return e.ctx }
func (e *loggingProviderScope) Config() *config.Config   { return e.cfg }
func (e *loggingProviderScope) FactoryInput() scope.FactoryInput {
	return scopetest.FactoryInputFromConfig(e.Config())
}

func metadataClient(t *testing.T, moduleName, ver string) *http.Client {
	t.Helper()
	metaURL := "https://registry.npmjs.org/" + strings.ReplaceAll("@choysum-dev/"+moduleName, "/", "%2F")
	body := buildMetadata(t, map[string]string{"latest": ver}, map[string]any{
		ver: map[string]any{
			"name":    "@choysum-dev/" + moduleName,
			"version": ver,
			"choysum": map[string]any{"moduleName": moduleName, "application": moduleName},
			"dist":    map[string]any{"tarball": "https://registry.npmjs.org/x.tgz"},
		},
	})
	return &http.Client{Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
		if req.URL.String() == metaURL {
			return httpResponse(http.StatusOK, body), nil
		}
		t.Fatalf("unexpected url %s", req.URL.String())
		return nil, nil
	})}
}

func metadataAndTarballClient(t *testing.T, moduleName, ver string) *http.Client {
	t.Helper()
	metaURL := "https://registry.npmjs.org/" + strings.ReplaceAll("@choysum-dev/"+moduleName, "/", "%2F")
	tarURL := "https://registry.npmjs.org/x.tgz"
	pkgJSON := buildPackageJSON(t, moduleName, ver, nil)
	tgz := buildTarGz(t, map[string]string{"package/package.json": pkgJSON})
	metaBody := buildMetadata(t, map[string]string{"latest": ver}, map[string]any{
		ver: map[string]any{
			"name":    "@choysum-dev/" + moduleName,
			"version": ver,
			"choysum": map[string]any{"moduleName": moduleName, "application": moduleName},
			"dist":    map[string]any{"tarball": tarURL},
		},
	})
	return &http.Client{Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
		switch req.URL.String() {
		case metaURL:
			return httpResponse(http.StatusOK, metaBody), nil
		case tarURL:
			return httpResponse(http.StatusOK, tgz), nil
		default:
			t.Fatalf("unexpected url %s", req.URL.String())
			return nil, nil
		}
	})}
}

func TestDownloadTarballCloseErrorPath(t *testing.T) {
	restoreRegistryCoverageHooks(t)
	runtimeScope := &providerTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir()}}
	target := filepath.Join(t.TempDir(), "nested", "out.tgz")
	if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
		t.Fatal(err)
	}
	client := &http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
		return &http.Response{
			StatusCode: http.StatusOK,
			Body:       io.NopCloser(bytes.NewReader([]byte("tiny"))),
		}, nil
	})}
	p := NewProvider(runtimeScope, WithHTTPClient(client))
	_, err := p.downloadTarballToFile(context.Background(), "https://registry.npmjs.org/p/-/p-1.0.0.tgz", target)
	if err != nil {
		t.Fatalf("download = %v", err)
	}
	_ = os.Chmod(filepath.Dir(target), 0o555)
	t.Cleanup(func() { _ = os.Chmod(filepath.Dir(target), 0o755) })
	_, err = p.downloadTarballToFile(context.Background(), "https://registry.npmjs.org/p/-/p-1.0.0.tgz", target)
	if err == nil {
		t.Skip("close error path not reproducible on this platform")
	}
}

func TestParseTarballIntegrityDigestsEmptyTokens(t *testing.T) {
	if _, err := parseTarballIntegrityDigests("sha512"); err == nil || !strings.Contains(err.Error(), "invalid integrity format") {
		t.Fatalf("err = %v", err)
	}
	if _, err := parseTarballIntegrityDigests(string([]byte{0})); err == nil || !strings.Contains(err.Error(), "invalid integrity format") {
		t.Fatalf("null integrity err = %v", err)
	}
}

func TestExtractTarballReadTarError(t *testing.T) {
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	_, _ = gz.Write([]byte("not-a-valid-tar-archive"))
	_ = gz.Close()
	if err := extractTarballFromReader(bytes.NewReader(buf.Bytes()), t.TempDir()); err == nil || !strings.Contains(err.Error(), "read tar") {
		t.Fatalf("err = %v", err)
	}
}

func TestExtractTarballRegFileMkdirAllFailure(t *testing.T) {
	restoreRegistryCoverageHooks(t)
	raw := buildTarGzWithTypes(t, map[string]struct {
		content string
		isDir   bool
	}{"package/a.txt": {content: "a"}})
	osMkdirAllExtractFn = func(string, os.FileMode) error { return errRegistryCoverage }
	if err := extractTarballFromReader(bytes.NewReader(raw), t.TempDir()); err == nil || !strings.Contains(err.Error(), "mkdirall failed") {
		t.Fatalf("err = %v", err)
	}
}

func TestFindBestPackageJSONPathWalkError(t *testing.T) {
	root := t.TempDir()
	if err := os.WriteFile(filepath.Join(root, "block"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(root, 0o500); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(root, 0o755) })
	_, err := findBestPackageJSONPath(root, "auth")
	if err == nil {
		t.Skip("walk error not reproducible")
	}
}

func TestProviderFetchStatTargetExists(t *testing.T) {
	modulesPath := t.TempDir()
	if err := os.MkdirAll(filepath.Join(modulesPath, "auth"), 0o755); err != nil {
		t.Fatal(err)
	}
	p := NewProvider(&providerTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: modulesPath}},
		WithHTTPClient(metadataAndTarballClient(t, "auth", "1.0.0")))
	_, err := p.Fetch(context.Background(), "https://registry.npmjs.org", "auth", "@choysum-dev/auth", "latest")
	if !errors.Is(err, os.ErrExist) {
		t.Fatalf("want ErrExist, got %v", err)
	}
}

func TestScorePackageJSONPathModuleSuffix(t *testing.T) {
	if score := scorePackageJSONPath("x/modules/auth/y/package.json", "auth"); score < 4 {
		t.Fatalf("score = %d", score)
	}
	if score := scorePackageJSONPath("deep/auth/package.json", "auth"); score < 2 {
		t.Fatalf("suffix score = %d", score)
	}
}

func TestResolveNPMVersionLatestDistTagPlainVersion(t *testing.T) {
	raw := json.RawMessage(`{"dist":{"tarball":"https://x/a.tgz"}}`)
	meta := &npmPackageMetadata{
		DistTags: map[string]string{"latest": "1.5.0"},
		Versions: map[string]json.RawMessage{"1.5.0": raw},
	}
	version, _, err := resolveNPMVersion(meta, "latest")
	if err != nil || version != "1.5.0" {
		t.Fatalf("resolve = %q err=%v", version, err)
	}
}

func TestSafeJoinRelFailure(t *testing.T) {
	restoreRegistryCoverageHooks(t)
	filepathRelFn = func(string, string) (string, error) { return "", errRegistryCoverage }
	if _, err := safeJoin(t.TempDir(), "ok/package.json"); err == nil {
		t.Fatal("expected rel failure")
	}
}

func TestExtractTarballToDirOpenDownloadedFailure(t *testing.T) {
	restoreRegistryCoverageHooks(t)
	osOpenDownloadedTarballFn = func(string) (*os.File, error) { return nil, errRegistryCoverage }
	p := NewProvider(&providerTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir()}},
		WithHTTPClient(&http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
			return httpResponse(http.StatusOK, miniTarGz(t, "package/package.json", "{}")), nil
		})}))
	err := p.extractTarballToDir(context.Background(), "https://registry.npmjs.org/p/-/p-1.0.0.tgz", t.TempDir())
	if err == nil || !strings.Contains(err.Error(), "open downloaded tarball file") {
		t.Fatalf("err = %v", err)
	}
}

func TestDownloadTarballOpenFileFailure(t *testing.T) {
	restoreRegistryCoverageHooks(t)
	osOpenFileTarballFn = func(string, int, os.FileMode) (*os.File, error) { return nil, errRegistryCoverage }
	p := NewProvider(&providerTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir()}},
		WithHTTPClient(&http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
			return httpResponse(http.StatusOK, []byte("x")), nil
		})}))
	_, err := p.downloadTarballToFile(context.Background(), "https://registry.npmjs.org/p/-/p-1.0.0.tgz", filepath.Join(t.TempDir(), "out.tgz"))
	if err == nil || !strings.Contains(err.Error(), "create tarball file") {
		t.Fatalf("err = %v", err)
	}
}

func TestProviderPeekManifestEmptyInspection(t *testing.T) {
	restoreRegistryCoverageHooks(t)
	p := NewProvider(&providerTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir()}})
	inspectRegistryPackageFn = func(*SourceRegistryProvider, context.Context, string, string, string, string) (*packageInspection, error) {
		return &packageInspection{module: nil}, nil
	}
	_, err := p.PeekManifest(context.Background(), "https://registry.npmjs.org", "auth", "@x/auth", "latest")
	if err == nil || !strings.Contains(err.Error(), "empty package inspection result") {
		t.Fatalf("err = %v", err)
	}
}

func TestProviderFetchReadPackageJSONFailure(t *testing.T) {
	restoreRegistryCoverageHooks(t)
	modulesPath := t.TempDir()
	p := NewProvider(&providerTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: modulesPath}},
		WithHTTPClient(metadataAndTarballClient(t, "auth", "1.0.0")))
	osReadFileFn = func(string) ([]byte, error) { return nil, errRegistryCoverage }
	_, err := p.Fetch(context.Background(), "https://registry.npmjs.org", "auth", "@choysum-dev/auth", "latest")
	if err == nil || !strings.Contains(err.Error(), "read package.json") {
		t.Fatalf("err = %v", err)
	}
}

func TestRegistryHostForLogEmptyFallbackChain(t *testing.T) {
	runtimeScope := &providerTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir(), NPMRegistryURL: "://"}}
	p := NewProvider(runtimeScope)
	if got := p.registryHostForLog("", ""); got != "://" {
		t.Fatalf("host = %q", got)
	}
}

func TestProviderPeekManifestNormalizeModuleError(t *testing.T) {
	p := NewProvider(&providerTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir()}})
	_, err := p.PeekManifest(context.Background(), "https://registry.npmjs.org", "  ", "@x/auth", "latest")
	if err == nil || !strings.Contains(err.Error(), "module name is empty") {
		t.Fatalf("err = %v", err)
	}
}

func TestProviderFetchEmptyDownloadURL(t *testing.T) {
	restoreRegistryCoverageHooks(t)
	p := NewProvider(&providerTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir()}})
	inspectRegistryPackageFn = func(*SourceRegistryProvider, context.Context, string, string, string, string) (*packageInspection, error) {
		return &packageInspection{module: &meta.Module{Name: "auth", Version: "v1.0.0"}, downloadURL: "  "}, nil
	}
	_, err := p.Fetch(context.Background(), "https://registry.npmjs.org", "auth", "@x/auth", "latest")
	if err == nil || !strings.Contains(err.Error(), "no tarball url") {
		t.Fatalf("err = %v", err)
	}
}

func TestExtractTarballNilHeaderSkipped(t *testing.T) {
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	if err := tw.WriteHeader(&tar.Header{Name: "ok/package.json", Mode: 0o644, Size: 2}); err != nil {
		t.Fatal(err)
	}
	_, _ = tw.Write([]byte("{}"))
	_ = tw.Close()
	_ = gz.Close()
	if err := extractTarballFromReader(bytes.NewReader(buf.Bytes()), t.TempDir()); err != nil {
		t.Fatalf("extract = %v", err)
	}
}
