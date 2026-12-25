#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
# SPDX-License-Identifier: LGPL-3.0-or-later
"""Check module peer alignment and toolchain JS pins.

Modules declare third-party JS only in peerDependencies. Shared packages use
one range string. Vue is pinned exactly in modules/web and ranged as ^pin in
other modules. Toolchain package.json pins must match esm.lock.

Exit 0 when clean; exit 1 and print violations otherwise.
"""

from __future__ import annotations

import argparse
import json
import pathlib
import re
import subprocess
import sys


REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]
EXACT_PIN = re.compile(r"^\d+\.\d+\.\d+$")
VUE_VERSION_RE = re.compile(r'const VuePackageVersion = "([^"]+)"')
IGNORED_MODULES = {".choysum", "tmp"}
TOOLCHAIN_CODEGEN = pathlib.Path("scripts/typecheck_vue_codegen/package.json")
VUEVIRTUAL_PKG = pathlib.Path("pkg/jsengine/scripts/vuevirtual/package.json")
VUESFC_PKG = pathlib.Path("pkg/jsengine/scripts/vuesfc/package.json")
WEB_PKG = pathlib.Path("modules/web/package.json")
VUE_VERSION_GO = pathlib.Path("pkg/jsengine/scripts/choysummount/vue_version.go")


def load_json(path: pathlib.Path):
    return json.loads(path.read_text(encoding="utf-8"))


def module_manifests(repo_root: pathlib.Path) -> list[tuple[str, pathlib.Path, dict]]:
    modules_root = repo_root / "modules"
    out: list[tuple[str, pathlib.Path, dict]] = []
    if not modules_root.is_dir():
        return out
    for package_path in sorted(modules_root.glob("*/package.json")):
        name = package_path.parent.name
        if name in IGNORED_MODULES:
            continue
        data = load_json(package_path)
        if not isinstance(data, dict):
            raise ValueError(f"{package_path}: package.json must be an object")
        out.append((name, package_path, data))
    return out


def tracked_package_locks(repo_root: pathlib.Path) -> list[str]:
    try:
        proc = subprocess.run(
            ["git", "-C", str(repo_root), "ls-files", "*package-lock.json"],
            check=False,
            capture_output=True,
            text=True,
        )
    except OSError:
        proc = None
    if proc is not None and proc.returncode == 0:
        return [line.strip() for line in proc.stdout.splitlines() if line.strip()]
    found = []
    for path in repo_root.rglob("package-lock.json"):
        if "node_modules" in path.parts or ".git" in path.parts:
            continue
        found.append(str(path.relative_to(repo_root)))
    return sorted(found)


def check_modules(repo_root: pathlib.Path) -> list[str]:
    errors: list[str] = []
    manifests = module_manifests(repo_root)
    ranges: dict[str, dict[str, str]] = {}
    web_vue = ""

    for name, path, data in manifests:
        rel = path.relative_to(repo_root)
        for field in ("dependencies", "devDependencies"):
            value = data.get(field)
            if value:
                errors.append(f"{rel}: {field} is not allowed; use peerDependencies")
        peers = data.get("peerDependencies") or {}
        if peers and not isinstance(peers, dict):
            errors.append(f"{rel}: peerDependencies must be an object")
            continue
        if not isinstance(peers, dict):
            continue
        for pkg, raw in peers.items():
            version = str(raw).strip()
            ranges.setdefault(str(pkg), {})[name] = version
        if name == "web":
            web_vue = str(peers.get("vue", "")).strip()

    if not web_vue:
        errors.append(f"{WEB_PKG}: missing exact peerDependencies.vue pin")
    elif not EXACT_PIN.match(web_vue):
        errors.append(f"{WEB_PKG}: vue must be an exact major.minor.patch pin, got {web_vue!r}")
    else:
        want_range = f"^{web_vue}"
        for module, version in sorted(ranges.get("vue", {}).items()):
            if module == "web":
                if version != web_vue:
                    errors.append(f"modules/web/package.json: vue pin mismatch {version!r}")
                continue
            if version != want_range:
                errors.append(
                    f"modules/{module}/package.json: vue must be {want_range!r}, got {version!r}"
                )

    for pkg, by_module in sorted(ranges.items()):
        if pkg == "vue":
            continue
        unique = sorted(set(by_module.values()))
        if len(unique) > 1:
            detail = ", ".join(f"{mod}={ver}" for mod, ver in sorted(by_module.items()))
            errors.append(f"peer {pkg} range mismatch: {detail}")
    return errors


