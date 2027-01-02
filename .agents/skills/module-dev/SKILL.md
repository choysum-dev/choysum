---
name: module-dev
description: >-
  Develop or extend Choysum TypeScript modules (package.json choysum.*, service
  models/IMD, web routes/menus/actions/XPath, bootstrap/demo init data, Service
  API RPC, i18n, unit/e2e tests). Use when creating a new module; editing
  modules/**/package.json choysum keys (moduleName, application, depends,
  entryPoints, data, demo, e2e); adding or extending @Model/@Field/mixin;
  reviewing model fields (relation targets, cardinality, inverse/join,
  naming/semantics, field `help`, `tracking`, `secret`, MessageThread / Comments,
  tree `parentField` / tree row locks, `IsActive` Activate/Deactivate,
  ChannelMember LastSeen / Role) before RPC or UI;
  writing or reviewing modules/*/service/** public static PascalCase async
  methods, XxxReq/Params envelopes, or Service API design vs Odoo / DTO /
  auth.User vs Token; changing TaskWorker / system-job company scope or
  `choybot` job-token identity; editing modules/**/data/**/*.json or modules/**/demo/**/*.json
  or choysum.data/choysum.demo; adding RoleRecordRule, RoleFieldRule, or
  RoleMethodAccess for a domain model; deciding auth vs domain bootstrap
  ownership (xml_id, cross-app application); registering defineRoute/defineMenu/
  defineAction/defineModelActions; deciding which models get Settings vs
  top-level app menus / List / Form; extending partner Form via XPath;
  editing the Messages panel (`ChoyMessagePanel`, `caps.channels`, unread
  thread badge, `messageChannel` / `messagePeer`) or leftover-session inbox
  reconnect; or choosing service vs web i18n / test layers; editing
  modules/**/package.json peerDependencies or reviewing chore/js-peer-* PRs.
---

# Module development

Master index for Choysum business-module work. Read this first, then open only
the reference that owns the question.

## Topic index

| Topic | Reference | Read when |
| --- | --- | --- |
| Manifest + directory skeleton | [module-layout](./references/module-layout.md) | New module; `choysum.*` keys; depends / application; **web/ tree** (pages/views/dialogs/…); IMD extender shape |
| Models + IMD extend | [model-and-imd](./references/model-and-imd.md) | Add/change `@Model` / `@Field` / mixin; same-app extend; **field-first** then **backend behavior** (Constraint/CRUD/authz, soft-delete/Restore, **`IsActive` Activate/Deactivate**, domain errors); **`string` / `help`**; **`tracking`** and **`MessageThreadModel`** opt-in; **unequal-lifetime 1:1**; **tree `parentField` / tree parent locks**; **ChannelMember `LastSeenMessageId` / Role** |
| Public Service RPC | [service-api](./references/service-api.md) | `public static` methods; XxxReq/Resp; session identity; workers; **system-job company ctx**; **Go hub → TS Service** (`AuthRPCContext`, PascalCase args); **RPC review** (P1–P8 checklist after fields) |
| Bootstrap / demo / authz seeds | [initdata](./references/initdata.md) | `data/` / `demo/` / RR / RFR / RMA; auth vs domain ownership; **verb/RMA/Restore alignment** |
| Web resources + XPath | [web-resources](./references/web-resources.md) | Prefer `Choy*`; **model UI surface** (Settings vs top-level app menu vs nested / none); **Action → menu → router → page → view → field → dialog**; restore pairing; Form **`ChoyComments`**; **Messages panel** (`ChoyMessagePanel`, unread thread badge, `caps.channels`); nested O2M/M2M display open; **field help visibility**; shells (Login/Setup/guard); leftover-session inbox reconnect; XPath; sandbox exemplar |
| i18n + tests | [i18n-and-tests](./references/i18n-and-tests.md) | Strings; unit/e2e placement; **BE + FE coverage expectations**; `choysum test …`; **i18n status / codecov patch gates** |
| Table DDL / catalog mapping | [`schema-authority`](../schema-authority/SKILL.md) | `autoMigrate` / `readonly`; Go vs SchemaPlan owner; JWT/`auth_token` runtime; fixture seed of catalog rows |

## Checklist (new or extending a module)

1. **Manifest** — set `choysum.moduleName`, `application`, `depends`, `entryPoints`; add `data` / `demo` / `e2e` only when needed → [module-layout](./references/module-layout.md).
2. **Service models (fields first)** — declare or extend `@Model` / `@Field`; review relations, naming, **`help`**, **`tracking`**, and whether to **`extends MessageThreadModel`** → [model-and-imd](./references/model-and-imd.md).
3. **Public RPC** — only discoverable verbs; thin envelopes; identity from session; RPC review checklist → [service-api](./references/service-api.md).
4. **Backend behavior** — `@Model`/mixin/Constraint/CRUD/authz, soft-delete/Restore, `IsActive` Activate/Deactivate, domain errors (after fields **and** RPC) → [model-and-imd](./references/model-and-imd.md).
5. **Init data** — place master rows and domain authz under the owning module; align RMA/RR/RFR with verbs, Restore, and companyField → [initdata](./references/initdata.md).
6. **Web (if UI)** — prefer `Choy*`; inventory each model’s UI surface (Settings vs top-level app menu vs nested / none); register Action → menu → router → page → view → field → dialog; pair delete/restore; Form Section/Grid + `title-prop`; nested O2M/M2M display open; XPath extend; auth shells when needed → [web-resources](./references/web-resources.md).
7. **i18n + tests** — dual-track translators; place tests correctly; cover BE + FE axes → [i18n-and-tests](./references/i18n-and-tests.md).

## Full module review pipeline

Use this order for a whole-module review (or a large change set). Stop and fix
earlier layers before spending time on UI polish.

```text
1 Manifest / depends / application          → module-layout
2 Fields (relations → naming)               → model-and-imd
3 Public RPC (P1–P8) + workers / dial       → service-api
4 Backend behavior (Constraint/CRUD/authz)  → model-and-imd  (after RPC)
5 Initdata ownership + verb/RMA/Restore     → initdata
6 Optional platform hooks (settings, …)     → web-resources + initdata + app-setting
7 Web model UI surface → Action → … → dialog → web-resources
8 i18n extract/sync + BE/FE/e2e coverage    → i18n-and-tests
```

Watch-outs that cut across references: soft-delete needs model + RMA + action +
UI restore together; guard ≠ menu roles ≠ action ACL; FE must `import type`
only from `@Model` files; route `actions` are string literals; do not put `web`
in domain `depends`; non-core modules must not deep-import
`@/core/service/orm/repository/{authz,…}` (use `api/*` / `authz_bypass` —
see [service-api](./references/service-api.md) hard rule 8).

Do **not** put `web` in domain `depends` (planner auto-includes the shell when
`entryPoints.web` is set). Do **not** duplicate ownership rules or P1–P8 outside
their authoritative references.

## Related skills

- [`schema-authority`](../schema-authority/SKILL.md) — who owns table DDL; `@Model` `autoMigrate` / `readonly`; catalog mappings
- [`js-peer`](../js-peer/SKILL.md) — JS `peerDependencies` upgrades, runtime pins, TipTap family majors, FE stubs
- [`app-setting`](../app-setting/SKILL.md) — which keys belong in AppSetting, seed vs Get fallback, public policy RPC
- [`code-comment`](../code-comment/SKILL.md) — source / Vue SFC / API comment quality
- [`git-commit`](../git-commit/SKILL.md) — conventional commit messages
