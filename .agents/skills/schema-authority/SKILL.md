---
name: schema-authority
description: >-
  Decide who owns Choysum table DDL and how TS models map existing tables.
  Use when adding or changing AutoMigrate, CreateTable, SchemaPlan,
  CatalogEntities, @Model autoMigrate/readonly, catalog mappings, AppSetting
  or TranslationTerm schema, --with-demo latch order, JWT/auth_token checks,
  empty-workspace JWT defer, auth runtime fail-closed, task_job_execution DML,
  lock-lease bootstrap, e2e or unit fixtures that seed catalog rows or a
  test-only auth_token table, or a Settings ledger over a Go-owned table.
---

# Schema authority

Authoritative rules for **one physical table, one production DDL owner**.
TS field / RPC / UI norms stay in [`module-dev`](../module-dev/SKILL.md).
AppSetting keys stay in [`app-setting`](../app-setting/SKILL.md).

Do not treat gitignored draft trees as the source of these rules.

The production guard is
`internal/module/evolution/schema/automigrate_authority_test.go`. It skips
`*_test.go` and `internal/i18n/termfixture/`. Production code must not import
`termfixture`. The guard scans `AutoMigrate` and production
`MigrateTranslationTermTable`; a missing `CreateTable` hit does not make
runtime table creation legal.

## Classify the table first

| Kind | Production DDL owner | TS mapping |
| --- | --- | --- |
| Catalog / dual-store / module ops tables in `CatalogEntities()` | Go catalog AutoMigrate (`ensureCatalogSchemaMigrated` / `migrateBaseModule`) | `autoMigrate: false`. Map only; do not plan the table. |
| Business models (default `@Model`) | TS SchemaPlan apply | Leave `autoMigrate` default. |
| `{app}_app_setting` | That app’s SchemaPlan | `@Model('AppSetting')`. Runtime Set must not `CreateTable`. |
| `{app}_translation_term` | SchemaPlan, including unique `(module, lang, scope, src, kind)` as `uq_{table}_key` | Import / lifecycle use `RequireTranslationTermTable`. |
| `auth_token` | Auth module SchemaPlan | `@Model('Token')`. JWT store checks required columns on the existing table. See JWT runtime below. |
| `task_job_execution` | Task module SchemaPlan | Task `@Model('JobExecution')`. Go worker / GC map the table for DML only. |
| `meta_lock_lease` | Catalog AutoMigrate (`OpsEntities`) **and** `provision/lease.go` | No TS model. Provision may AutoMigrate because init can run before catalog bootstrap. Do not add a third creator. |
| `meta_schema_snapshot` | Catalog AutoMigrate (`OpsEntities`) | No TS model. Map later only with `autoMigrate: false`. |
| `meta_module_source_snapshot` | Catalog AutoMigrate (`CatalogEntities`) | `@Model('MetaModuleSourceSnapshot')` with `autoMigrate: false` and `readonly: true`. Local scan / registry sync write through Go DML. |

SchemaPlan skips a model when `readonly` is true **or** `autoMigrate` is
false. A writable catalog mapping still must not emit `create_table` /
`create_join_table` / `add_column`.

## Production AutoMigrate allowlist

Non-test Go may AutoMigrate only in:

| File | Role |
| --- | --- |
| `internal/module/lifecycle/catalog_schema_once.go` | Catalog bootstrap |
| `internal/module/lifecycle/modulemanager.go` | Catalog bootstrap |
| `internal/module/meta/ops_schema_cutover.go` | One-shot rename/drop of legacy ops tables; AutoMigrate `ModuleMigration` / `ModuleSourceSnapshot` only on that cutover path |
| `internal/module/meta/ui_resource_menu_route_index.go` | After dropping a leftover exclusive unique index, AutoMigrate `UiResourceMenuRoute` on an existing table |
| `internal/provision/lease.go` | `LockLease` before provision can wait on catalog bootstrap |

Do **not** add production `AutoMigrate`, `CreateTable`, or “ensure table”
helpers in stores, import, e2e seed, JWT, catalog materialize, task GC, or
AppSetting Get/Set. If the table is missing, fail and name the owner that
must create it first.

When the allowlist itself must change, update the guard in the same change.

## Mapping an existing Go table

- Set `tableName` to the physical table.
- Set `autoMigrate: false`. Mapping is not DDL ownership.
- Copy unique / composite index **names** from the Go DDL. Do not invent
  per-field indexes the table does not have.
- If no TypeScript production write exists, set `readonly: true`.
  `@Model({ readonly: true })` stores `meta.Model.Readonly`. Create /
  Update / Delete / hardDelete reject with `platform_model_readonly`.
  `sudo` does not bypass model readonly.
- Keep a mapping writable only when TypeScript production code writes
  through ORM. Document that write path on the model.
  Current TS ORM writers: `MetaModuleOperation` (`RequestSync` / operation
  apply) and `MetaModelData` (`EnsureImportExternalId`).
