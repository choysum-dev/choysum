// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package server

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"time"

	"github.com/choysum-dev/choysum/internal/logger"
	"github.com/fsnotify/fsnotify"
	xfmt "golang.org/x/exp/errors/fmt"
)

var newFSNotifyWatcher = fsnotify.NewWatcher

const defaultHotreloadQueueSize = 32

type watchTargetHandler func(moduleName string, file string) error

type registeredWatchTarget struct {
	serviceName string
	moduleName  string
	root        string
	handle      watchTargetHandler
}

// hotreloadState keeps hotreload-specific counters and in-flight state out of the server root.
type hotreloadState struct {
	watcher      *fsnotify.Watcher
	queue        chan string
	queueSize    int
	watchMu      sync.RWMutex
	watchTargets []registeredWatchTarget
	loopMu       sync.Mutex
	loopStop     chan struct{}
	loopDone     chan struct{}
	loopRunning  bool
	loopStopping bool

	// Per-module busy tracking replaces the previous global eventBusy flag.
	// Only one event per module is kept in-flight; files for different modules
	// can be queued concurrently up to the channel capacity.
	moduleMu    sync.Mutex
	busyModules map[string]struct{}

	// dirtyModules maps busy-key (module name, or file when unresolved) to a
	// representative path for re-enqueue after queue_full drops.
	dirtyMu      sync.Mutex
	dirtyModules map[string]string

	// progressMu protects progressLine / progressTicker method calls.
	progressMu sync.Mutex

	// progressLine writes single-line hotreload status updates to stderr.
	progressLine *logger.ProgressLine
	// progressTicker advances braille frames while a reload stage is in flight.
	// Without it, Update(frame, msg) paints a single frozen glyph (e.g. ⠙).
	progressTicker *logger.ProgressTicker

	// fingerprints caches file content hashes to detect no-op saves.
	// Key: resolved absolute path. Value: hex-encoded SHA-256.
	fingerprints   map[string]string
	fingerprintsMu sync.Mutex

	// primeWg tracks in-flight background fingerprint priming goroutines
	// so clearFingerprints can wait for them before resetting the map.
	primeWg sync.WaitGroup

	// primeCancel cancels an in-flight background priming context so a
	// hot-reload restart does not block on the previous walk completing.
	// Protected by fingerprintsMu for simplicity (accessed from registration
	// and clearFingerprints, which are already serialized by lifecycle flow).
	primeCancel context.CancelFunc

	dropped   atomic.Uint64
	coalesced atomic.Uint64

	// leaseRetries tracks per-file automatic requeues after LEASE_CONFLICT.
	leaseRetryMu sync.Mutex
	leaseRetries map[string]int
}

func (s *GRPCWebServer) hotreloadWatcher() *fsnotify.Watcher {
	return s.hotreload.watcher
}

func (s *GRPCWebServer) hotreloadQueue() chan string {
	return s.hotreload.queue
}

func (s *GRPCWebServer) hasHotreloadWatcher() bool {
	return s.hotreload.watcher != nil
}

func (s *GRPCWebServer) startHotreloadLifecycle() error {
	if !s.shouldRunHotreloadLifecycle() {
		return nil
	}
	s.hotreload.progressMu.Lock()
	if s.hotreload.progressLine == nil && s.runtimeScope != nil {
		s.hotreload.progressLine = logger.ProgressLineFromContext(s.runtimeScope.Context())
	}
	s.hotreload.progressMu.Unlock()
	s.hotreload.queueSize = s.resolvedQueueSize()
	if err := s.hotreload.ensureLifecycle(); err != nil {
		return xfmt.Errorf("Failed to create file watcher: %w", err)
	}
	if !s.hotreload.prepareWatchLoop() {
		return nil
	}
	go s.watch()
	return nil
}

func (s *GRPCWebServer) stopHotreloadLifecycle() {
	s.hotreload.stopLoop()
	_ = s.hotreload.closeWatcher()
	s.hotreload.resetLifecycle()
}

func (s *GRPCWebServer) beginWatchEvent() bool {
	return s.hotreload.beginEvent()
}

func (s *GRPCWebServer) finishWatchEvent() {
	s.hotreload.finishEvent()
}

func (s *GRPCWebServer) watchDroppedCount() uint64 {
	return s.hotreload.droppedCount()
}

func (s *GRPCWebServer) watchCoalescedCount() uint64 {
	return s.hotreload.coalescedCount()
}

