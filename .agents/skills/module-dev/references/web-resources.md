# Web resources (Action → menu → router → page → view → field → dialog)

Part of [`module-dev`](../SKILL.md). Authoritative for module UI registration and
view composition. Manifest / `entryPoints.web`: [module-layout](./module-layout.md).
FE comments: [`code-comment`](../../code-comment/SKILL.md). Tests / i18n:
[i18n-and-tests](./i18n-and-tests.md). Soft-delete Restore seeds:
[initdata](./initdata.md), [model-and-imd](./model-and-imd.md).

**Primary exemplar:** `modules/sandbox/web/**` (kitchen sink). **Business /
XPath:** `modules/partner/web/**`. **Shell / auth surfaces:** `modules/auth/web/**`
(see [Special shells](#special-shells-auth--platform) below).

## Bootstrap chain

```text
package.json  choysum.entryPoints.web
  → web/index.ts
  → web/app.ts  (app.setup(setupApp))
  → setupRouter / setupAppMenu
```

Sandbox / partner: `web/app.ts` calls `setupRouter` + `setupAppMenu`.

## Principle: prefer standard `Choy*`, invent few components

Module UI **composes** platform hosts — do not rebuild List/Form/Dialog stacks.

| Prefer | Avoid |
| --- | --- |
| `ChoyPage`, `ChoyListView` / `ChoyFormView` / Kanban / Chart, `ChoySection` / `ChoyGrid`, `Choy*Field`, `ChoyDialog`, `ChoyButton`, … | Parallel module “framework” components that reimplement chrome, search, or CRUD |
| Props, slots, scoped CSS on product hosts | Extra wrapper SFCs only for light styling |
| Leave `modules/web/web/components/vendor/ui/**` alone | Patching kit defaults for product look (see `.cursor/rules/vendor-ui-defaults.mdc`; allowed kit fixes need `HISTORY.md`) |

Narrow exceptions: thin domain shells with no Choy* equivalent (multi-step Setup);
stateless layout fragments; XPath injection blocks that are still standard fields /
sections. Signal for review: a second List/Form/Dialog framework or hand-rolled
relation links → prefer must-fix back to `Choy*`.

## Review order (UI after service)

Review **after** the model field graph, public RPC, and backend behavior are
coherent ([model-and-imd](./model-and-imd.md), [service-api](./service-api.md)).
Do not paper over a muddy schema with Form layout.

Inventory every model on the application and choose its UI surface
([Model UI surface](#model-ui-surface)) **before** registering actions or menus.

Per module (or change set):

```text
  Model UI surface (inventory → Settings vs top-level app menu vs nested / none)
0 Action registration (`*_actions.ts`)
1 Menu
2 Router
3 Page
4 View (List / Form / Kanban / Chart)
5 Field
6 Dialog
(+ special shells when touching auth / platform chrome)
```

## Resource APIs (quick ref)

Import from `@/core/web/resource`:

| API | Typical id | Purpose |
| --- | --- | --- |
| `defineAction` / `defineModelActions` | `<module>.action.<name>` / `app.Model` | Layer 0 — UI verbs |
| `defineMenu` | `<module>.menu.<name>` | Sidebar / settings tree |
| `defineRoute` | `<module>.route.<name>` | Path + title + **page** component |

Keep ResourceIds stable; stores and e2e often key off them.

## Directory and file naming

Tree shape (what folders exist): [module-layout](./module-layout.md). This
table is how files inside `web/` are named.

| Layer / kind | Location | Naming |
| --- | --- | --- |
| Action (0) | `web/views/` | `<model_snake>_actions.ts` — e.g. `sandbox_record_actions.ts`, `partner_actions.ts` |
| Menu | `web/menu/` | `menus.ts` (+ optional `titles.ts`); do not split one file per model unless huge |
| Router | `web/route/` | `routes.ts` (+ `index.ts`); auth may add `guard.ts` |
| Page | `web/pages/` | PascalCase SFC: `SandboxRecordList.vue`, `SandboxRecord.vue`, `SandboxRecordKanban.vue` |
| View | `web/views/` | `SandboxRecordListView.vue` / `…FormView` / `…KanbanView` / `…ChartView` / optional `…SearchView` |
| Dialog | `web/dialogs/` | `FooDialog.vue`; complex flows may use `dialogs/<feature>/` (auth set-password) |
| Helpers | beside the unit | side-effect-free `*.ts` next to the SFC (e.g. `admin_set_password.ts`) |
| FE unit tests | colocated or `__tests__/` | `*.mount.test.ts`, `*.behavior.test.ts`; cross-file → `web/__tests__/resourceWiring.test.ts` |

Do not encode coverage waves / PR ids in directory or file names (repo
test-file-naming rule).

### `stores` / `composables` / `components` (optional dirs)

| Dir | Allowed when | Forbidden |
| --- | --- | --- |
| `web/stores/` | Session / shell / cross-route UI state (auth identity, ACL checker). | A **separate** Pinia (or global) store per entity; re-implementing List/Form state machines. **Sanctioned:** `createModelStore` on the **page** SFC (not under `web/stores/`). |
| `web/composables/` | Logic reused by **two or more** views/dialogs (permission helpers, shared submit). | One-liner wrappers around a single SFC; hiding a second framework |
| `web/components/` | Thin presentational / layout fragments (hints, virt tools) that still nest `Choy*` | Parallel `XxxList` / `XxxForm` shells; vendor/ui forks |

Default domain modules (sandbox/partner style) often have **no** `stores/` —
only pages + views + actions (+ dialogs when needed).

### i18n scope ↔ path

Web `createTranslate('<module>', { scope: 'web/…' })` should track the file
path: `web/menu/menus`, `web/route/routes`, `web/pages/…`, `web/views/…`,
`web/dialogs/…`. Do not invent a parallel scope tree disconnected from folders.

### Test / XPath anchors

- Prefer stable `data-testid` on dialogs and custom controls used in FE unit /
  e2e; keep names short and feature-scoped (`sandbox-record-demo-dialog`).
- XPath / region hooks use static `data-anchor` / `data-region` (not bound
  `:data-anchor`). Keep literals identical between host and extender.

---

## Model UI surface

An ORM model on `choysum.application` does not automatically get a sidebar
menu. Inventory every model, choose the surface, then register Action → menu
→ route → page → view.

### Inventory

For application `X`, list:

- Product `@Model` classes declared by the module
- Same-application extender models (for example `partner.BankAccount` from
  `partner_bank`)
- Host-injected platform models: `X.TranslationTerm`; and, when `X` is not
  `core`, also `X.AppSetting`, `X.PropertyDefinition`, `X.FieldDefault`
  ([`PLATFORM_APP_MODEL_NAMES`](../../../../modules/core/service/api/platform_models.ts))

### Surface kinds

| Kind | Menu | Route / List / Form |
| --- | --- | --- |
| Independent collection | Settings → `{app}` **or** a top-level app menu (one place only) | Collection + record routes; List + Form; create route when Create is a product verb |
| Nested only | None | Parent Form hosts an O2M/M2M dialog Form. Exemplars: `PartnerContact`, `SandboxLine`, `BankAccount` |
| No dedicated UI | None | Join/chip, raw tables, worker/ledger rows, RPC-only or parent-widget models. Exemplars: `SandboxRecordTag`, `auth.RoleInheritance`, `task.JobExecution`, document internals, meta raw |
| No web entry | None | Module has no `entryPoints.web` (for example `core`). Host-injected catalogs do not create a Settings folder for that application, except `core.TranslationTerm`, which `web` hosts under Settings → `core` → Translations. |

Same-application extenders usually omit copied parent List/Form pages and
use XPath plus supporting nested views ([module-layout](./module-layout.md)).

### Settings → `{app}` versus top-level app menu

A model with an independent List hangs in **exactly one** of:

1. **Settings → `{application}`** — `parentMenu: 'web.menu.settings'`
2. **Top-level app menu** — the module’s own sidebar root (Access Control,
   Master Data, Partners, Modules, Sandbox)

Do not register the same collection under both.

#### Settings → `{app}`

Settings is the cross-application configuration mount. The folder title is
the application id string. The whole subtree uses
`defaultRoles: ['auth.admin']`. Ordinary-user entries stay off Settings.

Put here:

- Platform catalogs for that application: Parameters, Translations,
  Property Definitions, Field Defaults; optional curated Settings page
  (sandbox)
- Admin technical browsers and ledgers when the application has **no**
  top-level business menu: `audit.RecordEvent`, message technical lists,
  `task.Schedule` / `task.Job` / `task.DataTransferJob`,
  `meta.MetaModelData` (External IDs), `meta.MetaModuleSourceSnapshot`
  (Source Snapshots), `web.UserFilter`,
  `web.ExportTemplate`
- `core`: Translations only (hosted by web)

Child order under Settings → `{app}`:

```text
Settings (optional curated page)
  → Parameters
  → Translations
  → Property Definitions
  → Field Defaults
  → this application’s technical browsers / ledgers
```

See `modules/web/web/menu/menus.ts`.

#### Top-level app menu

The root uses a product title (`Access Control`, `Master Data`,
`Partners`), not the application id. Put the application’s **primary
work collections** here: rows that users or admins open to do that
app’s job.

Collection menu leaves use the collection title (`Companies`,
`Currencies`, `Sequences`). Related collections may sit under a
pathless folder (`Organization`, `Localization`, `Currency`, `Units`,
`Numbering`). Keep the folder msgid distinct from a leaf when they
name different things (`Currency` folder vs `Currencies` leaf). Locale
catalogs may translate that pair with different domain words; do not
rewrite the English msgid only to match a locale.

Put here:

- Business master data and document collections: Partner, Company, Address,
  SandboxRecord, SandboxTag, Documents Library / Trash, and
  Documents → Configuration → Folders / Tags,
  base currency / country / sequence / UoM, …
- Admin collections that **are** the app’s product duty: auth Users, Roles,
  Access Rules, Sessions, Tokens; meta Modules Catalog
- Companion ledgers that sit next to a primary collection:
  `base.SequenceIdempotency` (Issued Numbers) stays on Master Data beside
  Sequence
- Ordinary-user collections such as Users (`defaultRoles` includes
  `auth.user`)

A top-level app may be admin-only (Master Data, Partners, Modules, Sandbox).
Admin-only is not enough to move a primary work surface into Settings.

#### Do not

- Invent a top-level Audit or Message root for infrastructure apps; keep
  those technical browsers under Settings → `{app}`
- Hang Parameters / Translations / Property Definitions / Field Defaults
  on a top-level app menu
- Hang ordinary-user work under Settings
- Duplicate one model on Settings and a top-level menu

### Platform catalogs (always Settings)

When the host injects the model **and** the application has `entryPoints.web`,
wire Settings entries and reuse web platform List/Form components. Do not
hand-write parallel SFCs. Other modules must not host another application's
catalogs. A service-only application such as `core` is exempt until it
declares `entryPoints.web`. `document` and `task` host their own Settings
catalogs. `document` also keeps storage-plane browsers under Settings →
`document`.

| Model | Settings child | Routes |
| --- | --- | --- |
| `{app}.AppSetting` | Parameters | platform list / create / detail |
| `{app}.TranslationTerm` | Translations | platform list / detail; no create (extract writes rows) |
| `{app}.PropertyDefinition` | Property Definitions | platform list / create / detail |
| `{app}.FieldDefault` | Field Defaults | platform list / create / detail |
| `core.TranslationTerm` | Settings → core → Translations | same terminology pages |

Key inventory for Parameters: [`app-setting`](../../app-setting/SKILL.md).

### Form and actions follow model behavior

- Writable business models: create / edit / delete; pair restore on soft
  delete
- Models with `IsActive` Activate/Deactivate: List shows `IsActive` as a
  read-only boolean; Form shows an Active / Inactive badge, not a writable
  switch. Nested O2M tables may show the flag only as a display-only
  boolean; child dialogs must not offer a writable `IsActive` switch.
  Register `defineAction` ids ending in `_activate` / `_deactivate`
  (exemplars: `base.action.company_activate`, `auth.action.user_activate`,
  `task.action.schedule_activate`) whose `requires` names those methods.
  Create may still set the initial flag. After create, Form / List call
  `Activate` / `Deactivate`, never `UpdateById({ IsActive })`.
  Exemplars: `base.Company`, `auth.User`, `task.Schedule`.
- Append-only history that is inspection-only: List + Form with
  `view-mode="display"`; no create route; omit copy. Do not also bind a
  mutable `viewMode` on that Form. Exemplars: audit `RecordEvent`;
  `base.SequenceIdempotency` (Issued Numbers)
- Catalog diagnostic ledgers: same display-only Form, omit mutating action
  ids, Settings mount only
  ([`schema-authority`](../../schema-authority/SKILL.md)). Source Snapshots
  keep model `readonly`. External IDs keep `MetaModelData` writable for
  `EnsureImportExternalId`; the Form still stays display-only.
- Token or secret models keep the Form verbs the product supports. Use a
  display-only Form only when the row is inspection-only. An editable
  management field such as `auth.Token` `Revoked` stays on the Form with
  its edit action
- History that ordinary users already read from a parent Comments thread
  does not also get an ordinary-user management browser
- Audit browsers: read-only Form. Exemplar: audit `RecordEventFormView`

### Wiring completeness

A menu path must hit a real route. Collection routes set
`pageKind: 'collection'`. Opening a row needs a `pageKind: 'record'`
detail route and a Form. Lock menu paths and route meta in
`web/__tests__/resourceWiring.test.ts`.

---

## 0. Action registration

Declare once under `web/views/<model>_actions.ts`; import from List / Form /
Kanban / Chart (and dialogs that need an action id).

```ts
// web/views/sandbox_record_actions.ts (pattern)
export const sandboxRecordOpenDetailAction = defineAction(
  'sandbox.action.sandbox_record_open_detail',
  { title: listLt('Open Sandbox Record Detail'), requires: [{ model: 'sandbox.SandboxRecord' }] },
);

export const sandboxRecordActions = defineModelActions('sandbox.SandboxRecord', {
  entityTitle: formLt('Sandbox Record'),
});
```

```vue
<!-- View -->
:action-ids="{ create: sandboxRecordActions.create, delete: sandboxRecordActions.delete, restore: sandboxRecordActions.restore }"
```

| Rule | Detail |
| --- | --- |
| One file per model | CRUD set + extra `defineAction` (open-detail, workflow, …) together |
| Soft delete | Pair `restore` with `delete` on soft-delete models; seed RMA for `Restore` / `RestoreById` ([initdata](./initdata.md)) |
| `entityTitle` | Prefer FormView i18n scope when List and Form share one export |
| ACL narrative | Action id ↔ Role Method Access ↔ UI `canAction`; do not invent a second id scheme |

Exemplars: `modules/sandbox/web/views/sandbox_record_actions.ts`,
`modules/partner/web/views/partner_actions.ts`.

---

## 1. Menu

- Id `<module>.menu.<name>`; `path` points at an existing route; set `sequence`,
  `parentMenu`, `icon`, `defaultRoles` as needed.
- **UI deny-default:** PermissionState lights a MENU/ROUTE/ACTION only when the
  role pack has an explicit UI allow. `defaultRoles` is how install/upgrade
  writes that allow. Empty `requires` does not open a resource.
- **Admin surfaces:** access control, master data, Settings, partner, sandbox,
  and module catalog declare `defaultRoles: ['auth.admin']`. Ordinary-user
  entries such as Users declare `defaultRoles: ['auth.user']`.
- **Settings vs top-level app menu:** choose the mount with
  [Model UI surface](#model-ui-surface). Settings uses
  `parentMenu: 'web.menu.settings'` and `defaultRoles: ['auth.admin']`.
  Parameters / Translations / Property Definitions / Field Defaults reuse
  platform list components (`appSettingListComponent`,
  `terminologyListComponent`, `propertyDefinitionListComponent`,
  `fieldDefaultListComponent`).
- Application row titles may stay as the application id string (sandbox Settings
  row); other labels use `createTranslate` with `web/menu/…` scope.
- Registration only — **no** business logic or stores in menu modules.

Exemplar: `modules/sandbox/web/menu/menus.ts`.

---

## 2. Router

- Id `<module>.route.<name>`; `component` is a **page** component — usually a
  local SFC under `web/pages/`, or a **shared platform page** export (e.g.
  `terminologyListComponent`, `appSettingListComponent` from the web kit for
  Settings routes). Must not point at a List/Form **view** SFC.
- **Collection meta:** `pageKind: 'collection'`, `viewKind: 'list'|'kanban'|'chart'`,
  `model: 'app.Model'`, `defaultGroups` as needed.
- **Record meta:** `pageKind: 'record'` + `model` (missing detail route / model
  looks like “row click does nothing”).
- **`actions`:** must be a **string-literal** array (UI_DECL_009). Do not
  `...spread` a shared const into `defineRoute({ actions })`. Values must match
  layer-0 action ids (include `*_restore` when soft delete).
- Same model List / Kanban / Chart: keep `actions` and model meta aligned
  (sandbox `resourceWiring.test.ts`).

Exemplar: `modules/sandbox/web/route/routes.ts`.

---

## 3. Page

| Put in `web/pages/` | Keep out |
| --- | --- |
| `ChoyPage` + `createModelStore` + nest **one** view | Field layout / Section grids |
| Page-level chrome (title, import/export hints) | Parallel CRUD frameworks |

- `defineOptions({ name })` must not collide with
  `modules/web/web/components/vendor/ui/**` (e.g. avoid `Message.vue` page name
  clashes).
- Store: `createModelStore('app.Model', { storeId, scopeManager })`.
  - Prefer `scopeManager: useScopeManager().menuScopeManager` for menu-scoped
    CRUD pages.
  - **Collection** List / Kanban / Chart for the same model: share one stable
    `storeId` (sandbox `SandboxRecord_ListKanban`) so view switch keeps state.
  - **Record** create/detail: unique `storeId` per navigation, typically
    including `route.fullPath` (sandbox `SandboxRecord_${route.fullPath}`).
- Web SFCs: **`import type` only** from `service/models/**`. Value-importing
  `@Model` modules pulls ORM/dialect into the FE chunk and can break detail
  navigation. FE-only literals: inline or a side-effect-free helper under `web/`.

Exemplars: `modules/sandbox/web/pages/SandboxRecordList.vue`,
`SandboxRecord.vue`.

Extension modules (`partner_bank`, …): usually **no** standalone CRUD pages —
XPath patches live under `web/views/` ([module-layout](./module-layout.md)).

---

## 4. View

List / Form / Kanban / Chart under `web/views/`. Wire CRUD via layer-0
`:action-ids`.

### Platform CRUD gates (three independent)

| Gate | Answers | Typical wiring |
| --- | --- | --- |
| Slots | Whether New/Edit/Delete/Copy/Restore appear | `:action-ids` + layer 0 |
| Navigation | Where create/detail go | `createTo` / `detailTo` + ModelRouteIndex (omit = index; `false` = off) |
| ACL | Whether the user may perform the action | Ambient `canAction` (auth `setActionAclChecker`) |

- Omit `:action-ids` (or `{}`) = no platform CRUD slots; custom `#primary-actions`
  may still use their own ids.
- **Do not** use `createTo=false` as “no create permission”.
- **Do not** pass `:can-action` for ordinary CRUD; use
  `usePermission().canAction` only for host-local gates (seed-row delete lock,
  workflow buttons, `canOpenDetail`).
- Soft delete: platform List/Form hide Delete under trash filters and surface
  Restore via the paired action id.

### Shared chrome (List · Kanban · Chart · Form)

| Concern | Guidance |
| --- | --- |
| `showHeader` / `showActions` | Collection defaults `true`. Form: omit on page hosts; embedded turns both off. Pass only when overriding. |
| List `hostPageTitle` | Only List; `false` for picker chrome so Search does not claim page title IO. |
| `searchView` | Preferred for plain `ChoySearchView`. `#search` still wins for custom Search. |
| `showRefresh` | Overflow Refresh (default `true`); independent of `actionIds.refresh` ACL. |
| `registerActionTarget` | Omit = page-store auto-register; `false` = embedded/picker opt-out. |

Do not pass redundant default-true wrappers on standard CRUD pages.

### SearchView

- Place custom search under `web/views/` as `*SearchView.vue` next to the List
  (e.g. auth `UserSearchView.vue`); pass it via List/Kanban/Chart `searchView`.
- Prefer composing platform search chrome; do not invent a second filter DSL.
- Default groups belong on route `meta.defaultGroups` and/or Search props —
  keep List and Kanban aligned for the same model.

### Kanban / Chart

| Concern | Guidance |
| --- | --- |
| Same model / actions | Share layer-0 `*_actions.ts` and (usually) page `storeId` with List |
| Grouping / series | Use real model fields (selection/state); do not invent FE-only group keys that Search cannot express |
| Card / measure content | Bind model fields via Choy* widgets or simple templates; no parallel DTO fetch layer |
| Route meta | `viewKind: 'kanban' \| 'chart'` + same `model` as List; lock in `resourceWiring` |

Exemplar: sandbox `SandboxRecordKanbanView` / `SandboxRecordChartView` + routes.

### Form layout

Prefer **`ChoySection` + `ChoyGrid`** over **`ChoyCard`** for record fields.
Default grid 421: one field per `ChoyCol`; `:span="12"` for full-bleed text /
JSON / HTML.

Full-page record Forms follow this sheet skeleton (exemplar: auth
`RoleFormView.vue`):

1. **`ChoyFormSheetHeader`** — identity field (`Name` / `Username` /
   `DisplayName`) in `#title`. Optional avatar / stats stay in the header.
2. **Untitled `ChoySection`** — primary business fields that belong on first
   sight (codes, company, status, contact channels).
3. **Tabs** — second groups, collections, and workspaces. Add a titled
   `ChoySection` only when a second group must stay on the sheet (for example
   an ACL scope editor with an inline hint). Do not stack titled sections or
   Cards for groups that can be tabs.
4. **Audit** — full-page Forms that inherit BaseModel audit fields use a
   notebook: put `ChoyFormAuditTab` last. Forms with no business tabs open
   a notebook whose only tab is Audit (`default-value="audit"`).
   `ChoyFormAuditSection` hides Deleted At / Deleted By when the model sets
   `softDelete: false`. Do not repeat CreatedAt / CreatedUid / UpdatedAt /
   UpdatedUid on the primary sheet when the Audit tab already shows them.
   Kitchen-sink `SandboxRecordFormView` may keep titled field families; its
   Lines notebook sits last on the sheet with `ChoyFormAuditTab` as the last
   tab.

New Forms follow this skeleton. Existing Card / multi-title Forms align when
they are touched. Nested dialog Forms (O2M Contact / Line / Bank Account)
stay a compact grid: no sheet header and no audit notebook. Kitchen-sink
demos (`SandboxRecordFormView.vue`) may keep titled sections per field
family.

`CreatedAt` on Message / Notification is a domain timestamp on the primary
sheet (and Audit still shows BaseModel CreatedAt). RecordEvent Form keeps
event identity on the sheet (Type, Record, Model, Field Name, Action,
Actor, Company); CreatedAt lives on the List and in the Audit tab.

Set **`title-prop`** on `ChoyFormView` to a root field used as chrome title
(Browse companion):

- Prefer `DisplayName` when computed; else short `Name` / `Title`.
- Avoid `Body`, denorm-only columns, or id-ish M2O keys (`UserId`, `ResId`).
- No short label → add a virtual `DisplayName` compute rather than binding Body.

Chrome `DisplayName` acceptance (product, not just “field exists”):

- Do **not** use bare UUID / JTI / access-token id as the only chrome title.
- When the model has a human `Name` / `Username` / `Title`, prefer that over a
  technical `Code` or opaque id (Code can stay on the form field).
- Rows without a natural name (ACL / grant lines) must still **discriminate**
  siblings: composite of role · axis (Kind/Mode) · scope label — never a lone
  enum (`grant` / `allow`) or bare `Id`.

Read-only browsers may fix `view-mode="display"`. Writable admin Forms keep
create/edit/delete (and restore when soft delete).

Layout exemplars: auth `RoleFormView.vue`, `UserFormView.vue`,
`SessionFormView.vue`. Kitchen-sink fields: `SandboxRecordFormView.vue`.
Read-only browsers: audit `RecordEventFormView.vue`, message `*FormView.vue`.

### Form comments (`ChoyComments`)

Only when the service model **extends** `MessageThreadModel` (non-column
`Comments` field). Bind on the **main record Form**, after the field sections:

```vue
<ChoyComments :store="store" prop="Comments" />
```

| Do | Do not |
| --- | --- |
| Field mode on collaboration subjects (Partner, sandbox record, …) | List / Kanban / Chart chrome |
| Show after a persisted `Id` exists (unsaved drafts hide the footer) | Force a composer on create-before-save unless product explicitly needs it |
| Keep the composer **in flow** after the ascending timeline (Form footer) | Sticky overlay composer that covers the record body by default |
| | Hang comments on join/rule/token Forms — discuss on the parent subject |

Chrome mode (props / emits without `store`+`prop`) is for tests and rare hosts;
prefer field mode for product Forms. Exemplars: `PartnerFormView.vue`,
`SandboxRecordFormView.vue`.

### Messages panel (`ChoyMessagePanel`)

The host top-bar panel is `ChoyMessagePanel`. Title copy is **Messages**.
Domain modules must not fork a second chat / inbox shell.

| Topic | Norm |
| --- | --- |
| Sections | `panelSection` is `chats` \| `channels` \| `comments`. Keep those keys. |
| Deep links | Query keys are `messageChannel` / `messagePeer`. Do not revive `chat` / `chatPeer`. |
| Caps | `caps.message` shows the trigger. `caps.channels` requires `message.Channel` + `message.ChannelMember`. Without channels, hide Chats / Channels and do not dial channel lifecycle RPCs. |
| Unread badge | The shell and section badges count unread **threads** (DM + channel/group sessions + comment discussions), not unread message totals. A session is unread when it has a last message, `LastSeenMessageId` is not that message, and the last author is not the signed-in user. |
| Row detail | Per-session unread **message** counts, if added later, belong on the session row — not on the shell badge. |

### XPath + Form anchors

Extend with **static**
`<Xpath expr="//*[@data-anchor='…']" position="…">` — do not copy whole pages;
do not use `:expr` / dynamic `:data-anchor` (builder sees only static HTML AST).
Partner tabs: `data-anchor="partner.detail.tab-panels"`; extenders
(`partner_bank`, `partner_commercial`) copy that literal into `expr`.
The audit tab sits after that host so extender tabs stay before audit.

---

## 5. Field

- Prefer platform field components (`ChoyReferenceField`,
  `ChoyManyToOneIdField`, …) over hand-rolled links.
- Nested relation open is a **field** capability. Forms do not
  `router.push` a related record from M2O / O2M / M2M chrome.
- One field per cell; labels / Required / help via
  `createTranslate('<module>', { scope: 'web/views/…' })` — extract/sync rather
  than empty `msgstr`. Help copy itself lives on the model
  ([model-and-imd](./model-and-imd.md) Field help). A Form or dialog may pass
  an explicit `:help` only to stay aligned with that model text.
- Presentation follows the **service model**; FE must not invent a second
  schema. Closed selection / XOR honesty is backed by backend Constraint /
  Onchange — do not “hide” invalid combos as the only guard.
- Platform contract rows: lock delete and critical keys in the Form UI; add
  model-layer guards when List bulk delete must be blocked too.

### Field help visibility

FieldsGet supplies the tip unless the host sets `hide-help` or `hide-label`
(`hide-label` also hides help). Decide per surface, not per model:

| Surface | Help |
| --- | --- |
| Form fields whose invariant is easy to mix up (home company, XOR grant, rule condition/perms, token id vs secret, readonly audit source) | Show |
| Compact identity bars, avatar, sheet titles, `DisplayName` | Hide (`hide-help` or `hide-label`) |
| Theme / density and other self-explanatory selections | Hide |
| List columns, stat buttons, audit tabs | Hide (lists do not render tips) |
| Login / Register / Setup cards; password command dialogs | Hide; use labels, placeholders, dialog copy, and inline errors |
| Custom grant trees and other hosts that do not render the raw field | Banner or caption, not the unused field `help` |
| XOR / exclusive scope fields when the Form already has a banner | Hide the repeated field icons; keep the banner |
| Tab that uses `hide-label` on a collection whose merge rule still matters | Add a short caption on the tab |

Do not add a second help string on the Form just because the model omitted
one. Add the model `help` first, then choose show vs hide on the surface.

### Nested relation open (display)

Display-mode click opens the related record when that model has a record
route. Edit-mode click does not navigate. A row without `Id` stays put.

| Surface | Default open | Opt out / override | Host takeover |
| --- | --- | --- | --- |
| `ChoyManyToOneField` / `ChoyManyToOneIdField` | ModelRouteIndex for the relation model | `valueClickable` true/false | `@value-click` |
| `ChoyOneToManyField` / `ChoyManyToManyField` tables | `detailTo` omit → relation ModelRouteIndex | `false` = off; path / factory = override | `@row-click` |

O2M / M2M `detailTo` matches List (`false` = off; omit = index; template /
factory = override). History base is `/web`, so a path override is
`/auth/sessions/:id`, not `/web/auth/sessions/:id`.

Priority on a nested **table**:

1. `formView` dialog
2. host `@row-click`
3. `detailTo === false`
4. otherwise open the relation model-route detail

Inline ACL / line editors that must stay on the Form set
`:detail-to="false"` even when the child model has its own record pages
(exemplar: auth `RoleDataRulesField.vue`). Related-record tables omit
`detail-to` and let the index resolve (Token Sessions, Role Users, User
Roles). Nested Kanban fields are outside this table contract.

---

## 6. Dialog

- Short command flows use **Dialog**, not a new route (set-password, preferences,
  sandbox demo action).
- Pattern: `ChoyDialog` + embedded `ChoyFormView` (or local fields) +
  `submit-handler`; context from **opener props**, not an empty List draft.
- Open via the platform **dialog stack** (`openDialog` / host helpers) — do not
  fake a modal with a navigable route or a one-off absolute overlay outside the
  stack.
- Submit via a **dedicated RPC / handler**; sensitive writes must not go through
  a generic Update side-channel ([model-and-imd](./model-and-imd.md) /
  [service-api](./service-api.md)).
- Own action id + `canAction` when ACL-gated; i18n under `web/dialogs/…`.
- Put `data-testid` on the dialog root for mount/behavior tests.

Exemplar: `modules/sandbox/web/dialogs/SandboxRecordDemoDialog.vue`. Auth
ChangePassword / AdminSetPassword follow the same pattern (see special shells).

---

## Optional platform hooks (settings, chatter, properties)

When the host injects platform catalogs, or the module depends on message /
document, wire them the sandbox / partner way — do not invent a parallel
settings app. Per-model menu placement: [Model UI surface](#model-ui-surface).

| Capability | Typical wiring | Notes |
| --- | --- | --- |
| App settings / Parameters | Settings → `{app}` → platform app-settings list | Required when `AppSetting` is injected. `defaultRoles: ['auth.admin']`. Key inventory: [`app-setting`](../../app-setting/SKILL.md) |
| Translations / terminology | Settings → `{app}` → terminology list | Required when `TranslationTerm` is injected. `core` is Translations only |
| Property definitions / field defaults | Settings → `{app}` entries + platform list / create / detail | Required when those models are injected. Keep under Settings |
| Message / followers / subtypes | Depend on `message`; model `extends MessageThreadModel`; Form embeds `<ChoyComments :store prop="Comments" />` | Do not fork message List/Form into the domain module; see **Form comments** above |
| Document / attachments | Depend on `document`; use platform attachment widgets / bindings | Upload/session verbs stay on document models (worker rules in [service-api](./service-api.md)). Library and Trash are top-level Documents entries. Folders and Tags hang under Documents → Configuration. Attachments, Upload Sessions, and Stored Contents stay Settings → `document` display browsers. |
| Audit browsers | Settings → `audit` technical browser; read-only Form `view-mode="display"` | Exemplar: audit `RecordEventFormView`. No top-level Audit app menu |

Initdata for platform isomorphic packs stays under the ownership rules in
[initdata](./initdata.md) (auth `platform_acl.json` + install/upgrade commit expansion).

## Copy, import, export (UI)

| Concern | Guidance |
| --- | --- |
| Copy | Use `defineModelActions` `copy` when the model supports Copy; route `actions` and List/Form `actionIds` must include it deliberately — omit when copy is unsafe (tokens, secrets, audit rows). |
| Import / export | Page-level `ChoyPage` flags / hints (sandbox List) are OK; column expectations must match **real model fields** (and i18n labels), not a parallel FE schema. |
| ACL | Copy/import/export need Method Access like any other verb; do not expose Import on a role that cannot Create. |
| Workers | Heavy `ExecuteImport` / `ExecuteExport` stay worker-only ([service-api](./service-api.md) P5); UI should `Request*` or equivalent if the product splits interactive vs worker. |

## Special shells (auth + platform)

For Login / Register / Setup, guards, AppShell, and session stores — still prefer
`Choy*` inside thin shells.

| Topic | Norm |
| --- | --- |
| Route guard | Unauthenticated → login; SetupPending guests → setup; Ready guests off setup. Guards ≠ menu `defaultRoles` ≠ action ACL — each answers a different question. Exemplar: `modules/auth/web/route/guard.ts`. |
| Login / Register | Thin pages; forms use `Choy*Field`; submit `auth.User` session verbs (Login / Register) — no parallel auth HTTP client. |
| Setup wizard | Multi-step local shell is OK; each step still embeds Choy*; complete via dedicated RPC (`CompleteInitialSetup`), not ad-hoc row patches. |
| AppShell / XPath | Extend shell with **static** anchors (same XPath rules as Form). Modules must not fork the whole shell SFC. |
| Module stores | Session / identity / `setActionAclChecker` live in the agreed auth store (`web/stores/`). Domain CRUD pages keep using `createModelStore` on the page — see optional-dirs table above. |
| Permission UX | Ordinary CRUD: ambient `canAction`. Local gates only for seed locks, `canOpenDetail`, workflow. Hide vs disable follows product; do not fake ACL with `createTo=false`. |
| Auth dialogs | SetPassword / ChangePassword / Preferences: layer-6 pattern + dedicated verbs (`SetPassword`, `ChangePassword`, …). |
| Leftover session | If init Browse or permission load is Unauthenticated, drop local tokens and send the shell to login. Revalidate the live session before message-panel reconnect Search / Subscribe. Match rejection from structured Unauthenticated status, not loose error text. A stale revalidation must not clear a newer login. Ordinary Browse failures are not session rejection. |

---

## Review checklist

| Layer | Must check |
| --- | --- |
| Principle / dirs | Prefer Choy*; naming table; optional dirs not used as a second framework |
| Model UI surface | Inventory every app model; independent List hangs on Settings **or** a top-level app menu, never both; nested / no-UI models get no collection menu |
| 0 Action | Shared `*_actions.ts`; restore paired; ids stable; ACL narrative |
| 1 Menu | path → real route; Settings roles; no store/logic in menu |
| 2 Router | page component; collection/record meta; **literal** `actions`; restore on soft-delete |
| 3 Page | ChoyPage + store + one view; shared collection `storeId`; `import type` only; name collision |
| 4 View | Three gates; SearchView placement; Kanban/Chart field mapping; Form sheet skeleton (SheetHeader, untitled primary section, tabs, audit last); `title-prop`; `ChoyComments` only with MessageThread; static XPath |
| 5 Field | Choy*Field; no second schema; contract-row locks; i18n scope ↔ path; nested relation display open (omit = model index; ACL/line `:detail-to="false"`; no Form `router.push`) |
| 6 Dialog | Dialog stack + embedded Form + dedicated submit; `data-testid`; no Update side-channel for secrets |
| Shells / extenders | Guard vs ACL vs roles; Setup/Login thin; no shell fork; leftover Unauthenticated drops tokens; extenders = XPath + supporting views, not parent pages |
| Platform hooks | Inventory each injected catalog and technical browser; judge Settings vs top-level app menu; wire catalogs under Settings; chatter/attachments via platform hosts; Messages panel keeps thread-count unread badges; Copy/import match model + ACL |

### Review output

Report by layer (must-fix vs follow-up):

- Wrong folder / file naming; CRUD state stuffed into `web/stores/`.
- Missing / drifted ResourceIds; route `actions` not literals; wiring test stale.
- Independent collection missing a menu, duplicated on Settings and a top-level
  app menu, or platform catalog hung on a top-level app root.
- Soft-delete without restore action / RMA / UI pairing.
- Form Card-by-default; missing SheetHeader on a full-page record; titled
  primary section; second groups stacked as Cards/sections instead of tabs;
  audit not last on a tabbed Form; missing `title-prop`; value-import of
  `@Model`.
- Invented List/Form framework; hand-rolled M2O links; nested O2M/M2M
  display click wired with Form `router.push` or a handwritten path when
  the relation model-route index already resolves; inline ACL/line tables
  missing `:detail-to="false"`; Kanban groups not on the model.
- Dialog outside stack or submitting secrets via generic Update.
- Guard / Setup / shell forks; extender copying whole parent pages.

---

## Contract tests

When adding routes / menus / actions, update
`web/__tests__/resourceWiring.test.ts` (sandbox and partner exemplars). Lock
ResourceId ↔ route `actions` ↔ layer-0 exports (including restore) and collection
`viewKind` / `model` meta.

## Does not own

- Install depends / `--no-web` → [module-layout](./module-layout.md)
- Service model fields / Restore platform contract → [model-and-imd](./model-and-imd.md)
- Which methods are public RPC → [service-api](./service-api.md)
- FE/BE test placement and coverage tables → [i18n-and-tests](./i18n-and-tests.md)
