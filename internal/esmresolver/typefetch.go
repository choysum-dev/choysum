// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package esmresolver

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/tailscale/hujson"

	tsast "github.com/buke/typescript-go-internal/v7/pkg/ast"
	tscore "github.com/buke/typescript-go-internal/v7/pkg/core"
	logutil "github.com/choysum-dev/choysum/internal/logger"
)

// Test seams (overridden in unit tests to force error branches).
var filepathAbs = filepath.Abs
var filepathRel = filepath.Rel
var osGetwd = os.Getwd

var (
	typeFetchNewProgressLineFn      = logutil.NewProgressLine
	typeFetchProgressIsTTYFn        = func(line *logutil.ProgressLine) bool { return line != nil && line.IsTTY() }
	esmTypeURLPathSegmentsFn        = func(path string) []string { return strings.Split(path, "/") }
	inferTypeDiscoveryFallbackURLFn = inferTypeDiscoveryFallbackURL
)

// TypeFetchResult holds the outcome of a type fetch operation.
type TypeFetchResult struct {
	Package    string
	Version    string
	CachedPath string
	FromCache  bool
}

// CompilerTypeRootLink binds a tsconfig compilerOptions.types entry to the
// fetched cached declaration file so typeRoots can expose it without
// depending on node_modules/@types lookup.
type CompilerTypeRootLink struct {
	TypeName   string
	CachedPath string
}

// TypeFetchModuleStats summarizes one module fetch run.
//
// Direct* fields are counts over direct dependency targets from package.json.
// Transitive* fields are counts over recursively fetched/imported type files.
type TypeFetchModuleStats struct {
	DirectTargets     int
	DirectCached      int
	DirectFetched     int
	DirectReused      int
	DirectFailed      int
	TransitiveCached  int
	TransitiveFetched int
}

const defaultTypeFetchRequestTimeout = 30 * time.Second
const defaultTypeFetchParallelism = 16
const maxTypeFetchDownloadBytes int64 = 10 * 1024 * 1024
const defaultTypeFetchTransitiveRetryAttempts = 2

var typeFetchRequestTimeout = defaultTypeFetchRequestTimeout

type visitEntry struct {
	ch      chan struct{}
	success bool
}

type typeFetchState struct {
	requestSem chan struct{}
	visitedMu  sync.Mutex
	visited    map[string]*visitEntry
}

func writeTypeFetchProgressLine(message string) {
	message = strings.TrimSpace(message)
	if message == "" {
		return
	}
	line := typeFetchNewProgressLineFn(os.Stderr)
	if line != nil && typeFetchProgressIsTTYFn(line) {
		line.Done("", message)
		return
	}
	fmt.Fprintln(os.Stderr, message)
}

func beginTypeFetchTransitiveProgress(ctx context.Context, rootPkg string, total int, topLevel bool) (func(int), func()) {
	if total < 200 || !topLevel {
		return func(int) {}, func() {}
	}
	if ctx == nil {
		ctx = context.Background()
	}
	rootPkg = strings.TrimSpace(rootPkg)
	if rootPkg == "" {
		rootPkg = "unknown"
	}
	messageFor := func(completed int) string {
		return fmt.Sprintf("%s: fetching transitive types (%d/%d)", rootPkg, completed, total)
	}

	ticker := logutil.ProgressTickerFromContext(ctx)
	ownsTicker := false
	if ticker == nil {
		progressLine := typeFetchNewProgressLineFn(os.Stderr)
		if progressLine != nil && typeFetchProgressIsTTYFn(progressLine) {
			ticker = logutil.NewProgressTicker(progressLine, logutil.ProgressTickerOptions{Interval: 120 * time.Millisecond})
			ownsTicker = true
		}
	}
	if ticker != nil {
		ticker.SetMessage(messageFor(0))
		return func(completed int) {
				ticker.SetMessage(messageFor(completed))
			}, func() {
				if !ownsTicker {
					return
				}
				ticker.Clear()
				ticker.Stop()
			}
	}

	writeTypeFetchProgressLine(fmt.Sprintf("[esm-type-fetch] info: %s has %d transitive type imports", rootPkg, total))
	return func(completed int) {
		if completed > 0 && completed%200 == 0 {
			writeTypeFetchProgressLine(fmt.Sprintf("[esm-type-fetch] info: %s transitive progress %d/%d", rootPkg, completed, total))
		}
	}, func() {}
}

// TypeFetchSession shares fetch state across multiple module fetch calls.
// Reusing one session avoids redundant transitive traversals in a single run.
// Calls are serialized per session to avoid cross-call wait cycles when the
// same session is shared by multiple goroutines.
type TypeFetchSession struct {
	mu    sync.Mutex
	state *typeFetchState
}

func NewTypeFetchSession(parallelism int) *TypeFetchSession {
	return &TypeFetchSession{state: newTypeFetchState(parallelism)}
}

func (s *TypeFetchSession) FetchTypesForModule(ctx context.Context, client *http.Client, upstream, typesDir, moduleDir string) ([]TypeFetchResult, error) {
	results, _, err := s.FetchTypesForModuleWithStats(ctx, client, upstream, typesDir, moduleDir)
	return results, err
}

func (s *TypeFetchSession) FetchTypesForModuleWithStats(ctx context.Context, client *http.Client, upstream, typesDir, moduleDir string) ([]TypeFetchResult, TypeFetchModuleStats, error) {
	if s == nil {
		return fetchTypesForModuleWithStateAndStats(ctx, client, upstream, typesDir, moduleDir, nil)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.state == nil {
		return fetchTypesForModuleWithStateAndStats(ctx, client, upstream, typesDir, moduleDir, nil)
	}
	return fetchTypesForModuleWithStateAndStats(ctx, client, upstream, typesDir, moduleDir, s.state)
}

func newTypeFetchState(parallelism int) *typeFetchState {
	if parallelism <= 0 {
		parallelism = defaultTypeFetchParallelism
	}

	return &typeFetchState{
		requestSem: make(chan struct{}, parallelism),
		visited:    make(map[string]*visitEntry),
	}
}

func (s *typeFetchState) acquireVisit(url string) (bool, func(bool)) {
	if s == nil {
		return true, func(bool) {}
	}

	s.visitedMu.Lock()
	entry, ok := s.visited[url]
	if ok {
		s.visitedMu.Unlock()
		// Another goroutine is already fetching this URL.
		// Skip instead of blocking, otherwise concurrent sibling
		// traversals that share transitive dependencies can deadlock:
		// goroutine A waits for B via acquireVisit, while B waits
		// for A's child goroutine via WaitGroup.
		// The other goroutine will populate the cache; subsequent
		// runs (or other top-level packages) will pick it up from
		// the cache without reaching acquireVisit.
		return false, func(bool) {}
	}

	entry = &visitEntry{ch: make(chan struct{})}
	s.visited[url] = entry
	s.visitedMu.Unlock()

	var once sync.Once
	return true, func(success bool) {
		once.Do(func() {
			s.visitedMu.Lock()
			entry.success = success
			if !success {
				delete(s.visited, url)
			}
			close(entry.ch)
			s.visitedMu.Unlock()
		})
	}
}

func (s *typeFetchState) withRequestSlot(run func() error) error {
	return s.withRequestSlotContext(context.Background(), run)
}

func (s *typeFetchState) withRequestSlotContext(ctx context.Context, run func() error) error {
	if ctx == nil {
		ctx = context.Background()
	}
	if s == nil || s.requestSem == nil {
		return run()
	}

	select {
	case s.requestSem <- struct{}{}:
	case <-ctx.Done():
		return ctx.Err()
	}
	defer func() { <-s.requestSem }()
	return run()
}

// NewTypeFetchHTTPClient builds an HTTP client tuned for resilient type fetch.
func NewTypeFetchHTTPClient(timeout time.Duration) *http.Client {
	if timeout <= 0 {
		timeout = typeFetchRequestTimeout
	}

	transport := &http.Transport{
		Proxy: http.ProxyFromEnvironment,
		DialContext: (&net.Dialer{
			Timeout:   10 * time.Second,
			KeepAlive: 30 * time.Second,
		}).DialContext,
		ForceAttemptHTTP2:     true,
		MaxIdleConns:          100,
		IdleConnTimeout:       90 * time.Second,
		TLSHandshakeTimeout:   10 * time.Second,
		ExpectContinueTimeout: 1 * time.Second,
		ResponseHeaderTimeout: 15 * time.Second,
	}

	return &http.Client{
		Timeout:   timeout,
		Transport: transport,
	}
}

// PackageJSON represents the subset of package.json fields needed for
// dependency extraction.
type PackageJSON struct {
	Dependencies     map[string]string `json:"dependencies"`
	PeerDependencies map[string]string `json:"peerDependencies"`
}

// ReadPackageJSON reads and parses a package.json file.
func ReadPackageJSON(path string) (*PackageJSON, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("read package.json: %w", err)
	}
	var pkg PackageJSON
	if err := json.Unmarshal(data, &pkg); err != nil {
		return nil, fmt.Errorf("parse package.json: %w", err)
	}
	return &pkg, nil
}

// CollectDependencies extracts all dependency names from package.json.
// Merges dependencies and peerDependencies.
func (p *PackageJSON) CollectDependencies() map[string]string {
	deps := make(map[string]string)
	for name, ver := range p.Dependencies {
		deps[name] = ver
	}
	for name, ver := range p.PeerDependencies {
		if _, ok := deps[name]; !ok {
			deps[name] = ver
		}
	}
	return deps
}

// FetchTypeDefinition resolves the .d.ts URL for a package and downloads it
// to the type cache directory. Returns the cached file path and all transitive
// type dependencies that were fetched.
func FetchTypeDefinition(client *http.Client, upstream, typesDir, pkg, version string) (*TypeFetchResult, []TypeFetchResult, error) {
	return FetchTypeDefinitionContext(context.Background(), client, upstream, typesDir, pkg, version)
}