func (s *GRPCWebServer) shouldRunHotreloadLifecycle() bool {
	if s == nil {
		return false
	}
	if s.hasHotreloadWatcher() || s.hotreloadQueue() != nil {
		return true
	}
	return s.resolvedRuntimeOptions().hotReload
}

func (s *GRPCWebServer) resolvedQueueSize() int {
	if s == nil {
		return defaultHotreloadQueueSize
	}
	size := s.resolvedRuntimeOptions().hotReloadQueueSize
	if size <= 0 {
		return defaultHotreloadQueueSize
	}
	return size
}

func (h *hotreloadState) beginEvent() bool {
	h.moduleMu.Lock()
	defer h.moduleMu.Unlock()
	if h.busyModules == nil {
		h.busyModules = make(map[string]struct{})
	}
	// Backward-compatible global gate: any module string works;
	// callers should migrate to beginModuleEvent for per-module dedup.
	if _, busy := h.busyModules[""]; busy {
		return false
	}
	h.busyModules[""] = struct{}{}
	return true
}

func (h *hotreloadState) finishEvent() {
	h.moduleMu.Lock()
	delete(h.busyModules, "")
	h.moduleMu.Unlock()
}

func (h *hotreloadState) beginModuleEvent(module string) bool {
	if module == "" {
		return h.beginEvent()
	}
	h.moduleMu.Lock()
	defer h.moduleMu.Unlock()
	if h.busyModules == nil {
		h.busyModules = make(map[string]struct{})
	}
	if _, busy := h.busyModules[module]; busy {
		return false
	}
	h.busyModules[module] = struct{}{}
	return true
}

func (h *hotreloadState) finishModuleEvent(module string) {
	if module == "" {
		h.finishEvent()
		return
	}
	h.moduleMu.Lock()
	delete(h.busyModules, module)
	h.moduleMu.Unlock()
}

func (h *hotreloadState) isModuleBusy(module string) bool {
	h.moduleMu.Lock()
	defer h.moduleMu.Unlock()
	_, busy := h.busyModules[module]
	return busy
}

// markDirtyModule records that moduleKey needs another upgrade after a drop.
// file is a representative path used to re-enqueue later.
func (h *hotreloadState) markDirtyModule(moduleKey, file string) {
	if moduleKey == "" || file == "" {
		return
	}
	h.dirtyMu.Lock()
	if h.dirtyModules == nil {
		h.dirtyModules = make(map[string]string)
	}
	h.dirtyModules[moduleKey] = file
	h.dirtyMu.Unlock()
}

// markDirtyModuleIfAbsent records dirty only when moduleKey is not already dirty.
// Used on requeue retries so a newer path recorded after takeDirtyModules is kept.
func (h *hotreloadState) markDirtyModuleIfAbsent(moduleKey, file string) {
	if moduleKey == "" || file == "" {
		return
	}
	h.dirtyMu.Lock()
	if h.dirtyModules == nil {
		h.dirtyModules = make(map[string]string)
	}
	if _, exists := h.dirtyModules[moduleKey]; !exists {
		h.dirtyModules[moduleKey] = file
	}
	h.dirtyMu.Unlock()
}

// takeDirtyModules returns and clears the dirty set.
func (h *hotreloadState) takeDirtyModules() map[string]string {
	h.dirtyMu.Lock()
	defer h.dirtyMu.Unlock()
	if len(h.dirtyModules) == 0 {
		return nil
	}
	out := h.dirtyModules
	h.dirtyModules = nil
	return out
}

func (h *hotreloadState) recordDropped() uint64 {
	return h.dropped.Add(1)
}

func (h *hotreloadState) recordCoalesced() uint64 {
	return h.coalesced.Add(1)
}

func (h *hotreloadState) droppedCount() uint64 {
	return h.dropped.Load()
}

func (h *hotreloadState) coalescedCount() uint64 {
	return h.coalesced.Load()
}

// nextLeaseRetry increments and returns the 1-based retry attempt for path.
func (h *hotreloadState) nextLeaseRetry(path string) int {
	h.leaseRetryMu.Lock()
	defer h.leaseRetryMu.Unlock()
	if h.leaseRetries == nil {
		h.leaseRetries = make(map[string]int)
	}
	h.leaseRetries[path]++
	return h.leaseRetries[path]
}

func (h *hotreloadState) clearLeaseRetry(path string) {
	h.leaseRetryMu.Lock()
	defer h.leaseRetryMu.Unlock()
	if h.leaseRetries == nil {
		return
	}
	delete(h.leaseRetries, path)
}

