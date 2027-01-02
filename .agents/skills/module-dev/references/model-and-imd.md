# Models and IMD extend

Part of [`module-dev`](../SKILL.md). Authoritative for declaring and extending
service models (`@Model` / `@Field` / mixin). Public RPC predicates and
envelopes: [service-api](./service-api.md). UI XPath extension:
[web-resources](./web-resources.md).

## Review order (fields first)

When reviewing or designing a model, **start with fields**, before Service API
shape, initdata packs, or web chrome:

1. **Relational fields** — target model, cardinality, inverse / join, delete
   behavior, same-app vs cross-app form (`ManyToOne` vs `ManyToOneId`).
2. **Field naming** — property name, `string` / `help`, and fixed value domains
   (`selection` vs free `varchar`) must match the real duty of the column.

RPC verbs (P1–P8), bootstrap ownership, and Form layout come **after** the
field graph is coherent. Do not “fix” UI or envelopes on a muddy schema.

## Declaring a model

- Annotate the class with `@Model('ShortName', options?)`.
- Fields use `@Field({ type, string, … })`; computed fields pair `@Field` with
  `@Compute`.
- Tree models set `parentField` (exemplar: `document.Folder` uses
  `parentField: 'ParentId'`). Keep the parent FK, materialized path, and
  company scope on that model.
- Table DDL ownership, `autoMigrate: false`, and model `readonly` follow
  [`schema-authority`](../../schema-authority/SKILL.md). Mapping an existing
  Go catalog table does not take over `AutoMigrate`.
- Secrets and hashes use `@Field({ secret: true })`. Interactive ORM denies
  read and write for every role; Login / install / explicit field-rule skip or
  bypass still reach the column. Do not seed per-role `RoleFieldRule` denies
  for those columns. `secret` cannot combine with `tracking` or `copy: true`.
- User-visible `string` / `help` use service `_lt` with a stable scope
  (e.g. `partner.model.Partner.fields`). Dual-track i18n details:
  [i18n-and-tests](./i18n-and-tests.md).
- Export every model from `service/models/index.ts` (named re-exports).

Exemplar layout: `modules/partner/service/models/` (`partner.ts`,
`partner_contact.ts`, `index.ts`). Prefer field/constraint/compute on the class;
keep at most one narrow bridge helper file when needed.

## Relational fields

### Choose the right relation shape

| Need | Prefer | Notes |
| --- | --- | --- |
| Same-app FK (hydrate row) | `ManyToOne` → typed target; property often `XxxId: Target` | Match family exemplars (`partner`, `auth.UserRole`) |
| Cross-app FK (id only) | `ManyToOneId` + `relation.targetModel: 'app.Model'` | Do not value-import the foreign class for typing the wire row |
| Collection on the inverse | `OneToMany` + `inverseField` matching the child FK property | Keep `inverseField` in sync when renaming the child FK |
| Unequal-lifetime 1:1 | Unique nullable `ManyToOne` on the row that must survive | The platform has no OneToOne. Put the FK on the long-lived ledger. Exemplar: `task.DataTransferJob.JobId` → `task.Job` (`unique`, `onDelete: 'SET NULL'`). Skip a reverse `OneToMany` on the short-lived parent. |
| Explicit N:N | `ManyToMany` + `joinModel` / `joinField` / `inverseJoinField` | Join model owns the two FKs; softDelete on the join is a product choice |
| Id-list editor / projection | `ManyToManyIds` | Document when it is a **projection** (hydrated) vs a true association |

### Must check

- **Target model** is the owning logical model (`app.ShortName` or same-app
  class), not a UI resource or a sibling projection.
- **Cardinality** matches reality (one home company vs many grants vs session
  working set — do not collapse distinct duties onto one FK “because they all
  point at Company”).
- **Inverse / join** pairs: every `OneToMany` names the child’s FK; every
  `ManyToMany` join direction matches how inheritance or membership is
  evaluated (parent→child vs child→parent).
- **`onDelete`**: use `CASCADE` only when the child row must not outlive the
  parent (e.g. session/token under user); otherwise leave the platform default.
  Use `SET NULL` when a surviving ledger must keep progress and report after
  the other side is deleted by retention.
- **Unequal-lifetime 1:1**: put the unique nullable FK on the surviving row.
  Parent GC or retention then clears the link and leaves the ledger. A reverse
  `OneToMany` on the short-lived parent is unnecessary for naming the 1:1.
