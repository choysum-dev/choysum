#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
# SPDX-License-Identifier: Apache-2.0
"""One-shot: inject meta.model + pageKind (+ viewKind/scope) into defineRoute blocks."""

from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

# Route `name` → (model | None, pageKind, viewKind | None, scope dict | None)
# model=None → only pageKind (multi-app shared create/detail; hosts keep createTo/detailTo).
ROUTE_META: dict[str, tuple[str | None, str, str | None, dict[str, str] | None]] = {}


def add(name: str, model: str | None, kind: str, view: str | None = None, scope: dict | None = None):
    ROUTE_META[name] = (model, kind, view, scope)


# --- base ---
for stem, model in [
    ("Company", "base.Company"),
    ("Address", "base.Address"),
    ("Bank", "base.Bank"),
    ("City", "base.City"),
    ("Country", "base.Country"),
    ("State", "base.State"),
    ("Currency", "base.Currency"),
    ("ExchangeRate", "base.ExchangeRate"),
    ("Language", "base.Language"),
    ("UoM", "base.UoM"),
    ("UoMCategory", "base.UoMCategory"),
    ("Sequence", "base.Sequence"),
    ("SequenceIdempotency", "base.SequenceIdempotency"),
]:
    add(f"{stem}List", model, "collection", "list")
    add(f"{stem}Detail", model, "record")
    add(f"{stem}Create", model, "create")

# --- auth ---
for stem, model in [
    ("User", "auth.User"),
    ("Role", "auth.Role"),
    ("Session", "auth.Session"),
    ("Token", "auth.Token"),
    ("RoleFieldRule", "auth.RoleFieldRule"),
    ("RoleRecordRule", "auth.RoleRecordRule"),
    ("RoleMethodAccess", "auth.RoleMethodAccess"),
    ("RoleUiResource", "auth.RoleUiResource"),
]:
    add(f"{stem}List", model, "collection", "list")
    add(f"{stem}Detail", model, "record")
    add(f"{stem}Create", model, "create")

add("TokenKanban", "auth.Token", "collection", "kanban")
add("TokenChart", "auth.Token", "collection", "chart")

# --- partner ---
add("PartnerList", "partner.Partner", "collection", "list")
add("PartnerDetail", "partner.Partner", "record")
add("PartnerCreate", "partner.Partner", "create")

# --- sandbox ---
add("SandboxRecordList", "sandbox.SandboxRecord", "collection", "list")
add("SandboxRecordKanban", "sandbox.SandboxRecord", "collection", "kanban")
add("SandboxRecordChart", "sandbox.SandboxRecord", "collection", "chart")
add("SandboxRecordDetail", "sandbox.SandboxRecord", "record")
add("SandboxRecordCreate", "sandbox.SandboxRecord", "create")
add("SandboxTagList", "sandbox.SandboxTag", "collection", "list")
add("SandboxTagDetail", "sandbox.SandboxTag", "record")
add("SandboxTagCreate", "sandbox.SandboxTag", "create")

# --- audit ---
add("RecordEventList", "audit.RecordEvent", "collection", "list")
add("RecordEventDetail", "audit.RecordEvent", "record")
# no create for RecordEvent typically

# --- web shared CRUD ---
add("UserFilterList", "web.UserFilter", "collection", "list")
add("UserFilterDetail", "web.UserFilter", "record")
add("UserFilterCreate", "web.UserFilter", "create")
add("ExportTemplateList", "web.ExportTemplate", "collection", "list")
add("ExportTemplateDetail", "web.ExportTemplate", "record")
add("ExportTemplateCreate", "web.ExportTemplate", "create")

# --- AppSetting / PropertyDefinition / FieldDefault / Terminology: per-app lists + shared create/detail ---
APPS = ["web", "partner", "auth", "base", "sandbox", "meta", "audit", "core", "task", "document", "message"]
for app in APPS:
    add(f"AppSettingList_{app}", f"{app}.AppSetting", "collection", "list", {"application": app})
    add(
        f"PropertyDefinitionList_{app}",
        f"{app}.PropertyDefinition",
        "collection",
        "list",
        {"application": app},
    )
    add(
        f"FieldDefaultList_{app}",
        f"{app}.FieldDefault",
        "collection",
        "list",
        {"application": app},
    )
    add(
        f"TranslationTermList_{app}",
        f"{app}.TranslationTerm",
        "collection",
        "list",
        {"application": app},
    )

# Shared create/detail: no single model (store is `${app}.AppSetting`); pageKind only.
add("AppSettingCreate", None, "create")
add("AppSettingDetail", None, "record")
add("PropertyDefinitionCreate", None, "create")
add("PropertyDefinitionDetail", None, "record")
add("FieldDefaultCreate", None, "create")
add("FieldDefaultDetail", None, "record")
add("TranslationTermDetail", None, "record")

