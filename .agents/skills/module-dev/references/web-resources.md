# Web resources (routes, menus, actions, XPath)

Part of [`module-dev`](../SKILL.md). Authoritative for registering UI resources
and extending views. Whether to declare `entryPoints.web` / shell depends:
[module-layout](./module-layout.md). FE comment style: sibling skill
[`code-comment`](../../code-comment/SKILL.md). Wiring/e2e test placement:
[i18n-and-tests](./i18n-and-tests.md).

## Bootstrap chain

```text
package.json  choysum.entryPoints.web
  → web/index.ts
  → web/app.ts  (app.setup(setupApp))
  → setupRouter / setupAppMenu (and optional actions registration)
```

Partner exemplar: `modules/partner/web/app.ts` calls `setupRouter` +
`setupAppMenu`.

## Resource APIs

Import from `@/core/web/resource`:

| API | Typical id shape | Purpose |
| --- | --- | --- |
| `defineRoute` | `<module>.route.<name>` | Path + title + page component |
| `defineMenu` | `<module>.menu.<name>` | Sidebar / settings tree nodes |
| `defineAction` | `<module>.action.<name>` | Named UI verb (open detail, …) |
| `defineModelActions` | model key `app.Model` | Standard CRUD action id set for list/form |

Keep ResourceIds stable; list/form stores and e2e selectors often key off them.
Partner examples: `modules/partner/web/route/routes.ts`,
`menu/menus.ts`, `views/partner_actions.ts`.

## Platform CRUD gates (Choy*View)

Standard List/Form/Kanban/Chart chrome uses three independent gates. Do not
collapse them into one prop or derive slots from `store.modelName` inside the
kit.

| Gate | Answers | Typical wiring |
| --- | --- | --- |
| Slots | Whether platform New/Edit/Delete/Copy appear | `:action-ids` + `defineModelActions` / `defineAction` |
| Navigation | Where create/detail go | `createTo` / `detailTo` + ModelRouteIndex (omit = index; `false` = off) |
| ACL | Whether the current user may perform the action | Ambient `canAction` (auth `setActionAclChecker`); domain buttons call `usePermission().canAction(id)` locally |

- **Omit `:action-ids`** (or pass `{}`) = no platform CRUD slots. Custom
  `#primary-actions` may still use their own action ids.
- **Do not** use `createTo=false` to mean “no create permission”; that only
  removes the navigation target. Use missing `actionIds.create` and/or Role
  grants via ambient ACL.
- **Do not** pass `:can-action` on product views for standard CRUD; the kit
  resolves ambient ACL. Keep `usePermission().canAction` only for host-local
  gates (`canOpenDetail`, custom slots, domain workflow buttons).

### Shared `*_actions.ts`

For each model, declare actions once under `web/views/<model>_actions.ts` and
import from List/Form/Chart/Kanban:

```ts
// web/views/country_actions.ts
export const countryActions = defineModelActions('base.Country', {
  entityTitle: _lt('Country'),
});
```

```vue
<!-- CountryListView / CountryFormView -->
:action-ids="{ create: countryActions.create, delete: countryActions.delete }"
```

Put extra `defineAction` ids (open-detail, sync, …) in the same file. Exemplar:
`modules/partner/web/views/partner_actions.ts`. Prefer FormView i18n scope for
`entityTitle` when List and Form share one export.

### Shared chrome / search / refresh (List · Kanban · Chart · Form)

| Concern | Guidance |
| --- | --- |
| `showHeader` / `showActions` | Collection defaults `true`. Form: omit on page hosts; `embedded` (or inject) turns both off. Pass only when overriding. |
| List `hostPageTitle` | Only List; `false` for picker chrome (`choyListPickerChrome`) so Search stays without claiming page title IO. |
| `searchView` | Preferred for plain `ChoySearchView`. List always uses the prop. Kanban/Chart accept the same prop; `#search` still wins for custom Search (e.g. `:default-groups`). |
| `showRefresh` | Overflow Refresh gate (default `true`) on List / Kanban / Chart. Independent of `actionIds.refresh` ACL. |
| `registerActionTarget` | Tri-state: omit = page-store auto-register; `false` = embedded/picker opt-out. |

Do not pass `:show-actions="true"` or default-true `showHeader` wrappers on standard CRUD pages.

## Layering

| Layer | Put here |
| --- | --- |
| `web/pages/` | Route-level page shells |
| `web/views/` | List/Form/Kanban views and action defs |
| stores (shared web kit / local) | View state; prefer existing Choy* / kit stores |
| `web/menu/`, `web/route/` | Registration only |

Prefer product hosts (`Choy*`) and kit components over editing
`modules/web/web/components/vendor/ui/**`.

## Form layout

Standard record FormViews (Settings technical browsers, master-data CRUD,
domain detail). Exemplars: `modules/audit/web/views/RecordEventFormView.vue`
(sections, read-only), `modules/sandbox/web/views/SandboxRecordFormView.vue`
(padless sections + default grid), `modules/message/web/views/*FormView.vue`
(admin CRUD sections).

### Structure