// FetchTypeDefinitionContext is FetchTypeDefinition with an explicit context for
// discovery/download cancellation.
func FetchTypeDefinitionContext(ctx context.Context, client *http.Client, upstream, typesDir, pkg, version string) (*TypeFetchResult, []TypeFetchResult, error) {
	if client == nil {
		client = NewTypeFetchHTTPClient(typeFetchRequestTimeout)
	}

	state := newTypeFetchState(defaultTypeFetchParallelism)
	return fetchTypeDefinitionWithState(ctx, client, upstream, typesDir, pkg, version, state)
}

func fetchTypeDefinitionWithState(ctx context.Context, client *http.Client, upstream, typesDir, pkg, version string, state *typeFetchState) (*TypeFetchResult, []TypeFetchResult, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if client == nil {
		client = NewTypeFetchHTTPClient(typeFetchRequestTimeout)
	}
	if state == nil {
		state = newTypeFetchState(defaultTypeFetchParallelism)
	}

	// Hollow esm.sh_vue@ver graphs must be purged before any cache hit — including
	// when vue@ver.d.ts is missing or its import graph is incomplete — otherwise
	// fetchTypeRecursive can still treat leftover sibling stubs as valid.
	if pkg == "vue" && vueTypeFetchEntryIncomplete(typesDir, version) {
		if err := purgeVueTypeFetchGraph(typesDir, version); err != nil {
			return nil, nil, fmt.Errorf("purge incomplete vue@%s type-fetch graph: %w", version, err)
		}
	} else {
		// Check cache first — but only accept a complete local import graph.
		cacheFile := typesCachePath(typesDir, pkg, version)
		if data, err := os.ReadFile(cacheFile); err == nil {
			imports := parseDTSImports(string(data))
			if !hasMissingLocalCachedImports(typesDir, cacheFile, imports) {
				return &TypeFetchResult{Package: pkg, Version: version, CachedPath: cacheFile, FromCache: true}, nil, nil
			}
		}
	}

	// Step 1: HEAD request to discover the types URL.
	spec := typeFetchDiscoverSpec(pkg, version)
	discoverURL := fmt.Sprintf("%s/%s?dts", strings.TrimRight(upstream, "/"), spec)

	var resp *http.Response
	err := state.withRequestSlotContext(ctx, func() error {
		reqCtx, cancel := context.WithTimeout(ctx, typeFetchRequestTimeout)
		defer cancel()

		req, reqErr := httpNewRequestWithContextTypeFetchFn(reqCtx, http.MethodHead, discoverURL, nil)
		if reqErr != nil {
			return fmt.Errorf("create discover request: %w", reqErr)
		}

		var doErr error
		resp, doErr = client.Do(req)
		return doErr
	})
	if err != nil {
		return nil, nil, fmt.Errorf("discover types URL: %w", err)
	}
	resp.Body.Close()

	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusBadRequest {
		return nil, nil, fmt.Errorf("discover types URL: http %d", resp.StatusCode)
	}

	typesURL := strings.TrimSpace(resp.Header.Get("x-typescript-types"))
	if typesURL == "" {
		typesURL = inferTypeDiscoveryFallbackURLFn(resp, discoverURL, strings.TrimRight(upstream, "/"), spec)
	}
	if typesURL == "" {
		return nil, nil, fmt.Errorf("no x-typescript-types header for %s", spec)
	}

	// Step 2: Recursively download the .d.ts file and its imports.
	mainResult, transitive, err := fetchTypeRecursive(ctx, client, typesDir, typesURL, pkg, version, state, nil)
	if err != nil {
		return nil, nil, err
	}
	return mainResult, transitive, nil
}

func inferTypeDiscoveryFallbackURL(resp *http.Response, discoverURL string, upstreamRoot string, spec string) string {
	if resp != nil && resp.Request != nil && resp.Request.URL != nil {
		requestURL := strings.TrimSpace(resp.Request.URL.String())
		if requestURL != "" && hasTypeScriptSuffix(resp.Request.URL.Path) {
			return requestURL
		}
	}

	if resp != nil {
		location := strings.TrimSpace(resp.Header.Get("location"))
		if location != "" {
			if parsed, err := url.Parse(location); err == nil {
				if parsed.IsAbs() {
					if hasTypeScriptSuffix(parsed.Path) {
						return parsed.String()
					}
				} else {
					baseURL, baseErr := url.Parse(discoverURL)
					if baseErr == nil {
						resolved := baseURL.ResolveReference(parsed)
						if hasTypeScriptSuffix(resolved.Path) {
							return resolved.String()
						}
					}
				}
			}
		}
	}

	if strings.TrimSpace(upstreamRoot) == "" || strings.TrimSpace(spec) == "" {
		return ""
	}
	return fmt.Sprintf("%s/%s/index.d.ts", strings.TrimRight(upstreamRoot, "/"), strings.TrimSpace(spec))
}

// StripJSONComments is a thin wrapper that delegates to hujson (the project's
// chosen JSONC library) so that tsconfig files with comments are standardised
// before encoding/json unmarshaling.
func StripJSONComments(b []byte) []byte {
	v, err := hujson.Parse(b)
	if err != nil {
		// If hujson can't parse it (unlikely for tsconfig),
		// return the original bytes and let the caller's
		// json.Unmarshal fail with a descriptive error.
		return b
	}
	v.Standardize()
	return v.Pack()
}

func hasTypeScriptSuffix(path string) bool {
	path = strings.ToLower(path)
	return strings.HasSuffix(path, ".d.ts") || strings.HasSuffix(path, ".d.mts") || strings.HasSuffix(path, ".d.cts")
}

// fetchTypeRecursive downloads a .d.ts file, parses its imports/references,
// and recursively fetches transitive type dependencies.
func fetchTypeRecursive(ctx context.Context, client *http.Client, typesDir, typesURL, rootPkg, rootVersion string, state *typeFetchState, ancestors map[string]bool) (*TypeFetchResult, []TypeFetchResult, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if err := ctx.Err(); err != nil {
		return nil, nil, err
	}
	if state == nil {
		state = newTypeFetchState(defaultTypeFetchParallelism)
	}
	// Normalize URL to avoid redundant fetches.
	normalized := strings.TrimRight(typesURL, "/")
	if ancestors != nil && ancestors[normalized] {
		return nil, nil, nil
	}
	localAncestors := make(map[string]bool, len(ancestors)+1)
	for ancestor := range ancestors {
		localAncestors[ancestor] = true
	}
	localAncestors[normalized] = true

	shouldFetch, done := state.acquireVisit(normalized)
	if !shouldFetch {
		return nil, nil, nil
	}
	success := false
	defer func() { done(success) }()

	// Derive a cache key from the URL.
	cacheFile := typeCachePathForURL(typesDir, normalized)
	absTypesDir := strings.TrimSpace(typesDir)
	if absTypesDir == "" {
		return nil, nil, fmt.Errorf("types dir is empty")
	}
	absTypesDir, err := filepathAbs(filepath.Clean(absTypesDir))
	if err != nil {
		return nil, nil, fmt.Errorf("absolute types dir: %w", err)
	}
	absTypesDir = filepath.Clean(absTypesDir)
	absCache, err := filepathAbs(filepath.Clean(cacheFile))
	if err != nil {
		return nil, nil, fmt.Errorf("absolute target path: %w", err)
	}
	absCache = filepath.Clean(absCache)
	// Require a descendant of typesDir (not the dir itself). Put the sink in the
	// HasPrefix-true branch so CodeQL go/path-injection recognizes the barrier
	// (equality short-circuit bypasses PrefixCheck sanitizer modeling).
	if !strings.HasPrefix(absCache, absTypesDir+string(os.PathSeparator)) {
		return nil, nil, fmt.Errorf("type cache path escapes types dir: %s", absCache)
	}
	cacheFile = absCache

	// Check cache.
	var content []byte
	fromCache := false
	var imports []string
	if data, err := os.ReadFile(cacheFile); err == nil {
		content = data
		fromCache = true

		imports = parseDTSImports(string(content))
		if hasMissingLocalCachedImports(typesDir, cacheFile, imports) {
			body, err := downloadTypeContent(ctx, client, normalized, state)
			if err != nil {
				return nil, nil, fmt.Errorf("refresh corrupted cached types from %s: %w", normalized, err)
			}
			content = body
			fromCache = false

			if err := writeTypeCacheFile(typesDir, cacheFile, content); err != nil {
				return nil, nil, err
			}
			imports = parseDTSImports(string(content))
		}
	} else {
		body, err := downloadTypeContent(ctx, client, normalized, state)
		if err != nil {
			return nil, nil, err
		}
		content = body

		if err := writeTypeCacheFile(typesDir, cacheFile, content); err != nil {
			return nil, nil, err
		}
		imports = parseDTSImports(string(content))
	}

	// Parse imports/exports and resolve transitive type URLs.
	resolvedImports := make([]resolvedTypeImport, 0, len(imports))
	for _, importPath := range imports {
		if isLocalCachedTypeSpecifier(importPath) {
			continue
		}
		resolvedURL, err := resolveTypeImport(normalized, importPath)
		if err != nil {
			continue
		}
		resolvedImports = append(resolvedImports, resolvedTypeImport{Original: importPath, ResolvedURL: resolvedURL})
	}

	// Rewire import/export module specifiers to local cache paths so TypeScript
	// can follow the graph even when files are flattened into a shared cache dir.
	rewritten := rewriteTypeImportSpecifiers(string(content), cacheFile, typesDir, resolvedImports)
	rewritten = rewriteLocalCachedBridgeSpecifiers(rewritten)
	rewritten = rewriteTypeModuleAugmentationSpecifiers(rewritten)
	// Promote single ambient declare-module wrappers (e.g. esm.sh CJS packages)
	// into top-level modules so compilerOptions.paths targets are real modules.
	if strings.TrimSpace(rootVersion) != "" {
		rewritten = promoteAmbientModuleForPathsTarget(rewritten)
	}
	// Icon packages barrel thousands of leaf .d.ts files; collapse before the
	// IDE follows every relative re-export and exhausts file descriptors.
	rewritten = collapseLargeDefaultAsReexportBarrel(rewritten)
	if rewritten != string(content) {
		content = []byte(rewritten)
		if err := writeTypeCacheFile(typesDir, cacheFile, content); err != nil {
			return nil, nil, err
		}
	}
	if err := normalizeBridgeCachedTypeChildren(typesDir, cacheFile, imports); err != nil {
		return nil, nil, err
	}

	// On cache hits, avoid repeatedly traversing massive transitive graphs.
	// The first cold fetch already materializes transitive entries; later runs
	// can safely reuse the cached root file for fast incremental behavior.
	if fromCache {
		result := &TypeFetchResult{
			Package:    rootPkg,
			Version:    rootVersion,
			CachedPath: cacheFile,
			FromCache:  true,
		}
		success = true
		return result, nil, nil
	}

	var allTransitive []TypeFetchResult
	total := len(resolvedImports)
	isTopLevelFetch := strings.TrimSpace(rootVersion) != ""
	updateTransitiveProgress, stopTransitiveProgress := beginTypeFetchTransitiveProgress(ctx, rootPkg, total, isTopLevelFetch)
	defer stopTransitiveProgress()

	// Process transitive imports concurrently so that the download semaphore
	// (withRequestSlot) is fully utilised. Without this, the recursive
	// traversal is depth-first sequential — only one download is in flight
	// at a time regardless of parallelism, turning a cold-cache run on a
	// package with thousands of transitive imports into an hour-long wait.
	if total > 0 {
		var (
			wg              sync.WaitGroup
			mu              sync.Mutex
			completed       int
			failedCount     int
			failedSample    string
			failedSampleErr error
		)
		for _, imp := range resolvedImports {
			if err := ctx.Err(); err != nil {
				return nil, nil, err
			}
			wg.Add(1)
			go func(imp resolvedTypeImport) {
				defer wg.Done()
				resolvedURL := imp.ResolvedURL
				pkgName := typePkgNameFromURL(resolvedURL)
				subTransitive, err := fetchTypeRecursiveWithRetry(ctx, client, typesDir, resolvedURL, pkgName, state, localAncestors, defaultTypeFetchTransitiveRetryAttempts)
				completedNow := 0
				mu.Lock()
				if err == nil {
					allTransitive = append(allTransitive, subTransitive...)
				} else {
					failedCount++
					if failedSample == "" {
						failedSample = resolvedURL
						failedSampleErr = err
					}
				}
				completed++
				completedNow = completed
				updateTransitiveProgress(completedNow)
				mu.Unlock()
			}(imp)
		}
		wg.Wait()

		if failedCount > 0 && isTopLevelFetch {
			message := fmt.Sprintf("[esm-type-fetch] warn: %s transitive fetch had %d/%d failures", rootPkg, failedCount, total)
			if failedSample != "" && failedSampleErr != nil {
				message = fmt.Sprintf("%s (example: %s: %v)", message, failedSample, failedSampleErr)
			}
			writeTypeFetchProgressLine(message)
		}
	}

	result := &TypeFetchResult{
		Package:    rootPkg,
		Version:    rootVersion,
		CachedPath: cacheFile,
		FromCache:  fromCache,
	}
	success = true
	return result, allTransitive, nil
}

