#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
# SPDX-License-Identifier: LGPL-3.0-or-later
"""Scan module peers and toolchain JS pins, then open grouped upgrade pull requests.

Reads modules/*/package.json peerDependencies and the private toolchain
manifests under pkg/jsengine/scripts/{vuesfc,vuevirtual} and
scripts/typecheck_vue_codegen. Queries the npm registry for the latest stable
version and OSV for advisories. One package is one upgrade group. Vue is a
separate train that also updates the web exact pin, vuesfc compilers, esm.lock,
and generated VuePackageVersion. Other toolchain pins stay exact, refresh
esm.lock, and keep cross-directory versions aligned.

Default mode is --dry-run. --apply mutates the working tree. --open-prs
creates one branch and pull request per selected group. Does not run npm,
write package-lock.json, or merge pull requests.

Usage:
  python3 scripts/ci/js_peer_upgrade.py --dry-run
  python3 scripts/ci/js_peer_upgrade.py --apply --skip-generate
  python3 scripts/ci/js_peer_upgrade.py --apply --open-prs
"""

from __future__ import annotations

import argparse
import json
import os
import pathlib
import re
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field


REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]
EXACT_PIN = re.compile(r"^\d+\.\d+\.\d+$")
RANGE_PIN = re.compile(r"^([\^~])(\d+\.\d+\.\d+)$")
IGNORED_MODULES = {".choysum", "tmp"}
VUE_TRAIN = "vue"
VUESFC_COMPILERS = ("@vue/compiler-core", "@vue/compiler-sfc")
TOOLCHAIN_MANIFESTS = (
    ("vuesfc", pathlib.Path("pkg/jsengine/scripts/vuesfc/package.json")),
    ("vuevirtual", pathlib.Path("pkg/jsengine/scripts/vuevirtual/package.json")),
    (
        "typecheck_vue_codegen",
        pathlib.Path("scripts/typecheck_vue_codegen/package.json"),
    ),
)
TOOLCHAIN_LOCK_FILES = {
    "vuesfc": "pkg/jsengine/scripts/vuesfc/esm.lock",
    "vuevirtual": "pkg/jsengine/scripts/vuevirtual/esm.lock",
}
TOOLCHAIN_GENERATE = {
    "vuesfc": "go generate ./pkg/jsengine/scripts/vuesfc/...",
    "vuevirtual": "go generate ./pkg/jsengine/scripts/vuevirtual/...",
}
NPM_REGISTRY = "https://registry.npmjs.org"
OSV_QUERYBATCH = "https://api.osv.dev/v1/querybatch"
OSV_VULN = "https://api.osv.dev/v1/vulns/"
PR_LIMIT = 5
BRANCH_PREFIX = "chore/js-peer-"
TITLE_PREFIX = "chore(js):"
USER_AGENT = "choysum-js-peer-upgrade"


@dataclass(frozen=True)
class Version:
    major: int
    minor: int
    patch: int

    def as_tuple(self) -> tuple[int, int, int]:
        return (self.major, self.minor, self.patch)

    def __str__(self) -> str:
        return f"{self.major}.{self.minor}.{self.patch}"


@dataclass
class PeerSpec:
    raw: str
    prefix: str
    version: Version

    @property
    def exact(self) -> bool:
        return self.prefix == ""


@dataclass
class UpgradeGroup:
    key: str
    package: str
    current: str
    target: str
    major: bool
    security: bool
    modules: list[str] = field(default_factory=list)
    toolchain: list[str] = field(default_factory=list)
    files: list[str] = field(default_factory=list)
    generate: list[str] = field(default_factory=list)
    advisories: list[str] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)

    @property
    def branch(self) -> str:
        slug = package_slug(self.package)
        kind = "security-" if self.security else ""
        major = "major-" if self.major else ""
        return f"{BRANCH_PREFIX}{kind}{major}{slug}-{self.target}"

    @property
    def title(self) -> str:
        kind = "security " if self.security else ""
        major = "major " if self.major else ""
        return f"{TITLE_PREFIX} {kind}{major}bump {self.package} to {self.target}"


@dataclass
class ScanResult:
    groups: list[UpgradeGroup]
    skipped: list[str]
    unfixed: list[str]


def parse_version(text: str) -> Version | None:
    raw = str(text).strip()
    if not EXACT_PIN.match(raw):
        return None
    major, minor, patch = (int(part) for part in raw.split("."))
    return Version(major, minor, patch)


