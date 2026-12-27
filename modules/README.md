# Modules

TypeScript modules for the Choysum ERP platform (service + web entry points).

## Data seed ownership

Preset rows live in each module’s `data/` (install) and optional `demo/` (`--with-demo`).

1. **Master / business rows** → module that owns the model (e.g. `base.Company` → `base/data`).
2. **Domain-targeted authz** → the **domain** module that owns the model. Seed `auth.Role*` with `application: "auth"`; xml_id stays under the applying module (example: `web` bootstrap → `web.UserFilter` record rules).
3. **Platform roles, global break-glass, and platform ACL grants** → `auth` (`auth.user`, `auth.admin`, global grants, auth User/Token/Session packs). Core catalogs `FieldDefault` / `AppSetting` / `PropertyDefinition` / `TranslationTerm`; auth keeps `auth.user` grant policy in `data/platform_acl.json` (not `choysum.data`), expanded onto each host during install/upgrade commit after initdata. `auth.admin` uses the global bootstrap grants. Terminology UI defaults to **auth.admin** (no TranslationTerm gift pack); platform terms use `core.TranslationTerm`.
4. Domain modules may seed into auth models only if they install **after** auth (`depends: ["auth", …]` and auth does not depend on them). `base` / `meta` install before auth — their app-level gift packs remain in auth.
5. **Do not** add new **domain-model** RR/RFR/RMA into `auth/data`; follow the web UserFilter pattern. Platform isomorphic grants stay in auth grant policy.

### Web SPA shell

Do **not** list `web` in domain `depends`. The web shell depends on `core` / `auth` / `meta`; binary/image attachments need optional `document` (CLI `--web-shell-profile=standard|full`, default `standard`). The planner pulls the shell when any module in the install/upgrade plan declares `entryPoints.web`:

- **Install:** merges `web` (and its depends) into `ModuleOrder` if web is not already installed; then Ensures profile extras (`audit`+`message` for `minimal`, `document` for `standard`, and for `full` also `document`/`message`/`audit`). When `document` is in the plan, the planner also Ensures `message` so Documents comments work.
- **Upgrade:** if web is missing, installs it via `EnsureOrder` (does not upgrade an already-installed web); always rebuilds `dist/web` when needed.
- **`--no-web`:** skip that auto-include (headless / API-only installs).
- **Auth → audit:** whenever `auth` is in the install/upgrade plan, the planner also Ensures `audit` (field tracking companion), including under `--no-web` / standard profile.
- **Document → message:** whenever `document` is in the install/upgrade plan, the planner also Ensures `message` (Documents comments), including under `--no-web` / standard profile.
- **`--web-shell-profile=minimal`:** shell + audit + message (ProvisionMinimal; message pulls document; enables post-setup field tracking and ChoyComments).

Loader notes: `module` must be the applying module; `application` may be cross-app; `model` is a short name; use `ref` / `modelRef` / `refBy` for links.

## See also

- Module development skill (checklist + topic index): [`.agents/skills/module-dev/SKILL.md`](../.agents/skills/module-dev/SKILL.md)
- Full init-data ownership rules: [`.agents/skills/module-dev/references/initdata.md`](../.agents/skills/module-dev/references/initdata.md)
