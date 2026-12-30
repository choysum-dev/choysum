# Module layout (`choysum.*` + trees)

Part of [`module-dev`](../SKILL.md). Authoritative for `package.json` →
`choysum.*` keys and directory skeletons. Seed **row ownership** lives in
[initdata](./initdata.md); model authoring in [model-and-imd](./model-and-imd.md);
web registration in [web-resources](./web-resources.md).

## JS dependencies

Third-party JS packages belong in top-level `peerDependencies`. The host
runtime supplies those packages; modules do not ship `node_modules`. Do not
put JS packages in `dependencies` or `devDependencies`.

`modules/web` pins the Vue runtime as an exact `peerDependencies.vue`
(`major.minor.patch`). Other modules that declare `vue` use `^` plus that
same pin. Other shared packages use the same range string in every module
that declares them; this shared-range rule excludes `vue`.

Peer upgrades, runtime pin vs caret float, coupled TipTap majors, and FE
stub alignment: [`js-peer`](../../js-peer/SKILL.md).

## `choysum` keys

Declared under `package.json` → `"choysum": { … }`:

| Key | Role |
| --- | --- |
| `moduleName` | Install id (snake_case). Must match the directory under `modules/`. |
| `application` | Logical app namespace for models (`@Model` merge key). Extension modules often reuse the parent app (e.g. `partner_bank` → `"partner"`). |
| `depends` | Other **moduleName**s that must install first. Never list `web` here for domain modules. |
| `entryPoints.service` | Path to service bootstrap (almost always `./service/index.ts`). |
| `entryPoints.web` | Optional UI entry (`./web/index.ts`). Presence triggers shell auto-include. |
| `unitTest.serviceEntry` | Optional unit-harness service entry (e.g. `./service/tests/unit_test_service_entry.ts`) that may register test-only probe models under `service/tests/`. Product install keeps `entryPoints.service`. |
| `data` | Ordered list of install JSON files (e.g. `data/bootstrap.json`). |
| `demo` | Optional demo JSON loaded with `--with-demo`. |
| `e2e` | Specs / scenarios / fixtures for `./choysum test e2e <module>`. |
| `category` | Human grouping string (menus / module list). |
| `cli` | Semver range of supported CLI (usually `">=0.0.0-0 <0.0.0"` for in-tree modules). |

Human overview of seed ownership and web-shell planner behavior:
[`modules/README.md`](../../../../modules/README.md).

## Do not put `web` in domain `depends`

The install/upgrade planner pulls the web SPA shell when any module in the plan
declares `entryPoints.web` (opt out with `--no-web`). Profiles and EnsureOrder
details: [`modules/README.md`](../../../../modules/README.md) → **Web SPA shell**.

## Short family table

Examples mirror `choysum.depends` as declared in each module’s `package.json`
(including edges that are also transitive via a parent).

| Module | `application` | Typical `depends` | Web? |
| --- | --- | --- | --- |
| `partner` | `partner` | `core`, `base`, `auth`, `document`, `message` | yes (`entryPoints.web`) |
| `partner_bank` | `partner` (same app; IMD extend) | `partner`, `base`, `auth` | yes |
| `task` | `task` | `core` | yes (`entryPoints.web`; Settings ledgers) |
| `document` | `document` | `core`, `base`, `task`, `auth`, `audit` | yes (`entryPoints.web`; library + Settings storage browsers) |

## Directory trees

### Service-only (e.g. `core`)

```text
modules/<name>/
├── package.json          # entryPoints.service only
├── index.ts
└── service/
    ├── index.ts
    ├── i18n.ts           # optional; createTranslate for the module
    ├── models/
    │   ├── index.ts      # re-export models
    │   └── *.ts
    └── tests/            # BE unit tests
```

### Service + web (e.g. `partner` / `sandbox` / `document`)

```text
modules/<name>/
├── package.json          # entryPoints.service + entryPoints.web; optional data/demo/e2e
├── index.ts
├── data/                 # when choysum.data is set
├── demo/                 # when choysum.demo is set
├── e2e/                  # when choysum.e2e is set
├── service/
│   ├── index.ts
│   ├── i18n.ts
│   ├── models/
│   └── tests/
└── web/
    ├── index.ts          # re-exports app
    ├── app.ts            # app.setup(setupApp)
    ├── route/            # routes.ts (+ index); auth may add guard.ts
    ├── menu/             # menus.ts; optional titles.ts
    ├── pages/            # ChoyPage shells + createModelStore
    ├── views/            # *ListView / *FormView / … + <model>_actions.ts
    ├── dialogs/          # optional; short command flows (ChoyDialog)
    ├── stores/           # optional; session/shell only — not default CRUD
    ├── composables/      # optional; shared logic across views
    ├── components/       # optional; thin presentational fragments only
    └── __tests__/        # resourceWiring and other cross-file FE contracts
```

File naming and layer duties (Action → menu → … → dialog), plus when
`stores` / `composables` / `components` are allowed:
[web-resources](./web-resources.md).

### Extension modules (same `application`, e.g. `partner_bank`)

Keep the same overall shape, but **usually omit** top-level app menus and
standalone CRUD routes ([web-resources Model UI surface](./web-resources.md)).
Typical web surface:

- `web/views/` — XPath patches on the parent Form/View (static `data-anchor` /
  `expr`) plus **supporting views** imported by those patches (e.g.
  `PartnerBankAccountFormView` wired from `partner_bank`’s `PartnerFormView.vue`)
- optional `*_actions.ts` when the extender adds UI verbs
- **do not** copy the parent’s whole List/Form **pages** into the extender

Service side still adds models / IMD under the shared `application`.
