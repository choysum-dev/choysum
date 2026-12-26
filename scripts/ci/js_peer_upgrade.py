#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
# SPDX-License-Identifier: LGPL-3.0-or-later
"""Scan module peerDependencies and open grouped JS upgrade pull requests.

Reads modules/*/package.json peerDependencies, queries the npm registry for
the latest stable version, and queries OSV for advisories. One package is one
upgrade group. Vue is a separate train that also updates the web exact pin,
vuesfc compilers, esm.lock, and generated VuePackageVersion.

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
    files: list[str] = field(default_factory=list)
    generate: list[str] = field(default_factory=list)
    advisories: list[str] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)

    @property
    def branch(self) -> str:
        slug = re.sub(r"[^a-zA-Z0-9._-]+", "-", self.package).strip("-").lower()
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


def osv_fixed_versions(vuln: dict, package: str = "") -> list[str]:
    fixed: list[str] = []
    affected_list = affected_for_package(vuln, package) if package else list(vuln.get("affected") or [])
    for affected in affected_list:
        for rng in affected.get("ranges") or []:
            for event in rng.get("events") or []:
                value = str(event.get("fixed") or "").strip()
                if parse_version(value) is not None:
                    fixed.append(value)
                    continue
                last = parse_version(str(event.get("last_affected") or "").strip())
                if last is not None:
                    fixed.append(f"{last.major}.{last.minor}.{last.patch + 1}")
    return fixed


def osv_has_unfixed(vuln: dict, package: str = "") -> bool:
    return not osv_fixed_versions(vuln, package)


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


def required_fix_version(vulns: list[dict], package: str = "") -> Version | None:
    needed: list[Version] = []
    for vuln in vulns:
        fixes = [parse_version(item) for item in osv_fixed_versions(vuln, package)]
        parsed = [item for item in fixes if item is not None]
        if not parsed:
            return None
        needed.append(max(parsed, key=lambda item: item.as_tuple()))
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
        if osv_has_unfixed(v, package)
    ]
    security = bool(current_vulns)

    if unfixed:
        return None, security, current_ids, unfixed

    min_target = floor
    if current_vulns:
        needed = required_fix_version(current_vulns, package)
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
            return picked, True, current_ids, []
        if min_target.as_tuple() > floor.as_tuple():
            return str(min_target), True, current_ids, []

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
    groups: list[UpgradeGroup] = []
    skipped: list[str] = []
    unfixed: list[str] = []
    packuments: dict[str, dict] = {}

    queries: list[tuple[str, str]] = []
    floors: dict[str, tuple[str, PeerSpec]] = {}
    for package, specs in sorted(peers.items()):
        floor = current_floor(specs)
        if floor is None:
            skipped.append(f"{package}: unsupported peer range {specs}")
            continue
        floors[package] = floor
        queries.append((package, str(floor[1].version)))

    osv_results = fetch_osv(queries)
    osv_by_pkg = {
        package: vulns for (package, _version), vulns in zip(queries, osv_results)
    }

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
        target, security, advisory_ids, unfixed_ids = choose_target(
            spec.version,
            latest,
            stables,
            osv_by_pkg.get(package) or [],
            latest_osv_by_pkg.get(package) or [],
            package,
        )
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
        major = target_ver.major != spec.version.major or (
            spec.version.major == 0 and target_ver.minor != spec.version.minor
        )
        modules = sorted(peers[package])
        group = UpgradeGroup(
            key=VUE_TRAIN if package == "vue" else package,
            package=package,
            current=str(spec.version),
            target=target,
            major=major,
            security=security,
            modules=modules,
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
        refresh = pathlib.Path(__file__).resolve().parent / "refresh_esm_lock.py"
        subprocess.run(
            [sys.executable, str(refresh), "--repo", str(repo_root)],
            check=True,
        )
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


def existing_upgrade_prs(run=subprocess.run) -> list[dict]:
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
    )
    data = json.loads(proc.stdout or "[]")
    return [
        item
        for item in data
        if str(item.get("headRefName") or "").startswith(BRANCH_PREFIX)
        or str(item.get("title") or "").startswith(TITLE_PREFIX)
    ]


def group_already_open(group: UpgradeGroup, prs: list[dict]) -> bool:
    needle = group.package.lower()
    for item in prs:
        title = str(item.get("title") or "").lower()
        branch = str(item.get("headRefName") or "").lower()
        if needle in title or needle.replace("@", "").replace("/", "-") in branch:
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


def open_group_pr(repo_root: pathlib.Path, group: UpgradeGroup, run_generate: bool) -> str:
    git(repo_root, "checkout", "-B", group.branch)
    apply_group(repo_root, group, run_generate=run_generate)
    git(repo_root, "add", "-A")
    status = git(repo_root, "status", "--porcelain")
    if not status.stdout.strip():
        git(repo_root, "checkout", "-")
        return ""
    body = [
        f"Upgrade `{group.package}` from {group.current} to {group.target}.",
        "",
        "Modules: " + ", ".join(group.modules),
    ]
    if group.security:
        body.extend(["", "Security advisories: " + ", ".join(group.advisories or ["(see OSV)"])])
    git(
        repo_root,
        "commit",
        "-m",
        group.title,
    )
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
    git(repo_root, "checkout", "-")
    return (proc.stdout or "").strip()


def render_report(result: ScanResult, selected: list[UpgradeGroup] | None = None) -> str:
    lines = ["# JS peer upgrade scan", ""]
    if not result.groups:
        lines.append("No module peer upgrades found.")
    else:
        lines.append("## Candidates")
        for group in result.groups:
            flags = []
            if group.security:
                flags.append("security")
            if group.major:
                flags.append("major")
            suffix = f" ({', '.join(flags)})" if flags else ""
            lines.append(
                f"- `{group.package}` {group.current} -> {group.target}{suffix}; "
                f"modules: {', '.join(group.modules)}"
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
        try:
            open_prs = existing_upgrade_prs()
        except (subprocess.CalledProcessError, json.JSONDecodeError, FileNotFoundError) as exc:
            print(f"js peer upgrade could not list open PRs: {exc}", file=sys.stderr)
            return 1
    selected = select_groups(result.groups, open_prs, args.limit)
    if args.package:
        selected = [group for group in result.groups if group.package == args.package]
    report = render_report(result, selected if args.open_prs or dry_run else selected)
    print(report, end="")
    write_summary(report)

    if dry_run:
        return 0

    run_generate = not args.skip_generate
    if args.open_prs:
        opened = []
        base = git(repo_root, "rev-parse", "--abbrev-ref", "HEAD").stdout.strip()
        for group in selected:
            git(repo_root, "checkout", base)
            url = open_group_pr(repo_root, group, run_generate=run_generate)
            if url:
                opened.append(url)
                print(f"opened {url}")
        write_summary("## Opened pull requests\n" + ("\n".join(f"- {url}" for url in opened) or "None.") + "\n")
        return 0

    if args.apply:
        if args.package:
            matches = [group for group in result.groups if group.package == args.package]
        else:
            matches = selected
        if len(matches) != 1:
            print(
                "js peer upgrade --apply requires exactly one group; "
                "pass --package NAME, or use --dry-run / --open-prs",
                file=sys.stderr,
            )
            return 1
        apply_group(repo_root, matches[0], run_generate=run_generate)
        print(f"applied {matches[0].title}")
        return 0
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
