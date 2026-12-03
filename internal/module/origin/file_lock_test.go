// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package origin

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestLockConflictError(t *testing.T) {
	t.Parallel()

	err := &LockConflictError{
		Path: "/tmp/modules.lock.json.lock",
		Metadata: ModulesLockLease{
			RetryBackoff: "350ms",
		},
	}
	if got := err.Error(); !strings.Contains(got, "/tmp/modules.lock.json.lock") || !strings.Contains(got, "350ms") {
		t.Fatalf("LockConflictError.Error() = %q", got)
	}

	err.Metadata.RetryBackoff = "   "
	if got := err.Error(); !strings.Contains(got, LockRetryBackoffInitialDefault.String()) {
		t.Fatalf("expected default retry backoff in error, got %q", got)
	}
}

func TestModulesLockLeaseLabel(t *testing.T) {
	t.Parallel()

	if got := (ModulesLockLease{Owner: "host-a"}).Label(); got != "host-a" {
		t.Fatalf("Label(owner only) = %q, want host-a", got)
	}
	if got := (ModulesLockLease{Owner: "host-b", PID: 4242}).Label(); got != "host-b:4242" {
		t.Fatalf("Label(owner+pid) = %q, want host-b:4242", got)
	}
}

func TestLeaseExpired(t *testing.T) {
	t.Parallel()

	now := time.Now().UTC()

	tests := []struct {
		name  string
		lease ModulesLockLease
		want  bool
	}{
		{
			name: "fresh heartbeat within default ttl",
			lease: ModulesLockLease{
				LastHeartbeat: now.Add(-5 * time.Second).Format(time.RFC3339Nano),
			},
			want: false,
		},
		{
			name: "expired heartbeat exceeds default ttl",
			lease: ModulesLockLease{
				LastHeartbeat: now.Add(-2 * time.Minute).Format(time.RFC3339Nano),
			},
			want: true,
		},
		{
			name: "custom short ttl expired",
			lease: ModulesLockLease{
				TTL:           "50ms",
				LastHeartbeat: now.Add(-200 * time.Millisecond).Format(time.RFC3339Nano),
			},
			want: true,
		},
		{
			name: "falls back to startedAt when heartbeat missing",
			lease: ModulesLockLease{
				StartedAt: now.Add(-2 * time.Minute).Format(time.RFC3339Nano),
			},
			want: true,
		},
		{
			name: "invalid ttl uses default and stays fresh",
			lease: ModulesLockLease{
				TTL:           "not-a-duration",
				LastHeartbeat: now.Add(-5 * time.Second).Format(time.RFC3339Nano),
			},
			want: false,
		},
		{
			name: "invalid timestamp does not mark expired",
			lease: ModulesLockLease{
				LastHeartbeat: "not-a-time",
				StartedAt:     "also-bad",
			},
			want: false,
		},
	}

	for _, tc := range tests {
		tc := tc
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			if got := leaseExpired(tc.lease, now); got != tc.want {
				t.Fatalf("leaseExpired() = %v, want %v (lease=%#v)", got, tc.want, tc.lease)
			}
		})
	}
}

func TestReadLeaseFileInvalidJSON(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	path := filepath.Join(t.TempDir(), "lease.lock")
	if err := os.WriteFile(path, []byte("{"), 0o644); err != nil {
		t.Fatalf("write corrupt lease: %v", err)
	}
	if _, err := readLeaseFile(path); err == nil {
		t.Fatal("expected decode error from readLeaseFile")
	}
}

func TestAcquireModulesLockLeaseCorruptExistingLease(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	workspaceRoot := t.TempDir()
	defaultChoysumPath := t.TempDir()
	lockPath, err := modulesLockLeasePath(workspaceRoot, defaultChoysumPath)
	if err != nil {
		t.Fatalf("modulesLockLeasePath() error = %v", err)
	}
	if err := os.MkdirAll(filepath.Dir(lockPath), 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	if err := os.WriteFile(lockPath, []byte("not-json"), 0o644); err != nil {
		t.Fatalf("write corrupt lease: %v", err)
	}

	_, err = AcquireModulesLockLease(workspaceRoot, "op", defaultChoysumPath)
	if err == nil {
		t.Fatal("expected lock conflict error")
	}
	var conflict *LockConflictError
	if !errors.As(err, &conflict) {
		t.Fatalf("expected *LockConflictError, got %T: %v", err, err)
	}
	if conflict.Metadata.Owner != "unknown" {
		t.Fatalf("corrupt lease metadata owner = %q, want unknown", conflict.Metadata.Owner)
	}
	if conflict.Path != lockPath {
		t.Fatalf("conflict path = %q, want %q", conflict.Path, lockPath)
	}
	// Corrupt lease is not auto-removed; acquisition stays blocked until the file is cleared.
	if _, err := AcquireModulesLockLease(workspaceRoot, "op", defaultChoysumPath); err == nil {
		t.Fatal("expected second acquire to still conflict while corrupt lease remains")
	}
	if err := os.Remove(lockPath); err != nil {
		t.Fatalf("remove corrupt lease: %v", err)
	}
	release, err := AcquireModulesLockLease(workspaceRoot, "op", defaultChoysumPath)
	if err != nil {
		t.Fatalf("AcquireModulesLockLease after clearing corrupt lease: %v", err)
	}
	if err := release(); err != nil {
		t.Fatalf("release: %v", err)
	}
}

func TestAcquireModulesLockLeaseReleaseIsIdempotent(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	workspaceRoot := t.TempDir()
	defaultChoysumPath := t.TempDir()

	release, err := AcquireModulesLockLease(workspaceRoot, "op", defaultChoysumPath)
	if err != nil {
		t.Fatalf("AcquireModulesLockLease() error = %v", err)
	}
	if err := release(); err != nil {
		t.Fatalf("first release error = %v", err)
	}
	if err := release(); err != nil {
		t.Fatalf("second release error = %v", err)
	}
}
