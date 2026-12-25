#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
# SPDX-License-Identifier: LGPL-3.0-or-later
"""Rewrite toolchain esm.lock files from exact package.json dependencies.

Reads each toolchain package.json and writes a matching esm.lock next to it.
Versions must be exact major.minor.patch pins. Does not use the network.

Usage:
  python3 scripts/ci/refresh_esm_lock.py
  python3 scripts/ci/refresh_esm_lock.py --check
"""

from __future__ import annotations

import argparse
import json
import pathlib
import re
import sys


REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]
LOCK_DIRS = (
    pathlib.Path("pkg/jsengine/scripts/vuesfc"),
    pathlib.Path("pkg/jsengine/scripts/vuevirtual"),
)
EXACT_PIN = re.compile(r"^\d+\.\d+\.\d+$")
LOCK_VERSION = 1
ESM_UPSTREAM = "https://esm.sh"


def load_json(path: pathlib.Path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError as exc:
        raise SystemExit(f"missing {path}") from exc
    except json.JSONDecodeError as exc:
        raise SystemExit(f"invalid JSON {path}: {exc}") from exc


def exact_dependencies(pkg_path: pathlib.Path) -> dict[str, str]:
    data = load_json(pkg_path)
    if not isinstance(data, dict):
        raise SystemExit(f"{pkg_path}: package.json must be an object")
    deps = data.get("dependencies") or {}
    if not isinstance(deps, dict) or not deps:
        raise SystemExit(f"{pkg_path}: dependencies must be a non-empty object")
    out: dict[str, str] = {}
    for name, raw in deps.items():
        version = str(raw).strip()
        if not EXACT_PIN.match(version):
            raise SystemExit(
                f"{pkg_path}: {name} must be an exact major.minor.patch pin, got {raw!r}"
            )
        out[str(name)] = version
    return out


def lock_from_dependencies(deps: dict[str, str]) -> dict:
    packages = {}
    for name, version in deps.items():
        packages[name] = {
            "version": version,
            "resolved": f"{ESM_UPSTREAM}/{name}@{version}",
        }
    return {"version": LOCK_VERSION, "packages": packages}


def render_lock(lock: dict) -> str:
    return json.dumps(lock, indent=2) + "\n"


def refresh_dir(repo_root: pathlib.Path, rel_dir: pathlib.Path, check_only: bool) -> list[str]:
    errors: list[str] = []
    pkg_path = repo_root / rel_dir / "package.json"
    lock_path = repo_root / rel_dir / "esm.lock"
    deps = exact_dependencies(pkg_path)
    want = lock_from_dependencies(deps)
    rendered = render_lock(want)
    if check_only:
        if not lock_path.is_file():
            errors.append(f"{rel_dir / 'esm.lock'}: missing")
            return errors
        current = load_json(lock_path)
        if current != want:
            errors.append(
                f"{rel_dir / 'esm.lock'}: does not match {rel_dir / 'package.json'} exact pins"
            )
        return errors
    lock_path.write_text(rendered, encoding="utf-8")
    return errors


def refresh_all(repo_root: pathlib.Path, check_only: bool) -> list[str]:
    errors: list[str] = []
    for rel_dir in LOCK_DIRS:
        errors.extend(refresh_dir(repo_root, rel_dir, check_only))
    return errors


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--check",
        action="store_true",
        help="fail when esm.lock does not match package.json pins",
    )
    parser.add_argument(
        "--repo",
        default=str(REPO_ROOT),
        help="repository root (defaults to the checkout that contains this script)",
    )
    args = parser.parse_args(argv)
    repo_root = pathlib.Path(args.repo).resolve()
    errors = refresh_all(repo_root, check_only=args.check)
    if errors:
        print("esm.lock refresh check failed:", file=sys.stderr)
        for item in errors:
            print(f"- {item}", file=sys.stderr)
        return 1
    if args.check:
        print("esm.lock matches toolchain package.json pins")
    else:
        print("rewrote toolchain esm.lock files")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
