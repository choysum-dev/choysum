#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
# SPDX-License-Identifier: LGPL-3.0-or-later
"""Unit tests for js_peer_upgrade.py."""

from __future__ import annotations

import importlib.util
import json
import pathlib
import subprocess
import sys
import tempfile
import unittest

SCRIPT = pathlib.Path(__file__).resolve().parent / "js_peer_upgrade.py"
REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]


def load_mod():
    spec = importlib.util.spec_from_file_location("js_peer_upgrade", SCRIPT)
    mod = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    sys.modules["js_peer_upgrade"] = mod
    spec.loader.exec_module(mod)
    return mod


def write(path: pathlib.Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content, encoding="utf-8")


def write_json(path: pathlib.Path, data) -> None:
    write(path, json.dumps(data, indent=2) + "\n")


def seed_repo(root: pathlib.Path) -> None:
    write_json(
        root / "modules/web/package.json",
        {"peerDependencies": {"vue": "3.5.38", "vue-router": "^5.1.0", "reka-ui": "2.10.4"}},
    )
    write_json(
        root / "modules/core/package.json",
        {
            "peerDependencies": {
                "vue": "^3.5.38",
                "vue-router": "^5.1.0",
                "moment-timezone": "^0.6.2",
            }
        },
    )
    write_json(
        root / "modules/base/package.json",
        {"peerDependencies": {"vue-router": "^5.1.0", "moment-timezone": "^0.6.2"}},
    )
    write_json(
        root / "pkg/jsengine/scripts/vuesfc/package.json",
        {
            "private": True,
            "dependencies": {
                "@vue/compiler-core": "3.5.38",
                "@vue/compiler-sfc": "3.5.38",
                "path-browserify": "1.0.1",
                "sass": "1.101.0",
            },
        },
    )
    write_json(
        root / "pkg/jsengine/scripts/vuevirtual/package.json",
        {
            "private": True,
            "dependencies": {
                "@vue/language-core": "3.3.7",
                "path-browserify": "1.0.1",
                "typescript": "6.0.3",
            },
        },
    )
    write_json(
        root / "scripts/typecheck_vue_codegen/package.json",
        {
            "private": True,
            "dependencies": {"@vue/language-core": "3.3.7", "typescript": "6.0.3"},
        },
    )
    write(
        root / "pkg/jsengine/scripts/choysummount/vue_version.go",
        'package choysummount\n\nconst VuePackageVersion = "3.5.38"\n',
    )
    for rel, deps in (
        (
            "pkg/jsengine/scripts/vuesfc",
            {
                "@vue/compiler-core": "3.5.38",
                "@vue/compiler-sfc": "3.5.38",
                "path-browserify": "1.0.1",
                "sass": "1.101.0",
            },
        ),
        (
            "pkg/jsengine/scripts/vuevirtual",
            {
                "@vue/language-core": "3.3.7",
                "path-browserify": "1.0.1",
                "typescript": "6.0.3",
            },
        ),
    ):
        packages = {
            name: {"version": ver, "resolved": f"https://esm.sh/{name}@{ver}"}
            for name, ver in deps.items()
        }
        write_json(root / rel / "esm.lock", {"version": 1, "packages": packages})


SEED_LATEST = {
    "vue": "3.5.38",
    "vue-router": "5.1.0",
    "reka-ui": "2.10.4",
    "moment-timezone": "0.6.2",
    "path-browserify": "1.0.1",
    "sass": "1.101.0",
    "@vue/language-core": "3.3.7",
    "typescript": "6.0.3",
}


def packument(latest: str, *versions: str) -> dict:
    vers = list(versions) or [latest]
    if latest not in vers:
        vers.append(latest)
    return {
        "dist-tags": {"latest": latest},
        "versions": {ver: {} for ver in vers},
    }