def parse_spec(raw: str) -> PeerSpec | None:
    text = str(raw).strip()
    exact = parse_version(text)
    if exact is not None:
        return PeerSpec(raw=text, prefix="", version=exact)
    match = RANGE_PIN.match(text)
    if match is None:
        return None
    version = parse_version(match.group(2))
    if version is None:
        return None
    return PeerSpec(raw=text, prefix=match.group(1), version=version)


def format_spec(prefix: str, version: str) -> str:
    return f"{prefix}{version}" if prefix else version


def load_json(path: pathlib.Path):
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path: pathlib.Path, data) -> None:
    path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")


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


def collect_peers(repo_root: pathlib.Path) -> dict[str, dict[str, str]]:
    peers: dict[str, dict[str, str]] = {}
    for name, _path, data in module_manifests(repo_root):
        declared = data.get("peerDependencies") or {}
        if not isinstance(declared, dict):
            continue
        for pkg, raw in declared.items():
            peers.setdefault(str(pkg), {})[name] = str(raw).strip()
    return peers


def collect_toolchain(repo_root: pathlib.Path) -> dict[str, dict[str, str]]:
    pins: dict[str, dict[str, str]] = {}
    for source, rel in TOOLCHAIN_MANIFESTS:
        path = repo_root / rel
        if not path.is_file():
            raise FileNotFoundError(f"{rel}: toolchain manifest is missing")
        data = load_json(path)
        if not isinstance(data, dict):
            raise ValueError(f"{rel}: package.json must be an object")
        deps = data.get("dependencies") or {}
        if not isinstance(deps, dict):
            raise ValueError(f"{rel}: dependencies must be an object")
        for pkg, raw in deps.items():
            name = str(pkg)
            if name in VUESFC_COMPILERS:
                continue
            pins.setdefault(name, {})[source] = str(raw).strip()
    return pins


def toolchain_group_files(sources: list[str]) -> list[str]:
    files: list[str] = []
    manifests = dict(TOOLCHAIN_MANIFESTS)
    for source in sources:
        files.append(str(manifests[source]))
        lock = TOOLCHAIN_LOCK_FILES.get(source)
        if lock and lock not in files:
            files.append(lock)
    return files


def toolchain_generate(sources: list[str]) -> list[str]:
    commands: list[str] = []
    for source in sources:
        command = TOOLCHAIN_GENERATE.get(source)
        if command and command not in commands:
            commands.append(command)
    return commands


def current_floor(specs: dict[str, str]) -> tuple[str, PeerSpec] | None:
    parsed: list[tuple[str, PeerSpec]] = []
    for module, raw in specs.items():
        spec = parse_spec(raw)
        if spec is None:
            return None
        parsed.append((module, spec))
    if not parsed:
        return None
    module, spec = min(parsed, key=lambda item: item[1].version.as_tuple())
    return module, spec


def current_ceiling(specs: dict[str, str]) -> Version | None:
    parsed: list[Version] = []
    for raw in specs.values():
        spec = parse_spec(raw)
        if spec is None:
            return None
        parsed.append(spec.version)
    if not parsed:
        return None
    return max(parsed, key=lambda item: item.as_tuple())


def http_json(url: str, payload: dict | None = None, timeout: int = 30):
    data = None if payload is None else json.dumps(payload).encode("utf-8")
    headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def npm_packument_url(package: str) -> str:
    return f"{NPM_REGISTRY}/{urllib.parse.quote(package, safe='@')}"


def stable_versions(packument: dict) -> list[str]:
    versions = packument.get("versions") or {}
    out = [ver for ver in versions if parse_version(ver) is not None]
    out.sort(key=lambda item: parse_version(item).as_tuple())  # type: ignore[union-attr]
    return out


def latest_stable(packument: dict) -> str | None:
    latest = str((packument.get("dist-tags") or {}).get("latest") or "").strip()
    if parse_version(latest) is not None:
        return latest
    stables = stable_versions(packument)
    return stables[-1] if stables else None


def affected_for_package(vuln: dict, package: str) -> list[dict]:
    matched = []
    for affected in vuln.get("affected") or []:
        name = str((affected.get("package") or {}).get("name") or "").strip()
        ecosystem = str((affected.get("package") or {}).get("ecosystem") or "").strip()
        if name and name != package:
            continue
        if ecosystem and ecosystem.lower() != "npm":
            continue
        matched.append(affected)
    return matched