def check_vue_train(repo_root: pathlib.Path) -> list[str]:
    errors: list[str] = []
    web = load_json(repo_root / WEB_PKG)
    web_vue = str((web.get("peerDependencies") or {}).get("vue", "")).strip()
    vuesfc = load_json(repo_root / VUESFC_PKG)
    deps = vuesfc.get("dependencies") or {}
    for compiler in ("@vue/compiler-core", "@vue/compiler-sfc"):
        got = str(deps.get(compiler, "")).strip()
        if got != web_vue:
            errors.append(
                f"{VUESFC_PKG}: {compiler} must equal modules/web vue {web_vue!r}, got {got!r}"
            )
    go_text = (repo_root / VUE_VERSION_GO).read_text(encoding="utf-8")
    match = VUE_VERSION_RE.search(go_text)
    if match is None:
        errors.append(f"{VUE_VERSION_GO}: missing VuePackageVersion")
    elif match.group(1) != web_vue:
        errors.append(
            f"{VUE_VERSION_GO}: VuePackageVersion={match.group(1)!r} != web vue {web_vue!r}; "
            "run go generate ./pkg/jsengine/scripts/choysummount/..."
        )
    return errors


def check_toolchain_locks(repo_root: pathlib.Path) -> list[str]:
    errors: list[str] = []
    script = pathlib.Path(__file__).resolve().parent / "refresh_esm_lock.py"
    # Import locally so --repo temp trees reuse the same comparison.
    import importlib.util

    loader = importlib.util.spec_from_file_location("refresh_esm_lock", script)
    mod = importlib.util.module_from_spec(loader)
    assert loader.loader is not None
    loader.loader.exec_module(mod)
    errors.extend(mod.refresh_all(repo_root, check_only=True))

    virtual = load_json(repo_root / VUEVIRTUAL_PKG).get("dependencies") or {}
    codegen_path = repo_root / TOOLCHAIN_CODEGEN
    if codegen_path.is_file():
        codegen = load_json(codegen_path).get("dependencies") or {}
        for pkg in ("@vue/language-core", "typescript"):
            left = str(virtual.get(pkg, "")).strip()
            right = str(codegen.get(pkg, "")).strip()
            if left != right:
                errors.append(
                    f"{pkg} mismatch: vuevirtual={left!r} typecheck_vue_codegen={right!r}"
                )
    return errors


def collect_errors(repo_root: pathlib.Path) -> list[str]:
    errors: list[str] = []
    errors.extend(check_modules(repo_root))
    errors.extend(check_vue_train(repo_root))
    errors.extend(check_toolchain_locks(repo_root))
    for lock in tracked_package_locks(repo_root):
        errors.append(f"{lock}: package-lock.json must not be committed")
    return errors


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", default=str(REPO_ROOT))
    args = parser.parse_args(argv)
    repo_root = pathlib.Path(args.repo).resolve()
    try:
        errors = collect_errors(repo_root)
    except (OSError, ValueError, json.JSONDecodeError) as exc:
        print(f"js dep alignment check failed: {exc}", file=sys.stderr)
        return 1
    if errors:
        print("js dep alignment check failed:", file=sys.stderr)
        for item in errors:
            print(f"- {item}", file=sys.stderr)
        return 1
    print("js dep alignment check passed")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
