#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
# SPDX-License-Identifier: LGPL-3.0-or-later
"""Unit tests for refresh_esm_lock.py."""

from __future__ import annotations

import importlib.util
import json
import pathlib
import tempfile
import unittest

SCRIPT = pathlib.Path(__file__).resolve().parent / "refresh_esm_lock.py"
REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]


def load_mod():
    spec = importlib.util.spec_from_file_location("refresh_esm_lock", SCRIPT)
    mod = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(mod)
    return mod


def write_toolchain(root: pathlib.Path, rel: str, deps: dict[str, str], lock=None) -> None:
    directory = root / rel
    directory.mkdir(parents=True, exist_ok=True)
    (directory / "package.json").write_text(
        json.dumps({"private": True, "dependencies": deps}, indent=2) + "\n",
        encoding="utf-8",
    )
    if lock is not None:
        (directory / "esm.lock").write_text(json.dumps(lock, indent=2) + "\n", encoding="utf-8")


class RefreshEsmLockTest(unittest.TestCase):
    def test_repo_locks_already_match(self):
        mod = load_mod()
        self.assertEqual(mod.refresh_all(REPO_ROOT, check_only=True), [])

    def test_rewrites_lock_from_exact_pins(self):
        mod = load_mod()
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            write_toolchain(
                root,
                "pkg/jsengine/scripts/vuesfc",
                {"sass": "1.2.3"},
            )
            write_toolchain(
                root,
                "pkg/jsengine/scripts/vuevirtual",
                {"typescript": "6.0.3"},
            )
            self.assertEqual(mod.refresh_all(root, check_only=False), [])
            lock = json.loads(
                (root / "pkg/jsengine/scripts/vuesfc/esm.lock").read_text(encoding="utf-8")
            )
            self.assertEqual(lock["packages"]["sass"]["version"], "1.2.3")
            self.assertEqual(
                lock["packages"]["sass"]["resolved"], "https://esm.sh/sass@1.2.3"
            )
            self.assertEqual(mod.refresh_all(root, check_only=True), [])

    def test_check_fails_when_lock_lags(self):
        mod = load_mod()
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            write_toolchain(
                root,
                "pkg/jsengine/scripts/vuesfc",
                {"sass": "1.2.3"},
                lock={
                    "version": 1,
                    "packages": {
                        "sass": {
                            "version": "1.0.0",
                            "resolved": "https://esm.sh/sass@1.0.0",
                        }
                    },
                },
            )
            write_toolchain(
                root,
                "pkg/jsengine/scripts/vuevirtual",
                {"typescript": "6.0.3"},
                lock={
                    "version": 1,
                    "packages": {
                        "typescript": {
                            "version": "6.0.3",
                            "resolved": "https://esm.sh/typescript@6.0.3",
                        }
                    },
                },
            )
            errors = mod.refresh_all(root, check_only=True)
            self.assertTrue(any("vuesfc/esm.lock" in item for item in errors))

    def test_rejects_range_pins(self):
        mod = load_mod()
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            write_toolchain(
                root,
                "pkg/jsengine/scripts/vuesfc",
                {"sass": "^1.2.3"},
            )
            with self.assertRaises(SystemExit):
                mod.exact_dependencies(root / "pkg/jsengine/scripts/vuesfc/package.json")


if __name__ == "__main__":
    unittest.main()