def osv_range_bounds(vuln: dict, package: str = "") -> tuple[list[str], list[str]]:
    fixed: list[str] = []
    last_affected: list[str] = []
    affected_list = affected_for_package(vuln, package) if package else list(vuln.get("affected") or [])
    for affected in affected_list:
        for rng in affected.get("ranges") or []:
            for event in rng.get("events") or []:
                value = str(event.get("fixed") or "").strip()
                if parse_version(value) is not None:
                    fixed.append(value)
                    continue
                last = str(event.get("last_affected") or "").strip()
                if parse_version(last) is not None:
                    last_affected.append(last)
    return fixed, last_affected


def osv_fixed_versions(vuln: dict, package: str = "") -> list[str]:
    return osv_range_bounds(vuln, package)[0]


def osv_last_affected_versions(vuln: dict, package: str = "") -> list[str]:
    return osv_range_bounds(vuln, package)[1]


def next_stable_after(stables: list[str], last: Version) -> str | None:
    for item in stables:
        parsed = parse_version(item)
        if parsed is not None and parsed.as_tuple() > last.as_tuple():
            return item
    return None


def vuln_fix_floor(vuln: dict, package: str, stables: list[str]) -> Version | None:
    """Lowest published version that clears this advisory, or None if unfixed."""
    fixed, lasts = osv_range_bounds(vuln, package)
    floors: list[Version] = []
    for item in fixed:
        parsed = parse_version(item)
        if parsed is not None:
            floors.append(parsed)
    for item in lasts:
        last = parse_version(item)
        if last is None:
            continue
        nxt = next_stable_after(stables, last)
        if nxt is None:
            return None
        parsed = parse_version(nxt)
        if parsed is not None:
            floors.append(parsed)
    if not floors:
        return None
    return max(floors, key=lambda item: item.as_tuple())


def hydrate_vuln(vuln: dict, fetcher=http_json) -> dict:
    if vuln.get("affected"):
        return vuln
    vuln_id = str(vuln.get("id") or "").strip()
    if not vuln_id:
        return vuln
    return fetcher(OSV_VULN + urllib.parse.quote(vuln_id, safe=""))


def query_osv_batch(queries: list[tuple[str, str]], fetcher=http_json) -> list[list[dict]]:
    if not queries:
        return []
    payload = {
        "queries": [
            {"package": {"name": name, "ecosystem": "npm"}, "version": version}
            for name, version in queries
        ]
    }
    data = fetcher(OSV_QUERYBATCH, payload)
    results = data.get("results") or []
    cache: dict[str, dict] = {}
    out: list[list[dict]] = []
    for index, _query in enumerate(queries):
        item = results[index] if index < len(results) else {}
        hydrated = []
        for vuln in item.get("vulns") or []:
            vuln_id = str(vuln.get("id") or "")
            if vuln_id and vuln_id in cache:
                hydrated.append(cache[vuln_id])
                continue
            full = hydrate_vuln(vuln, fetcher=fetcher)
            if vuln_id:
                cache[vuln_id] = full
            hydrated.append(full)
        out.append(hydrated)
    return out


def required_fix_version(vulns: list[dict], package: str, stables: list[str]) -> Version | None:
    needed: list[Version] = []
    for vuln in vulns:
        floor = vuln_fix_floor(vuln, package, stables)
        if floor is None:
            return None
        needed.append(floor)
    if not needed:
        return None
    return max(needed, key=lambda item: item.as_tuple())


def first_stable_at_least(stables: list[str], minimum: Version, floor: Version) -> str | None:
    for item in stables:
        parsed = parse_version(item)
        if parsed is None:
            continue
        if parsed.as_tuple() >= minimum.as_tuple() and parsed.as_tuple() > floor.as_tuple():
            return item
    return None


def first_clean_target(
    package: str,
    target: str,
    latest: str,
    stables: list[str],
    floor: Version,
    latest_vulns: list[dict],
    fetch_osv,
) -> str | None:
    """Return target or a later published stable that OSV does not flag."""
    start = parse_version(target)
    if start is None:
        return None
    candidates = []
    for item in stables:
        parsed = parse_version(item)
        if parsed is None:
            continue
        if parsed.as_tuple() >= start.as_tuple() and parsed.as_tuple() > floor.as_tuple():
            candidates.append(item)
    if target not in candidates and parse_version(target) is not None:
        return None
    known = {latest: latest_vulns}
    pending = [item for item in candidates if item not in known]
    if pending:
        results = fetch_osv([(package, item) for item in pending])
        for item, vulns in zip(pending, results):
            known[item] = vulns
    for item in candidates:
        if not known.get(item):
            return item
    return None


