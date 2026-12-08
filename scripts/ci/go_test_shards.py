#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
# SPDX-License-Identifier: LGPL-3.0-or-later
"""Partition `go list ./...` into CI go-test shards with union/overlap checks.

Shards (intent):
  testing  ./internal/testing/...          (needs Chromium)
  module   ./internal/module/...
  runtime  ./internal/server/... ./internal/esmresolver/...
           ./internal/typecheck/... ./internal/defaultengine/...
           ./internal/defaultjsexecutor/...
  rest     complement of go list ./... (includes ./cmd/... ./internal/cli/...)
"""

from __future__ import annotations

import argparse
import json
import pathlib
import subprocess
import sys
import time
from typing import Iterable

REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]

# Transient module-proxy / network failures seen on Mainline Verify when
# `go list` fetches zip payloads (e.g. proxy.golang.org INTERNAL_ERROR).
_GO_LIST_ATTEMPTS = 3
_GO_LIST_RETRY_SLEEP_SEC = 2.0
_TRANSIENT_GO_LIST_MARKERS = (
    "proxy.golang.org",
    "stream error",
    "INTERNAL_ERROR",
    "i/o timeout",
    "connection reset",
    "TLS handshake timeout",
    "temporary failure",
    "Unexpected EOF",
    "EOF",
    "dial tcp",
    "no such host",
    "http2: server sent GOAWAY",
)

# Named shards with go-list patterns. Order matters only for display.
# `rest` is computed as the complement and must not appear here.
# cmd/cli packages fold into `rest` so Free-tier Mainline frees one concurrent
# slot for the Chromium `testing` shard (reduces empty-window queue delay).
SHARD_SPECS: list[dict[str, object]] = [
    {
        "name": "testing",
        "patterns": ["./internal/testing/..."],
        "chromium": True,
    },
    {
        "name": "module",
        "patterns": ["./internal/module/..."],
        "chromium": False,
    },
    {
        "name": "runtime",
        "patterns": [
            "./internal/server/...",
            "./internal/esmresolver/...",
            "./internal/typecheck/...",
            "./internal/defaultengine/...",
            "./internal/defaultjsexecutor/...",
        ],
        "chromium": False,
    },
]


def is_transient_go_list_error(stderr: str) -> bool:
    """True when stderr looks like a flaky module download / network fault."""
    text = stderr or ""
    return any(marker in text for marker in _TRANSIENT_GO_LIST_MARKERS)


def run_go_list(patterns: Iterable[str], *, cwd: pathlib.Path = REPO_ROOT) -> list[str]:
    cmd = ["go", "list", *patterns]
    last_stderr = ""
    last_code = 1
    for attempt in range(1, _GO_LIST_ATTEMPTS + 1):
        proc = subprocess.run(
            cmd,
            cwd=cwd,
            check=False,
            capture_output=True,
            text=True,
        )
        if proc.returncode == 0:
            return [line.strip() for line in proc.stdout.splitlines() if line.strip()]
        last_code = proc.returncode
        last_stderr = (proc.stderr or "").strip()
        if attempt >= _GO_LIST_ATTEMPTS or not is_transient_go_list_error(last_stderr):
            break
        print(
            f"warning: go list attempt {attempt}/{_GO_LIST_ATTEMPTS} failed "
            f"(transient module/network error); retrying in {_GO_LIST_RETRY_SLEEP_SEC:.0f}s",
            file=sys.stderr,
        )
        time.sleep(_GO_LIST_RETRY_SLEEP_SEC)
    raise SystemExit(
        f"go list failed ({last_code}): {' '.join(cmd)}\n{last_stderr}"
    )


def partition_packages(cwd: pathlib.Path = REPO_ROOT) -> dict[str, list[str]]:
    all_pkgs = run_go_list(["./..."], cwd=cwd)
    all_set = set(all_pkgs)
    assigned: set[str] = set()
    shards: dict[str, list[str]] = {}

    for spec in SHARD_SPECS:
        name = str(spec["name"])
        patterns = list(spec["patterns"])  # type: ignore[arg-type]
        pkgs = set(run_go_list(patterns, cwd=cwd))
        if not pkgs:
            raise SystemExit(f"shard {name}: patterns matched no packages: {patterns}")
        unknown = pkgs - all_set
        if unknown:
            raise SystemExit(f"shard {name}: packages not in go list ./...: {sorted(unknown)}")
        overlap = pkgs & assigned
        if overlap:
            raise SystemExit(f"shard {name}: overlaps prior shards: {sorted(overlap)}")
        shards[name] = sorted(pkgs)
        assigned |= pkgs

    rest = sorted(all_set - assigned)
    if not rest:
        raise SystemExit(
            "shard rest: complement is empty; every package is covered by a named shard"
        )
    shards["rest"] = rest
    return shards