- `MetaModuleCatalogDepend` is the catalog ManyToMany join mapping. It stays
  writable in `modules/meta/service/tests/catalog_readonly.test.ts`.
  Production edge rewrite is Go `replaceCatalogDependsEdges` DML, not a new
  TS write path. Do not add TS ORM writes to catalog tables just to match
  that flag.

Go structs may map an already-owned table for DML (`internal/task` job
execution, JWT `auth_token`, `ops` `meta_app_setting`). That mapping is not
DDL ownership.

## Runtime writers

- Production DML assumes the owner already created the table.
- Packaged terminology import is DML-only and requires the unique key.
- Catalog materialize fails when `meta_module_catalog_depend` is missing.
- `SetWithDemo` / AppSetting Set fail when `meta_app_setting` is missing.
- Persist `--with-demo` (`modules.with_demo`) only after install/upgrade
  lifecycle so meta SchemaPlan can create `meta_app_setting` first.
- E2e `seedModuleIndexForE2E` fails when `meta_module_source_snapshot` is
  missing; it must not AutoMigrate catalog tables.

## JWT / `auth_token` runtime

`auth` SchemaPlan owns `auth_token`. The JWT store maps the table and checks
required columns; it must not `CreateTable` or AutoMigrate.

`choysum run` can start before `auth` is installed:

- Defer authenticator init **only** when `auth` is not installed **and**
  `auth_token` is missing.
- Do **not** defer from `provision.Resolve` `PhaseEmpty` alone. That phase
  also covers `auth` installed with incomplete schema, such as a missing
  `auth_app_setting` table.
- If `auth_token` already exists, start the authenticator even when `auth`
  is not marked installed.
- If `auth` is installed and `auth_token` is missing, do not defer.
  `NewAuthenticator` must fail and name installing `auth`.
- Schema inspection errors must not defer.

When auth is enabled and the authenticator cannot be created, reject
non-public gRPC and HTTP requests. Do not omit the auth interceptor and rely
on a later identity check: clients can send nonzero `x-choysum-depth`.
System methods, depth-0 anonymous entry methods, internal-key preferred
methods, and HTTP excluded paths (`/`, `/web/`, health, setup status) stay
reachable. Nested in-process RPCs may skip identity re-check only after
inbound auth has already run.

## Tests and e2e

- `*_test.go` and `internal/i18n/termfixture` may AutoMigrate fixture tables.
- Tests that call `MaterializeCatalog` or other catalog ops must create the
  same `CatalogEntities` tables production bootstrap creates, including
  `meta_module_catalog_depend`.
- E2e seed must not AutoMigrate catalog tables. Missing table is a bootstrap
  bug.
- E2e fixtures apply through ORM `Create`. Do not fixture-insert a
  `readonly` model. `modules/meta/e2e/fixtures/smoke.json` stays empty
  because `MetaModule` is readonly.
- Auth unit tests that need catalog rows seed with SQL
  (`modules/auth/service/tests/_catalog_fixture_write.ts`) because Create
  dials into the meta runtime.
- Meta unit tests that Create `MetaUiResource*` may use
  `withCatalogFixtureWrite` only inside the sequential QuickJS harness, and
  must restore `readonly` in `finally`.
- Go unit shards that enable JWT without installing `auth` may create
  `auth_token` through `internal/testing/backend`. Production JWT store code
  must not create the table. If `auth` is already installed, tests must not
  paper over a missing `auth_token`.

## Settings ledgers

Catalog diagnostic ledgers mount under Settings → `{app}`, not a Modules
top-level menu. Use List + Form with `view-mode="display"` and omit mutating
action ids.

- Source Snapshots: model `readonly` is the ORM write guard.
- External IDs: Form stays display-only. Keep `MetaModelData` writable
  because `EnsureImportExternalId` creates `import.<resId>` rows through ORM.

Menu / route details:
[`web-resources`](../module-dev/references/web-resources.md).

## Review checklist

```text
- [ ] Table classified: catalog / SchemaPlan / AppSetting / TranslationTerm / token / task / lock-lease / schema snapshot / source snapshot
- [ ] No new production AutoMigrate or CreateTable outside the allowlist
- [ ] TS mapping of a Go-owned table has autoMigrate: false and matching indexes
- [ ] SchemaPlan skip: readonly or autoMigrate: false
- [ ] readonly only when TS has no production ORM write
- [ ] Missing table fails; runtime does not create it
- [ ] --with-demo latch is written only after install/upgrade lifecycle
- [ ] JWT defer only when auth is not installed and auth_token is missing
- [ ] Auth enabled + missing authenticator fail-closes non-public requests
- [ ] Tests that materialize catalog include meta_module_catalog_depend
- [ ] Tests/e2e do not ORM-insert readonly catalog rows
- [ ] Unit JWT fixtures create auth_token only when auth is not installed
- [ ] Guard allowlist updated if a production AutoMigrate site truly changed
```

## Related skills

- [`module-dev`](../module-dev/SKILL.md) — `@Model` fields, RPC, web, tests
- [`app-setting`](../app-setting/SKILL.md) — AppSetting keys and Get/Set