def choose_target(
    floor: Version,
    latest: str,
    stables: list[str],
    current_vulns: list[dict],
    latest_vulns: list[dict],
    package: str = "",
) -> tuple[str | None, bool, list[str], list[str]]:
    """Return target version, security flag, advisory ids, and unfixed notes."""
    latest_ver = parse_version(latest)
    if latest_ver is None:
        return None, False, [], ["latest is not a stable major.minor.patch"]

    current_ids = [str(v.get("id") or "") for v in current_vulns if v.get("id")]
    unfixed = [
        str(v.get("id") or "unknown")
        for v in current_vulns
        if vuln_fix_floor(v, package, stables) is None
    ]
    security = bool(current_vulns)

    if unfixed:
        return None, security, current_ids, unfixed

    min_target = floor
    if current_vulns:
        needed = required_fix_version(current_vulns, package, stables)
        if needed is None:
            return None, True, current_ids, current_ids or ["unknown"]
        if needed.as_tuple() > min_target.as_tuple():
            min_target = needed

    latest_ok = (
        latest_ver.as_tuple() > floor.as_tuple()
        and latest_ver.as_tuple() >= min_target.as_tuple()
        and not latest_vulns
    )
    if latest_ok:
        return latest, security, current_ids, []

    if current_vulns:
        picked = first_stable_at_least(stables, min_target, floor)
        if picked is not None:
            # first_clean_target walks later stables if this candidate is still vulnerable.
            return picked, True, current_ids, []

    return None, security, current_ids, unfixed


def vue_train_files(repo_root: pathlib.Path) -> list[str]:
    files = [
        "modules/web/package.json",
        "pkg/jsengine/scripts/vuesfc/package.json",
        "pkg/jsengine/scripts/vuesfc/esm.lock",
        "pkg/jsengine/scripts/choysummount/vue_version.go",
    ]
    for name, path, data in module_manifests(repo_root):
        peers = data.get("peerDependencies") or {}
        if isinstance(peers, dict) and "vue" in peers and name != "web":
            files.append(str(path.relative_to(repo_root)))
    return files