def shard_meta() -> list[dict[str, object]]:
    rows: list[dict[str, object]] = []
    for spec in SHARD_SPECS:
        rows.append(
            {
                "shard": spec["name"],
                "chromium": "true" if spec["chromium"] else "false",
            }
        )
    rows.append({"shard": "rest", "chromium": "false"})
    return rows


def coverprofile_basenames() -> list[str]:
    return [f"shard-{row['shard']}.out" for row in shard_meta()]


def check_partition(cwd: pathlib.Path = REPO_ROOT) -> dict[str, list[str]]:
    shards = partition_packages(cwd=cwd)
    all_pkgs = run_go_list(["./..."], cwd=cwd)
    union: list[str] = []
    seen: set[str] = set()
    for name, pkgs in shards.items():
        for pkg in pkgs:
            if pkg in seen:
                raise SystemExit(f"duplicate package across shards: {pkg} (in {name})")
            seen.add(pkg)
            union.append(pkg)
    if set(union) != set(all_pkgs):
        missing = sorted(set(all_pkgs) - set(union))
        extra = sorted(set(union) - set(all_pkgs))
        raise SystemExit(f"union mismatch: missing={missing} extra={extra}")
    return shards


def read_go_module_path(repo_root: pathlib.Path) -> str:
    """Read the Go module path from go.mod (same role as coverage.ReadGoModulePath)."""
    go_mod = repo_root / "go.mod"
    try:
        text = go_mod.read_text(encoding="utf-8")
    except OSError as exc:
        raise SystemExit(f"filter-handwritten-coverprofile: open go.mod: {exc}") from exc
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if line.startswith("module "):
            module_path = line[len("module ") :].strip()
            if not module_path:
                raise SystemExit("filter-handwritten-coverprofile: empty module path in go.mod")
            return module_path
    raise SystemExit("filter-handwritten-coverprofile: module directive not found in go.mod")


def normalize_coverprofile_file_path(file_path: str, module_path: str) -> str:
    """Strip the module prefix and normalize to a repo-relative slash path."""
    file_path = file_path.strip().replace("\\", "/")
    module_prefix = module_path.strip()
    if module_prefix:
        prefix = module_prefix.rstrip("/") + "/"
        if file_path.startswith(prefix):
            file_path = file_path[len(prefix) :]
    return pathlib.PurePosixPath(file_path).as_posix()


def is_generated_go_coverage_file(repo_root: pathlib.Path, rel_path: str) -> bool:
    """Match FilterHandwrittenGoCoverProfile: *.pb.go or Code generated / DO NOT EDIT header."""
    if not rel_path.endswith(".go"):
        return False
    if rel_path.endswith(".pb.go"):
        return True
    if "/vendor/" in f"/{rel_path}":
        return False
    abs_path = repo_root / pathlib.Path(*rel_path.split("/"))
    try:
        with abs_path.open("rb") as handle:
            header = handle.read(2048).decode("utf-8", errors="replace")
    except OSError:
        return False
    return "Code generated" in header or "DO NOT EDIT" in header


def filter_handwritten_coverprofile(
    repo_root: pathlib.Path,
    raw_profile: str,
) -> tuple[str, list[str]]:
    """Drop generated Go files from a coverprofile.

    Rules mirror internal/testing/coverage.FilterHandwrittenGoCoverProfile so Codecov
    uploads align with the local handwritten Go KPI.
    """
    normalized = raw_profile.replace("\r\n", "\n")
    lines = normalized.rstrip("\n").split("\n")
    if not lines or not lines[0].startswith("mode: "):
        raise SystemExit(
            "filter-handwritten-coverprofile: invalid coverprofile: missing mode header"
        )

    module_path = read_go_module_path(repo_root)
    filtered: list[str] = [lines[0]]
    excluded_set: set[str] = set()
    generated_cache: dict[str, bool] = {}

    for line in lines[1:]:
        line = line.strip()
        if not line:
            continue
        file_part, sep, _rest = line.partition(":")
        if not sep:
            raise SystemExit(
                f"filter-handwritten-coverprofile: invalid coverprofile line: {line}"
            )
        rel_path = normalize_coverprofile_file_path(file_part, module_path)
        generated = generated_cache.get(rel_path)
        if generated is None:
            generated = is_generated_go_coverage_file(repo_root, rel_path)
            generated_cache[rel_path] = generated
        if generated:
            excluded_set.add(rel_path)
            continue
        filtered.append(line)

    excluded = sorted(excluded_set)
    body = "\n".join(filtered) + "\n"
    return body, excluded


def write_handwritten_coverprofile(
    repo_root: pathlib.Path,
    input_path: pathlib.Path,
    output_path: pathlib.Path,
) -> list[str]:
    """Read input coverprofile, filter generated files, write output; return excluded paths."""
    if not input_path.is_file():
        raise SystemExit(
            f"filter-handwritten-coverprofile: missing input file: {input_path}"
        )
    raw = input_path.read_text(encoding="utf-8")
    filtered, excluded = filter_handwritten_coverprofile(repo_root, raw)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(filtered, encoding="utf-8")
    return excluded


