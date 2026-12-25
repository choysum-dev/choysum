#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
# SPDX-License-Identifier: LGPL-3.0-or-later
"""Unit tests for check_js_dep_alignment.py."""

from __future__ import annotations

import importlib.util
import json
import pathlib
import tempfile
import unittest

SCRIPT = pathlib.Path(__file__).resolve().parent / "check_js_dep_alignment.py"
REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]


def load_mod():
    spec = importlib.util.spec_from_file_location("check_js_dep_alignment", SCRIPT)
    mod = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(mod)
    return mod


def write(path: pathlib.Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content, encoding="utf-8")


def write_json(path: pathlib.Path, data) -> None:
    write(path, json.dumps(data, indent=2) + "\n")


def seed_minimal_repo(root: pathlib.Path, *, web_vue="3.5.38", core_vue="^3.5.38") -> None:
    write_json(
        root / "modules/web/package.json",
        {"peerDependencies": {"vue": web_vue, "vue-router": "^5.1.0"}},
    )
    write_json(
        root / "modules/core/package.json",
        {"peerDependencies": {"vue": core_vue, "vue-router": "^5.1.0"}},
    )
    write_json(
        root / "pkg/jsengine/scripts/vuesfc/package.json",
        {
            "private": True,
            "dependencies": {
                "@vue/compiler-core": web_vue if web_vue[0].isdigit() else "3.5.38",
                "@vue/compiler-sfc": web_vue if web_vue[0].isdigit() else "3.5.38",
            },
        },
    )
    write_json(
        root / "pkg/jsengine/scripts/vuevirtual/package.json",
        {
            "private": True,
            "dependencies": {
                "@vue/language-core": "3.3.7",
                "typescript": "6.0.3",
            },
        },
    )
    write_json(
        root / "scripts/typecheck_vue_codegen/package.json",
        {
            "private": True,
            "dependencies": {
                "@vue/language-core": "3.3.7",
                "typescript": "6.0.3",
            },
        },
    )
    pin = web_vue if web_vue[:1].isdigit() else "3.5.38"
    write(
        root / "pkg/jsengine/scripts/choysummount/vue_version.go",
        f'package choysummount\n\nconst VuePackageVersion = "{pin}"\n',
    )
    for rel, deps in (
        (
            "pkg/jsengine/scripts/vuesfc",
            {
                "@vue/compiler-core": pin,
                "@vue/compiler-sfc": pin,
            },
        ),
        (
            "pkg/jsengine/scripts/vuevirtual",
            {"@vue/language-core": "3.3.7", "typescript": "6.0.3"},
        ),
    ):
        packages = {
            name: {"version": ver, "resolved": f"https://esm.sh/{name}@{ver}"}
            for name, ver in deps.items()
        }
        write_json(root / rel / "esm.lock", {"version": 1, "packages": packages})


class CheckJsDepAlignmentTest(unittest.TestCase):
    def test_current_repo_passes(self):
        mod = load_mod()
        self.assertEqual(mod.collect_errors(REPO_ROOT), [])

    def test_range_mismatch_fails(self):
        mod = load_mod()
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            seed_minimal_repo(root)
            write_json(
                root / "modules/base/package.json",
                {"peerDependencies": {"vue-router": "^5.0.0"}},
            )
            errors = mod.collect_errors(root)
            self.assertTrue(any("vue-router range mismatch" in item for item in errors))

    def test_vue_range_must_follow_web_pin(self):
        mod = load_mod()
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            seed_minimal_repo(root, core_vue="^3.5.35")
            errors = mod.collect_errors(root)
            self.assertTrue(any("vue must be '^3.5.38'" in item for item in errors))

    def test_module_dependencies_rejected(self):
        mod = load_mod()
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            seed_minimal_repo(root)
            write_json(
                root / "modules/core/package.json",
                {
                    "dependencies": {"vue": "^3.5.38"},
                    "peerDependencies": {"vue": "^3.5.38", "vue-router": "^5.1.0"},
                },
            )
            errors = mod.collect_errors(root)
            self.assertTrue(any("dependencies is not allowed" in item for item in errors))

    def test_stale_lock_fails(self):
        mod = load_mod()
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            seed_minimal_repo(root)
            write_json(
                root / "pkg/jsengine/scripts/vuesfc/esm.lock",
                {
                    "version": 1,
                    "packages": {
                        "@vue/compiler-core": {
                            "version": "3.5.0",
                            "resolved": "https://esm.sh/@vue/compiler-core@3.5.0",
                        },
                        "@vue/compiler-sfc": {
                            "version": "3.5.38",
                            "resolved": "https://esm.sh/@vue/compiler-sfc@3.5.38",
                        },
                    },
                },
            )
            errors = mod.collect_errors(root)
            self.assertTrue(any("esm.lock" in item for item in errors))

    def test_compiler_pin_must_match_web_vue(self):
        mod = load_mod()
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            seed_minimal_repo(root)
            write_json(
                root / "pkg/jsengine/scripts/vuesfc/package.json",
                {
                    "private": True,
                    "dependencies": {
                        "@vue/compiler-core": "3.5.37",
                        "@vue/compiler-sfc": "3.5.38",
                    },
                },
            )
            errors = mod.collect_errors(root)
            self.assertTrue(any("@vue/compiler-core" in item for item in errors))

    def test_vue_package_version_must_match_web_pin(self):
        mod = load_mod()
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            seed_minimal_repo(root)
            write(
                root / "pkg/jsengine/scripts/choysummount/vue_version.go",
                'package choysummount\n\nconst VuePackageVersion = "3.5.37"\n',
            )
            errors = mod.collect_errors(root)
            self.assertTrue(any("VuePackageVersion" in item for item in errors))

    def test_codegen_language_core_must_match_vuevirtual(self):
        mod = load_mod()
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            seed_minimal_repo(root)
            write_json(
                root / "scripts/typecheck_vue_codegen/package.json",
                {
                    "private": True,
                    "dependencies": {
                        "@vue/language-core": "3.3.6",
                        "typescript": "6.0.3",
                    },
                },
            )
            errors = mod.collect_errors(root)
            self.assertTrue(any("@vue/language-core mismatch" in item for item in errors))

    def test_package_lock_is_rejected(self):
        mod = load_mod()
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            seed_minimal_repo(root)
            write(root / "package-lock.json", "{}\n")
            errors = mod.collect_errors(root)
            self.assertTrue(any("package-lock.json must not be committed" in item for item in errors))


if __name__ == "__main__":
    unittest.main()