def scan_upgrades(
    repo_root: pathlib.Path,
    fetch_packument,
    fetch_osv,
) -> ScanResult:
    peers = collect_peers(repo_root)
    toolchain = collect_toolchain(repo_root)
    groups: list[UpgradeGroup] = []
    skipped: list[str] = []
    unfixed: list[str] = []
    packuments: dict[str, dict] = {}

    queries: list[tuple[str, str]] = []
    floors: dict[str, tuple[str, PeerSpec]] = {}
    packages = sorted(set(peers) | set(toolchain))
    for package in packages:
        specs = dict(peers.get(package) or {})
        tool_pins = toolchain.get(package) or {}
        inexact = {
            source: raw
            for source, raw in tool_pins.items()
            if parse_version(raw) is None
        }
        if inexact:
            skipped.append(
                f"{package}: toolchain pins must be exact major.minor.patch {inexact}"
            )
            continue
        for source, raw in tool_pins.items():
            specs[f"toolchain:{source}"] = raw
        floor = current_floor(specs)
        if floor is None:
            skipped.append(f"{package}: unsupported version range {specs}")
            continue
        floors[package] = floor
        seen_versions: set[str] = set()
        for raw in specs.values():
            parsed = parse_spec(raw)
            assert parsed is not None
            version = str(parsed.version)
            if version in seen_versions:
                continue
            seen_versions.add(version)
            queries.append((package, version))

    osv_results = fetch_osv(queries)
    osv_by_pkg: dict[str, list[dict]] = {package: [] for package in floors}
    seen_vuln_ids: dict[str, set[str]] = {package: set() for package in floors}
    for (package, _version), vulns in zip(queries, osv_results):
        bucket = osv_by_pkg[package]
        ids = seen_vuln_ids[package]
        for vuln in vulns:
            vuln_id = str(vuln.get("id") or "")
            if vuln_id:
                if vuln_id in ids:
                    continue
                ids.add(vuln_id)
            bucket.append(vuln)

    latest_queries: list[tuple[str, str]] = []
    latest_by_pkg: dict[str, str] = {}
    for package, (_module, spec) in floors.items():
        if package not in packuments:
            packuments[package] = fetch_packument(package)
        latest = latest_stable(packuments[package])
        if latest is None:
            skipped.append(f"{package}: npm registry has no stable version")
            continue
        latest_by_pkg[package] = latest
        latest_queries.append((package, latest))

    latest_osv = fetch_osv(latest_queries)
    latest_osv_by_pkg = {
        package: vulns for (package, _version), vulns in zip(latest_queries, latest_osv)
    }

    for package, (module, spec) in floors.items():
        latest = latest_by_pkg.get(package)
        if latest is None:
            continue
        stables = stable_versions(packuments[package])
        current_vulns = osv_by_pkg.get(package) or []
        latest_vulns = latest_osv_by_pkg.get(package) or []
        target, security, advisory_ids, unfixed_ids = choose_target(
            spec.version,
            latest,
            stables,
            current_vulns,
            latest_vulns,
            package,
        )
        if target is not None:
            target = first_clean_target(
                package,
                target,
                latest,
                stables,
                spec.version,
                latest_vulns,
                fetch_osv,
            )
            if target is None:
                skipped.append(
                    f"{package}: no published stable target without OSV advisories"
                )
                continue
        for item in unfixed_ids:
            unfixed.append(f"{package}@{spec.version}: {item} has no fixed version")
        if target is None:
            if latest_osv_by_pkg.get(package) and not (osv_by_pkg.get(package) or []):
                skipped.append(
                    f"{package}: latest {latest} has OSV advisories; not upgrading onto it"
                )
            continue
        target_ver = parse_version(target)
        assert target_ver is not None
        consumers = dict(peers.get(package) or {})
        for source, raw in (toolchain.get(package) or {}).items():
            consumers[f"toolchain:{source}"] = raw
        highest = current_ceiling(consumers)
        if highest is not None and target_ver.as_tuple() < highest.as_tuple():
            if not security:
                skipped.append(
                    f"{package}: target {target} is below current pin {highest}"
                )
                continue
            start = next(
                (
                    item
                    for item in stables
                    if (parsed := parse_version(item)) is not None
                    and parsed.as_tuple() >= highest.as_tuple()
                ),
                None,
            )
            cleaned = (
                first_clean_target(
                    package,
                    start,
                    latest,
                    stables,
                    spec.version,
                    latest_vulns,
                    fetch_osv,
                )
                if start is not None
                else None
            )
            if cleaned is None:
                skipped.append(
                    f"{package}: target {target} is below current pin {highest}"
                )
                continue
            target = cleaned
            target_ver = parse_version(target)
            assert target_ver is not None
        major = target_ver.major != spec.version.major or (
            spec.version.major == 0 and target_ver.minor != spec.version.minor
        )
        modules = sorted(peers.get(package) or {})
        tool_sources = sorted(toolchain.get(package) or {})
        group = UpgradeGroup(
            key=VUE_TRAIN if package == "vue" else package,
            package=package,
            current=str(spec.version),
            target=target,
            major=major,
            security=security,
            modules=modules,
            toolchain=tool_sources,
            advisories=advisory_ids,
        )
        if package == "vue":
            group.files = vue_train_files(repo_root)
            group.generate = [
                "go generate ./pkg/jsengine/scripts/choysummount/...",
                "go generate ./pkg/jsengine/scripts/vuesfc/...",
            ]
            group.notes.append(
                "vue train updates web exact pin, other module ^ ranges, "
                "vuesfc compilers, esm.lock, and VuePackageVersion"
            )
        else:
            group.files = [f"modules/{name}/package.json" for name in modules]
            group.files.extend(toolchain_group_files(tool_sources))
            group.generate = toolchain_generate(tool_sources)
            if tool_sources:
                group.notes.append(
                    "toolchain updates exact pins, matching esm.lock, "
                    "and generate for changed compiler scripts"
                )
        groups.append(group)

    groups.sort(
        key=lambda item: (not item.security, item.package != "vue", item.major, item.package)
    )
    return ScanResult(groups=groups, skipped=skipped, unfixed=unfixed)


def replace_peer(path: pathlib.Path, package: str, new_spec: str) -> None:
    data = load_json(path)
    peers = data.get("peerDependencies")
    if not isinstance(peers, dict) or package not in peers:
        raise ValueError(f"{path}: missing peerDependencies.{package}")
    peers[package] = new_spec
    write_json(path, data)