- **Exclusive scopes** (authz rules): when several optional FKs are mutually
  exclusive, encode the XOR in `checkConstraint` (and validate in code), not
  only in Form UX.
- **Non-FK identifiers**: JTIs, opaque tokens, and audit fingerprints stay
  `varchar` / `text` with clear `help` — do **not** pretend they are
  `ManyToOne` to a rotatable row.

### Company-scoped models

- Prefer `@Model('Name', { companyField: 'CompanyId' })` when the **row** is
  owned by one company.
- If a model also needs “allowed companies”, “active write company”, or
  “enabled read set”, treat each as a **separate duty**. Name and document
  them distinctly; do not reuse bare `CompanyId` for grant scope on another
  model when that name already means “home/primary” elsewhere.

## Field naming

### Property names

- PascalCase; relation properties that store an id end with `Id` /
  `Ids` (`LanguageId`, `CompanyIds`).
- Prefer **duty-bearing** names over overloaded generics when several fields
  share a target (`HomeCompanyId` / `ActiveCompanyId` / `EnabledCompanyIds`
  beat four flavors of “Company*”).
- Across models, **same property name ⇒ same duty**. If `User.CompanyId` means
  home company, do not reuse `CompanyId` on a join row for “optional grant
  scope” without a qualifier (`ScopeCompanyId`, `GrantCompanyId`, …).
- Align M2M / collection property names with the UI `string` (e.g. label
  “Inherited Roles” ↔ `InheritedRoles`, not a conflicting `ImpliedRoles`).

### Labels and domains