- Prefer **`ChoySection` + `ChoyGrid`** over wrapping fields in **`ChoyCard`**.
  Cards are for interaction shells elsewhere, not default field chrome on a
  record form.
- Group fields **by concern** (one job per section): e.g. identity / related
  record / body; event / change / correlation. Do not dump every field under
  one untitled block.
- **`ChoyGrid` default 421**: one field per `ChoyCol`, omit `span` for normal
  slots. Use `:span="12"` for full-bleed text / JSON / HTML. Avoid forcing
  `:cols="12"` plus many thin grids unless the layout truly needs it.
- Keep **page vs view** split: `web/pages/` owns `ChoyPage` + store;
  `web/views/*FormView` owns sections and fields.

### Web ↔ service boundary

- In web SFCs use **`import type`** only from `service/models/**`. **Do not
  value-import** model modules (classes, `@Model` files, or constants
  co-located with them): that pulls ORM / dialect into the FE chunk and can
  crash detail navigation (e.g. `dialectName` on open).
- Shared literals needed on the FE: inline string, or a tiny side-effect-free
  helper under `web/` — not a re-export from the `@Model` file.
- Avoid page / `defineOptions({ name })` collisions with
  `modules/web/web/components/vendor/ui/**` (e.g. do not ship
  `web/pages/Message.vue` next to kit `vendor/ui/message/Message.vue`).

### Actions, navigation, ACL

- Wire CRUD via `defineModelActions` + List/Form `:action-ids`. Route
  `actions` arrays **must be string literals** (UI_DECL_009); do not spread a
  shared `const` into `defineRoute({ actions: [...] })`.
- Row → detail needs a `pageKind: 'record'` route with `meta.model`; omitted
  detail route or a throwing Form setup looks like “click does nothing”.
- Do not pass `:can-action` for ordinary CRUD; reserve it for local gates
  (seed-row delete lock, workflow buttons, `canOpenDetail`).

### Fields and presentation

- Prefer relation field components (`ChoyReferenceField`,
  `ChoyManyToOneIdField`) over hand-rolled links.
- Set **`title-prop`** on `ChoyFormView` to a root model field used as the page
  chrome title (ActionBar / breadcrumb tip). The kit registers it as a Browse
  companion so the label loads even when no widget binds that prop.
  - Prefer **`DisplayName`** when the model overrides it with `@Compute` (or
    inherits a useful SqlCompute from `Name` / `Username`).
  - Also fine: short stored labels (`Name`, `Title`) when they already are the
    record identity.
  - Avoid binding long text (`Body`), denorm-only columns, or id-ish M2O keys
    (`UserId`, `ResId`) — id-only values fall back to the route/menu title.
  - When no short label exists, add a virtual `DisplayName` compute (truncate /
    compose) rather than pointing `title-prop` at raw Body/Model.
  - Exemplars: audit `RecordEventFormView` (`DisplayName` from target), sandbox
    `Sandbox*FormView` (`Name` / `Title`), message Forms (`DisplayName`: subtype
    inherits Name; Message/Notification/Follower override compute).
- Read-only browsers may fix `view-mode="display"` (audit RecordEvent). Writable
  admin Forms keep create/edit/delete actions.
- Platform contract rows (e.g. a seeded subtype): lock delete and critical
  keys in the Form UI; add model-layer guards only when List bulk delete must
  be blocked too.
- Section titles, `Required`, and field help use
  `createTranslate('<module>', { scope: 'web/views/…' })`; run i18n
  extract/sync rather than leaving empty `msgstr`.

### Settings catalogs

- Hang technical menus under `parentMenu: 'web.menu.settings'` with
  `defaultRoles: ['sys.admin']`. Optional Parameters / Translations reuse
  `appSettingListComponent` / `terminologyListComponent` like audit/base.
- Writable Settings CRUD scaffolds follow Currency-style pages/views/actions;
  browse-only lists follow RecordEvent.

## XPath + Form anchors

Extend an existing Form/View with a **static**
`<Xpath expr="//*[@data-anchor='…']" position="…">` — **do not** copy an entire
page into the extender module, and **do not** use `:expr` / dynamic
`:data-anchor` for IMD merge targets. The web builder applies XPath on the SFC
HTML AST (same pattern as `auth` → `ChoyAppShell`); bound attributes are
invisible to that pass and the injection is skipped.

Partner detail tab panels are owned by `partner` FormView
(`data-anchor="partner.detail.tab-panels"` on `ChoyTabs`). Extenders copy that
literal into a static `expr` (do not re-export partner anchors from the web kit):

- `modules/partner_bank/web/views/PartnerFormView.vue`
- `modules/partner_commercial/web/views/PartnerFormView.vue`

Inject tabs or fields `inside` / `after` the anchor; keep `data-region` attrs for
tests.

## Contract tests

When adding routes/menus/actions, align with the module’s
`web/__tests__/resourceWiring.test.ts` (partner has one). Those tests lock
ResourceId ↔ wiring expectations; update them with the registration change.

## Does not own

- Install depends / `--no-web` → [module-layout](./module-layout.md)
- Service model fields → [model-and-imd](./model-and-imd.md)
- E2E fixture JSON shape details → [i18n-and-tests](./i18n-and-tests.md)