def replace_dependency(path: pathlib.Path, package: str, version: str) -> None:
    data = load_json(path)
    deps = data.get("dependencies")
    if not isinstance(deps, dict) or package not in deps:
        raise ValueError(f"{path}: missing dependencies.{package}")
    deps[package] = version
    write_json(path, data)


def refresh_toolchain_locks(repo_root: pathlib.Path) -> None:
    refresh = pathlib.Path(__file__).resolve().parent / "refresh_esm_lock.py"
    subprocess.run(
        [sys.executable, str(refresh), "--repo", str(repo_root)],
        check=True,
    )


def apply_group(repo_root: pathlib.Path, group: UpgradeGroup, run_generate: bool) -> None:
    if group.package == "vue":
        web = repo_root / "modules/web/package.json"
        replace_peer(web, "vue", group.target)
        for name, path, data in module_manifests(repo_root):
            peers = data.get("peerDependencies") or {}
            if name == "web" or not isinstance(peers, dict) or "vue" not in peers:
                continue
            replace_peer(path, "vue", f"^{group.target}")
        vuesfc_path = repo_root / "pkg/jsengine/scripts/vuesfc/package.json"
        vuesfc = load_json(vuesfc_path)
        deps = vuesfc.setdefault("dependencies", {})
        for compiler in VUESFC_COMPILERS:
            deps[compiler] = group.target
        write_json(vuesfc_path, vuesfc)
        refresh_toolchain_locks(repo_root)
        sync_vue_package_version(repo_root, group.target)
    else:
        peers = collect_peers(repo_root).get(group.package) or {}
        for module, raw in peers.items():
            spec = parse_spec(raw)
            if spec is None:
                raise ValueError(f"modules/{module}: unsupported {group.package} range {raw}")
            replace_peer(
                repo_root / "modules" / module / "package.json",
                group.package,
                format_spec(spec.prefix, group.target),
            )
        sources = collect_toolchain(repo_root).get(group.package) or {}
        if sources:
            manifests = dict(TOOLCHAIN_MANIFESTS)
            for source in sources:
                replace_dependency(repo_root / manifests[source], group.package, group.target)
            refresh_toolchain_locks(repo_root)
    if run_generate:
        for command in group.generate:
            subprocess.run(command.split(), cwd=repo_root, check=True)
    alignment = pathlib.Path(__file__).resolve().parent / "check_js_dep_alignment.py"
    subprocess.run(
        [sys.executable, str(alignment), "--repo", str(repo_root)],
        check=True,
    )


def sync_vue_package_version(repo_root: pathlib.Path, version: str) -> None:
    path = repo_root / "pkg/jsengine/scripts/choysummount/vue_version.go"
    text = path.read_text(encoding="utf-8")
    updated, count = re.subn(
        r'const VuePackageVersion = "[^"]+"',
        f'const VuePackageVersion = "{version}"',
        text,
        count=1,
    )
    if count != 1:
        raise ValueError(f"{path}: missing VuePackageVersion")
    path.write_text(updated, encoding="utf-8")


def existing_upgrade_prs(repo_root: pathlib.Path, run=subprocess.run) -> list[dict]:
    proc = run(
        [
            "gh",
            "pr",
            "list",
            "--state",
            "open",
            "--limit",
            "100",
            "--json",
            "title,headRefName,url",
        ],
        check=True,
        capture_output=True,
        text=True,
        cwd=str(repo_root),
    )
    data = json.loads(proc.stdout or "[]")
    return [
        item
        for item in data
        if str(item.get("headRefName") or "").startswith(BRANCH_PREFIX)
        or str(item.get("title") or "").startswith(TITLE_PREFIX)
    ]


def package_slug(package: str) -> str:
    return re.sub(r"[^a-zA-Z0-9._-]+", "-", package).strip("-").lower()


def branch_package_slug(branch: str) -> str | None:
    text = branch.lower()
    if not text.startswith(BRANCH_PREFIX):
        return None
    rest = text[len(BRANCH_PREFIX) :]
    match = re.match(r"^(?:security-)?(?:major-)?(.+)-(\d+\.\d+\.\d+)$", rest)
    if match is None:
        return None
    return match.group(1)


def group_already_open(group: UpgradeGroup, prs: list[dict]) -> bool:
    needle = group.package.lower()
    slug = package_slug(group.package)
    title_token = f"bump {needle} to "
    for item in prs:
        title = str(item.get("title") or "").lower()
        branch = str(item.get("headRefName") or "")
        if title_token in title or branch_package_slug(branch) == slug:
            return True
    return False


