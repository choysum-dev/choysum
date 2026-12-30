---
name: schema-authority
description: >-
  Decide who owns Choysum table DDL and how TS models map existing tables.
  Use when adding or changing AutoMigrate, CreateTable, SchemaPlan,
  CatalogEntities, @Model autoMigrate/readonly, catalog mappings, AppSetting
  or TranslationTerm schema, JWT/auth_token checks, e2e or unit fixtures that
  seed catalog rows, or a Settings ledger over a Go-owned table.
---

# Schema authority

Authoritative rules for **one physical table, one production DDL owner**.
TS field / RPC / UI norms stay in [`module-dev`](../module-dev/SKILL.md).
AppSetting keys stay in [`app-setting`](../app-setting/SKILL.md).

Do not treat gitignored draft trees as the source of these rules.

The production guard is
`internal/module/evolution/schema/automigrate_authority_test.go`. It skips
`*_test.go` and `internal/i18n/termfixture/`. Production code must not import
`termfixture`.

## Classify the table first

| Kind | Production DDL owner | TS mapping |
| --- | --- | --- |
| Catalog / dual-store / module ops tables in `CatalogEntities()` | Go catalog AutoMigrate | `autoMigrate: false`. Map only; do not plan the table. |
| Business models (default `@Model`) | TS SchemaPlan apply | Leave `autoMigrate` default. Readonly models are skipped by SchemaPlan. |
| `{app}_app_setting` | That app’s SchemaPlan | `@Model('AppSetting')`. Runtime Set must not `CreateTable`. |
| `{app}_translation_term` | SchemaPlan, including unique `(module, lang, scope, src, kind)` | Import / lifecycle use `RequireTranslationTermTable`. |
| Go-only tables with no TS model | Current Go owner (`meta_lock_lease` via `provision/lease.go`; `meta_schema_snapshot` via catalog bootstrap) | Do not add a second creator. Map later only with `autoMigrate: false`. |

`auth_token` is owned by the auth module schema. The JWT store only checks
required columns on an existing table.

## Production AutoMigrate allowlist

Non-test Go may AutoMigrate only in:

| File | Role |
| --- | --- |
| `internal/module/lifecycle/catalog_schema_once.go` | Catalog bootstrap |
| `internal/module/lifecycle/modulemanager.go` | Catalog bootstrap |
| `internal/module/meta/ops_schema_cutover.go` | `ModuleMigration` / `ModuleSourceSnapshot` |
| `internal/module/meta/ui_resource_menu_route_index.go` | Menu-route index repair |
| `internal/provision/lease.go` | `LockLease` |

Do **not** add production `AutoMigrate`, `CreateTable`, or “ensure table”
helpers in stores, import, e2e seed, JWT, or catalog materialize. If the
table is missing, fail and name the owner that must create it first.

When the allowlist itself must change, update the guard in the same change.

## Mapping an existing Go table

- Set `tableName` to the physical table.
- Set `autoMigrate: false`. Mapping is not DDL ownership.
- Copy unique / composite index **names** from the Go DDL. Do not invent
  per-field indexes the table does not have.
- If no TypeScript production write exists, set `readonly: true`.
  `@Model({ readonly: true })` stores `meta.Model.Readonly`. SchemaPlan
  skips those models. Create / Update / Delete / hardDelete reject with
  `platform_model_readonly`. `sudo` does not bypass model readonly.
- Keep a mapping writable only when TS production code writes through ORM.
  Current catalog exceptions: `MetaModuleOperation`, `MetaModelData`,
  `MetaModuleCatalogDepend`. Document the write path on the model.

## Runtime writers

- Production DML assumes the owner already created the table.
- Packaged terminology import is DML-only and requires the unique key.
- Catalog materialize fails when `meta_module_catalog_depend` is missing.
- `SetWithDemo` / AppSetting Set fail when `meta_app_setting` is missing.

## Tests and e2e

- `*_test.go` and `internal/i18n/termfixture` may AutoMigrate fixture tables.
- E2e seed must not AutoMigrate catalog tables. Missing table is a bootstrap
  bug.
- E2e fixtures apply through ORM `Create`. Do not fixture-insert a
  `readonly` model (`meta.MetaModule` in `modules/meta/e2e/fixtures/smoke.json`).
- Auth unit tests that need catalog rows seed with SQL
  (`modules/auth/service/tests/_catalog_fixture_write.ts`) because Create
  dials into the meta runtime.
- Meta unit tests that Create `MetaUiResource*` may use
  `withCatalogFixtureWrite` only inside the sequential QuickJS harness, and
  must restore `readonly` in `finally`.

## Read-only Settings ledgers

Catalog diagnostic ledgers (External IDs, Source Snapshots) mount under
Settings → `{app}`, not a Modules top-level menu. Use List + Form with
`view-mode="display"`, omit mutating action ids, and keep model `readonly`
as the write guard. Menu / route details:
[`web-resources`](../module-dev/references/web-resources.md).

## Review checklist

```text
- [ ] Table classified: catalog / SchemaPlan / AppSetting / TranslationTerm / Go-only
- [ ] No new production AutoMigrate or CreateTable outside the allowlist
- [ ] TS mapping of a Go-owned table has autoMigrate: false and matching indexes
- [ ] readonly only when TS has no production ORM write
- [ ] Missing table fails; runtime does not create it
- [ ] Tests/e2e do not ORM-insert readonly catalog rows
- [ ] Guard allowlist updated if a production AutoMigrate site truly changed
```

## Related skills

- [`module-dev`](../module-dev/SKILL.md) — `@Model` fields, RPC, web, tests
- [`app-setting`](../app-setting/SKILL.md) — AppSetting keys and Get/Set
