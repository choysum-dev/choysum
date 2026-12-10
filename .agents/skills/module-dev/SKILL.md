---
name: module-dev
description: >-
  Develop or extend Choysum TypeScript modules (package.json choysum.*, service
  models/IMD, web routes/menus/actions/XPath, bootstrap/demo init data, Service
  API RPC, i18n, unit/e2e tests). Use when creating a new module; editing
  modules/**/package.json choysum keys (moduleName, application, depends,
  entryPoints, data, demo, e2e); adding or extending @Model/@Field/mixin;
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
| Manifest + directory skeleton | [module-layout](./references/module-layout.md) | New module; `choysum.*` keys; depends / application / web shell |
| Models + IMD extend | [model-and-imd](./references/model-and-imd.md) | Add/change `@Model` / `@Field` / mixin; same-app extend |
| Public Service RPC | [service-api](./references/service-api.md) | `public static` methods; XxxReq/Resp; session identity; workers |
| Bootstrap / demo / authz seeds | [initdata](./references/initdata.md) | `data/` / `demo/` / RR / RFR / RMA; auth vs domain ownership |
| Web resources + XPath | [web-resources](./references/web-resources.md) | Routes, menus, actions, CRUD gates (`actionIds` / nav / `canAction`), `*_actions.ts`, Form layout (Section not Card, `title-prop`), Form/View extend |
| i18n + tests | [i18n-and-tests](./references/i18n-and-tests.md) | Strings; unit/e2e placement; `choysum test …` |

## Checklist (new or extending a module)

1. **Manifest** — set `choysum.moduleName`, `application`, `depends`, `entryPoints`; add `data` / `demo` / `e2e` only when needed → [module-layout](./references/module-layout.md).
2. **Service models** — declare or extend `@Model` / `@Field`; export from `service/models/index.ts` → [model-and-imd](./references/model-and-imd.md).
3. **Public RPC** — only discoverable verbs; thin envelopes; identity from session → [service-api](./references/service-api.md).
4. **Init data** — place master rows and domain authz under the owning module → [initdata](./references/initdata.md).
5. **Web (if UI)** — `entryPoints.web` → `web/app.ts` → routes / menus / actions; Form layout via Section/Grid (not Card) + `title-prop`; extend views with XPath, do not copy whole pages → [web-resources](./references/web-resources.md).
6. **i18n + tests** — dual-track translators; pick `service/tests`, `web/__tests__`, mount, or e2e → [i18n-and-tests](./references/i18n-and-tests.md).

Do **not** put `web` in domain `depends` (planner auto-includes the shell when
`entryPoints.web` is set). Do **not** duplicate ownership rules or P1–P8 outside
their authoritative references.

## Related skills

- [`code-comment`](../code-comment/SKILL.md) — source / Vue SFC / API comment quality
- [`git-commit`](../git-commit/SKILL.md) — conventional commit messages