def select_groups(groups: list[UpgradeGroup], open_prs: list[dict], limit: int) -> list[UpgradeGroup]:
    selected: list[UpgradeGroup] = []
    non_major = 0
    majors = 0
    for group in groups:
        if group_already_open(group, open_prs):
            continue
        if group.major:
            if majors >= limit:
                continue
            majors += 1
        else:
            if non_major >= limit:
                continue
            non_major += 1
        selected.append(group)
    return selected


def git(repo_root: pathlib.Path, *args: str, check: bool = True) -> subprocess.CompletedProcess:
    return subprocess.run(
        ["git", "-C", str(repo_root), *args],
        check=check,
        capture_output=True,
        text=True,
    )


def untracked_files(repo_root: pathlib.Path) -> set[str]:
    proc = git(repo_root, "ls-files", "--others", "--exclude-standard")
    return {line for line in proc.stdout.splitlines() if line}


def restore_worktree(
    repo_root: pathlib.Path,
    base: str,
    baseline_untracked: set[str] | None = None,
) -> None:
    git(repo_root, "reset", "--hard", check=False)
    if baseline_untracked is not None:
        for rel in sorted(untracked_files(repo_root) - baseline_untracked):
            git(repo_root, "clean", "-fd", "--", rel, check=False)
    git(repo_root, "checkout", base, check=False)


def tracked_worktree_dirty(repo_root: pathlib.Path) -> bool:
    status = git(repo_root, "status", "--porcelain", "--untracked-files=no")
    return bool(status.stdout.strip())


def remote_branch_exists(repo_root: pathlib.Path, branch: str) -> bool:
    proc = git(repo_root, "ls-remote", "--heads", "origin", branch, check=False)
    return bool((proc.stdout or "").strip())


def open_group_pr(
    repo_root: pathlib.Path,
    group: UpgradeGroup,
    run_generate: bool,
    base: str,
    baseline_untracked: set[str] | None = None,
) -> str:
    try:
        git(repo_root, "fetch", "origin", group.branch, check=False)
        reused = remote_branch_exists(repo_root, group.branch)
        if reused:
            git(repo_root, "checkout", "-B", group.branch, f"origin/{group.branch}")
        else:
            git(repo_root, "checkout", "-B", group.branch, base)
        apply_group(repo_root, group, run_generate=run_generate)
        git(repo_root, "add", "-u")
        status = git(repo_root, "status", "--porcelain")
        dirty = bool(status.stdout.strip())
        if not dirty and not reused:
            return ""
        body = [
            f"Upgrade `{group.package}` from {group.current} to {group.target}.",
            "",
        ]
        if group.modules:
            body.append("Modules: " + ", ".join(group.modules))
        if group.toolchain:
            body.append("Toolchain: " + ", ".join(group.toolchain))
        if group.security:
            body.extend(["", "Security advisories: " + ", ".join(group.advisories or ["(see OSV)"])])
        if dirty:
            git(repo_root, "commit", "-m", group.title)
            git(repo_root, "push", "-u", "origin", "HEAD")
        proc = subprocess.run(
            [
                "gh",
                "pr",
                "create",
                "--title",
                group.title,
                "--body",
                "\n".join(body) + "\n",
                "--label",
                "dependencies",
                "--label",
                "javascript",
            ],
            check=True,
            capture_output=True,
            text=True,
            cwd=repo_root,
        )
        return (proc.stdout or "").strip()
    except Exception:
        restore_worktree(repo_root, base, baseline_untracked)
        raise
    finally:
        restore_worktree(repo_root, base, baseline_untracked)