func fetchTypeRecursiveWithRetry(ctx context.Context, client *http.Client, typesDir, resolvedURL, pkgName string, state *typeFetchState, ancestors map[string]bool, attempts int) ([]TypeFetchResult, error) {
	attempts = typeFetchRetryNormalizeAttemptsFn(attempts)

	var lastErr error
	for attempt := 1; attempt <= attempts; attempt++ {
		subResult, subTransitive, err := fetchTypeRecursive(ctx, client, typesDir, resolvedURL, pkgName, "", state, ancestors)
		if err == nil {
			results := make([]TypeFetchResult, 0, len(subTransitive)+1)
			if subResult != nil {
				results = append(results, *subResult)
			}
			results = append(results, subTransitive...)
			return results, nil
		}
		if ctxErr := ctx.Err(); ctxErr != nil {
			return nil, ctxErr
		}
		lastErr = err
	}
	if lastErr == nil {
		lastErr = fmt.Errorf("transitive fetch failed")
	}
	return nil, lastErr
}

type resolvedTypeImport struct {
	Original    string
	ResolvedURL string
}

type typeImportRewriteSpan struct {
	start int
	end   int
	value string
	quote byte
}

var typeModuleAugmentationURLPattern = regexp.MustCompile(`(?m)declare\s+module\s+(['"])(https?://[^/'"]+/[^'"]+)(['"])`)

// These packages require bare-specifier rewrites so module augmentations from
// fetched .d.ts files attach to the runtime package names TypeScript resolves.
// Without this bridge, URL/local-cache specifiers can bypass declaration merges
// for common ecosystems like Vue/Pinia/Moment.
var typeModuleBridgePackages = map[string]struct{}{
	"moment": {},
	"pinia":  {},
	"vue":    {},
}

// Some bridge-sensitive packages emit nested cached children that also contain
// URL/local-cache module augmentations. Normalizing this allowlist keeps child
// declarations aligned with the same bare-specifier bridge behavior.
var normalizeBridgeChildPackages = map[string]struct{}{
	"moment":                      {},
	"moment-timezone":             {},
	"pinia":                       {},
	"pinia-plugin-persistedstate": {},
	"vue":                         {},
	"vue-router":                  {},
}

var bridgeNormalizeFileLocks sync.Map

func bridgedBareSpecifierForTypeURL(rawURL string) string {
	pkg := esmTypeURLBarePackage(rawURL)
	if pkg == "" {
		return ""
	}
	if _, ok := typeModuleBridgePackages[pkg]; !ok {
		return ""
	}
	return pkg
}

func esmTypeURLBarePackage(rawURL string) string {
	parsed, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil {
		return ""
	}
	if parsed.Scheme != "http" && parsed.Scheme != "https" {
		return ""
	}
	if strings.TrimSpace(parsed.Host) == "" {
		return ""
	}

	path := strings.Trim(parsed.Path, "/")
	if path == "" {
		return ""
	}

	segments := esmTypeURLPathSegmentsFn(path)
	if len(segments) == 0 {
		return ""
	}
	pkgSegmentIndex := 0
	if len(segments) > 1 {
		firstSegment, segErr := url.PathUnescape(segments[0])
		if segErr != nil {
			firstSegment = segments[0]
		}
		firstSegment = strings.TrimSpace(firstSegment)
		if isTypeURLBuildVersionToken(firstSegment) {
			pkgSegmentIndex = 1
		}
	}

	first, err := url.PathUnescape(segments[pkgSegmentIndex])
	if err != nil {
		first = segments[pkgSegmentIndex]
	}
	first = strings.TrimSpace(first)
	if first == "" {
		return ""
	}

	candidate := first
	if strings.HasPrefix(first, "@") {
		if strings.Contains(first, "/") {
			candidate = first
		} else if len(segments) > pkgSegmentIndex+1 {
			second, err := url.PathUnescape(segments[pkgSegmentIndex+1])
			if err != nil {
				second = segments[pkgSegmentIndex+1]
			}
			second = strings.TrimSpace(second)
			if second != "" {
				candidate = first + "/" + second
			}
		}
	}

	if at := strings.LastIndex(candidate, "@"); at > 0 {
		candidate = candidate[:at]
	}
	return strings.TrimSpace(candidate)
}

func rewriteTypeModuleAugmentationSpecifiers(content string) string {
	if strings.TrimSpace(content) == "" {
		return content
	}

	return typeModuleAugmentationURLPattern.ReplaceAllStringFunc(content, func(match string) string {
		sub := typeModuleAugmentationSubmatchFn(match)
		if len(sub) != 4 {
			return match
		}

		quote := sub[1]
		rawURL := sub[2]
		if sub[3] != quote {
			return match
		}
		bridged := bridgedBareSpecifierForTypeURL(rawURL)
		if bridged == "" {
			return match
		}

		oldValue := quote + rawURL + quote
		newValue := quote + bridged + quote
		return strings.Replace(match, oldValue, newValue, 1)
	})
}

func bridgedBareSpecifierForLocalCacheSpecifier(specifier string) string {
	pkg, ok := localCachedTypeSpecifierPackage(specifier)
	if !ok {
		return ""
	}
	if _, ok := typeModuleBridgePackages[pkg]; !ok {
		return ""
	}
	return pkg
}

func localCachedTypeSpecifierPackage(specifier string) (string, bool) {
	// This parser intentionally reverse-engineers typeCachePathForURL filenames:
	// <hostToken>_<packageAndVersion>.d.ts, where scoped packages encode '/' as
	// '_' and optional build tokens may appear as vNNN_ prefixes.
	trimmed := strings.TrimSpace(filepath.ToSlash(specifier))
	if trimmed == "" {
		return "", false
	}
	base := filepath.Base(trimmed)
	if strings.TrimSpace(base) == "" {
		return "", false
	}

	sep := strings.Index(base, "_")
	if sep <= 0 || sep >= len(base)-1 {
		return "", false
	}
	hostToken := strings.TrimSpace(base[:sep])
	if hostToken == "" {
		return "", false
	}
	if !strings.Contains(hostToken, ".") && !strings.Contains(hostToken, ":") && hostToken != "localhost" {
		return "", false
	}

	rest := trimTypeBuildPrefix(base[sep+1:])
	at := strings.LastIndex(rest, "@")
	if at <= 0 {
		return "", false
	}

	pkg := strings.TrimSpace(rest[:at])
	if strings.HasPrefix(pkg, "@") && !strings.Contains(pkg, "/") {
		if scopeSep := strings.Index(pkg, "_"); scopeSep > 1 {
			pkg = pkg[:scopeSep] + "/" + pkg[scopeSep+1:]
		}
	}
	pkg = strings.TrimSpace(pkg)
	if pkg == "" {
		return "", false
	}

	return pkg, true
}

func isTypeURLBuildVersionToken(token string) bool {
	if len(token) < 2 || token[0] != 'v' {
		return false
	}
	for i := 1; i < len(token); i++ {
		if token[i] < '0' || token[i] > '9' {
			return false
		}
	}
	return true
}

