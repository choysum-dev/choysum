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

Extend an existing Form/View with `<Xpath :expr="…" position="…">` — **do not**
copy an entire page into the extender module.

Partner detail tab panels use a shared anchor such as
`PARTNER_DETAIL_TAB_PANELS_XPATH` (exported from the web kit). Extenders:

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