def render_report(result: ScanResult, selected: list[UpgradeGroup] | None = None) -> str:
    lines = ["# JS peer upgrade scan", ""]
    if not result.groups:
        lines.append("No JS upgrades found.")
    else:
        lines.append("## Candidates")
        for group in result.groups:
            flags = []
            if group.security:
                flags.append("security")
            if group.major:
                flags.append("major")
            suffix = f" ({', '.join(flags)})" if flags else ""
            locations = []
            if group.modules:
                locations.append("modules: " + ", ".join(group.modules))
            if group.toolchain:
                locations.append("toolchain: " + ", ".join(group.toolchain))
            where = "; ".join(locations) if locations else "no declared consumers"
            lines.append(
                f"- `{group.package}` {group.current} -> {group.target}{suffix}; {where}"
            )
            for note in group.notes:
                lines.append(f"  - {note}")
            for path in group.files:
                lines.append(f"  - file: `{path}`")
    if selected is not None:
        lines.extend(["", "## Selected"])
        if not selected:
            lines.append("None.")
        for group in selected:
            lines.append(f"- {group.title} (`{group.branch}`)")
    if result.unfixed:
        lines.extend(["", "## Advisories without a fixed version"])
        lines.extend(f"- {item}" for item in result.unfixed)
    if result.skipped:
        lines.extend(["", "## Skipped"])
        lines.extend(f"- {item}" for item in result.skipped)
    lines.append("")
    return "\n".join(lines)


def write_summary(text: str) -> None:
    path = os.environ.get("GITHUB_STEP_SUMMARY")
    if not path:
        return
    with open(path, "a", encoding="utf-8") as handle:
        handle.write(text)
        if not text.endswith("\n"):
            handle.write("\n")


def default_fetch_packument(package: str) -> dict:
    return http_json(npm_packument_url(package))


def default_fetch_osv(queries: list[tuple[str, str]]) -> list[list[dict]]:
    try:
        return query_osv_batch(queries)
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
        raise RuntimeError(f"OSV query failed: {exc}") from exc


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", default=str(REPO_ROOT))
    parser.add_argument("--dry-run", action="store_true", default=False)
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--open-prs", action="store_true")
    parser.add_argument("--skip-generate", action="store_true")
    parser.add_argument("--limit", type=int, default=PR_LIMIT)
    parser.add_argument("--package", default="")
    args = parser.parse_args(argv)
    repo_root = pathlib.Path(args.repo).resolve()
    dry_run = args.dry_run or not (args.apply or args.open_prs)

    try:
        result = scan_upgrades(repo_root, default_fetch_packument, default_fetch_osv)
    except (OSError, ValueError, RuntimeError, urllib.error.URLError, json.JSONDecodeError) as exc:
        print(f"js peer upgrade scan failed: {exc}", file=sys.stderr)
        return 1

    open_prs: list[dict] = []
    if args.open_prs:
        if tracked_worktree_dirty(repo_root):
            print(
                "js peer upgrade --open-prs requires a clean tracked worktree",
                file=sys.stderr,
            )
            return 1
        try:
            open_prs = existing_upgrade_prs(repo_root)
        except (subprocess.CalledProcessError, json.JSONDecodeError, FileNotFoundError) as exc:
            print(f"js peer upgrade could not list open PRs: {exc}", file=sys.stderr)
            return 1
    groups = result.groups
    if args.package:
        groups = [group for group in groups if group.package == args.package]
    selected = select_groups(groups, open_prs, args.limit)
    report = render_report(result, selected if args.open_prs or dry_run else selected)
    print(report, end="")
    write_summary(report)

    if dry_run:
        return 0

    run_generate = not args.skip_generate
    if args.open_prs:
        opened = []
        base = git(repo_root, "rev-parse", "--abbrev-ref", "HEAD").stdout.strip()
        baseline_untracked = untracked_files(repo_root)
        try:
            for group in selected:
                url = open_group_pr(
                    repo_root,
                    group,
                    run_generate=run_generate,
                    base=base,
                    baseline_untracked=baseline_untracked,
                )
                if url:
                    opened.append(url)
                    print(f"opened {url}")
        except (subprocess.CalledProcessError, OSError, ValueError) as exc:
            print(f"js peer upgrade open-prs failed: {exc}", file=sys.stderr)
            restore_worktree(repo_root, base, baseline_untracked)
            return 1
        write_summary("## Opened pull requests\n" + ("\n".join(f"- {url}" for url in opened) or "None.") + "\n")
        return 0

    if args.apply:
        matches = groups if args.package else selected
        if len(matches) != 1:
            print(
                "js peer upgrade --apply requires exactly one group; "
                "pass --package NAME, or use --dry-run / --open-prs",
                file=sys.stderr,
            )
            return 1
        try:
            apply_group(repo_root, matches[0], run_generate=run_generate)
        except (subprocess.CalledProcessError, OSError, ValueError) as exc:
            print(f"js peer upgrade apply failed: {exc}", file=sys.stderr)
            return 1
        print(f"applied {matches[0].title}")
        return 0
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
