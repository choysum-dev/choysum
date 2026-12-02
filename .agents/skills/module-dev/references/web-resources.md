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