func (h *hotreloadState) ensureLifecycle() error {
	h.ensureQueue()
	h.ensureProgressLine()
	return h.ensureWatcher()
}

func (h *hotreloadState) ensureWatcher() error {
	if h.watcher != nil {
		return nil
	}
	watcher, err := newFSNotifyWatcher()
	if err != nil {
		return err
	}
	h.watcher = watcher
	return nil
}

func (h *hotreloadState) ensureQueue() {
	if h.queue != nil {
		return
	}
	size := h.queueSize
	if size <= 0 {
		size = defaultHotreloadQueueSize
	}
	h.queue = make(chan string, size)
}

func (h *hotreloadState) ensureProgressLine() {
	h.progressMu.Lock()
	defer h.progressMu.Unlock()
	if h.progressLine != nil {
		return
	}
	h.progressLine = logger.NewProgressLine(os.Stderr)
}

// beginProgressSpinner starts (or reuses) a ProgressTicker so braille frames
// advance for the duration of a hotreload. Safe when progressLine is nil.
func (h *hotreloadState) beginProgressSpinner() *logger.ProgressLine {
	h.progressMu.Lock()
	defer h.progressMu.Unlock()
	line := h.progressLine
	if line == nil {
		return nil
	}
	if h.progressTicker == nil {
		h.progressTicker = logger.NewProgressTicker(line, logger.ProgressTickerOptions{
			Interval: 120 * time.Millisecond,
		})
	}
	return line
}

// setProgressMessage updates the live spinner copy (animated when a ticker is active).
func (h *hotreloadState) setProgressMessage(message string) {
	h.progressMu.Lock()
	defer h.progressMu.Unlock()
	if h.progressTicker != nil {
		h.progressTicker.SetMessage(message)
		return
	}
	if h.progressLine != nil {
		h.progressLine.Update(0, message)
	}
}

// finishProgress stops the spinner goroutine then writes a terminal Done line.
func (h *hotreloadState) finishProgress(symbol, message string) {
	h.progressMu.Lock()
	ticker := h.progressTicker
	line := h.progressLine
	h.progressTicker = nil
	h.progressMu.Unlock()

	if ticker != nil {
		ticker.Clear()
		ticker.Stop()
	}
	if line == nil {
		return
	}
	h.progressMu.Lock()
	line.Done(symbol, message)
	h.progressMu.Unlock()
}

// clearProgress erases the spinner without a Done line (caller may finish later).
func (h *hotreloadState) stopProgressSpinner() {
	h.progressMu.Lock()
	ticker := h.progressTicker
	h.progressTicker = nil
	h.progressMu.Unlock()
	if ticker != nil {
		ticker.Clear()
		ticker.Stop()
	}
}

func (h *hotreloadState) addWatch(path string) error {
	if h.watcher == nil {
		return nil
	}
	return h.watcher.Add(path)
}

func (h *hotreloadState) removeWatch(path string) error {
	if h.watcher == nil {
		return nil
	}
	return h.watcher.Remove(path)
}

func (h *hotreloadState) watchList() []string {
	if h.watcher == nil {
		return nil
	}
	return h.watcher.WatchList()
}

func (h *hotreloadState) watchEvents() <-chan fsnotify.Event {
	if h.watcher == nil {
		return nil
	}
	return h.watcher.Events
}

func (h *hotreloadState) watchErrors() <-chan error {
	if h.watcher == nil {
		return nil
	}
	return h.watcher.Errors
}

func (h *hotreloadState) closeWatcher() error {
	if h.watcher == nil {
		return nil
	}
	return h.watcher.Close()
}

func (h *hotreloadState) prepareWatchLoop() bool {
	h.loopMu.Lock()
	defer h.loopMu.Unlock()
	if h.loopRunning {
		return false
	}
	h.loopStop = make(chan struct{})
	h.loopDone = make(chan struct{})
	h.loopRunning = true
	h.loopStopping = false
	return true
}

func (h *hotreloadState) watchStopSignal() <-chan struct{} {
	h.loopMu.Lock()
	defer h.loopMu.Unlock()
	return h.loopStop
}

func (h *hotreloadState) finishWatchLoop() {
	h.loopMu.Lock()
	done := h.loopDone
	h.loopDone = nil
	h.loopStop = nil
	h.loopRunning = false
	h.loopStopping = false
	h.loopMu.Unlock()
	if done != nil {
		close(done)
	}
}

