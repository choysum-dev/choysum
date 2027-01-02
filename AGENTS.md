# AGENTS.md

## Agent skills

On-demand procedures and repository policies live under [`.agents/skills/`](.agents/skills/)
([Agent Skills](https://agentskills.io/specification) open format). Notable skills:

| Skill | Use when |
| --- | --- |
| [`git-commit`](.agents/skills/git-commit/SKILL.md) | Creating commits with conventional message format |
| [`code-comment`](.agents/skills/code-comment/SKILL.md) | Reviewing or cleaning up source comments |
| [`module-dev`](.agents/skills/module-dev/SKILL.md) | Creating or extending modules (layout, IMD, web resources, Messages panel unread/caps, initdata, Service API, i18n/tests, tree parent locks, Master Data menus, `IsActive` Activate/Deactivate) |
| [`app-setting`](.agents/skills/app-setting/SKILL.md) | Reviewing or setting per-app Parameters / AppSetting keys, seeds, and client delivery |
| [`schema-authority`](.agents/skills/schema-authority/SKILL.md) | Deciding table DDL owners, catalog mappings (`autoMigrate` / `readonly`), SchemaPlan skip, `--with-demo` latch order, JWT/`auth_token` runtime, and fixture seed rules |
| [`js-peer`](.agents/skills/js-peer/SKILL.md) | Upgrading module JS `peerDependencies`, coupled TipTap majors, FE unit stubs, and exact vs caret runtime pins |

Module Service API / field / web review norms live under
[`.agents/skills/module-dev/`](.agents/skills/module-dev/) only. Do not treat
gitignored project draft trees as agent skill sources.

### Coverage-wave PRs (label `coverage`)

Codecov / Go coverage serial PRs (typically `test/cov-*`, tests-only) **must** carry
the GitHub label `coverage` **when the PR is created** (`gh pr create --label coverage`).
That label skips CodeRabbit, Sourcery, and PR-Agent (see `.coderabbit.yaml`,
`.sourcery.yaml`, `.github/workflows/pr-agent.yml`). Do not use this label on
product/fix PRs. After merge, remove the PR worktree and local/remote branch
(see post-merge worktree cleanup).

## Cloud and local agent setup

Choysum is a single product: a Go binary (`choysum`) that embeds a QuickJS
TypeScript runtime and serves the ERP platform (gRPC + gRPC-Web + Vue web UI)
from one process. TypeScript/Vue modules under `modules/` are compiled and run
inside that Go process — no Node.js binary, `npm`, or `node_modules` for
install, run, or `choysum test typecheck|unit|e2e`. Tooling versions already
installed: Go 1.27.x and Python 3 (Chromium install for E2E). Node.js is only
needed to publish `@choysum-dev/*` packages (and optional maintainer scripts
under `scripts/typecheck_vue_codegen/`).

### Build the CLI (required before install/run; artifacts are git-ignored)

The embedded assets (`pkg/jsengine/scripts/vuesfc/dist/index.js`,
`pkg/jsengine/scripts/vuevirtual/dist/index.js`) and the `choysum` binary are all
git-ignored, so they must exist before you can install modules or run the app.
Regenerate + build after a fresh checkout or after changing embedded/web code:

```bash
go generate ./pkg/jsengine/scripts/vuesfc/...      # needs network (esm.sh)
go generate ./pkg/jsengine/scripts/vuevirtual/...  # needs network (esm.sh)
go build -o choysum .
```

The `go generate` steps fetch npm packages from `https://esm.sh`; the first run
populates a cache under `.choysum/pkg/esm` and later runs can work offline.

### Install modules, then run the server

Modules live in the local `./modules` dir (auto-detected because cwd contains
`modules/`). Install them before running; install is idempotent:

```bash
./choysum install core base task meta auth document web partner
./choysum run --config config.yaml   # serves http://localhost:9527 ( / redirects to /web/ )
```

Gotchas:
- `server.environment` in config is a **scope factory name**; only `default` is
  registered. Using `development`/`production` fails with
  `scope factory not registered`. The built-in default is already `default`, so
  running with no config works too; `config.yaml` here just enables `hotReload`.
- Bootstrap seeds (roles + `admin` + `base.company_main`) apply without
 `--with-demo`. `base` demo (`company_demo`) includes the required `CurrencyId`.
- When an `install` or `upgrade` run installs `auth`, it finishes first-run
 setup at the end: the seed organization is kept and `admin` gets a new
 password, printed once on stdout. Set `CHOYSUM_ADMIN_PASSWORD` (or
 `--admin-password`) to choose it, or pass `--setup=wizard` to leave setup to
 `/web/setup`. A setup that was already pending is left alone unless you pass
 `--setup=complete` (e.g. `./choysum install auth --setup=complete`, a no-op
 install when `auth` is already installed).
- Default DB is embedded SQLite at `.choysum/choysum.sqlite`; no external DB
  needed. Postgres/MySQL and S3 document storage are optional.
- SQLite connection pool: nested `scope.Run` / lease renew need **at least 2**
  open connections (a single-conn pool deadlocks). Raising `db.maxOpenConns`
  does not make SQLite scale like Postgres/MySQL — the runtime clamps open
  connections to **2–8** (default **4** when unset) and idle to **2…open**
  (default **2**). Prefer Postgres or MySQL under concurrent write load.

### Auth / first login

The `auth` module seeds a `admin` user and a `base.company_main` company at
install time (see `modules/auth/data/bootstrap.json`). Login and registration
open once first-run setup is complete — the `install` that adds `auth`
completes it by default (see above), otherwise finish it at `/web/setup`. Then sign in as `admin` with the
printed (or `CHOYSUM_ADMIN_PASSWORD`) password, or self-register at
`/web/register`, which auto-logs in — the simplest way to exercise the stack.

### Lint / test / build

| Scope | Command |
| --- | --- |
| Go format (lint) | `go fmt ./...` |
| Go build | `go build ./...` |
| Go tests (local) | `go test ./...` or `go test ./... -count=1` |
| Go tests (CI) | sharded `go test` with `-count=1 -covermode=atomic` (see `scripts/ci/go_test_shards.py`); do not compare CI wall times to a local run without cover |
| Module typecheck | `./choysum test typecheck <module>` or `--all` (Go-native; no Node) |
| Module unit (BE+FE) | `./choysum test unit <module>` (`--be` / `--fe` to scope; `--fe` = QuickJS) |
| Module E2E | `./choysum test e2e <module>` (auth/web/partner; needs Chromium) |

Module unit tests (BE + FE), module typecheck, and module `test e2e` do
**not** need a Node binary or `node_modules` (typecheck is Go-native; FE/E2E
use QuickJS + Chromium).

E2E needs a Chrome/Chromium binary (system install, or set
`CHOYSUM_CHROMIUM_PATH`). CI provisions Chrome for Testing via
`scripts/ci/install_chromium.py` for the `testing` go-test shard only; the CLI
does not install browsers.

Shard partition check (CI also runs this):

```bash
python3 scripts/ci/go_test_shards.py check
```

### Publishing npm modules (`@choysum-dev/*`)

Requires a local Node.js 22+ / npm toolchain (CI uses `actions/setup-node`).
CI workflow: `.github/workflows/modules-publish.yml` (OIDC + Environment
`npm-publish`). `push` to `main` only validates; real publish is
`workflow_dispatch` (requires environment approval).

New module first-time registry + Trusted Publishing binding (local, idempotent):

```bash
python3 scripts/ci/modules_npm_trust.py --module <name> --apply
# preview: omit --apply
```

`--apply` opens a browser OTP for `npm trust` (classic bypass-2FA tokens cannot
bind Trusted Publishing). Prerelease `0.0.0-*` packages publish with `--tag latest`.
Operational source of truth: `.github/workflows/modules-publish.yml` and
`scripts/ci/modules_npm_trust.py`.