# meta module catalog etc. — check routes file
add("MetaModuleCatalog", "meta.MetaModuleCatalog", "collection", "kanban")
add("MetaModuleCatalogList", "meta.MetaModuleCatalog", "collection", "list")


def patch_meta_object(meta_src: str, model: str | None, kind: str, view: str | None, scope: dict | None) -> str:
    """Insert keys into an existing `{ ... }` meta literal."""
    body = meta_src.strip()
    if not (body.startswith("{") and body.endswith("}")):
        return meta_src
    inner = body[1:-1].rstrip()
    # Skip if already annotated
    if re.search(r"\bpageKind\s*:", inner) and (model is None or re.search(r"\bmodel\s*:", inner)):
        if model is None or "model:" in inner.replace(" ", ""):
            # still ensure pageKind
            pass
    additions: list[str] = []
    if not re.search(r"\bpageKind\s*:", inner):
        additions.append(f"pageKind: '{kind}'")
    if model and not re.search(r"\bmodel\s*:", inner):
        additions.append(f"model: '{model}'")
    if view and not re.search(r"\bviewKind\s*:", inner):
        additions.append(f"viewKind: '{view}'")
    if scope and not re.search(r"\bmodelRouteScope\s*:", inner):
        scope_lit = ", ".join(f"{k}: '{v}'" for k, v in scope.items())
        additions.append(f"modelRouteScope: {{ {scope_lit} }}")
    if not additions:
        return meta_src
    # Keep trailing comma style
    if inner and not inner.rstrip().endswith(","):
        inner = inner.rstrip() + ","
    inject = ", ".join(additions)
    if inner.strip():
        new_inner = f"{inner} {inject},"
    else:
        new_inner = f" {inject}, "
    return "{" + new_inner + "}"


def patch_file(path: Path) -> bool:
    text = path.read_text()
    original = text

    # Match defineRoute(..., { ... name: 'X', ... meta: {...}, ...})
    # Work name-by-name with a simpler approach: find name: 'Foo' then nearby meta.
    for name, (model, kind, view, scope) in ROUTE_META.items():
        # Find the defineRoute block containing this name
        pattern = rf"(name:\s*'{re.escape(name)}')"
        matches = list(re.finditer(pattern, text))
        if not matches:
            continue
        for m in matches:
            # Search forward for meta: within ~800 chars
            start = m.start()
            window = text[start : start + 1200]
            meta_m = re.search(r"meta:\s*(\{)", window)
            if not meta_m:
                # Insert meta before closing of defineRoute options — look for `}),` after name
                # Insert after name line
                insert_at = start + m.end() - start
                # find end of name line in full text
                line_end = text.find("\n", m.end())
                extras = [f"pageKind: '{kind}'"]
                if model:
                    extras.append(f"model: '{model}'")
                if view:
                    extras.append(f"viewKind: '{view}'")
                if scope:
                    scope_lit = ", ".join(f"{k}: '{v}'" for k, v in scope.items())
                    extras.append(f"modelRouteScope: {{ {scope_lit} }}")
                meta_block = "    meta: { requiresAuth: true, " + ", ".join(extras) + " },\n"
                # Only if no meta later in the same defineRoute — check until next defineRoute
                next_def = text.find("defineRoute(", m.end())
                chunk = text[m.end() : next_def if next_def != -1 else m.end() + 800]
                if "meta:" in chunk:
                    continue
                text = text[: line_end + 1] + meta_block + text[line_end + 1 :]
                continue

            # Parse balanced braces for meta object
            abs_brace = start + meta_m.start(1)
            i = abs_brace
            depth = 0
            end = None
            for j in range(i, len(text)):
                ch = text[j]
                if ch == "{":
                    depth += 1
                elif ch == "}":
                    depth -= 1
                    if depth == 0:
                        end = j + 1
                        break
            if end is None:
                continue
            old_meta = text[i:end]
            new_meta = patch_meta_object(old_meta, model, kind, view, scope)
            if new_meta != old_meta:
                text = text[:i] + new_meta + text[end:]

    if text != original:
        path.write_text(text)
        return True
    return False


def main() -> int:
    files = list((ROOT / "modules").rglob("**/route/**/*.ts"))
    files += list((ROOT / "modules/web/web/route").glob("*.ts"))
    changed = []
    for f in sorted(set(files)):
        if f.name.endswith(".test.ts"):
            continue
        if patch_file(f):
            changed.append(str(f.relative_to(ROOT)))
    print(f"updated {len(changed)} files")
    for c in changed:
        print(" ", c)
    return 0


if __name__ == "__main__":
    sys.exit(main())