- `string` is the short UI label; use `help` for invariants the label cannot
  carry. Details: [Field help](#field-help).
- Closed value sets use `selection` (static list or callable), not free
  `varchar`, unless the set is truly open-ended.
- Computed display mirrors (`DisplayName` = another column) need labels that
  say what is shown; avoid calling a JTI mirror a generic “Display Name”
  without `help`.

### Field help

User-visible `help` is the operator-facing invariant, not a second label and
not a developer note. Author it with `_lt` on the same stable
`<module>.model.<Model>.fields` scope as `string`.

Write help when the field has a rule an admin can get wrong:

| Put in `help` | Example |
| --- | --- |
| Empty / omit meaning | Empty language uses the session default; empty role on a record rule means every user |
| Uniqueness and identity | Username stays unique among deleted rows; email can also sign in; phone cannot |
| XOR / exclusive scopes | Grant company required unless global grant; pick only one rule scope level |
| Subset / membership | Home company must stay in accessible companies; enabled companies are a subset |
| Computed or readonly source | Accessible companies come from company-specific grants; global grants do not add companies; session IP is recorded by the server |
| Off / deny / revoke effect | Inactive user cannot sign in and the row is kept; revoked token cannot request or refresh |
| Count / collection semantics | Session count includes expired and revoked non-deleted rows; token count includes unrevoked refresh tokens |
| Default and combine rule | Record-rule grant combines with OR; restrict combines with AND; default is grant |
| Not a secret / not a FK | Token ID is the JTI in the payload, not the bearer secret |

Do **not** write help that:

- Restates the label (`Theme` → “UI color theme”)
- Names an RPC, table, or internal flag (`SwitchCompanyScope`, `deleted_at`)
- Talks like an API validator (“other values are rejected”)
- Describes a type the admin never sees (`base.Language` row)
- Overclaims product behavior (a global grant “adds companies”)

Leave help off when the label and options already say enough: first/last name,
avatar, free-text description, `DisplayName` titles, audit columns, internal
metadata, theme/density selections.

Keep `help` truthful to the live query or constraint. If Search, a SQL count,
or a grant rule changes, update the help in the same change. Where a Form
already shows a banner for the same XOR, the model may still carry the help
for FieldsGet and other surfaces; the Form hides the repeated icons
([web-resources](./web-resources.md) field help visibility).

### Review output (fields)

When reviewing fields, report:

- Relation issues: wrong target, wrong cardinality, broken inverse/join,
  missing XOR / `onDelete`, projection mistaken for storage, or a reverse
  collection added only to fake OneToOne on an unequal-lifetime 1:1.
- Naming issues: overloaded `*Id`, duty unclear from the name, property ≠
  label, enum stored as free text.
- Help issues: missing invariant, tautology, outdated claim, RPC/API wording,
  or UI that shows/hides the tip on the wrong surface.
- Recommended rename or split (and whether a data migration is required).

## Backend behavior (after fields + RPC)

Match the master pipeline ([`SKILL.md`](../SKILL.md)): fields → **public RPC**
(P1–P8) → **this section**. After the field graph and discoverable RPC surface
are coherent ([service-api](./service-api.md)), review **how the model behaves
on write/read** inside `service/models/**` (not web).

Suggested order:

1. `@Model` options (incl. soft-delete/Restore) and mixins  
2. `@Constraint` / `@Compute` / `@Onchange`  
3. CRUD overrides and bypasses  
4. Authz / cache side effects (when the module owns a permission graph)  
5. Domain errors, test-only models, comment hygiene  

### `@Model` options

| Option | Review |
| --- | --- |
| `companyField` | Set when the **row** is company-owned. Nullable ownership (shareable / “empty = global grant”) must match Form/help and Create omit-vs-null semantics (omit vs explicit `null` must mean the same product rule). |
| `softDelete` | See **Soft delete and Restore** below. |
| Other flags | Index / unique / translate choices must match how the row is looked up and edited. |

### Soft delete and Restore

| Choice | When |
| --- | --- |
| Default soft delete (`softDelete` unset / true) | Business rows and association entities that may **revive** (e.g. company-scoped `UserRole`). |
| `softDelete: false` | Pure M2M join edges that should physically unlink (e.g. `RoleInheritance`); ephemeral config keys that hard-delete on clear (e.g. `AppSetting`). |

Platform contract when soft delete is on:

- Interactive revive uses BaseModel **`Restore` / `RestoreById`** (forced `onlyDeleted`). Do not invent a parallel public revive verb.
- Unique-key revive on Create/Update (clear `DeletedAt` under `withDeleted`) is allowed when that is the product rule — document the behavior in code comments, not a second RPC style.
- Read paths that intentionally include trash use `withDeleted` / `onlyDeleted`; default Search/Browse stay live-only.
- Authz: seed **Method Access** for `Restore` / `RestoreById` alongside Delete when interactive restore is exposed ([initdata](./initdata.md)).
- UI: routes / `defineModelActions` that already expose `*_delete` should pair `*_restore` ([web-resources](./web-resources.md)).

### Active state (`IsActive`)

Use boolean **`IsActive`**, not `Active`. Create may set the initial value.
After the row exists, interactive `Update` / `UpdateById` must not flip
`IsActive`. Dedicated **`Activate` / `Deactivate`** verbs own that change.
Lifecycle exemplars: `base.Company`, `base.Currency`, `base.Language`,
`base.Sequence`, `auth.User`, `auth.Role`, `task.Schedule`. Those models
own the verbs; they are not all gate exemplars.

Contract:

- Field help says the inactive row stays on file and that later changes go
  through Activate or Deactivate. Help exemplars: `base.Company`,
  `base.Currency`, `base.Sequence`, `auth.User`, `auth.Role`.
  `base.Language` and `task.Schedule` still describe only the inactive
  effect; align their help when those fields are next edited.
- `Activate` / `Deactivate` take one `{ Ids }` envelope, drop blank /
  duplicate ids, fail closed when `Ids` is empty, and fail the whole batch
  when any id is missing. Return records in request order.
- Gate the `IsActive` write to the current **request** and current **row**
  for the duration of that verb (`getCurrentReq` /
  `getOrInitReqServiceState`, refcounted). Nested Activate on the same id
  stays open until the outer call finishes. A gate on row A must not
  authorize `UpdateById(IsActive)` on row B. A process-wide or module-level
  map is not enough: another request must not observe this request's gate.
  Gate exemplars: copy the request-state helpers
  `withAuthIsActiveInternalWrite` (`auth.User` / `auth.Role`) and
  `withScheduleIsActiveInternalWrite` (`task.Schedule`). Current base
  implementations still keep a row-keyed map that is not request-scoped
  (`Company` / `Currency`, and `createCatalogIsActiveWriteGate` for
  `Language` / `Sequence`); do not copy those maps. Confirm the helper
  names and that a cited gate is still request-scoped before copying. If a
  base gate has moved onto request state, prefer that implementation.
- After create, a write that would change `IsActive` without that gate
  fails with a domain error that names the Activate / Deactivate verbs.
- Writing the same `IsActive` value is a no-op, not a verb bypass.
- Model-specific guards stay on the write path: last remaining active
  company / currency / language, company parent/child and current working
  company, sequence whose company is inactive, and similar product rules.
- Lookups that pick a live catalog row (working company, role grants,
  schedule dispatch) filter `IsActive = true`. Inactive rows stay
  readable on Master Data / Access Control lists.
- Not every catalog uses this policy. `Country` / `Bank` / `UoM` stay
  without `IsActive` unless the product later needs the same lifecycle.
  `message.Channel` has no stored Active flag.

Authz: seed Method Access for `Activate` / `Deactivate` for the roles that
may call them ([initdata](./initdata.md)). UI: keep `IsActive` read-only on
List / Form and expose Activate / Deactivate actions
([web-resources](./web-resources.md)).

### Mixins

- Prefer an existing family mixin (`AuthzMutationModel`, attachment owners, …)
  over a one-off base.
- Any model whose writes change a **permission graph** must invalidate
  request-scoped authz caches on Create/Update/Delete **and** on
  **`Restore` / `RestoreById`** when those paths are used. Extending
  `AuthzMutationModel` alone is **not** enough for Restore — that mixin
  overrides Create/Update/Delete only; override `Restore` / `RestoreById`, or
  call `mutateThenInvalidateAllAuthzCaches` / `mutateThenInvalidateAuthzCachesForUsers`
  around the restore write. Token/Session-style rows that do not change ACL need
  not.
- IMD extenders that override `invalidateAuthzCachesAfterWrite` should call
  `super` unless they fully replace the policy.
- Collaboration / attachments: see **Field tracking** and **MessageThreadModel**
  below (do not invent a parallel chatter base).

### Field tracking (`tracking: true`)

Opt-in audit history via `audit.RecordEvent` (see
`modules/core/service/orm/model/field_tracking.ts`). Ask: *would an admin need
to know who changed this value and when?*

| Use `tracking: true` | Do **not** track |
| --- | --- |
| Identity / contact that affects sign-in or trust (Username, Email, Phone) | Secrets and hashes (`PasswordHash`, token secrets) — mark those columns `secret: true` instead |
| Account / document **state** that gates access (`IsActive`, soft lifecycle flags that are product-visible) | Session / write-context **working set** (`ActiveCompanyId`, `EnabledCompanyIds`, `LastLogin`) |
| Permission / ownership boundaries (primary/additional companies, role identity fields, ACL rule axes) | Pure UI prefs unless the product explicitly wants an audit trail (Theme / Density / Timezone are optional — prefer omit when noise > value) |
| Stable scalar config that changes rarely and matters for compliance | Relation **collections** as fields (`OneToMany` / `ManyToMany` / `properties` / `comments`) — tracking skips these types; track id-like scalars / `*Ids` when needed |

Contract:

- Tracked models must have **`audit` in the install/upgrade closure** (module
  `depends`, plan Ensure, or web-shell profile extras). Outside `install_mode`,
  missing `audit.RecordEvent` **fail-closes** Create/Update/Delete. Under
  `install_mode`, missing Append soft-skips (bootstrap seeds are not compliance
  history).
- Auth: when `auth` is in the plan, the planner Ensures `audit` as a companion —
  do not rely on “standard profile has no audit” to skip tracking safety.
- Do not track fields whose values must never appear in audit envelopes.

### MessageThreadModel (collaboration)

`MessageThreadModel` (`modules/core/service/mixins/message_thread_model.ts`) is
the Odoo `mail.thread`-style opt-in: dials `message.Message` /
`message.Follower`, and declares a non-column `Comments` field for Form hosts.

| Extend `MessageThreadModel` | Do **not** extend |
| --- | --- |
| Collaboration **subjects** people discuss on (Partner, business documents) | Join / inheritance edges (`UserRole`, `RoleInheritance`, …) |
| Rare: a policy parent that needs approval notes (e.g. **Role** — optional product call) | Rule **rows** (`RoleFieldRule`, `RoleRecordRule`, …) — discuss on the parent Role if anywhere |
| | Identity / account rows (`User`) |
| | Ephemeral / credential rows (`Token`, `Session`) |
| | App settings / projection-only models |

Composition:

- Prefer `extends MessageThreadModel` when the model’s primary collaboration
  surface is messages. Attachment bind/unbind stay on `AttachmentOwnerMixin`;
  if both are needed, inherit one and **forward** the other’s static facades
  (see `partner.Partner`).
- Cross-app: only `extends` from core mixins; never value-import another app’s
  model as a base ([service-api](./service-api.md) P8).
- Form UI for `Comments`: [web-resources](./web-resources.md) (`ChoyComments`).
- Channel membership (when `message` is installed): `ChannelMember.LastSeenMessageId`
  is forward-only while a cursor is stored. A write that points at an earlier
  message on the same channel is ignored and must not clear later unread.
  `UpdateById` accepts a null cursor; after the stored cursor is cleared, a
  later write to an earlier message is no longer compared against the old
  cursor. `Role` is `owner` | `member`; Kick on a channel/group is owner-only.

### Constraints, computes, onchange

- `@Constraint` deps must list every field the invariant reads; company /
  scope “subset” rules belong here (or in equivalent write guards).
- Closed domains (`TokenType`, `Session.Status`, …) prefer `selection` +
  constraint, not unconstrained `varchar`.
- Inheritance / join edges: reject self-loops (and cycles if the product
  requires it) on write.
- Exclusive multi-FK scopes: SQL `checkConstraint` **and** CRUD-path
  validation (not Form-only). Prefer validating on Create as well as Update.
- `@Compute` / `@SqlCompute` deps must include every input field.
- `@Onchange` clears or fills sibling scope fields so XOR scopes stay honest.

### CRUD overrides and bypasses

- Overrides may validate, normalize, revive soft-deleted uniques, or sync
  projections — they must not invent a second public RPC style.
- Tree mutations that rewrite parent links serialize the affected rows.
  Include soft-deleted rows when the stored parent pointer must still be
  read. `lockRowsById` takes those locks in stable id order.
  Category-style trees lock the moved rows, stored parents, and new
  parents, then re-read stored parents so a rewrite that landed before
  the lock still serializes. Exemplar: `sandbox.SandboxCategory` in
  `modules/sandbox/service/models/sandbox_category.ts`.
  Company-style trees lock the ancestor chain of the moved rows and of
  the new parent, then re-read ancestors so a rewrite that landed before
  the lock still serializes. An unstable lock set fails closed. Exemplar:
  `base.Company` in
  `modules/base/service/models/_company_tree_lock.ts`.
  Library trees that rewrite folder membership or materialized paths
  lock the company row first, then the affected folder / document / tag
  rows. Exemplar: `document.Folder` and
  `modules/document/service/models/_library_lock.ts`.
- Side-channels on `Update` values (e.g. non-field `Password`) need a written
  product rule: interactive clients use dedicated verbs; install/internal only
  for the side-channel — or remove it.
- `withFieldRuleBypass` / similar: scope to the columns that need it; do not
  wrap an entire Create when only one hash column must bypass.
- Do not couple “trust inbound secret/hash” to a generic bypass depth; use an
  explicit install/setup (or internal) flag.
- Third constructor-style args (`internal?: { … }`) on `Create` stay
  non-discoverable; never document them as client RPC.

### Authz cache and graph writes (auth-like modules)

- Role / rule / inheritance / user-role writes must hit invalidate-after-write
  on every successful Create/Update/Delete path **and** on Restore /
  RestoreById (see Mixins above). Revive via UpdateById (clearing `DeletedAt`)
  goes through `Update` / `UpdateById` and is covered when the mixin overrides
  those methods.
- Prefer targeted user invalidation when UserId is known; fall back to
  invalidate-all when the affected set cannot be resolved.
- Projection sync (e.g. UI resource grants) must go through models that
  themselves invalidate, or explicitly invalidate once after the batch.

### Errors (module `service/error`)

Modules that surface domain failures own `service/error.ts` via
`ErrorFactory.createDomainHandlers` (exemplars: `auth`, `document`, `message`).

**When to add `service/error.ts`:**

| Situation | Guidance |
| --- | --- |
| New module with custom validation / command verbs / user-visible rejects | Add domain `*ErrCode` + `newXxxError` / `wrapXxxError` from the first user-visible throw — do not start with bare `Error` and “migrate later”. |
| Thin CRUD-only module that only relies on ORM/platform errors | May defer until the first domain-specific message/code is needed; once you throw business text from models, introduce the helper in the same change. |
| Extender under an existing app | Prefer the owning module’s error domain when the failure is about that app’s model; do not invent a second code space for the same logical model. |

| Use | When |
| --- | --- |
| `newXxxError({ code, message, … })` | Domain validation / business reject the caller caused (bad password, XOR scope, enum, unique identity). |
| `wrapXxxError(cause, { code, message, … })` | Lower-layer failure remapped to a stable domain code (token issue, session revoke, create failed). |
| Bare `throw new Error(…)` | **Infrastructure only** — crypto/auth subsystem not initialized, programmer invariant that must not reach interactive clients. Prefer domain helpers if the path is user-visible. |

Conventions:

- Codes live in a module `*ErrCode` namespace (`SCREAMING_SNAKE`); keep them stable once clients or logs depend on them.
- Messages use the module service translator (`_t` / `_lt`); do not hardcode user-facing English in throw sites when a catalog path exists.
- Attach `withMetadata` for operators (ids, scope) — never put secrets / password hashes / raw tokens in metadata.
- Map to `GrpcCode` (or the module’s HTTP status table) consistently with sibling codes; do not invent ad-hoc status integers at throw sites.
- Role-rule CRUD validators (`Kind` / exclusive Meta scope) are **user-visible** — use domain errors, not bare `Error`.

### Fixtures and comments

- **Test-only probe models** must not ship in `service/models/index.ts`
  product exports; import them from tests/fixtures only.
- Source comments describe **current behavior** — no PR ids, roadmap §§, or
  draft-doc path citations ([`code-comment`](../../code-comment/SKILL.md)).

### Review output (backend behavior)

When reviewing backend model behavior, report:

- `@Model` / mixin mismatches (`companyField`, softDelete vs Restore pairing, missing authz base).
- `IsActive` flipped through ordinary Update, `Active` instead of `IsActive`,
  or Activate/Deactivate missing batch / write-gate / lookup-filter rules.
- `tracking` on secrets / session working-set fields, or tracked models without an `audit` closure.
- `MessageThreadModel` on join / rule / token rows; Comments Form without the mixin.
- Missing or weak constraints / open enums / XOR only in UI.
- CRUD bypass or password/secret side-channel policy gaps.
- Tree writes that skip company / row locks before rewriting parent links or
  materialized paths.
- Cache invalidation holes or over-broad bypass.
- User-visible paths throwing bare `Error` (missing domain codes).
- Product barrel exporting test probes; PR/design-doc comments to clean.

Public RPC shape stays in [service-api](./service-api.md). Seed row / RMA
alignment stays in [initdata](./initdata.md). BE coverage expectations:
[i18n-and-tests](./i18n-and-tests.md).

## Same-app IMD extend

To add fields to an existing model from another module:

1. Set `choysum.application` to the **same** application as the owning model
   (e.g. `partner_bank` → `"partner"`).
2. Subclass the base model class and re-declare `@Model('SameShortName', …)`.
3. Depend on the owning module in `choysum.depends`.

```ts
// modules/partner_bank/service/models/partner.ts (pattern)
@Model('Partner', { companyField: 'CompanyId' })
export default class Partner extends PartnerBase {
  @Field({ type: 'OneToMany', /* … */ })
  BankAccounts?: BankAccount[];
}
```

Same pattern: `partner_commercial` extends `Partner` under `application: "partner"`.

**P8 / cross-app:** do not value-import another application’s model class into a
different `choysum.application`. Cross-app calls use `dial` /
`createServiceByModel` — see [service-api](./service-api.md).

## Mixin stacking

Mixins compose shared field/behavior sets onto a model. Apply them in the same
module (or an extension under the same `application`) so the merged class stays
one logical model. Prefer following an existing family (partner / base) over
inventing a new composition style.

When stacking **MessageThread** vs **AttachmentOwner**, pick one as the class
`extends` base and re-export the other mixin’s static APIs as thin facades —
do not invent a third “comments + attachments” base in the domain module.

## Exports

`service/models/index.ts` should re-export public model classes used by the
module entrypoint and by same-app extenders. Keep private helpers
(`_*.ts`) unexported.

## Does not own

- Which methods become gRPC verbs → [service-api](./service-api.md)
- Where RR/RFR/RMA JSON lands / verb alignment → [initdata](./initdata.md)
- BE test placement and coverage expectations → [i18n-and-tests](./i18n-and-tests.md)
- Vue Form anchors / XPath / action-id wiring → [web-resources](./web-resources.md)
