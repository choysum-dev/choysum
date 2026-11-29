# i18n and tests

Part of [`module-dev`](../SKILL.md). Authoritative for dual-track translation and
where tests live. Service API contracts: [service-api](./service-api.md). Route
ResourceIds: [web-resources](./web-resources.md). CLI overview:
[`AGENTS.md`](../../../../AGENTS.md).

## Dual-track i18n

| Layer | API | Typical import |
| --- | --- | --- |
| Service (models, errors) | `_lt` / `_t` from module `service/i18n` or `createTranslate('<module>')` | `modules/<m>/service/i18n.ts` |
| Web (routes, menus, views) | `createTranslate('<module>', { scope: 'web/…' })` → `_lt` / `_t` | `@/web/web/i18n` |

- Scope / `msgctxt` must match `.po` entries (`path@location` style for web).
- Field labels on models use stable scopes like
  `partner.model.Partner.fields`.
- Catalog files live under `modules/*/i18n` when present.

Extract / sync (module name or `--all` required; `sync` also needs `--lang`):

```bash
./choysum i18n extract partner
./choysum i18n sync partner --lang zh_CN
# or: ./choysum i18n extract --all
#     ./choysum i18n sync --all --lang zh_CN
```

Prefer updating msgids via extract rather than hand-editing catalogs when the
tooling covers the path.

## Test decision tree

| Need | Put tests in | Run with |
| --- | --- | --- |
| Service / model / RPC behavior | `modules/<m>/service/tests/**` | `./choysum test unit <m> --be` |
| Web resource wiring, pure FE logic | `modules/<m>/web/__tests__/**` | `./choysum test unit <m> --fe` |
| Vue SFC mount / interaction | `*.mount.test.ts` next to the SFC or under `__tests__` | `./choysum test unit <m> --fe` |
| Browser flows | `modules/<m>/e2e/**` + `choysum.e2e` in package.json | `./choysum test e2e <m>` |

Also:

```bash
./choysum test typecheck <module>   # or --all
./choysum test unit <module>        # BE + FE
```

Typecheck / unit / e2e do **not** need Node/`npm` for in-tree modules (see
AGENTS.md). E2E needs Chromium (`CHOYSUM_CHROMIUM_PATH` or system install).

## Wiring + e2e notes

- Keep `resourceWiring.test.ts` in sync when ResourceIds change
  ([web-resources](./web-resources.md)).
- Declare e2e specs/scenarios/fixtures under `choysum.e2e` in `package.json`
  ([module-layout](./module-layout.md)).

## Does not own

- Business assertion content for a domain feature
- Which methods may be public RPC → [service-api](./service-api.md)
- Route/menu id naming conventions → [web-resources](./web-resources.md)
