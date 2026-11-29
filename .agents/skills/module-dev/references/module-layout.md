# Module layout (`choysum.*` + trees)

Part of [`module-dev`](../SKILL.md). Authoritative for `package.json` →
`choysum.*` keys and directory skeletons. Seed **row ownership** lives in
[initdata](./initdata.md); model authoring in [model-and-imd](./model-and-imd.md);
web registration in [web-resources](./web-resources.md).

## `choysum` keys

Declared under `package.json` → `"choysum": { … }`:

| Key | Role |
| --- | --- |
| `moduleName` | Install id (snake_case). Must match the directory under `modules/`. |
| `application` | Logical app namespace for models (`@Model` merge key). Extension modules often reuse the parent app (e.g. `partner_bank` → `"partner"`). |
| `depends` | Other **moduleName**s that must install first. Never list `web` here for domain modules. |
| `entryPoints.service` | Path to service bootstrap (almost always `./service/index.ts`). |
| `entryPoints.web` | Optional UI entry (`./web/index.ts`). Presence triggers shell auto-include. |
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
| `task` | `task` | `core` | no (service-only) |

## Directory trees

### Service-only (e.g. `task`)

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

### Service + web (e.g. `partner`)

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
    ├── route/
    ├── menu/
    ├── views/
    ├── pages/
    └── __tests__/
```

Extension modules that share `application` with a parent (e.g. `partner_bank`)
keep the same shape but usually omit top-level menus/routes and only register
XPath view patches + extra models.