class JsPeerUpgradeTest(unittest.TestCase):
    def test_parse_spec_keeps_prefix(self):
        mod = load_mod()
        caret = mod.parse_spec("^3.5.38")
        exact = mod.parse_spec("3.5.38")
        tilde = mod.parse_spec("~0.6.2")
        self.assertEqual(caret.prefix, "^")
        self.assertEqual(str(caret.version), "3.5.38")
        self.assertTrue(exact.exact)
        self.assertEqual(tilde.prefix, "~")
        self.assertIsNone(mod.parse_spec(">=3.5.38"))
        self.assertIsNone(mod.parse_version("3.5.39-beta.1"))
        vuln = {
            "affected": [
                {
                    "package": {"name": "dompurify", "ecosystem": "npm"},
                    "ranges": [{"events": [{"introduced": "0"}, {"last_affected": "3.4.6"}]}],
                }
            ]
        }
        self.assertEqual(mod.osv_fixed_versions(vuln, "dompurify"), [])
        self.assertEqual(mod.osv_last_affected_versions(vuln, "dompurify"), ["3.4.6"])
        self.assertEqual(
            str(mod.vuln_fix_floor(vuln, "dompurify", ["3.4.6", "3.4.8"])),
            "3.4.8",
        )
        self.assertIsNone(mod.vuln_fix_floor(vuln, "dompurify", ["3.4.6"]))

    def test_latest_ignores_prerelease_tag(self):
        mod = load_mod()
        data = {
            "dist-tags": {"latest": "3.6.0-beta.1"},
            "versions": {"3.5.38": {}, "3.5.39": {}, "3.6.0-beta.1": {}},
        }
        self.assertEqual(mod.latest_stable(data), "3.5.39")

    def test_groups_shared_package_and_vue_train(self):
        mod = load_mod()
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            seed_repo(root)

            def fetch_packument(package: str) -> dict:
                latest = {
                    **SEED_LATEST,
                    "vue": "3.5.39",
                    "moment-timezone": "0.6.3",
                }[package]
                return packument(latest, *SEED_LATEST.values(), "3.5.39", "0.6.3")

            def fetch_osv(queries):
                return [[] for _ in queries]

            result = mod.scan_upgrades(root, fetch_packument, fetch_osv)
            by_pkg = {group.package: group for group in result.groups}
            self.assertIn("vue", by_pkg)
            self.assertIn("moment-timezone", by_pkg)
            self.assertNotIn("vue-router", by_pkg)
            vue = by_pkg["vue"]
            self.assertEqual(vue.target, "3.5.39")
            self.assertIn("modules/web/package.json", vue.files)
            self.assertIn("pkg/jsengine/scripts/vuesfc/package.json", vue.files)
            moment = by_pkg["moment-timezone"]
            self.assertEqual(sorted(moment.modules), ["base", "core"])

    def test_scan_last_affected_uses_next_published_stable(self):
        mod = load_mod()
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            seed_repo(root)
            write_json(
                root / "modules/web/package.json",
                {
                    "peerDependencies": {
                        "vue": "3.5.38",
                        "vue-router": "^5.1.0",
                        "reka-ui": "2.10.4",
                        "dompurify": "3.4.6",
                    }
                },
            )

            def fetch_packument(package: str) -> dict:
                if package == "dompurify":
                    return packument("3.4.8", "3.4.6", "3.4.8")
                latest = SEED_LATEST[package]
                return packument(latest, *SEED_LATEST.values())

            def fetch_osv(queries):
                out = []
                for package, version in queries:
                    if package == "dompurify" and version == "3.4.6":
                        out.append(
                            [
                                {
                                    "id": "GHSA-last",
                                    "affected": [
                                        {
                                            "package": {"name": "dompurify", "ecosystem": "npm"},
                                            "ranges": [
                                                {
                                                    "events": [
                                                        {"introduced": "0"},
                                                        {"last_affected": "3.4.6"},
                                                    ]
                                                }
                                            ],
                                        }
                                    ],
                                }
                            ]
                        )
                    else:
                        out.append([])
                return out

            result = mod.scan_upgrades(root, fetch_packument, fetch_osv)
            by_pkg = {group.package: group for group in result.groups}
            self.assertEqual(by_pkg["dompurify"].target, "3.4.8")
            self.assertTrue(by_pkg["dompurify"].security)

    def test_apply_vue_train_and_caret_floor(self):
        mod = load_mod()
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            seed_repo(root)
            vue = mod.UpgradeGroup(
                key="vue",
                package="vue",
                current="3.5.38",
                target="3.5.39",
                major=False,
                security=False,
                modules=["core", "web"],
                generate=[],
            )
            moment = mod.UpgradeGroup(
                key="moment-timezone",
                package="moment-timezone",
                current="0.6.2",
                target="0.6.3",
                major=False,
                security=False,
                modules=["base", "core"],
            )
            mod.apply_group(root, vue, run_generate=False)
            web = json.loads((root / "modules/web/package.json").read_text(encoding="utf-8"))
            core = json.loads((root / "modules/core/package.json").read_text(encoding="utf-8"))
            vuesfc = json.loads(
                (root / "pkg/jsengine/scripts/vuesfc/package.json").read_text(encoding="utf-8")
            )
            lock = json.loads(
                (root / "pkg/jsengine/scripts/vuesfc/esm.lock").read_text(encoding="utf-8")
            )
            go_text = (root / "pkg/jsengine/scripts/choysummount/vue_version.go").read_text(
                encoding="utf-8"
            )
            self.assertEqual(web["peerDependencies"]["vue"], "3.5.39")
            self.assertEqual(core["peerDependencies"]["vue"], "^3.5.39")
            self.assertEqual(vuesfc["dependencies"]["@vue/compiler-core"], "3.5.39")
            self.assertEqual(lock["packages"]["@vue/compiler-sfc"]["version"], "3.5.39")
            self.assertIn('const VuePackageVersion = "3.5.39"', go_text)

            seed_repo(root)
            mod.apply_group(root, moment, run_generate=False)
            core = json.loads((root / "modules/core/package.json").read_text(encoding="utf-8"))
            base = json.loads((root / "modules/base/package.json").read_text(encoding="utf-8"))
            self.assertEqual(core["peerDependencies"]["moment-timezone"], "^0.6.3")
            self.assertEqual(base["peerDependencies"]["moment-timezone"], "^0.6.3")
            web = json.loads((root / "modules/web/package.json").read_text(encoding="utf-8"))
            self.assertEqual(web["peerDependencies"]["reka-ui"], "2.10.4")

    def test_osv_fix_bumps_and_unfixed_is_reported(self):
        mod = load_mod()
        floor = mod.parse_version("3.5.38")
        target, security, ids, unfixed = mod.choose_target(
            floor,
            "3.5.40",
            ["3.5.38", "3.5.39", "3.5.40"],
            [{"id": "GHSA-1", "affected": [{"package": {"name": "vue", "ecosystem": "npm"}, "ranges": [{"events": [{"fixed": "3.5.39"}]}]}]}],
            [],
            "vue",
        )
        self.assertEqual(target, "3.5.40")
        self.assertTrue(security)
        self.assertEqual(ids, ["GHSA-1"])
        self.assertEqual(unfixed, [])

        target, security, ids, unfixed = mod.choose_target(
            floor,
            "3.5.38",
            ["3.5.38"],
            [{"id": "GHSA-2", "affected": [{"package": {"name": "vue", "ecosystem": "npm"}, "ranges": [{"events": [{"introduced": "0"}]}]}]}],
            [],
            "vue",
        )
        self.assertIsNone(target)
        self.assertTrue(security)
        self.assertEqual(unfixed, ["GHSA-2"])

        target, security, ids, unfixed = mod.choose_target(
            floor,
            "3.5.39",
            ["3.5.38", "3.5.39"],
            [
                {
                    "id": "GHSA-3",
                    "affected": [
                        {
                            "package": {"name": "vue", "ecosystem": "npm"},
                            "ranges": [{"events": [{"fixed": "3.5.39"}]}],
                        }
                    ],
                }
            ],
            [{"id": "GHSA-4"}],
            "vue",
        )
        self.assertEqual(target, "3.5.39")
        self.assertTrue(security)

        target, security, ids, unfixed = mod.choose_target(
            floor,
            "3.5.38",
            ["3.5.38"],
            [
                {
                    "id": "GHSA-5",
                    "affected": [
                        {
                            "package": {"name": "vue", "ecosystem": "npm"},
                            "ranges": [{"events": [{"fixed": "3.5.39"}]}],
                        }
                    ],
                }
            ],
            [],
            "vue",
        )
        self.assertIsNone(target)
        self.assertTrue(security)

        # latest itself can be the first published fix and still be vulnerable;
        # the scanner must keep that candidate so a later stable can be checked.
        target, security, ids, unfixed = mod.choose_target(
            floor,
            "3.5.39",
            ["3.5.38", "3.5.39", "3.5.40"],
            [
                {
                    "id": "GHSA-3",
                    "affected": [
                        {
                            "package": {"name": "vue", "ecosystem": "npm"},
                            "ranges": [{"events": [{"fixed": "3.5.39"}]}],
                        }
                    ],
                }
            ],
            [{"id": "GHSA-4"}],
            "vue",
        )
        self.assertEqual(target, "3.5.39")
        self.assertTrue(security)

    def test_scan_walks_past_vulnerable_latest_to_later_stable(self):
        mod = load_mod()
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            seed_repo(root)

            def fetch_packument(package: str) -> dict:
                if package == "vue":
                    return packument("3.5.39", "3.5.38", "3.5.39", "3.5.40")
                latest = SEED_LATEST[package]
                return packument(latest, *SEED_LATEST.values())

            def fetch_osv(queries):
                out = []
                for package, version in queries:
                    if package == "vue" and version in {"3.5.38", "3.5.39"}:
                        out.append(
                            [
                                {
                                    "id": "GHSA-vue",
                                    "affected": [
                                        {
                                            "package": {"name": "vue", "ecosystem": "npm"},
                                            "ranges": [{"events": [{"fixed": "3.5.39"}]}],
                                        }
                                    ],
                                }
                            ]
                        )
                    else:
                        out.append([])
                return out

            result = mod.scan_upgrades(root, fetch_packument, fetch_osv)
            by_pkg = {group.package: group for group in result.groups}
            self.assertEqual(by_pkg["vue"].target, "3.5.40")
            self.assertTrue(by_pkg["vue"].security)

    def test_major_and_existing_pr_selection(self):
        mod = load_mod()
        groups = [
            mod.UpgradeGroup("vue", "vue", "3.5.38", "4.0.0", True, False, ["web"]),
            mod.UpgradeGroup(
                "moment-timezone",
                "moment-timezone",
                "0.6.2",
                "0.6.3",
                False,
                True,
                ["core"],
            ),
            mod.UpgradeGroup("pinia", "pinia", "3.0.4", "3.0.5", False, False, ["web"]),
        ]
        selected = mod.select_groups(groups, [], limit=1)
        packages = [group.package for group in selected]
        self.assertEqual(packages, ["vue", "moment-timezone"])
        skipped = mod.select_groups(
            groups,
            [{"title": "chore(js): bump pinia to 3.0.5", "headRefName": "chore/js-peer-pinia-3.0.5"}],
            limit=5,
        )
        self.assertNotIn("pinia", [group.package for group in skipped])
        vue_open = mod.select_groups(
            groups,
            [
                {
                    "title": "chore(js): bump vue-router to 5.2.0",
                    "headRefName": "chore/js-peer-vue-router-5.2.0",
                }
            ],
            limit=5,
        )
        self.assertIn("vue", [group.package for group in vue_open])
        self.assertFalse(
            mod.group_already_open(
                groups[0],
                [
                    {
                        "title": "chore(js): bump vue-router to 5.2.0",
                        "headRefName": "chore/js-peer-vue-router-5.2.0",
                    }
                ],
            )
        )
        self.assertTrue(
            mod.group_already_open(
                groups[0],
                [{"title": "chore(js): bump vue to 3.5.39", "headRefName": "chore/js-peer-vue-3.5.39"}],
            )
        )

    def test_dry_run_does_not_write(self):
        mod = load_mod()
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            seed_repo(root)
            before = (root / "modules/web/package.json").read_text(encoding="utf-8")

            def fake_scan(repo_root, fetch_packument, fetch_osv):
                return mod.ScanResult(groups=[], skipped=[], unfixed=[])

            original = mod.scan_upgrades
            mod.scan_upgrades = fake_scan
            try:
                code = mod.main(["--repo", str(root), "--dry-run"])
            finally:
                mod.scan_upgrades = original
            self.assertEqual(code, 0)
            after = (root / "modules/web/package.json").read_text(encoding="utf-8")
            self.assertEqual(before, after)

    def test_open_prs_rejects_dirty_tracked_worktree(self):
        mod = load_mod()
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            seed_repo(root)
            subprocess.run(["git", "init"], cwd=root, check=True, capture_output=True)
            subprocess.run(["git", "config", "user.email", "ci@example.com"], cwd=root, check=True)
            subprocess.run(["git", "config", "user.name", "ci"], cwd=root, check=True)
            subprocess.run(["git", "add", "modules/web/package.json"], cwd=root, check=True)
            subprocess.run(
                ["git", "-c", "commit.gpgsign=false", "commit", "-m", "seed"],
                cwd=root,
                check=True,
                capture_output=True,
            )
            dirty = (root / "modules/web/package.json")
            original = dirty.read_text(encoding="utf-8")
            dirty.write_text(original + "\n", encoding="utf-8")

            def fake_scan(repo_root, fetch_packument, fetch_osv):
                return mod.ScanResult(groups=[], skipped=[], unfixed=[])

            original_scan = mod.scan_upgrades
            mod.scan_upgrades = fake_scan
            try:
                code = mod.main(["--repo", str(root), "--open-prs"])
            finally:
                mod.scan_upgrades = original_scan
            self.assertEqual(code, 1)
            self.assertEqual(dirty.read_text(encoding="utf-8"), original + "\n")

    def test_restore_worktree_removes_only_new_untracked_files(self):
        mod = load_mod()
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            seed_repo(root)
            subprocess.run(["git", "init"], cwd=root, check=True, capture_output=True)
            subprocess.run(["git", "config", "user.email", "ci@example.com"], cwd=root, check=True)
            subprocess.run(["git", "config", "user.name", "ci"], cwd=root, check=True)
            subprocess.run(["git", "add", "modules/web/package.json"], cwd=root, check=True)
            subprocess.run(
                ["git", "-c", "commit.gpgsign=false", "commit", "-m", "seed"],
                cwd=root,
                check=True,
                capture_output=True,
            )
            keep = root / "keep-me.txt"
            keep.write_text("keep\n", encoding="utf-8")
            baseline = mod.untracked_files(root)
            extra = root / "generated.txt"
            extra.write_text("temp\n", encoding="utf-8")
            dirty = root / "modules/web/package.json"
            dirty.write_text(dirty.read_text(encoding="utf-8") + "\n", encoding="utf-8")
            branch = subprocess.check_output(
                ["git", "rev-parse", "--abbrev-ref", "HEAD"],
                cwd=root,
                text=True,
            ).strip()
            mod.restore_worktree(root, branch, baseline)
            self.assertTrue(keep.is_file())
            self.assertFalse(extra.exists())
            self.assertNotIn(
                "\n\n",
                (root / "modules/web/package.json").read_text(encoding="utf-8"),
            )

    def test_package_filter_keeps_open_pr_dedup(self):
        mod = load_mod()
        groups = [
            mod.UpgradeGroup("vue", "vue", "3.5.38", "3.5.39", False, False, ["web"]),
            mod.UpgradeGroup("pinia", "pinia", "3.0.4", "3.0.5", False, False, ["web"]),
        ]
        filtered = [group for group in groups if group.package == "vue"]
        selected = mod.select_groups(
            filtered,
            [{"title": "chore(js): bump vue to 3.5.39", "headRefName": "chore/js-peer-vue-3.5.39"}],
            limit=5,
        )
        self.assertEqual(selected, [])

    def test_scan_toolchain_groups_and_skips_compilers(self):
        mod = load_mod()
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            seed_repo(root)

            def fetch_packument(package: str) -> dict:
                latest = {
                    **SEED_LATEST,
                    "sass": "1.102.0",
                    "@vue/language-core": "3.4.0",
                    "path-browserify": "1.0.2",
                }[package]
                return packument(latest, *SEED_LATEST.values(), "1.102.0", "3.4.0", "1.0.2")

            def fetch_osv(queries):
                return [[] for _ in queries]

            result = mod.scan_upgrades(root, fetch_packument, fetch_osv)
            by_pkg = {group.package: group for group in result.groups}
            self.assertNotIn("@vue/compiler-core", by_pkg)
            self.assertNotIn("@vue/compiler-sfc", by_pkg)
            sass = by_pkg["sass"]
            self.assertEqual(sass.target, "1.102.0")
            self.assertEqual(sass.toolchain, ["vuesfc"])
            self.assertIn("pkg/jsengine/scripts/vuesfc/package.json", sass.files)
            self.assertIn("pkg/jsengine/scripts/vuesfc/esm.lock", sass.files)
            language = by_pkg["@vue/language-core"]
            self.assertEqual(
                language.toolchain,
                ["typecheck_vue_codegen", "vuevirtual"],
            )
            path_pkg = by_pkg["path-browserify"]
            self.assertEqual(path_pkg.toolchain, ["vuesfc", "vuevirtual"])
            self.assertIn("pkg/jsengine/scripts/vuevirtual/esm.lock", path_pkg.files)

    def test_apply_toolchain_updates_cross_dir_pins_and_lock(self):
        mod = load_mod()
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            seed_repo(root)
            language = mod.UpgradeGroup(
                key="@vue/language-core",
                package="@vue/language-core",
                current="3.3.7",
                target="3.4.0",
                major=False,
                security=False,
                toolchain=["typecheck_vue_codegen", "vuevirtual"],
            )
            sass = mod.UpgradeGroup(
                key="sass",
                package="sass",
                current="1.101.0",
                target="1.102.0",
                major=False,
                security=False,
                toolchain=["vuesfc"],
            )
            mod.apply_group(root, language, run_generate=False)
            virtual = json.loads(
                (root / "pkg/jsengine/scripts/vuevirtual/package.json").read_text(encoding="utf-8")
            )
            codegen = json.loads(
                (root / "scripts/typecheck_vue_codegen/package.json").read_text(encoding="utf-8")
            )
            virtual_lock = json.loads(
                (root / "pkg/jsengine/scripts/vuevirtual/esm.lock").read_text(encoding="utf-8")
            )
            self.assertEqual(virtual["dependencies"]["@vue/language-core"], "3.4.0")
            self.assertEqual(codegen["dependencies"]["@vue/language-core"], "3.4.0")
            self.assertEqual(virtual_lock["packages"]["@vue/language-core"]["version"], "3.4.0")
            vuesfc = json.loads(
                (root / "pkg/jsengine/scripts/vuesfc/package.json").read_text(encoding="utf-8")
            )
            self.assertEqual(vuesfc["dependencies"]["@vue/compiler-core"], "3.5.38")

            seed_repo(root)
            mod.apply_group(root, sass, run_generate=False)
            vuesfc = json.loads(
                (root / "pkg/jsengine/scripts/vuesfc/package.json").read_text(encoding="utf-8")
            )
            vuesfc_lock = json.loads(
                (root / "pkg/jsengine/scripts/vuesfc/esm.lock").read_text(encoding="utf-8")
            )
            self.assertEqual(vuesfc["dependencies"]["sass"], "1.102.0")
            self.assertEqual(vuesfc_lock["packages"]["sass"]["version"], "1.102.0")
            self.assertEqual(vuesfc["dependencies"]["@vue/compiler-sfc"], "3.5.38")

    def test_scan_skips_inexact_toolchain_pins(self):
        mod = load_mod()
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            seed_repo(root)
            write_json(
                root / "pkg/jsengine/scripts/vuesfc/package.json",
                {
                    "private": True,
                    "dependencies": {
                        "@vue/compiler-core": "3.5.38",
                        "@vue/compiler-sfc": "3.5.38",
                        "path-browserify": "1.0.1",
                        "sass": "^1.101.0",
                    },
                },
            )

            def fetch_packument(package: str) -> dict:
                latest = {**SEED_LATEST, "sass": "1.102.0"}[package]
                return packument(latest, *SEED_LATEST.values(), "1.102.0")

            def fetch_osv(queries):
                return [[] for _ in queries]

            result = mod.scan_upgrades(root, fetch_packument, fetch_osv)
            self.assertNotIn("sass", {group.package for group in result.groups})
            self.assertTrue(
                any("sass: toolchain pins must be exact" in item for item in result.skipped)
            )

    def test_scan_and_apply_shared_module_and_toolchain_package(self):
        mod = load_mod()
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            seed_repo(root)
            write_json(
                root / "modules/web/package.json",
                {
                    "peerDependencies": {
                        "vue": "3.5.38",
                        "vue-router": "^5.1.0",
                        "reka-ui": "2.10.4",
                        "path-browserify": "^1.0.1",
                    }
                },
            )

            def fetch_packument(package: str) -> dict:
                latest = {**SEED_LATEST, "path-browserify": "1.0.2"}[package]
                return packument(latest, *SEED_LATEST.values(), "1.0.2")

            def fetch_osv(queries):
                return [[] for _ in queries]

            result = mod.scan_upgrades(root, fetch_packument, fetch_osv)
            group = {item.package: item for item in result.groups}["path-browserify"]
            self.assertEqual(group.modules, ["web"])
            self.assertEqual(group.toolchain, ["vuesfc", "vuevirtual"])
            self.assertIn("modules/web/package.json", group.files)
            self.assertIn("pkg/jsengine/scripts/vuesfc/package.json", group.files)
            self.assertIn("pkg/jsengine/scripts/vuevirtual/package.json", group.files)
            mod.apply_group(root, group, run_generate=False)
            web = json.loads((root / "modules/web/package.json").read_text(encoding="utf-8"))
            vuesfc = json.loads(
                (root / "pkg/jsengine/scripts/vuesfc/package.json").read_text(encoding="utf-8")
            )
            virtual = json.loads(
                (root / "pkg/jsengine/scripts/vuevirtual/package.json").read_text(encoding="utf-8")
            )
            self.assertEqual(web["peerDependencies"]["path-browserify"], "^1.0.2")
            self.assertEqual(vuesfc["dependencies"]["path-browserify"], "1.0.2")
            self.assertEqual(virtual["dependencies"]["path-browserify"], "1.0.2")

    def test_scan_does_not_lower_higher_existing_pins(self):
        mod = load_mod()
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            seed_repo(root)
            write_json(
                root / "modules/web/package.json",
                {
                    "peerDependencies": {
                        "vue": "3.5.38",
                        "vue-router": "^5.1.0",
                        "reka-ui": "2.10.4",
                        "path-browserify": "^1.0.0",
                    }
                },
            )
            write_json(
                root / "pkg/jsengine/scripts/vuevirtual/package.json",
                {
                    "private": True,
                    "dependencies": {
                        "@vue/language-core": "3.3.7",
                        "path-browserify": "1.0.2",
                        "typescript": "6.0.3",
                    },
                },
            )

            def fetch_packument(package: str) -> dict:
                latest = {**SEED_LATEST, "path-browserify": "1.0.1"}[package]
                return packument(latest, *SEED_LATEST.values(), "1.0.0", "1.0.2")

            def fetch_osv(queries):
                return [[] for _ in queries]

            result = mod.scan_upgrades(root, fetch_packument, fetch_osv)
            self.assertNotIn("path-browserify", {group.package for group in result.groups})
            self.assertTrue(
                any(
                    "path-browserify: target 1.0.1 is below current pin 1.0.2" in item
                    for item in result.skipped
                )
            )

            def fetch_catchup(package: str) -> dict:
                latest = {**SEED_LATEST, "path-browserify": "1.0.2"}[package]
                return packument(latest, *SEED_LATEST.values(), "1.0.0", "1.0.2")

            catchup = mod.scan_upgrades(root, fetch_catchup, fetch_osv)
            group = {item.package: item for item in catchup.groups}["path-browserify"]
            self.assertEqual(group.current, "1.0.0")
            self.assertEqual(group.target, "1.0.2")

    def test_scan_continues_security_search_above_highest_pin(self):
        mod = load_mod()
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            seed_repo(root)
            write_json(
                root / "modules/web/package.json",
                {
                    "peerDependencies": {
                        "vue": "3.5.38",
                        "vue-router": "^5.1.0",
                        "reka-ui": "2.10.4",
                        "path-browserify": "^1.0.0",
                    }
                },
            )
            write_json(
                root / "pkg/jsengine/scripts/vuevirtual/package.json",
                {
                    "private": True,
                    "dependencies": {
                        "@vue/language-core": "3.3.7",
                        "path-browserify": "1.0.2",
                        "typescript": "6.0.3",
                    },
                },
            )

            def fetch_packument(package: str) -> dict:
                if package == "path-browserify":
                    return packument("1.0.2", "1.0.0", "1.0.1", "1.0.2", "1.0.3")
                latest = SEED_LATEST[package]
                return packument(latest, *SEED_LATEST.values())

            def fetch_osv(queries):
                out = []
                for package, version in queries:
                    if package == "path-browserify" and version == "1.0.0":
                        out.append(
                            [
                                {
                                    "id": "GHSA-low",
                                    "affected": [
                                        {
                                            "package": {
                                                "name": "path-browserify",
                                                "ecosystem": "npm",
                                            },
                                            "ranges": [
                                                {"events": [{"fixed": "1.0.1"}]}
                                            ],
                                        }
                                    ],
                                }
                            ]
                        )
                    elif package == "path-browserify" and version == "1.0.2":
                        out.append(
                            [
                                {
                                    "id": "GHSA-high",
                                    "affected": [
                                        {
                                            "package": {
                                                "name": "path-browserify",
                                                "ecosystem": "npm",
                                            },
                                            "ranges": [
                                                {"events": [{"fixed": "1.0.3"}]}
                                            ],
                                        }
                                    ],
                                }
                            ]
                        )
                    else:
                        out.append([])
                return out

            result = mod.scan_upgrades(root, fetch_packument, fetch_osv)
            group = {item.package: item for item in result.groups}["path-browserify"]
            self.assertEqual(group.target, "1.0.3")
            self.assertTrue(group.security)

    def test_scan_queries_osv_for_higher_current_pins(self):
        mod = load_mod()
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            seed_repo(root)
            write_json(
                root / "modules/web/package.json",
                {
                    "peerDependencies": {
                        "vue": "3.5.38",
                        "vue-router": "^5.1.0",
                        "reka-ui": "2.10.4",
                        "path-browserify": "^1.0.0",
                    }
                },
            )
            write_json(
                root / "pkg/jsengine/scripts/vuevirtual/package.json",
                {
                    "private": True,
                    "dependencies": {
                        "@vue/language-core": "3.3.7",
                        "path-browserify": "1.0.2",
                        "typescript": "6.0.3",
                    },
                },
            )

            queried: list[tuple[str, str]] = []

            def fetch_packument(package: str) -> dict:
                if package == "path-browserify":
                    return packument("1.0.2", "1.0.0", "1.0.1", "1.0.2", "1.0.3")
                latest = SEED_LATEST[package]
                return packument(latest, *SEED_LATEST.values())

            advisory = {
                "id": "GHSA-high",
                "affected": [
                    {
                        "package": {
                            "name": "path-browserify",
                            "ecosystem": "npm",
                        },
                        "ranges": [{"events": [{"fixed": "1.0.3"}]}],
                    }
                ],
            }

            def fetch_osv(queries):
                queried.extend(queries)
                out = []
                for package, version in queries:
                    if package == "path-browserify" and version == "1.0.2":
                        out.append(
                            [
                                advisory,
                                advisory,
                                {
                                    "affected": [
                                        {
                                            "package": {
                                                "name": "path-browserify",
                                                "ecosystem": "npm",
                                            },
                                            "ranges": [
                                                {"events": [{"fixed": "1.0.3"}]}
                                            ],
                                        }
                                    ],
                                },
                            ]
                        )
                    else:
                        out.append([])
                return out

            result = mod.scan_upgrades(root, fetch_packument, fetch_osv)
            self.assertIn(("path-browserify", "1.0.0"), queried)
            self.assertIn(("path-browserify", "1.0.2"), queried)
            group = {item.package: item for item in result.groups}["path-browserify"]
            self.assertEqual(group.current, "1.0.0")
            self.assertEqual(group.target, "1.0.3")
            self.assertTrue(group.security)

    def test_collect_toolchain_requires_manifests(self):
        mod = load_mod()
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            seed_repo(root)
            (root / "scripts/typecheck_vue_codegen/package.json").unlink()
            with self.assertRaises(FileNotFoundError):
                mod.collect_toolchain(root)


if __name__ == "__main__":
    unittest.main()