func trimTypeBuildPrefix(rest string) string {
	rest = strings.TrimSpace(rest)
	if len(rest) < 3 || rest[0] != 'v' {
		return rest
	}
	underscore := strings.IndexByte(rest, '_')
	if underscore <= 1 || underscore+1 >= len(rest) {
		return rest
	}
	for i := 1; i < underscore; i++ {
		if rest[i] < '0' || rest[i] > '9' {
			return rest
		}
	}
	return rest[underscore+1:]
}

func rewriteLocalCachedBridgeSpecifiers(content string) string {
	spans := collectTypeImportRewriteSpans(content)
	if len(spans) == 0 {
		return content
	}

	sort.SliceStable(spans, func(i, j int) bool {
		return spans[i].start > spans[j].start
	})

	out := content
	for _, span := range spans {
		bridged := bridgedBareSpecifierForLocalCacheSpecifier(span.value)
		if bridged == "" {
			continue
		}
		if span.start < 0 || span.end > len(out) || span.start >= span.end {
			continue
		}
		quote := span.quote
		if quote == 0 {
			quote = '"'
		}
		replacement := string(quote) + bridged + string(quote)
		out = out[:span.start] + replacement + out[span.end:]
	}

	return out
}

func shouldNormalizeBridgeChildCacheFile(specifier string) bool {
	pkg, ok := localCachedTypeSpecifierPackage(specifier)
	if !ok {
		return false
	}
	_, ok = normalizeBridgeChildPackages[pkg]
	return ok
}

func lockBridgeNormalizeFile(path string) func() {
	locker, _ := bridgeNormalizeFileLocks.LoadOrStore(path, &sync.Mutex{})
	mu := locker.(*sync.Mutex)
	mu.Lock()
	return mu.Unlock
}

func normalizeBridgeCachedTypeFile(typesDir string, filePath string, seen map[string]bool) error {
	cleanPath, err := resolveAndValidateTypeCachePath(typesDir, filePath)
	if err != nil {
		return nil
	}
	if seen[cleanPath] {
		return nil
	}
	seen[cleanPath] = true

	var rewritten string
	var imports []string
	if err := func() error {
		unlock := lockBridgeNormalizeFile(cleanPath)
		defer unlock()

		contentBytes, err := os.ReadFile(cleanPath)
		if err != nil {
			if os.IsNotExist(err) {
				return nil
			}
			return err
		}
		content := string(contentBytes)

		rewritten = rewriteLocalCachedBridgeSpecifiers(content)
		rewritten = rewriteTypeModuleAugmentationSpecifiers(rewritten)
		if rewritten != content {
			if err := writeTypeCacheFile(typesDir, cleanPath, []byte(rewritten)); err != nil {
				return err
			}
		}

		imports = parseDTSImports(rewritten)
		return nil
	}(); err != nil {
		return err
	}
	if len(imports) == 0 {
		return nil
	}

	for _, importPath := range imports {
		if !isLocalCachedTypeSpecifier(importPath) || !shouldNormalizeBridgeChildCacheFile(importPath) {
			continue
		}
		childPath := filepath.Clean(filepath.Join(filepath.Dir(cleanPath), filepath.FromSlash(importPath)))
		if err := normalizeBridgeCachedTypeFile(typesDir, childPath, seen); err != nil {
			return err
		}
	}

	return nil
}

func normalizeBridgeCachedTypeChildren(typesDir string, cacheFile string, imports []string) error {
	cleanCacheFile, err := resolveAndValidateTypeCachePath(typesDir, cacheFile)
	if err != nil {
		return nil
	}
	seen := map[string]bool{filepath.Clean(cleanCacheFile): true}
	for _, importPath := range imports {
		if !isLocalCachedTypeSpecifier(importPath) || !shouldNormalizeBridgeChildCacheFile(importPath) {
			continue
		}
		childPath := filepath.Clean(filepath.Join(filepath.Dir(cleanCacheFile), filepath.FromSlash(importPath)))
		if err := normalizeBridgeCachedTypeFile(typesDir, childPath, seen); err != nil {
			return err
		}
	}
	return nil
}

func rewriteTypeImportSpecifiers(content, cacheFile, typesDir string, imports []resolvedTypeImport) string {
	if len(imports) == 0 {
		return content
	}

	rewriteMap := make(map[string]string, len(imports))
	for _, imp := range imports {
		if bridged := bridgedBareSpecifierForTypeURL(imp.ResolvedURL); bridged != "" {
			rewriteMap[imp.Original] = bridged
			continue
		}

		localPath := typeCachePathForURL(typesDir, imp.ResolvedURL)
		rel, err := filepathRel(filepath.Dir(cacheFile), localPath)
		if err != nil {
			continue
		}
		rel = filepath.ToSlash(rel)
		if rel == "" || rel == "." {
			continue
		}
		if !strings.HasPrefix(rel, ".") {
			rel = "./" + rel
		}
		rewriteMap[imp.Original] = rel
	}

	if len(rewriteMap) == 0 {
		return content
	}

	spans := collectTypeImportRewriteSpans(content)
	if len(spans) == 0 {
		return content
	}

	sort.SliceStable(spans, func(i, j int) bool {
		return spans[i].start > spans[j].start
	})

	out := content
	for _, span := range spans {
		rel, ok := rewriteMap[span.value]
		if !ok {
			continue
		}
		if span.start < 0 || span.end > len(out) || span.start >= span.end {
			continue
		}
		quote := span.quote
		if quote == 0 {
			quote = '"'
		}
		replacement := string(quote) + rel + string(quote)
		out = out[:span.start] + replacement + out[span.end:]
	}

	return out
}

func collectTypeImportRewriteSpans(content string) []typeImportRewriteSpan {
	spans := make([]typeImportRewriteSpan, 0)
	seen := make(map[string]bool)
	addSpan := func(spec *tsast.Expression) {
		if spec == nil {
			return
		}
		if spec.Kind != tsast.KindStringLiteral && spec.Kind != tsast.KindNoSubstitutionTemplateLiteral {
			return
		}
		start, end := spec.Pos(), spec.End()
		if typeFetchImportSpanPosAdjustFn != nil {
			start, end = typeFetchImportSpanPosAdjustFn(start, end, len(content))
		}
		if start < 0 || end <= start || end > len(content) {
			return
		}

		raw := content[start:end]
		quote := byte(0)
		if len(raw) >= 2 {
			first := raw[0]
			if (first == '\'' || first == '"' || first == '`') && raw[len(raw)-1] == first {
				quote = first
			}
		}

		value := strings.TrimSpace(spec.Text())
		if value == "" && quote != 0 && len(raw) >= 2 {
			value = raw[1 : len(raw)-1]
		}
		if value == "" {
			return
		}

		key := fmt.Sprintf("%d:%d:%s", start, end, value)
		if seen[key] {
			return
		}
		seen[key] = true
		spans = append(spans, typeImportRewriteSpan{start: start, end: end, value: value, quote: quote})
	}

	collectImportTypeSpecifier := func(node *tsast.Node) {
		if node == nil || node.Kind != tsast.KindImportType {
			return
		}
		importType := node.AsImportTypeNode()
		if importType == nil || importType.Argument == nil || importType.Argument.Kind != tsast.KindLiteralType {
			return
		}
		litType := importType.Argument.AsLiteralTypeNode()
		if litType == nil || litType.Literal == nil {
			return
		}
		addSpan(litType.Literal)
	}

	fname := "/virtual/type.d.ts"
	scriptKind := tscore.GetScriptKindFromFileName(fname)
	source := typeFetchParseSourceFileFn(tsast.SourceFileParseOptions{FileName: fname}, content, scriptKind)
	if source != nil && source.Statements != nil {
		var visit func(node *tsast.Node)
		visit = func(node *tsast.Node) {
			if node == nil {
				return
			}

			switch node.Kind {
			case tsast.KindImportDeclaration, tsast.KindJSImportDeclaration:
				if decl := node.AsImportDeclaration(); decl != nil {
					addSpan(decl.ModuleSpecifier)
				}
			case tsast.KindImportEqualsDeclaration:
				decl := node.AsImportEqualsDeclaration()
				if decl != nil && decl.ModuleReference != nil && decl.ModuleReference.Kind == tsast.KindExternalModuleReference {
					addSpan(decl.ModuleReference.AsExternalModuleReference().Expression)
				}
			case tsast.KindExportDeclaration:
				if decl := node.AsExportDeclaration(); decl != nil {
					addSpan(decl.ModuleSpecifier)
				}
			case tsast.KindCallExpression:
				call := node.AsCallExpression()
				if call != nil && call.Expression != nil && call.Expression.Kind == tsast.KindImportKeyword && call.Arguments != nil && len(call.Arguments.Nodes) > 0 {
					addSpan(call.Arguments.Nodes[0])
				}
			}

			collectImportTypeSpecifier(node)

			node.ForEachChild(func(child *tsast.Node) bool {
				visit(child)
				return false
			})
		}

		for _, stmt := range source.Statements.Nodes {
			visit(stmt)
		}
		visit(nil)
	}

	// /// <reference path="..." /> and /// <reference types="..." /> are
	// comment directives and not represented as AST import nodes.
	lineOffset := 0
	for _, chunk := range strings.SplitAfter(content, "\n") {
		line := strings.TrimSuffix(chunk, "\n")
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "///") {
			for _, attr := range []string{`path="`, `path='`, `types="`, `types='`} {
				idx := strings.Index(line, attr)
				if idx < 0 {
					continue
				}
				valueStartInLine := idx + len(attr)
				quote := attr[len(attr)-1]
				rest := line[valueStartInLine:]
				valueEndRel := strings.IndexByte(rest, quote)
				if valueEndRel < 0 {
					continue
				}
				value := strings.TrimSpace(rest[:valueEndRel])
				if value == "" {
					continue
				}

				start := lineOffset + valueStartInLine - 1
				end := lineOffset + valueStartInLine + valueEndRel + 1
				if typeFetchRefSpanAdjustFn != nil {
					start, end = typeFetchRefSpanAdjustFn(start, end, len(content))
				}
				if start < 0 || end <= start || end > len(content) {
					continue
				}

				key := fmt.Sprintf("%d:%d:%s", start, end, value)
				if seen[key] {
					continue
				}
				seen[key] = true
				spans = append(spans, typeImportRewriteSpan{start: start, end: end, value: value, quote: quote})
			}
		}
		lineOffset += len(chunk)
	}

	return spans
}

