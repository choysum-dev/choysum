// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package config

import (
	"net/url"
	"strings"
	"testing"
)

func TestNewDefaultDbConfig(t *testing.T) {
	cfg := NewDefaultDbConfig()
	if cfg.Dialect != "sqlite" || cfg.MaxIdleConns != 0 || cfg.MaxOpenConns != 0 || cfg.ConnMaxLifetime != 3600 {
		t.Fatalf("unexpected db defaults: %#v", cfg)
	}
	open, idle := ServerDbPoolDefaults()
	if open != 4*maxProcs || idle != 2*maxProcs {
		t.Fatalf("ServerDbPoolDefaults() = (%d, %d), want (%d, %d)", open, idle, 4*maxProcs, 2*maxProcs)
	}
}

func TestDefaultSQLitePath(t *testing.T) {
	got := DefaultSQLitePath("/tmp/choysum-state")
	if got != "/tmp/choysum-state/choysum.sqlite" {
		t.Fatalf("DefaultSQLitePath() = %q", got)
	}
}

func TestDefaultSQLitePath_EmptyRoot(t *testing.T) {
	if got := DefaultSQLitePath("   "); got != "" {
		t.Fatalf("DefaultSQLitePath(whitespace) = %q, want empty", got)
	}
}

func TestDefaultSQLiteDSN(t *testing.T) {
	got := DefaultSQLiteDSN("/tmp/choysum-state")
	want := "file:/tmp/choysum-state/choysum.sqlite?_busy_timeout=60000&_fk=1&_journal_mode=WAL&mode=rwc"
	if got != want {
		t.Fatalf("DefaultSQLiteDSN() = %q, want %q", got, want)
	}
	if ensured := EnsureSQLiteDSNDefaults(got); ensured != got {
		t.Fatalf("DefaultSQLiteDSN must be stable under EnsureSQLiteDSNDefaults: got %q → %q", got, ensured)
	}
}

func TestEnsureSQLiteDSNDefaults(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name string
		in   string
		want map[string]string
		keep string // when set, exact unchanged output
	}{
		{name: "empty", in: "  ", keep: ""},
		{name: "memory", in: ":memory:", keep: ":memory:"},
		{name: "postgres untouched", in: "postgres://db", keep: "postgres://db"},
		{
			name: "bare path",
			in:   "/tmp/perf/choysum.sqlite",
			want: map[string]string{
				"mode":          "rwc",
				"_fk":           "1",
				"_busy_timeout": "60000",
				"_journal_mode": "WAL",
			},
		},
		{
			name: "file uri missing pragmas",
			in:   "file:/tmp/perf/choysum.sqlite",
			want: map[string]string{
				"mode":          "rwc",
				"_fk":           "1",
				"_busy_timeout": "60000",
				"_journal_mode": "WAL",
			},
		},
		{
			name: "keeps explicit journal mode",
			in:   "file:/tmp/perf/choysum.sqlite?_journal_mode=DELETE&mode=rwc",
			want: map[string]string{
				"mode":          "rwc",
				"_fk":           "1",
				"_busy_timeout": "60000",
				"_journal_mode": "DELETE",
			},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			got := EnsureSQLiteDSNDefaults(tc.in)
			if tc.keep != "" || strings.TrimSpace(tc.in) == "" {
				if got != tc.keep {
					t.Fatalf("EnsureSQLiteDSNDefaults(%q) = %q, want %q", tc.in, got, tc.keep)
				}
				return
			}
			if !strings.HasPrefix(got, "file:") {
				t.Fatalf("expected file: URI, got %q", got)
			}
			parsed, err := url.Parse(got)
			if err != nil {
				t.Fatalf("parse %q: %v", got, err)
			}
			query := parsed.Query()
			for key, want := range tc.want {
				if gotVal := query.Get(key); gotVal != want {
					t.Fatalf("%s=%q, want %q (dsn=%q)", key, gotVal, want, got)
				}
			}
		})
	}
}

func TestEnsureSQLiteDSNDefaults_edgePaths(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name string
		in   string
		want string
	}{
		{name: "bare bad query", in: "/tmp/edge.sqlite?%zz", want: "/tmp/edge.sqlite?%zz"},
		{name: "file empty path", in: "file:?mode=rwc", want: "file:?mode=rwc"},
		{name: "memory bare path", in: ":memory:", want: ":memory:"},
		{name: "file invalid control char", in: "file:\x00", want: "file:\x00"},
	}
	for _, tc := range cases {
		tc := tc
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			got := EnsureSQLiteDSNDefaults(tc.in)
			if got != tc.want {
				t.Fatalf("EnsureSQLiteDSNDefaults(%q) = %q, want %q", tc.in, got, tc.want)
			}
		})
	}

	t.Run("bare path with query", func(t *testing.T) {
		t.Parallel()
		got := EnsureSQLiteDSNDefaults("/tmp/edge.sqlite?mode=rwc")
		parsed, err := url.Parse(got)
		if err != nil {
			t.Fatalf("parse %q: %v", got, err)
		}
		if parsed.Path != "/tmp/edge.sqlite" {
			t.Fatalf("path=%q, want /tmp/edge.sqlite", parsed.Path)
		}
		q := parsed.Query()
		if q.Get("mode") != "rwc" || q.Get("_fk") != "1" || q.Get("_journal_mode") != "WAL" {
			t.Fatalf("query=%v, want mode=rwc plus defaults", q)
		}
	})
}