func (h *hotreloadState) stopLoop() {
	h.loopMu.Lock()
	if !h.loopRunning || h.loopStopping || h.loopStop == nil {
		h.loopMu.Unlock()
		return
	}
	stop := h.loopStop
	done := h.loopDone
	h.loopStopping = true
	h.loopMu.Unlock()
	if stop != nil {
		close(stop)
	}
	if done != nil {
		<-done
	}
}

func (h *hotreloadState) resetLifecycle() {
	h.watcher = nil
	h.drainQueue()
	h.clearWatchTargets()
	h.clearFingerprints()
	h.resetEventState()
}

func (h *hotreloadState) storeWatchTargets(targets []registeredWatchTarget) {
	h.watchMu.Lock()
	h.watchTargets = append([]registeredWatchTarget{}, targets...)
	h.watchMu.Unlock()
}

func (h *hotreloadState) watchTargetsSnapshot() []registeredWatchTarget {
	h.watchMu.RLock()
	defer h.watchMu.RUnlock()
	return append([]registeredWatchTarget{}, h.watchTargets...)
}

func (h *hotreloadState) clearWatchTargets() {
	h.watchMu.Lock()
	h.watchTargets = nil
	h.watchMu.Unlock()
}

func (h *hotreloadState) drainQueue() {
	if h.queue == nil {
		return
	}
	for {
		select {
		case <-h.queue:
		default:
			return
		}
	}
}

func (h *hotreloadState) resetEventState() {
	h.moduleMu.Lock()
	h.busyModules = nil
	h.moduleMu.Unlock()
	h.dirtyMu.Lock()
	h.dirtyModules = nil
	h.dirtyMu.Unlock()
}

func (h *hotreloadState) primeFingerprintsForTargets(ctx context.Context, targets []registeredWatchTarget) {
	roots := make([]string, 0, len(targets))
	for _, target := range targets {
		roots = append(roots, target.root)
	}
	h.primeFingerprintsForRoots(ctx, roots)
}

func (h *hotreloadState) primeFingerprintsForRoots(ctx context.Context, roots []string) {
	seenRoots := map[string]struct{}{}
	for _, root := range roots {
		if ctx.Err() != nil {
			return
		}
		// Resolve before dedup so symlinked paths to the same
		// directory are recognized as duplicates.
		key := root
		if r, err := resolveWatchPath(root); err == nil {
			key = r
		}
		if _, seen := seenRoots[key]; seen {
			continue
		}
		seenRoots[key] = struct{}{}
		h.primeFingerprintsForRoot(ctx, root)
	}
}

func (h *hotreloadState) primeFingerprintsForRoot(ctx context.Context, root string) {
	if root == "" {
		return
	}
	// Resolve the root so WalkDir descends into symlinked directories;
	// all returned paths are then already canonical.
	resolvedRoot := root
	if r, err := resolveWatchPath(root); err == nil {
		resolvedRoot = r
	}
	_ = filepath.WalkDir(resolvedRoot, func(path string, d fs.DirEntry, err error) error {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if err != nil {
			return nil
		}
		if d.IsDir() {
			// Don't skip the root itself even if it is named
			// dist / build / node_modules / .git.
			if path != resolvedRoot {
				switch d.Name() {
				case "node_modules", ".git", "dist", "build":
					return filepath.SkipDir
				}
			}
			return nil
		}
		if h.hasFingerprintResolved(path) {
			return nil
		}
		hash, ok := fileFingerprint(path)
		if !ok {
			return nil
		}
		h.setFingerprintIfAbsentResolved(path, hash)
		return nil
	})
}

// contentChanged returns true when the file content differs from the cached
// fingerprint. The fingerprint is always updated after the comparison so the
// next no-op save is ignored. Non-regular files are treated as changed to
// stay on the safe side.
func (h *hotreloadState) contentChanged(resolvedPath string) bool {
	return h.contentChangedResolved(canonicalWatchPath(resolvedPath))
}

func (h *hotreloadState) contentChangedResolved(resolvedPath string) bool {
	// Directory events (e.g. timestamp-only modifications) are not
	// meaningful content changes — ignore them.
	if info, err := os.Stat(resolvedPath); err == nil && info.IsDir() {
		return false
	}

	// resolvedPath is already canonical from the caller; avoid redundant
	// EvalSymlinks on the hot reload path.
	hash, ok := fileFingerprint(resolvedPath)
	if !ok {
		h.fingerprintsMu.Lock()
		if h.fingerprints != nil {
			delete(h.fingerprints, resolvedPath)
		}
		h.fingerprintsMu.Unlock()
		return true
	}

	h.fingerprintsMu.Lock()
	if h.fingerprints == nil {
		h.fingerprints = make(map[string]string)
	}
	prev, ok := h.fingerprints[resolvedPath]
	h.fingerprints[resolvedPath] = hash
	h.fingerprintsMu.Unlock()

	return !ok || hash != prev
}