func isLocalCachedTypeSpecifier(importPath string) bool {
	_, ok := localCachedTypeSpecifierPackage(importPath)
	return ok
}

// parseDTSImports uses the TypeScript AST parser to extract module specifiers
// from import declarations and /// <reference> directives in .d.ts content.
func parseDTSImports(content string) []string {
	paths := make([]string, 0)
	seen := make(map[string]bool)
	addPath := func(raw string, skipNodeProtocol bool) {
		p := strings.Trim(raw, `"'`)
		p = strings.TrimSpace(p)
		if p == "" || seen[p] {
			return
		}
		if skipNodeProtocol && strings.HasPrefix(p, "node:") {
			return
		}
		seen[p] = true
		paths = append(paths, p)
	}

	// Use an absolute virtual path so the parser accepts it.
	fname := "/virtual/type.d.ts"
	scriptKind := tscore.GetScriptKindFromFileName(fname)
	source := typeFetchParseSourceFileFn(tsast.SourceFileParseOptions{
		FileName: fname,
	}, content, scriptKind)

	if source == nil || source.Statements == nil {
		return paths
	}

	collectSpecifier := func(spec *tsast.Expression) {
		if spec == nil {
			return
		}
		if spec.Kind != tsast.KindStringLiteral && spec.Kind != tsast.KindNoSubstitutionTemplateLiteral {
			return
		}
		addPath(spec.Text(), true)
	}

	collectImportTypeSpecifier := func(node *tsast.Node) {
		if node == nil || node.Kind != tsast.KindImportType {
			return
		}
		importType := node.AsImportTypeNode()
		if importType == nil || importType.Argument == nil || importType.Argument.Kind != tsast.KindLiteralType {
			return
		}
		litType := importType.Argument.AsLiteralTypeNode()
		if litType == nil || litType.Literal == nil {
			return
		}
		if litType.Literal.Kind != tsast.KindStringLiteral && litType.Literal.Kind != tsast.KindNoSubstitutionTemplateLiteral {
			return
		}
		addPath(litType.Literal.Text(), true)
	}

	var visit func(node *tsast.Node)
	visit = func(node *tsast.Node) {
		if node == nil {
			return
		}

		switch node.Kind {
		case tsast.KindImportDeclaration, tsast.KindJSImportDeclaration:
			if decl := node.AsImportDeclaration(); decl != nil {
				collectSpecifier(decl.ModuleSpecifier)
			}
		case tsast.KindImportEqualsDeclaration:
			decl := node.AsImportEqualsDeclaration()
			if decl != nil && decl.ModuleReference != nil && decl.ModuleReference.Kind == tsast.KindExternalModuleReference {
				collectSpecifier(decl.ModuleReference.AsExternalModuleReference().Expression)
			}
		case tsast.KindExportDeclaration:
			if decl := node.AsExportDeclaration(); decl != nil {
				collectSpecifier(decl.ModuleSpecifier)
			}
		case tsast.KindCallExpression:
			call := node.AsCallExpression()
			if call != nil && call.Expression != nil && call.Expression.Kind == tsast.KindImportKeyword && call.Arguments != nil && len(call.Arguments.Nodes) > 0 {
				collectSpecifier(call.Arguments.Nodes[0])
			}
		}

		collectImportTypeSpecifier(node)

		node.ForEachChild(func(child *tsast.Node) bool {
			visit(child)
			return false
		})
	}

	for _, stmt := range source.Statements.Nodes {
		visit(stmt)
	}
	visit(nil)

	// Also parse /// <reference path="..." /> and /// <reference types="..." />
	// These are comments, not AST nodes, so we use simple string scanning.
	for _, line := range strings.Split(content, "\n") {
		line = strings.TrimSpace(line)
		if !strings.HasPrefix(line, "///") {
			continue
		}
		for _, attr := range []string{`path="`, `path='`, `types="`, `types='`} {
			idx := strings.Index(line, attr)
			if idx < 0 {
				continue
			}
			start := idx + len(attr)
			quote := string(attr[len(attr)-1])
			if end := strings.Index(line[start:], quote); end >= 0 {
				p := line[start : start+end]
				addPath(p, false)
			}
		}
	}

	return paths
}

// resolveTypeImport resolves an import path against a base type URL.
func resolveTypeImport(baseURL, importPath string) (string, error) {
	if importPath == "" {
		return "", fmt.Errorf("empty import path")
	}
	importPath = strings.TrimSpace(importPath)

	// Absolute URLs pass through.
	if strings.HasPrefix(importPath, "http://") || strings.HasPrefix(importPath, "https://") {
		return importPath, nil
	}

	// Skip bare package/type library imports like "node".
	if !strings.HasPrefix(importPath, "./") && !strings.HasPrefix(importPath, "../") && !strings.HasPrefix(importPath, "/") {
		return "", fmt.Errorf("unsupported bare type import %q", importPath)
	}

	base, err := url.Parse(baseURL)
	if err != nil {
		return "", fmt.Errorf("parse base type URL: %w", err)
	}
	ref, err := url.Parse(importPath)
	if err != nil {
		return "", fmt.Errorf("parse type import %q: %w", importPath, err)
	}
	return base.ResolveReference(ref).String(), nil
}

// typeCachePathForURL derives a cache file path from a type URL.
func typeCachePathForURL(typesDir, rawURL string) string {
	// Flatten URL characters into a single path segment. Do not map ".." → "__":
	// that collapses distinct URLs (e.g. foo/../bar vs foo/__/bar) onto one file.
	// After "/" and "\\" are replaced, residual ".." cannot traverse directories.
	safe := strings.NewReplacer(
		"https://", "", "http://", "",
		"/", "_", "\\", "_",
		"?", "_", "&", "_", "=", "_",
	).Replace(rawURL)
	if len(safe) > 200 {
		safe = safe[:200]
	}
	return filepath.Join(typesDir, safe+".d.ts")
}

// typePkgNameFromURL extracts a human-readable package name from a type URL.
func typePkgNameFromURL(rawURL string) string {
	// Strip protocol and host.
	s := rawURL
	if idx := strings.Index(s, "://"); idx > 0 {
		s = s[idx+3:]
	}
	if idx := strings.Index(s, "/"); idx > 0 {
		s = s[idx+1:]
	}
	// Strip query string.
	if idx := strings.Index(s, "?"); idx > 0 {
		s = s[:idx]
	}
	return s
}

// FetchTypesForModule reads the module's package.json and fetches type
// definitions for all dependencies (including transitive imports).
// Returns all fetched type results (direct + transitive).
func FetchTypesForModule(client *http.Client, upstream, typesDir, moduleDir string) ([]TypeFetchResult, error) {
	results, _, err := FetchTypesForModuleWithStats(client, upstream, typesDir, moduleDir)
	return results, err
}

// FetchTypesForModuleWithStats fetches types and returns detailed module-level
// accounting (direct targets + transitive totals) in addition to fetch results.
func FetchTypesForModuleWithStats(client *http.Client, upstream, typesDir, moduleDir string) ([]TypeFetchResult, TypeFetchModuleStats, error) {
	return fetchTypesForModuleWithStateAndStats(context.Background(), client, upstream, typesDir, moduleDir, nil)
}

func fetchTypesForModuleWithState(ctx context.Context, client *http.Client, upstream, typesDir, moduleDir string, state *typeFetchState) ([]TypeFetchResult, error) {
	results, _, err := fetchTypesForModuleWithStateAndStats(ctx, client, upstream, typesDir, moduleDir, state)
	return results, err
}

var fetchTypesModuleTypeDefinitionFn = fetchTypeDefinitionWithState

func fetchTypesForModuleWithStateAndStats(ctx context.Context, client *http.Client, upstream, typesDir, moduleDir string, state *typeFetchState) ([]TypeFetchResult, TypeFetchModuleStats, error) {
	stats := TypeFetchModuleStats{}
	if ctx == nil {
		ctx = context.Background()
	}
	if client == nil {
		client = NewTypeFetchHTTPClient(defaultTypeFetchRequestTimeout)
	}
	if state == nil {
		state = newTypeFetchState(defaultTypeFetchParallelism)
	}

	pkgPath := filepath.Join(moduleDir, "package.json")
	pkg, err := ReadPackageJSON(pkgPath)
	if err != nil {
		return nil, stats, err
	}

	deps := pkg.CollectDependencies()
	if len(deps) == 0 {
		return nil, stats, nil
	}

	depNames := make([]string, 0, len(deps))
	for name := range deps {
		depNames = append(depNames, name)
	}
	sort.Strings(depNames)

	targets := make([]typeFetchDependencyTarget, 0, len(depNames))
	for _, name := range depNames {
		verRange := deps[name]
		if strings.HasPrefix(verRange, "workspace:") || strings.HasPrefix(verRange, "file:") || strings.HasPrefix(verRange, "link:") {
			continue
		}
		version := strings.TrimLeft(verRange, "^~=> ")
		if version == "" || version == "*" {
			continue
		}
		targets = append(targets, typeFetchDependencyTarget{name: name, version: version})
	}
	if sourceImports, err := collectModuleSourceImportSpecifiers(moduleDir); err == nil {
		targets = mergeTypeFetchTargets(targets, subpathTypeFetchTargets(deps, sourceImports))
	}
	if len(targets) == 0 {
		return nil, stats, nil
	}
	stats.DirectTargets = len(targets)

	ticker := logutil.ProgressTickerFromContext(ctx)
	moduleName := strings.TrimSpace(filepath.Base(moduleDir))
	if moduleName == "" {
		moduleName = "module"
	}
	setModuleProgress := func(current int, pkg, version string) {
		if ticker == nil {
			return
		}
		message := fmt.Sprintf("[%s] fetching dependency types (%d/%d)", moduleName, current, len(targets))
		pkg = strings.TrimSpace(pkg)
		version = strings.TrimSpace(version)
		if pkg != "" {
			if version != "" {
				message = fmt.Sprintf("%s: %s@%s", message, pkg, version)
			} else {
				message = fmt.Sprintf("%s: %s", message, pkg)
			}
		}
		ticker.SetMessage(message)
	}
	setModuleProgress(0, "", "")

	var results []TypeFetchResult
	for idx, target := range targets {
		if err := ctx.Err(); err != nil {
			return nil, stats, err
		}
		name := target.name
		version := target.version

		setModuleProgress(idx+1, name, version)
		start := time.Now()
		result, transitive, err := fetchTypesModuleTypeDefinitionFn(ctx, client, upstream, typesDir, name, version, state)
		if err != nil {
			stats.DirectFailed++
			if ctxErr := ctx.Err(); ctxErr != nil {
				return nil, stats, ctxErr
			}
			writeTypeFetchProgressLine(fmt.Sprintf("[esm-type-fetch] warn: [%s] %s@%s (%s): %v", moduleName, name, version, time.Since(start).Round(time.Millisecond), err))
			continue
		}
		if result != nil {
			results = append(results, *result)
			if result.FromCache {
				stats.DirectCached++
			} else {
				stats.DirectFetched++
			}
		} else {
			stats.DirectReused++
		}
		for _, tr := range transitive {
			if tr.FromCache {
				stats.TransitiveCached++
			} else {
				stats.TransitiveFetched++
			}
		}
		results = append(results, transitive...)
	}
	return results, stats, nil
}

