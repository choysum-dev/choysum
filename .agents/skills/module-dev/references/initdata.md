# Module init data ownership

Part of [`module-dev`](../SKILL.md). Authoritative rules for where bootstrap/demo
rows and domain authz seeds belong.

When editing `modules/**/package.json` (`choysum.data` / `choysum.demo`) or
adding or moving records in `modules/**/data/**/*.json` or
`modules/**/demo/**/*.json` (files such as `bootstrap.json`):

1. **Master / business rows** belong in the module that owns the model (e.g.
   `base.Company` → `modules/base/data`).
2. **Domain-targeted authz** (`RoleRecordRule` / `RoleFieldRule` /
   `RoleMethodAccess` scoped to a **domain model** via `MetaModelId` /
   `modelRef`) belongs in that **domain module**. Use `application: "auth"`;
   `module` / xml_id stay under the applying module (example:
   `web/data/bootstrap.json` → `web.rrr_…` for `web.UserFilter`).
3. **Platform roles, global break-glass, and platform ACL policy** stay
   with `auth`: `auth.user` / `auth.admin` roles, global RR/FR/RMA/RUI, and auth
   User/Token/Session packs live in
   `modules/auth/data`. Core catalogs the per-app platform model names;
   auth keeps grant policy in `modules/auth/data/platform_acl.json`
   (`role × model × action × Allow`) for `auth.user` on `FieldDefault` /
   `PropertyDefinition` (FieldDefault Get + read; PropertyDefinition Search,
   field read, and model-level record read). `auth.user` lookup grants for
   `base` catalogs that ManyToOne fields read live in
   `modules/auth/data/bootstrap.json` because `base` cannot seed authz.
   The current pack covers `Company`, `Language`, `Currency`, `Country`,
   `Bank`, `UoM`, `UoMCategory`, `Address`, `State`, and `City`; add a
   matching read grant in that file when a new catalog becomes an
   ordinary-user lookup. `Company` lookup includes Search, Browse, and
   NameSearch. Keep those grants read/lookup only; Master Data mutation
   stays on `auth.admin`.
   That pack is **not** listed in `choysum.data`.
   `auth.admin` relies on the global bootstrap RR/FR/RMA/RUI grants instead of
   per-host platform rows. After `applyInitdata` in the install/upgrade commit,
   Go expands the pack onto each host application through the existing
   install_mode ORM path. Mapping xml_id `module` equals the host.
   TranslationTerm editing defaults to **auth.admin** (no grant pack); platform
   terms are `core.TranslationTerm`.
4. Rule (2) requires the applying module to install **after** auth: it must
   `depends` on `auth`, and `auth` must **not** depend on it. Modules that auth
   already depends on (`base`, `meta`) cannot own domain authz init data without
   a cycle — leave those app-level gift packs in auth. Platform isomorphic
   models use the core catalog + auth grant policy + Go initdata expansion
   instead of host bootstrap.
5. **Do not** pile new **domain-model** RR/RFR/RMA into `auth/data`. Prefer the
   UserFilter pattern under the domain module’s `data/bootstrap.json`. Platform
   isomorphic grants belong in the auth grant policy, not domain bootstrap.

Do **not** add `web` to domain `depends`. The install/upgrade planner
auto-includes the web SPA shell when a module declares `entryPoints.web` (opt
out with CLI `--no-web`). How `choysum.data` is listed in `package.json` is
covered in [module-layout](./module-layout.md).

## Shape reminders

- `record.module` must equal the applying module (or be omitted).
- `record.application` may target another app’s model (cross-app init data);
  omit to default to the owner app.
- `record.model` is the **short** name only (not `app.Model`).
- Prefer `modelRef` / `ref` / `refBy` for stable links; do not hardcode row ids.

## Bootstrap vs demo

| Pack | `package.json` | Load when | Put here |
| --- | --- | --- | --- |
| Bootstrap | `choysum.data` → `data/**/*.json` | Every install/upgrade | Roles needed for the product to run, master rows the app assumes exist, domain RR/RFR/RMA, platform-required xml_ids |
| Demo | `choysum.demo` → `demo/**/*.json` | Only with `--with-demo` | Sample partners/orders/sandbox kitchen-sink rows that illustrate UI — safe to omit in production-like installs |

- Do **not** put demo-only sample noise in `data/bootstrap.json`.
- Admin-tunable `AppSetting` defaults belong in bootstrap with `"noupdate": true`.
  System markers written by a product verb are not pre-seeded. See
  [`app-setting`](../../app-setting/SKILL.md).
- Do **not** put required authz / admin Method Access only in `demo/` (fresh
  install without `--with-demo` would be broken).
- Demo rows may `ref` bootstrap xml_ids; bootstrap must not depend on demo ids.
- Demo company seeds must include every required field (for `base.Company`, that
  includes `CurrencyId`). Prefer fixing a broken seed over documenting a skip.

## Model / verb alignment (review after ownership)

Ownership says **where** seeds live. Also check that authz rows **match the
model surface** ([model-and-imd](./model-and-imd.md),
[service-api](./service-api.md)):

| Check | Ask |
| --- | --- |
| Method Access ↔ verbs | Every interactive CRUD override, custom `public static` verb, and (when soft delete is on) `Restore` / `RestoreById` has an allow/deny RMA for the roles that should call it — not only Create/Update/Delete. A role deny only constrains that pack; stacking another role cannot lock a person by adding a deny role. Person-wide blocks use restrict / secret / company gates. |
| Soft delete pair | Soft-delete models exposed in UI seed Delete **and** Restore method access (and UI `*_delete` / `*_restore` action ids — [web-resources](./web-resources.md)). Pure `softDelete: false` joins skip Restore. |
| Active-state pair | Models whose `IsActive` flips only through `Activate` / `Deactivate` seed Method Access for those verbs (and UI `*_activate` / `*_deactivate` action ids). Ordinary-user lookup stays read-only; mutation stays on the roles that own the catalog. |
| Record rules ↔ company | RR / company domain filters align with the model’s `companyField` and nullable “empty = global” product rule. |
| Field rules ↔ writes | RFR must not force a whole-row field-rule bypass for a single protected column. Mark hashes/secrets `@Field({ secret: true })` so interactive ORM denies them for every role; write those columns under an explicit install/internal path ([model-and-imd](./model-and-imd.md) CRUD bypasses). |
| UI action ids | `defineAction` / `defineModelActions` ids used by List/Form match the RMA narrative for the same verb (create/edit/delete/restore/…). |
| Workers | `Execute*` / cleaner / fan-out verbs stay off interactive role packs (service-api P5) — do not gift them on end-user roles. |

## Review output

When reviewing a change, report:

- Which ownership rule applies to each record or authz row.
- Violations with the rule number and the recommended target module/path.
- Dependency issues (missing `depends` on `auth`, or cycles via `base`/`meta`).
- Alignment gaps: missing RMA for new verbs / Restore, RR company mismatch,
  RFR forcing over-broad bypass, UI action id drift, worker methods on
  interactive roles.
- Bootstrap vs demo mistakes (required authz in `demo/`, or demo noise in
  `data/bootstrap.json`).