var watchFileHashCopy = func(dst io.Writer, src io.Reader) (int64, error) {
	return io.Copy(dst, src)
}

var hashWatchFileContent = func(file *os.File) ([]byte, error) {
	hasher := sha256.New()
	if _, err := watchFileHashCopy(hasher, file); err != nil {
		return nil, err
	}
	return hasher.Sum(nil), nil
}

var statOpenedWatchFile = func(file *os.File) (os.FileInfo, error) {
	return file.Stat()
}

func fileFingerprint(path string) (string, bool) {
	// os.Stat does not open the target, so a FIFO is rejected before os.Open can block.
	if info, err := os.Stat(path); err != nil || !info.Mode().IsRegular() {
		return "", false
	}
	file, err := os.Open(path)
	if err != nil {
		return "", false
	}
	defer file.Close()

	info, err := statOpenedWatchFile(file)
	if err != nil || !info.Mode().IsRegular() {
		return "", false
	}

	sum, err := hashWatchFileContent(file)
	if err != nil {
		return "", false
	}
	return hex.EncodeToString(sum), true
}

func (h *hotreloadState) hasFingerprint(path string) bool {
	return h.hasFingerprintResolved(canonicalWatchPath(path))
}

// hasFingerprintResolved checks fingerprint existence without canonicalizing
// the path. Use when the caller already holds a resolved path.
func (h *hotreloadState) hasFingerprintResolved(path string) bool {
	h.fingerprintsMu.Lock()
	defer h.fingerprintsMu.Unlock()
	if h.fingerprints == nil {
		return false
	}
	_, exists := h.fingerprints[path]
	return exists
}

func (h *hotreloadState) setFingerprintIfAbsent(path string, hash string) {
	h.setFingerprintIfAbsentResolved(canonicalWatchPath(path), hash)
}

func (h *hotreloadState) setFingerprintIfAbsentResolved(path string, hash string) {
	h.fingerprintsMu.Lock()
	if h.fingerprints == nil {
		h.fingerprints = make(map[string]string)
	}
	if _, exists := h.fingerprints[path]; !exists {
		h.fingerprints[path] = hash
	}
	h.fingerprintsMu.Unlock()
}

func canonicalWatchPath(path string) string {
	resolved, err := resolveWatchPath(path)
	if err == nil {
		return resolved
	}
	return path
}

// clearFingerprints drops the cached file fingerprints so the next write
// after a hotreload lifecycle reset always triggers.
// It cancels any in-flight background priming, waits for the goroutine to
// exit, then clears the map.
func (h *hotreloadState) clearFingerprints() {
	h.fingerprintsMu.Lock()
	if h.primeCancel != nil {
		h.primeCancel()
	}
	h.fingerprintsMu.Unlock()

	h.primeWg.Wait()

	h.fingerprintsMu.Lock()
	h.fingerprints = nil
	h.primeCancel = nil
	h.fingerprintsMu.Unlock()
}

// clearFingerprint removes a single cached fingerprint so that a failed
// hot reload can be retried by saving the same file again.
func (h *hotreloadState) clearFingerprint(path string) {
	h.fingerprintsMu.Lock()
	if h.fingerprints != nil {
		delete(h.fingerprints, path)
	}
	h.fingerprintsMu.Unlock()
}

// clearFingerprintsUnder drops cached fingerprints for files under root.
// Coalesced sibling paths keep their startup fingerprints; after a failed
// module Upgrade those siblings must still retrigger even when a later
// checkout restored the original file bytes.
func (h *hotreloadState) clearFingerprintsUnder(root string) {
	if h == nil {
		return
	}
	if root == "" {
		return
	}
	root = canonicalWatchPath(root)
	h.fingerprintsMu.Lock()
	defer h.fingerprintsMu.Unlock()
	if h.fingerprints == nil {
		return
	}
	for path := range h.fingerprints {
		contained, err := isWatchedPath(root, path)
		if err != nil || !contained {
			continue
		}
		delete(h.fingerprints, path)
	}
}