func typesCachePath(typesDir, pkg, version string) string {
	return filepath.Join(typesDir, fmt.Sprintf("%s@%s.d.ts", pkg, version))
}

// vueTypeFetchEntryIncomplete reports whether typesDir has an esm.sh_vue@ver
// entry whose @vue/runtime-* siblings are missing or hollow (empty export {}).
func vueTypeFetchEntryIncomplete(typesDir, version string) bool {
	typesDir = strings.TrimSpace(typesDir)
	version = strings.TrimSpace(version)
	if typesDir == "" || version == "" {
		return false
	}
	typesDir = filepath.Clean(typesDir)
	entries, err := os.ReadDir(typesDir)
	if err != nil {
		return false
	}
	domName := fmt.Sprintf("esm.sh_@vue_runtime-dom@%s_dist_runtime-dom.d.ts.d.ts", version)
	reactName := fmt.Sprintf("esm.sh_@vue_reactivity@%s_dist_reactivity.d.ts.d.ts", version)
	coreName := fmt.Sprintf("esm.sh_@vue_runtime-core@%s_dist_runtime-core.d.ts.d.ts", version)
	sawEntry := false
	for _, ent := range entries {
		if !ent.IsDir() && vueTypeFetchEntryNameMatches(ent.Name(), version) {
			sawEntry = true
			break
		}
	}
	if !sawEntry {
		// No esm.sh entry yet — package-cache hit alone is not enough for tsconfig
		// paths that point at esm.sh_vue@ver_….
		return true
	}
	for _, name := range []string{domName, coreName, reactName} {
		if _, err := os.Stat(filepath.Join(typesDir, name)); err != nil {
			return true
		}
	}
	coreData, err := os.ReadFile(filepath.Join(typesDir, coreName))
	if err != nil || !vueTypeFetchCoreExportRE.Match(coreData) {
		return true
	}
	reactData, err := os.ReadFile(filepath.Join(typesDir, reactName))
	if err != nil || !vueTypeFetchToRefRE.Match(reactData) {
		return true
	}
	return false
}

// vueTypeFetchEntryNameMatches reports whether name is an esm.sh_vue@ver entry
// for exactly version (not a longer prefix like 3.5.1 matching 3.5.10).
func vueTypeFetchEntryNameMatches(name, version string) bool {
	prefix := "esm.sh_vue@" + version
	if !strings.HasPrefix(name, prefix) {
		return false
	}
	rest := strings.TrimPrefix(name, prefix)
	return rest == "" || strings.HasPrefix(rest, "_") || strings.HasPrefix(rest, "/") || strings.HasPrefix(rest, ".")
}

// purgeVueTypeFetchGraph removes the package cache and URL-derived vue@ver
// files so a subsequent fetch cannot cache-hit a hollow graph.
func purgeVueTypeFetchGraph(typesDir, version string) error {
	typesDir = strings.TrimSpace(typesDir)
	version = strings.TrimSpace(version)
	if typesDir == "" || version == "" {
		return nil
	}
	typesDir = filepath.Clean(typesDir)
	if err := os.Remove(typesCachePath(typesDir, "vue", version)); err != nil && !os.IsNotExist(err) {
		return err
	}
	entries, err := purgeVueReadDir(typesDir)
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}
	for _, ent := range entries {
		if ent.IsDir() || !vueTypeFetchEntryNameMatches(ent.Name(), version) {
			continue
		}
		path := filepath.Join(typesDir, ent.Name())
		if err := os.Remove(path); err != nil && !os.IsNotExist(err) {
			return err
		}
	}
	for _, sib := range []string{
		fmt.Sprintf("esm.sh_@vue_runtime-dom@%s_dist_runtime-dom.d.ts.d.ts", version),
		fmt.Sprintf("esm.sh_@vue_runtime-core@%s_dist_runtime-core.d.ts.d.ts", version),
		fmt.Sprintf("esm.sh_@vue_reactivity@%s_dist_reactivity.d.ts.d.ts", version),
	} {
		path := filepath.Join(typesDir, sib)
		if err := os.Remove(path); err != nil && !os.IsNotExist(err) {
			return err
		}
	}
	return nil
}

var (
	vueTypeFetchCoreExportRE = regexp.MustCompile(`\bPropType\b|declare function h\b|function h<`)
	vueTypeFetchToRefRE      = regexp.MustCompile(`\btoRef\b`)

	purgeVueReadDir = os.ReadDir
)

func writeTypeCacheFile(typesDir string, cacheFile string, content []byte) error {
	absTypesDir := strings.TrimSpace(typesDir)
	if absTypesDir == "" {
		return fmt.Errorf("types dir is empty")
	}
	absTypesDir, err := filepathAbs(filepath.Clean(absTypesDir))
	if err != nil {
		return fmt.Errorf("absolute types dir: %w", err)
	}
	absTypesDir = filepath.Clean(absTypesDir)

	absCache, err := filepathAbs(filepath.Clean(strings.TrimSpace(cacheFile)))
	if err != nil {
		return fmt.Errorf("absolute target path: %w", err)
	}
	absCache = filepath.Clean(absCache)

	// Require a descendant of typesDir (not the dir itself). Sink stays after a
	// positive HasPrefix so CodeQL go/path-injection recognizes the barrier.
	if !strings.HasPrefix(absCache, absTypesDir+string(os.PathSeparator)) {
		return fmt.Errorf("type cache path escapes types dir: %s", absCache)
	}
	cacheFile = absCache

	if err := osMkdirAllEsmFn(filepath.Dir(cacheFile), 0755); err != nil {
		return fmt.Errorf("create types cache dir: %w", err)
	}
	tmpFile := cacheFile + ".tmp"
	if err := osWriteFileEsmFn(tmpFile, content, 0644); err != nil {
		return fmt.Errorf("write types tmp: %w", err)
	}
	defer func() {
		_ = osRemoveEsmFn(tmpFile)
	}()
	if err := osRenameEsmFn(tmpFile, cacheFile); err != nil {
		return fmt.Errorf("rename types tmp: %w", err)
	}
	return nil
}

func resolveAndValidateTypeCachePath(typesDir string, targetPath string) (string, error) {
	absTypesDir := strings.TrimSpace(typesDir)
	if absTypesDir == "" {
		return "", fmt.Errorf("types dir is empty")
	}
	var err error
	absTypesDir, err = filepathAbs(absTypesDir)
	if err != nil {
		return "", fmt.Errorf("absolute types dir: %w", err)
	}
	absTypesDir = filepath.Clean(absTypesDir)

	absTarget := strings.TrimSpace(targetPath)
	if absTarget == "" {
		return "", fmt.Errorf("target path is empty")
	}
	absTarget, err = filepathAbs(absTarget)
	if err != nil {
		return "", fmt.Errorf("absolute target path: %w", err)
	}
	absTarget = filepath.Clean(absTarget)

	// Require a descendant of typesDir (not the dir itself). Positive HasPrefix
	// is the CodeQL-documented go/path-injection sanitizer guard.
	if !strings.HasPrefix(absTarget, absTypesDir+string(os.PathSeparator)) {
		return "", fmt.Errorf("type cache path escapes types dir: %s", absTarget)
	}

	return absTarget, nil
}

func writeAtomicFile(filePath string, content []byte, perm os.FileMode) error {
	if err := osMkdirAllEsmFn(filepath.Dir(filePath), 0755); err != nil {
		return fmt.Errorf("create parent dir: %w", err)
	}
	tmpFile, err := osCreateTempEsmFn(filepath.Dir(filePath), filepath.Base(filePath)+".tmp-*")
	if err != nil {
		return fmt.Errorf("create tmp file: %w", err)
	}
	tmpPath := tmpFile.Name()
	tmpClosed := false
	cleanup := true
	defer func() {
		if !tmpClosed {
			_ = tmpFile.Close()
		}
		if cleanup {
			_ = osRemoveEsmFn(tmpPath)
		}
	}()

	if err := osChmodEsmFn(tmpFile.Name(), perm); err != nil {
		return fmt.Errorf("chmod tmp file: %w", err)
	}
	if _, err := tmpFile.Write(content); err != nil {
		return fmt.Errorf("write tmp file: %w", err)
	}
	if err := tmpFile.Close(); err != nil {
		tmpClosed = true
		return fmt.Errorf("close tmp file: %w", err)
	}
	tmpClosed = true
	if err := renameFileWithBackup(tmpPath, filePath); err != nil {
		return fmt.Errorf("rename tmp file: %w", err)
	}

	cleanup = false
	return nil
}

