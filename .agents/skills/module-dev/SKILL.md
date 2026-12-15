---
name: module-dev
description: >-
  Develop or extend Choysum TypeScript modules (package.json choysum.*, service
  models/IMD, web routes/menus/actions/XPath, bootstrap/demo init data, Service
  API RPC, i18n, unit/e2e tests). Use when creating a new module; editing
  modules/**/package.json choysum keys (moduleName, application, depends,
  entryPoints, data, demo, e2e); adding or extending @Model/@Field/mixin;
  reviewing model fields (relation targets, cardinality, inverse/join,
  naming/semantics) before RPC or UI;
  writing or reviewing modules/*/service/** public static PascalCase async
  methods, XxxReq/Params envelopes, or Service API design vs Odoo / DTO /
  auth.User vs Token; editing modules/**/data/**/*.json or modules/**/demo/**/*.json
  or choysum.data/choysum.demo; adding RoleRecordRule, RoleFieldRule, or
  RoleMethodAccess for a domain model; deciding auth vs domain bootstrap
  ownership (xml_id, cross-app application); registering defineRoute/defineMenu/
  defineAction/defineModelActions; extending partner Form via XPath; or choosing
  service vs web i18n / test layers.
---

# Module development

Master index for Choysum business-module work. Read this first, then open only
the reference that owns the question.

## Topic index

| Topic | Reference | Read when |
| --- | --- | --- |
| Manifest + directory skeleton | [module-layout](./references/module-layout.md) | New module; `choysum.*` keys; depends / application; **web/ tree** (pages/views/dialogs/…); IMD extender shape |
| Models + IMD extend | [model-and-imd](./references/model-and-imd.md) | Add/change `@Model` / `@Field` / mixin; same-app extend; **field-first** then **backend behavior** (Constraint/CRUD/authz, soft-delete/Restore, domain errors) |
| Public Service RPC | [service-api](./references/service-api.md) | `public static` methods; XxxReq/Resp; session identity; workers; **RPC review** (P1–P8 checklist after fields) |
| Bootstrap / demo / authz seeds | [initdata](./references/initdata.md) | `data/` / `demo/` / RR / RFR / RMA; auth vs domain ownership; **verb/RMA/Restore alignment** |
| Web resources + XPath | [web-resources](./references/web-resources.md) | Prefer `Choy*`; **Action → menu → router → page → view → field → dialog**; restore pairing; shells (Login/Setup/guard); XPath; sandbox exemplar |
| i18n + tests | [i18n-and-tests](./references/i18n-and-tests.md) | Strings; unit/e2e placement; **BE + FE coverage expectations**; `choysum test …` |

## Checklist (new or extending a module)

1. **Manifest** — set `choysum.moduleName`, `application`, `depends`, `entryPoints`; add `data` / `demo` / `e2e` only when needed → [module-layout](./references/module-layout.md).
2. **Service models (fields first)** — declare or extend `@Model` / `@Field`; review relations then naming; then `@Model`/mixin/Constraint/CRUD/authz, soft-delete/Restore, domain errors → [model-and-imd](./references/model-and-imd.md).
3. **Public RPC** — only discoverable verbs; thin envelopes; identity from session; RPC review checklist → [service-api](./references/service-api.md).
4. **Init data** — place master rows and domain authz under the owning module; align RMA/RR/RFR with verbs, Restore, and companyField → [initdata](./references/initdata.md).
5. **Web (if UI)** — prefer `Choy*`; register Action → menu → router → page → view → field → dialog; pair delete/restore; Form Section/Grid + `title-prop`; XPath extend; auth shells when needed → [web-resources](./references/web-resources.md).
6. **i18n + tests** — dual-track translators; place tests correctly; cover BE + FE axes → [i18n-and-tests](./references/i18n-and-tests.md).

Do **not** put `web` in domain `depends` (planner auto-includes the shell when
`entryPoints.web` is set). Do **not** duplicate ownership rules or P1–P8 outside
their authoritative references.

## Related skills

- [`code-comment`](../code-comment/SKILL.md) — source / Vue SFC / API comment quality
- [`git-commit`](../git-commit/SKILL.md) — conventional commit messages