def merge_coverprofiles(
    inputs: list[pathlib.Path],
    output: pathlib.Path,
    *,
    require_all_shards: bool = False,
) -> None:
    if not inputs:
        raise SystemExit("merge-coverprofiles: no input files")
    missing = [str(path) for path in inputs if not path.is_file()]
    if missing:
        raise SystemExit(f"merge-coverprofiles: missing input files: {missing}")
    if require_all_shards:
        got = sorted(path.name for path in inputs)
        expected = sorted(coverprofile_basenames())
        if got != expected:
            raise SystemExit(
                "merge-coverprofiles: shard set mismatch: "
                f"got={got} expected={expected}"
            )
    mode: str | None = None
    body: list[str] = []
    blocks: set[str] = set()
    for path in inputs:
        text = path.read_text(encoding="utf-8")
        lines = text.splitlines()
        if not lines or not lines[0].startswith("mode:"):
            raise SystemExit(f"invalid coverprofile (missing mode): {path}")
        parts = lines[0].split(None, 1)
        if len(parts) < 2 or not parts[1].strip():
            raise SystemExit(f"invalid coverprofile (empty mode): {path}")
        file_mode = parts[1].strip()
        if mode is None:
            mode = file_mode
        elif mode != file_mode:
            raise SystemExit(f"cover mode mismatch: {mode} vs {file_mode} ({path})")
        for line in lines[1:]:
            if not line.strip():
                continue
            key = line.rsplit(" ", 2)[0]
            if key in blocks:
                raise SystemExit(
                    f"duplicate coverage block {key!r} in {path}: "
                    "shard profiles must not overlap"
                )
            blocks.add(key)
            body.append(line)
    if require_all_shards and not body:
        raise SystemExit(
            "merge-coverprofiles: all shards present but no coverage lines found"
        )
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(
        "mode: " + (mode or "set") + "\n" + "\n".join(body) + ("\n" if body else ""),
        encoding="utf-8",
    )


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("check", help="Verify shard union equals go list ./... with no overlap")
    sub.add_parser("matrix", help="Print GitHub Actions matrix JSON to stdout")
    sub.add_parser(
        "coverprofile-names",
        help="Print expected shard coverprofile basenames (one per line)",
    )

    packages = sub.add_parser("packages", help="Print packages for one shard (one per line)")
    shard_names = [*(str(s["name"]) for s in SHARD_SPECS), "rest"]
    packages.add_argument(
        "shard",
        choices=shard_names,
        help=f"Shard name ({'|'.join(shard_names)})",
    )

    merge = sub.add_parser("merge-coverprofiles", help="Merge go coverprofiles into one file")
    merge.add_argument("--output", "-o", required=True, type=pathlib.Path)
    merge.add_argument(
        "--require-all-shards",
        action="store_true",
        help="Require input basenames to match coverprofile-names exactly",
    )
    merge.add_argument("inputs", nargs="+", type=pathlib.Path)

    filt = sub.add_parser(
        "filter-handwritten-coverprofile",
        help=(
            "Drop generated Go files (*.pb.go / Code generated|DO NOT EDIT) from a "
            "coverprofile; mirrors internal/testing/coverage.FilterHandwrittenGoCoverProfile"
        ),
    )
    filt.add_argument("--input", "-i", required=True, type=pathlib.Path)
    filt.add_argument("--output", "-o", required=True, type=pathlib.Path)
    filt.add_argument(
        "--repo-root",
        type=pathlib.Path,
        default=REPO_ROOT,
        help="Repository root containing go.mod (default: inferred from this script)",
    )

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    if args.command == "check":
        shards = check_partition()
        for name, pkgs in shards.items():
            print(f"{name}: {len(pkgs)} packages")
        print(f"total: {sum(len(p) for p in shards.values())} packages")
        return 0

    if args.command == "matrix":
        print(json.dumps({"include": shard_meta()}, separators=(",", ":")))
        return 0

    if args.command == "coverprofile-names":
        for name in coverprofile_basenames():
            print(name)
        return 0

    if args.command == "packages":
        shards = partition_packages()
        if args.shard not in shards:
            raise SystemExit(f"unknown shard: {args.shard}; want one of {sorted(shards)}")
        for pkg in shards[args.shard]:
            print(pkg)
        return 0

    if args.command == "merge-coverprofiles":
        merge_coverprofiles(
            args.inputs,
            args.output,
            require_all_shards=args.require_all_shards,
        )
        print(f"merged {len(args.inputs)} profiles -> {args.output}")
        return 0

    if args.command == "filter-handwritten-coverprofile":
        repo_root = args.repo_root.resolve()
        excluded = write_handwritten_coverprofile(repo_root, args.input, args.output)
        print(
            f"filtered handwritten coverprofile -> {args.output} "
            f"(excluded {len(excluded)} generated file(s))"
        )
        for rel in excluded:
            print(f"  excluded: {rel}")
        return 0

    parser.error(f"unknown command: {args.command}")
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