func downloadTypeContent(ctx context.Context, client *http.Client, rawURL string, state *typeFetchState) ([]byte, error) {
	if ctx == nil {
		ctx = context.Background()
	}

	var body []byte
	err := state.withRequestSlotContext(ctx, func() error {
		reqCtx, cancel := context.WithTimeout(ctx, typeFetchRequestTimeout)
		defer cancel()

		req, reqErr := httpNewRequestWithContextTypeFetchFn(reqCtx, http.MethodGet, rawURL, nil)
		if reqErr != nil {
			return fmt.Errorf("create download request for %s: %w", rawURL, reqErr)
		}

		resp, doErr := client.Do(req)
		if doErr != nil {
			return doErr
		}
		defer resp.Body.Close()

		if resp.StatusCode != http.StatusOK {
			return fmt.Errorf("http %d", resp.StatusCode)
		}

		body, doErr = io.ReadAll(io.LimitReader(resp.Body, maxTypeFetchDownloadBytes+1))
		if doErr != nil {
			return fmt.Errorf("read types body from %s: %w", rawURL, doErr)
		}
		if int64(len(body)) > maxTypeFetchDownloadBytes {
			return fmt.Errorf("response exceeds %d bytes", maxTypeFetchDownloadBytes)
		}

		return nil
	})
	if err != nil {
		return nil, fmt.Errorf("download types from %s: %w", rawURL, err)
	}

	return body, nil
}

func hasMissingLocalCachedImports(typesDir string, cacheFile string, imports []string) bool {
	baseDir := filepath.Clean(filepath.Dir(cacheFile))
	for _, importPath := range imports {
		trimmed := strings.TrimSpace(importPath)
		if trimmed == "" {
			continue
		}

		// Recover from historical partial caches (for example demand-filtered runs)
		// where relative .d.ts imports were left unresolved in cached root files.
		isRelativeTypePath := strings.HasPrefix(trimmed, "./") || strings.HasPrefix(trimmed, "../")
		if !isLocalCachedTypeSpecifier(trimmed) && !isRelativeTypePath {
			continue
		}

		candidate := filepath.Clean(filepath.Join(baseDir, filepath.FromSlash(trimmed)))
		if candidate != baseDir && !strings.HasPrefix(candidate, baseDir+string(os.PathSeparator)) {
			continue
		}
		absTypesDir, absErr := filepathAbs(filepath.Clean(strings.TrimSpace(typesDir)))
		if absErr != nil {
			continue
		}
		absTypesDir = filepath.Clean(absTypesDir)
		absCandidate, absErr := filepathAbs(candidate)
		if absErr != nil {
			continue
		}
		absCandidate = filepath.Clean(absCandidate)
		// Stat only in the HasPrefix-true branch (CodeQL go/path-injection PrefixCheck).
		// Do not allow absCandidate == absTypesDir: that bypasses HasPrefix(root+sep)
		// and is not a meaningful import file path anyway.
		if !strings.HasPrefix(absCandidate, absTypesDir+string(os.PathSeparator)) {
			continue
		}
		if _, err := os.Stat(absCandidate); err != nil {
			return true
		}
	}
	return false
}

// UpdateTsconfigPaths reads the tsconfig at the given path, adds or updates
// "paths" entries for each fetched type definition, and writes it back.
// The paths map package names (e.g. "vue") to their cached .d.ts file,
// relative to the directory containing the tsconfig.
//
// Versioned declaration keys from older type-fetch runs are removed so the
// IDE does not open every cached .d.ts as a path-mapping target.
func UpdateTsconfigPaths(tsconfigPath string, results []TypeFetchResult) error {
	if err := ensureModulesTsconfig(tsconfigPath); err != nil {
		return fmt.Errorf("ensure tsconfig: %w", err)
	}
	if err := reconcileModulesTsconfigStock(tsconfigPath); err != nil {
		return fmt.Errorf("reconcile tsconfig stock: %w", err)
	}

	data, err := osReadFileEsmFn(tsconfigPath)
	if err != nil {
		return fmt.Errorf("read tsconfig: %w", err)
	}

	var tsconfig map[string]interface{}
	if len(data) == 0 || strings.TrimSpace(string(data)) == "" {
		tsconfig = make(map[string]interface{})
	} else if err := json.Unmarshal(StripJSONComments(data), &tsconfig); err != nil {
		return fmt.Errorf("parse tsconfig: %w", err)
	}
	if tsconfig == nil {
		tsconfig = make(map[string]interface{})
	}

	compilerOptions, ok := tsconfig["compilerOptions"].(map[string]interface{})
	if !ok {
		compilerOptions = make(map[string]interface{})
		tsconfig["compilerOptions"] = compilerOptions
	}

	paths, ok := compilerOptions["paths"].(map[string]interface{})
	if !ok {
		paths = make(map[string]interface{})
		compilerOptions["paths"] = paths
	}

	pruned := 0
	for key := range paths {
		if isStaleGeneratedTsconfigPathsKey(key) {
			delete(paths, key)
			pruned++
		}
	}

	applied := 0
	if len(results) > 0 {
		tsconfigDir := filepath.Dir(tsconfigPath)
		absDir, err := filepathAbs(tsconfigDir)
		if err != nil {
			return fmt.Errorf("absolute tsconfig dir: %w", err)
		}
		tsconfigDir = absDir

		wd, err := osGetwd()
		if err != nil {
			return fmt.Errorf("get working directory: %w", err)
		}

		for _, r := range results {
			if r.CachedPath == "" {
				continue
			}
			if !isValidTsconfigPathsMappingKey(r.Package) {
				continue
			}
			cachedPath := r.CachedPath
			if !filepath.IsAbs(cachedPath) {
				cachedPath = filepath.Join(wd, cachedPath)
			}
			relPath, err := filepathRel(tsconfigDir, cachedPath)
			if err != nil {
				continue
			}
			relPath = filepath.ToSlash(relPath)
			want := []string{relPath}
			if tsconfigPathMappingEquals(paths[r.Package], want) {
				continue
			}
			paths[r.Package] = want
			applied++
		}
	}

	modulesDir := filepath.Dir(tsconfigPath)
	if absModules, absErr := filepathAbs(modulesDir); absErr == nil {
		modulesDir = absModules
	}
	feApplied, err := applyChoysumFEUnitTsconfigPaths(modulesDir, paths)
	if err != nil {
		return fmt.Errorf("choysum FE unit paths: %w", err)
	}

	if pruned == 0 && applied == 0 && feApplied == 0 {
		return nil
	}

	out, err := jsonMarshalIndentLockfileFn(tsconfig, "", "  ")
	if err != nil {
		return fmt.Errorf("marshal tsconfig: %w", err)
	}
	out = append(out, '\n')

	if err := writeAtomicFile(tsconfigPath, out, 0644); err != nil {
		return fmt.Errorf("write tsconfig: %w", err)
	}
	return nil
}

// tsconfigPathMappingEquals reports whether an existing compilerOptions.paths
// value already matches want. JSON unmarshal yields []interface{}, while this
// package writes []string; accept both shapes.
func tsconfigPathMappingEquals(existing interface{}, want []string) bool {
	switch v := existing.(type) {
	case []string:
		if len(v) != len(want) {
			return false
		}
		for i := range want {
			if v[i] != want[i] {
				return false
			}
		}
		return true
	case []interface{}:
		if len(v) != len(want) {
			return false
		}
		for i := range want {
			s, ok := v[i].(string)
			if !ok || s != want[i] {
				return false
			}
		}
		return true
	default:
		return false
	}
}

// EnsureTsconfigCompilerTypeRoots writes typeRoots bridges for compilerOptions.types
// entries so IDEs can discover fetched type packages without node_modules.
func EnsureTsconfigCompilerTypeRoots(tsconfigPath string, typesDir string, links []CompilerTypeRootLink) error {
	if len(links) == 0 {
		return nil
	}

	data, err := osReadFileEsmFn(tsconfigPath)
	if err != nil && !os.IsNotExist(err) {
		return fmt.Errorf("read tsconfig: %w", err)
	}

	var tsconfig map[string]interface{}
	if len(data) == 0 || strings.TrimSpace(string(data)) == "" {
		tsconfig = make(map[string]interface{})
	} else if err := json.Unmarshal(StripJSONComments(data), &tsconfig); err != nil {
		return fmt.Errorf("parse tsconfig: %w", err)
	}
	if tsconfig == nil {
		tsconfig = make(map[string]interface{})
	}

	compilerOptions, ok := tsconfig["compilerOptions"].(map[string]interface{})
	if !ok {
		compilerOptions = make(map[string]interface{})
		tsconfig["compilerOptions"] = compilerOptions
	}

	absTypesDir := strings.TrimSpace(typesDir)
	if absTypesDir == "" {
		return fmt.Errorf("types dir is empty")
	}
	absTypesDir, err = filepathAbs(absTypesDir)
	if err != nil {
		return fmt.Errorf("absolute types dir: %w", err)
	}
	absTypesDir = filepath.Clean(absTypesDir)

	tsconfigDir := filepath.Dir(tsconfigPath)
	absTsconfigDir, err := filepathAbs(tsconfigDir)
	if err != nil {
		return fmt.Errorf("absolute tsconfig dir: %w", err)
	}
	typeRootsDir := filepath.Join(absTypesDir, "typeRoots")
	if err := osMkdirAllEsmFn(typeRootsDir, 0o755); err != nil {
		return fmt.Errorf("ensure typeRoots dir: %w", err)
	}

	for _, link := range links {
		typeName := normalizeCompilerTypeRootName(link.TypeName)
		cachedPath := strings.TrimSpace(link.CachedPath)
		if typeName == "" || cachedPath == "" {
			continue
		}
		if !filepath.IsAbs(cachedPath) {
			var absErr error
			cachedPath, absErr = filepathAbs(cachedPath)
			if absErr != nil {
				continue
			}
		}
		cachedPath = filepath.Clean(cachedPath)
		// Stat only in the HasPrefix-true branch (CodeQL go/path-injection PrefixCheck).
		if !strings.HasPrefix(cachedPath, absTypesDir+string(os.PathSeparator)) {
			continue
		}
		relToTypesDir, err := filepathRel(absTypesDir, cachedPath)
		if err != nil || strings.HasPrefix(relToTypesDir, ".."+string(filepath.Separator)) || relToTypesDir == ".." || filepath.IsAbs(relToTypesDir) {
			continue
		}
		if _, err := os.Stat(cachedPath); err != nil {
			continue
		}

		typePkgDir := filepath.Join(typeRootsDir, filepath.FromSlash(typeName))
		if err := osMkdirAllEsmFn(typePkgDir, 0o755); err != nil {
			return fmt.Errorf("ensure typeRoots package dir for %q: %w", typeName, err)
		}

		relCachedPath, err := filepathRel(typePkgDir, cachedPath)
		if err != nil {
			return fmt.Errorf("relative cached path for %q: %w", typeName, err)
		}
		relCachedPath = filepath.ToSlash(relCachedPath)
		if !strings.HasPrefix(relCachedPath, ".") {
			relCachedPath = "./" + relCachedPath
		}

		bridgeContent := fmt.Sprintf("// Generated by type-fetch for compilerOptions.types=%q.\n/// <reference path=%q />\n", strings.TrimSpace(link.TypeName), relCachedPath)
		if err := writeAtomicFile(filepath.Join(typePkgDir, "index.d.ts"), []byte(bridgeContent), 0o644); err != nil {
			return fmt.Errorf("write typeRoots bridge for %q: %w", typeName, err)
		}
	}

	typeRoots, _ := compilerOptions["typeRoots"].([]interface{})
	relTypeRootsDir, err := filepathRel(absTsconfigDir, typeRootsDir)
	if err != nil {
		return fmt.Errorf("relative typeRoots dir: %w", err)
	}
	relTypeRootsDir = filepath.ToSlash(relTypeRootsDir)

	hasTypeRoots := false
	for _, item := range typeRoots {
		current, ok := item.(string)
		if !ok {
			continue
		}
		if filepath.ToSlash(filepath.Clean(current)) == filepath.ToSlash(filepath.Clean(relTypeRootsDir)) {
			hasTypeRoots = true
			break
		}
	}
	if !hasTypeRoots {
		typeRoots = append(typeRoots, relTypeRootsDir)
		compilerOptions["typeRoots"] = typeRoots
	}

	out, err := jsonMarshalIndentLockfileFn(tsconfig, "", "  ")
	if err != nil {
		return fmt.Errorf("marshal tsconfig: %w", err)
	}
	out = append(out, '\n')

	if err := writeAtomicFile(tsconfigPath, out, 0o644); err != nil {
		return fmt.Errorf("write tsconfig: %w", err)
	}
	return nil
}

