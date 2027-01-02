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
- Web scopes should track folders (`web/views/…`, `web/dialogs/…`, …) —
  see [web-resources](./web-resources.md) naming.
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

CI terminology gate (empty `msgstr` fails): run
`bash scripts/ci/i18n_status.sh`. That script is the source of truth; it
currently calls `./choysum i18n status --all --lang zh_CN`.
`./choysum i18n status` without `--all --lang` is not the CI check.

When a PR is under review, wait until every check on the current head is
terminal before treating CI as finished. `codecov/patch` currently targets
100% of modified coverable lines; `codecov.yml` is the source of truth. An
in-progress Codecov comment is incomplete until unit and Go coverage
uploads for that head finish; re-read the report after those uploads land.

## Test decision tree

| Need | Put tests in | Run with |
| --- | --- | --- |
| Service / model / RPC behavior | `modules/<m>/service/tests/**` (helpers may sit next to the unit as `*_test.ts` / `*.test.ts` under `service/models`) | `./choysum test unit <m> --be` |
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

## Service (BE) coverage expectations

Placement alone is not enough. When reviewing or adding backend behavior
([model-and-imd](./model-and-imd.md), [service-api](./service-api.md)), prefer
tests that lock:

| Axis | Prefer covering |
| --- | --- |
| Constraints / XOR / closed enums | Negative Create/Update that must fail; happy path that passes. |
| Soft delete / Restore | Restore only touches `onlyDeleted` rows; live Search excludes trash unless `withDeleted`. |
| `IsActive` Activate / Deactivate | `UpdateById` cannot flip `IsActive`; Activate / Deactivate can. Cover empty `Ids`, a missing id (batch fails closed), and Browse miss after the row was loaded. |
| CRUD bypass / secrets | Bypass scoped to the intended column; inbound hash/secret rejected outside install/`trusted*` / internal flags. |
| Authz cache (permission-graph models) | Successful write triggers invalidate (targeted or all) — spy/helper assertion, not only “no throw”. |
| Custom RPC + ACL | Positive path for the allowed role; **negative** path for a role missing RMA / blocked by RR (target id ≠ actor). |
| Domain errors | User-visible failures surface stable `*ErrCode` (not opaque bare `Error` messages alone). Negative tests assert that code or the domain message, not only a generic validation failure. |
| Onchange / reparent | After `@Onchange`, assert the sibling fields were cleared or filled. After a parent rewrite, assert the stored `ParentId`. |

Do not require a separate file per axis — extend the existing model/RPC test
closest to the behavior. Campaign / wave names stay out of filenames (repo
test-file-naming rule).

## Web (FE) coverage expectations

UI layer norms: [web-resources](./web-resources.md) (Action → menu → … → dialog).
Prefer tests that lock:

| Layer | Prefer covering |
| --- | --- |
| 0 Action + router/menu | `resourceWiring`: route `actions` literals match `*_actions.ts` (incl. restore); Settings vs top-level menu paths stable; collection `viewKind` / `model` meta (sandbox exemplar). |
| Page / view | Mount: `actionIds` reach List/Form; soft-delete restore id present when delete is; `IsActive` models keep the flag read-only on List / Form / nested O2M and wire Activate / Deactivate; no accidental value-import of `@Model` if that regression was seen. |
| Field | Widget choice / required presentation where custom; contract-row delete lock if Form special-cases it; nested O2M/M2M display open (index / `false` / host `@row-click`) when the Form changes those tables. |
| Dialog | Behavior: submit calls dedicated handler/RPC (not generic Update for secrets); opener context props. |
| Special shells | Guard redirects (setup/login); Login/Setup submit to session verbs; shell XPath anchor present when extending AppShell. |

Do not require one file per layer — extend `resourceWiring`, `*.mount.test.ts`, or
`*.behavior.test.ts` next to the unit. Same ban on campaign tokens in filenames.

When a frontend library major changes call signatures, update the matching
stub under `internal/testing/frontend/testdata/stubs/` in the same change
([`js-peer`](../../js-peer/SKILL.md)).

## E2E content (what to cover)

Module e2e is for **browser smoke through real chrome**, not a second unit
suite. Prefer:

| Cover | Skip / leave to unit |
| --- | --- |
| Login (or fixture session) → open primary List → open detail → one happy edit/create | Exhaustive Constraint matrix, every XOR fail |
| Soft-delete → trash filter → Restore when the product exposes it | Authz cache invalidate spies |
| One Settings / dialog path if the module owns it (optional) | Pixel-perfect layout; vendor/ui internals |
| ResourceIds / routes that users actually click | Worker `Execute*` paths |
| Messages panel chats / channels / comments when the module owns those surfaces | Dual-account flows in two tabs of the **same** browser profile (cookies share one session). Use isolated profiles or sequential logout/login. |

Keep fixtures minimal and deterministic under `e2e/`; declare specs in
`choysum.e2e`. Prefer stable `data-testid` / roles over brittle CSS selectors
([web-resources](./web-resources.md)). After a list delete, wait until a
remaining known row is visible before asserting the deleted row is gone.
Soft-delete trash that groups by date should match the date-group shape,
not the CI runner’s local calendar day. After Restore, reload the
unfiltered collection list before asserting the live row.
E2e fixtures insert through ORM `Create`. Do not fixture-insert `@Model({ readonly: true })`
catalog rows, and do not AutoMigrate catalog tables from e2e seed
([`schema-authority`](../../schema-authority/SKILL.md)).

## Wiring + e2e notes

- Keep `resourceWiring.test.ts` in sync when ResourceIds change
  ([web-resources](./web-resources.md)).
- Declare e2e specs/scenarios/fixtures under `choysum.e2e` in `package.json`
  ([module-layout](./module-layout.md)).

## Does not own

- Table DDL owners, catalog `readonly` fixture rules, unit `auth_token` fixtures → [`schema-authority`](../../schema-authority/SKILL.md)
- Full Constraint/CRUD/authz product rules → [model-and-imd](./model-and-imd.md)
- Which methods may be public RPC → [service-api](./service-api.md)
- Where RR/RFR/RMA JSON lands → [initdata](./initdata.md)
- Action/menu/router/page/view/field/dialog product rules → [web-resources](./web-resources.md)