func normalizeCompilerTypeRootName(typeName string) string {
	typeName = strings.TrimSpace(typeName)
	if typeName == "" {
		return ""
	}

	// Strip @types/ prefix so that both "@types/node" and "node" produce
	// the same typeRoots directory name.
	if after, ok := strings.CutPrefix(typeName, "@types/"); ok {
		typeName = after
	}

	// Scoped packages (e.g. @scope/pkg) need double-underscore encoding in
	// typeRoots so that "@scope/pkg1" and "@scope/pkg2" do not collide.
	// Subpaths (e.g. @scope/pkg/sub) are dropped — only scope and package
	// name matter for typeRoots directory layout.
	if strings.HasPrefix(typeName, "@") {
		parts := strings.Split(strings.TrimPrefix(typeName, "@"), "/")
		if len(parts) >= 2 {
			scope := strings.TrimSpace(parts[0])
			pkg := strings.TrimSpace(parts[1])
			if !isSafeCompilerTypeRootSegment(scope) || !isSafeCompilerTypeRootSegment(pkg) {
				return ""
			}
			return scope + "__" + pkg
		}
		if len(parts) == 1 {
			root := strings.TrimSpace(parts[0])
			if !isSafeCompilerTypeRootSegment(root) {
				return ""
			}
			return root
		}
	}

	// Non-scoped packages may carry a subpath (e.g. vitest/globals); keep
	// only the first segment.
	segments := strings.Split(typeName, "/")
	root := strings.TrimSpace(segments[0])
	if !isSafeCompilerTypeRootSegment(root) {
		return ""
	}
	return root
}

func isSafeCompilerTypeRootSegment(seg string) bool {
	seg = strings.TrimSpace(seg)
	if seg == "" || seg == "." || seg == ".." {
		return false
	}
	if strings.ContainsAny(seg, "\\/") {
		return false
	}
	return true
}

func defaultModulesTsconfig() map[string]interface{} {
	return map[string]interface{}{
		"$schema": "https://json.schemastore.org/tsconfig",
		"compilerOptions": map[string]interface{}{
			"allowArbitraryExtensions":     true,
			"allowImportingTsExtensions":   true,
			"allowJs":                      true,
			"experimentalDecorators":       true,
			"lib":                          []string{"ES2020", "DOM", "DOM.Iterable"},
			"module":                       "ESNext",
			"moduleResolution":             "bundler",
			"noEmit":                       true,
			"paths":                        map[string]interface{}{"@/*": []string{"./*"}},
			"skipLibCheck":                 true,
			"strict":                       true,
			"strictPropertyInitialization": false,
			"target":                       "ES2020",
			// Keep assignment-based class fields so esbuild/TS do not wipe
			// subclass @Field values after BaseModel.entityToModel (define semantics).
			"useDefineForClassFields": false,
			// Pull @types/node via type-fetch typeRoots (no root node_modules).
			// Provides require/process and the Array.at compatibility polyfill.
			"types": []string{"node"},
		},
		// Test and e2e files are intentionally included (not excluded) so
		// that IDEs can resolve @/* path aliases, ambient test globals
		// (test, expect), and Node.js built-in types (@types/node) from a
		// single shared tsconfig project for all modules.
		"display": "Recommended",
	}
}

func ensureModulesTsconfig(tsconfigPath string) error {
	st, err := os.Stat(tsconfigPath)
	if err == nil {
		if st.IsDir() {
			return fmt.Errorf("tsconfig path is a directory: %s", tsconfigPath)
		}
		return nil
	}
	if !os.IsNotExist(err) {
		return fmt.Errorf("stat tsconfig: %w", err)
	}

	if err := modulesTsconfigMkdirAll(filepath.Dir(tsconfigPath), 0o755); err != nil {
		return fmt.Errorf("create tsconfig dir: %w", err)
	}

	out, err := jsonMarshalIndentLockfileFn(defaultModulesTsconfig(), "", "  ")
	if err != nil {
		return fmt.Errorf("marshal tsconfig: %w", err)
	}
	out = append(out, '\n')

	if err := writeAtomicFile(tsconfigPath, out, 0644); err != nil {
		return fmt.Errorf("write tsconfig: %w", err)
	}
	return nil
}

// reconcileModulesTsconfigStock aligns stock compilerOptions on an existing
// modules/tsconfig.json without rewriting custom targets.
//
// Stock set: missing/empty target, ES2020, or leftover ES2022 from branch
// experiments. Those are normalized to ES2020 + useDefineForClassFields=false
// so IDE/esbuild match BaseModel hydrate (assignment class fields). Non-stock
// targets (e.g. ESNext) are left alone.
func reconcileModulesTsconfigStock(tsconfigPath string) error {
	raw, err := osReadFileEsmFn(tsconfigPath)
	if err != nil {
		return fmt.Errorf("read tsconfig: %w", err)
	}
	var doc map[string]interface{}
	if len(raw) == 0 || strings.TrimSpace(string(raw)) == "" {
		doc = make(map[string]interface{})
	} else if err := json.Unmarshal(StripJSONComments(raw), &doc); err != nil {
		// User/custom JSON we should not rewrite.
		return nil
	}
	if doc == nil {
		doc = make(map[string]interface{})
	}
	opts, _ := doc["compilerOptions"].(map[string]interface{})
	if opts == nil {
		opts = make(map[string]interface{})
		doc["compilerOptions"] = opts
	}

	target, _ := opts["target"].(string)
	targetNorm := strings.ToUpper(strings.TrimSpace(target))
	stockTarget := targetNorm == "" || targetNorm == "ES2020" || targetNorm == "ES2022"
	if !stockTarget {
		return nil
	}

	changed := false
	if targetNorm != "ES2020" {
		opts["target"] = "ES2020"
		changed = true
	}

	if libChanged := reconcileStockLibES2020(opts); libChanged {
		changed = true
	}

	if v, exists := opts["useDefineForClassFields"]; !exists || v != false {
		opts["useDefineForClassFields"] = false
		changed = true
	}

	if !changed {
		return nil
	}

	doc["compilerOptions"] = opts
	out, err := marshalModulesTsconfig(doc)
	if err != nil {
		return fmt.Errorf("marshal tsconfig: %w", err)
	}
	out = append(out, '\n')
	if err := writeAtomicFile(tsconfigPath, out, 0644); err != nil {
		return fmt.Errorf("write tsconfig: %w", err)
	}
	return nil
}

// marshalModulesTsconfig indents modules/tsconfig.json; overridden in tests.
var marshalModulesTsconfig = func(doc map[string]interface{}) ([]byte, error) {
	return jsonMarshalIndentLockfileFn(doc, "", "  ")
}

// modulesTsconfigMkdirAll creates parent dirs for modules/tsconfig.json; overridden in tests.
var modulesTsconfigMkdirAll = os.MkdirAll

// reconcileStockLibES2020 replaces stock ES2022 lib entries with ES2020.
// Missing lib is filled with the stock list. Returns whether opts changed.
func reconcileStockLibES2020(opts map[string]interface{}) bool {
	libRaw, ok := opts["lib"]
	if !ok || libRaw == nil {
		opts["lib"] = []string{"ES2020", "DOM", "DOM.Iterable"}
		return true
	}

	var items []interface{}
	switch v := libRaw.(type) {
	case []interface{}:
		items = v
	case []string:
		items = make([]interface{}, len(v))
		for i, s := range v {
			items[i] = s
		}
	default:
		return false
	}

	next := make([]interface{}, 0, len(items))
	changed := false
	for _, item := range items {
		s, _ := item.(string)
		if strings.EqualFold(strings.TrimSpace(s), "ES2022") {
			next = append(next, "ES2020")
			changed = true
			continue
		}
		next = append(next, item)
	}
	if changed {
		opts["lib"] = next
	}
	return changed
}
