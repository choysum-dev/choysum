# Business module Service API guidelines

Part of [`module-dev`](../SKILL.md). House rules for `modules/*/service/**`
(business modules; not core platform internals). **This file is authoritative**
for agents and clean checkouts — do not depend on draft notes outside
`.agents/skills/`.

**Before changing public static methods or request/response envelopes, read this
reference** (P1–P8, dial vs IMD, workers, review checklist).

Related: [initdata](./initdata.md) for authz seed placement; do not confuse
init-data ownership with Service RPC shape. Model field/IMD authoring:
[model-and-imd](./model-and-imd.md). Platform BaseModel CRUD axes live in
`modules/core/service/**` — domain modules consume them; do not restate core
internals here.

## Motto

1. **CRUD uses the model** — `Insertable` / `FieldSelection`; no Entity DTO/Mapper.
2. **Actions use a thin envelope** — one `XxxReq|Params` → `XxxResp|Result`.
3. **Identity from session** — never trust `principal` / client actor ids on the wire.
4. **Internals stay off RPC** — workers/helpers must not be `public static` PascalCase async.
5. **Outbound via wrapper, inbound via assert** — platform representation-normalize only.

## Hard predicates (P1–P8)

Use these when writing or reviewing `modules/*/service/models/**/*.ts`. A public
method that fails any applicable predicate is out of policy.

| ID | Rule | Fail when |
| --- | --- | --- |
| **P1** | Public RPC = `public` + `static` + PascalCase + `async` | Client depends on a non-discoverable shape |
| **P2** | Custom public methods take ≤1 business object arg (`fields?: FieldSelection` OK) | ≥2 business positional parameters |
| **P3** | No public `unknown` / `Record<string, unknown>` as primary in/out type | Weak bag as the contract |
| **P4** | Request envelopes must not carry forgeable identity (`principal`, client-trusted `UserId` / `schedulerUserId` / `triggeredByUserId`) | Identity taken from the wire |
| **P5** | Worker verbs (`Execute*` / `FanOut*` / `RunGarbageCollection` / `CleanExpired*`) must not be open to interactive roles | Ordinary session can call them |
| **P6** | Auth clients use `auth.User` session verbs only | `auth.Token.*` as a public session API |
| **P7** | New envelope fields PascalCase; compute = Params/Result, command = Req/Resp | New Input/mixed naming without meaning |
| **P8** | Same logical model keeps the same `choysum.application` | Cross-app value-import of another app’s model |

**Quick rg checks (post hard-cut):**

```bash
rg -n 'static async (FanOutForMessage|RunGarbageCollection|ExecuteImport|ExecuteExport|ExecuteInstall|CleanExpiredTokens|CleanExpiredSessions|CleanExpiredIdempotency|CreateTokenPair)\b' modules/*/service/models
rg -n 'principal:' modules/document/service/contracts.ts modules/document/service/models/_upload.ts
rg -n 'static async (Login|Register|EnqueueJob|CreateSchedule|RequestInstall)\(' modules/*/service/models
```

## Hard rules

1. **Model is the API** — public contract is `{application}.{Model}` methods.
2. **RPC discovery** — only `public` + `static` + PascalCase + `async` becomes gRPC.
3. **Actions** — ≤1 business object argument (optional `fields?: FieldSelection` OK); no public `unknown` / `Record<string, unknown>` as primary contract.
4. **Identity** — resolve uid/company from session; sudo/worker overrides only with ACL.
5. **Async ops** — `Request*` for interactive users; `Execute*` / `FanOut*` / `RunGarbageCollection` for workers only (or non-discoverable shape).
6. **Codec honesty** — authors `assert*` / `parseDecimalInput` / `toDate` at the boundary; do not assume inbound `Date`/`Decimal`/`BaseModel`.
7. **Same-app model merge** — re-`@Model('Name')` with the same `choysum.application`; cross-app use `dial` / `createServiceByModel`, never value-import.
8. **Core import surface (CI)** — non-`core` modules must not deep-import engine paths under `@/core/service/orm/repository/{types,query,read,write,authz,projection,validation}` or `@/core/service/orm/relation`. Prefer `@/core/service`, `@/core/service/api/*`, `@/core/service/rpc`, `@/core/service/utils/*`, or the exact `@/core/service/orm/repository` Factory barrel. Authz bypass helpers: `@/core/service/api/authz_bypass` (`withFieldRuleBypass`, `withRecordRuleBypass`, `withRecordRuleAndFieldRuleBypass`). Gate: `python3 scripts/ci/forbid_core_engine_imports.py`.

## Same-app IMD vs cross-app dial (P8)

| Need | Do |
| --- | --- |
| Add fields / OneToMany onto an existing model in **another module** but the **same logical app** | Same `choysum.application`; subclass + re-`@Model('ShortName')`; value-import the base class is OK ([model-and-imd](./model-and-imd.md) IMD extend). Example: `partner_bank` → `application: "partner"`. |
| Call a model that lives in a **different** `choysum.application` | `dial` / `createServiceByModel` (or the module’s established cross-app helper). **Never** value-import that model class into your app’s bundle. |
| Share only a string / enum literal across apps | Tiny side-effect-free constant under the caller, or dial a read — do not import the `@Model` file for constants. |

```ts
// Same app (IMD) — OK
import PartnerBase from '@/partner/service/models/partner';
@Model('Partner', { companyField: 'CompanyId' })
export default class Partner extends PartnerBase { /* … */ }

// Cross app — OK pattern (service-side; type param required for ModelService methods)
import type Thing from '@/other/service/models/thing';
const Other = createServiceByModel<typeof Thing>('other.Thing');
await Other.Browse(id, ['Id', 'Name']);

// Cross app — fail
import Thing from '@/other/service/models/thing'; // value-import across applications
```

## Worker / background verbs (P5)

| Check | Guidance |
| --- | --- |
| Naming | Interactive entry = `Request*` (or a domain command on the session model). Worker body = `Execute*` / `FanOut*` / `CleanExpired*` / similar — **not** gifted on end-user RoleMethodAccess packs ([initdata](./initdata.md)). |
| Discoverability | Keep worker methods `private` or `protected` `static` PascalCase async. Omitting `public` is not enough: the parser records a missing modifier as `public`. Do not use `#` names; the JS pool looks up `Class.Method`. TaskWorker still invokes allowlisted FullMethods in-process. If a worker verb must stay `public`, ACL + docs must treat it as worker-only. |
| Placement | Own the verb on the model that owns the duty (job row, document, token cleaner) — do not hang `Execute*` on `auth.User` for convenience. |
| UI | No menu / `defineAction` / List button that calls worker verbs directly. |
| Tests | Unit the worker path with an internal/sudo style harness; add a **negative** ACL test if the method remains discoverable. |
| Lookup | Worker `Execute*` loads the ledger by the queued `JobId` from worker context. When that FK is the contract, keep transfer keys off the job payload. |
| Done when | Enqueue returning ids is not completion. Wait until the Job ends and the ledger progress / report are written. |
| System jobs | Job-token identity stays login-equivalent and grant-based. Do **not** put every active company onto `auth.user_choybot` grants. TaskWorker applies `ApplySystemExecutionPolicy` and stamps all active companies onto the **execution** `ctx` only. |

### System-scheduled jobs

`auth.user_choybot` is a non-login system principal with no role grants, so
its job token has empty `activeCompanyId` / `enabledCompanyIds`. That is
intentional.

- Keep `LookupUserIdentitySnapshot` grant-based. Leave the system user's
  identity snapshot company-empty.
- After confirming the scheduler is the system user, TaskWorker runs
  `ApplySystemExecutionPolicy` (`sudo`, `companyMode=skip`,
  `fieldRuleMode=skip`) and stamps every active company onto the execution
  ctx. Identity metadata is not rewritten.
- Company-isolated workers such as `document.Attachment/RunGarbageCollection`
  keep company filters (`withDocumentGcWorkflow`). `companyMode=skip`
  unfilters reads, but write-scope still needs `ctx.enabledCompanyIds`.
- If company listing fails because the session/DB is missing, fail the job
  retryably. A missing `base_company` table may still yield an empty list.

## Platform Go callers of Service RPC

When a Go hub (`internal/*/hub`) invokes a TS Service method, the JS runtime
reads the same session and envelope shape as an interactive call:

- Envelope args use PascalCase JSON tags that match the TS `XxxReq` fields.
  QuickJS marshal follows those tags; camelCase tags arrive empty on the TS
  side.
- `JsRequest.Context` must be `importcaller.AuthRPCContext` so identity is
  `context.identity.userId` and company scope is on `context.ctx`. TS
  `getUserId()` reads `identity.userId`; a top-level `{userId}` is invisible.
- Result structs may keep camelCase JSON tags. Go `encoding/json` unmarshal is
  case-insensitive, so a PascalCase TS result still binds.

Hub unit tests should capture the enqueue `JsRequest` and assert PascalCase
args plus `identity.userId`.

## Boundary helpers (representation vs domain)

Platform **does** normalize representation (outbound Model→plain, Date→ISO,
Decimal/BigInt envelopes; inbound Timestamp→ISO string, Value/Struct,
`$bigdecimal`/`$bigint`). Platform **does not** hydrate ISO→`Date`,
string/number amounts→`Decimal`, or plain objects→`BaseModel`.

Prefer shared helpers over module-local copies:

| Need | Prefer |
| --- | --- |
| Optional trimmed text | `normalizeOptionalString` / `normalizeLooseOptionalText` (`@/core/service/utils/normalization`) |
| Required text (pure) | `assertRequiredText` (same module); domain bridges wrap into domain errors |
| Decimal / money | `parseDecimalInput` / `toPositiveDecimal` |
| Datetime coerce | `toDate` (`datetime` or re-exported from `normalization`) |
| Domain field messages | `createDomainNormalizationBridge(domain, _t)` |

`Normalized*` types are assert post-conditions only — keep them file-local; do
**not** re-export from `modules/*/service/index.ts` or package entrypoints.

Do **not** add inbound auto-hydration of `Date` / `Decimal` / `BaseModel` on
public Req types.

## Naming

- Compute-like: `Params` / `Result`. Command-like: `Req` / `Resp`.
- Envelope fields: PascalCase (align with model fields).
- `Normalized*` stays internal — do not export to clients.

## Do not

- Copy `modules/document/service/contracts.ts` patterns into other domain modules (partner/sale/…).
- Dual auth façades: clients use `auth.User` only; not `auth.Token.*` as a public session API.
- ≥3 business positional parameters on a public method.
- Entity DTO packages or CreateXxxDto + Mapper layers.
- Import `@/core/service/orm/repository/authz` (or other forbidden deep engine paths) from `modules/auth|document|…` — re-export or call through `api/*` instead.

## Review order (RPC after fields)

Review **after** the model field graph is coherent
([model-and-imd](./model-and-imd.md) — relations, then naming). Do not use new
RPC verbs to paper over a muddy schema.

Per model:

1. List discoverable verbs (`public` + `static` + PascalCase + `async`).
2. Classify each: BaseModel CRUD override · session/command action · query/compute ·
   should be camelCase-internal · should move to another model.
3. Check P1–P8 (and the checklist below) on every custom verb.
4. Write the review output (next section).

## RPC review checklist

### Existence and ownership

| Check | Ask |
| --- | --- |
| Model is the API | Does the verb hang on the `{application}.{Model}` that owns the duty? |
| CRUD vs action | Can ordinary writes stay on BaseModel CRUD? Is a custom verb justified? After create, `IsActive` flips only through `Activate` / `Deactivate` (`{ Ids }` → records in request order), not `Update` / `UpdateById` ([model-and-imd](./model-and-imd.md)). |
| Session façade (P6) | Do interactive clients use only the agreed session model (auth: `auth.User`)? |
| Worker isolation (P5) | Are `Execute*` / `FanOut*` / `CleanExpired*` / similar `private`/`protected` and closed to interactive roles? |

### Shape (args and returns)

| Check | Pass | Fail signal |
| --- | --- | --- |
| P1 discoverability | Intended client verbs are PascalCase `public static async` | Client depends on camelCase / private helpers |
| P2 ≤1 business arg | One `XxxReq` / `XxxParams` (+ optional `fields?`) | Two+ positional business parameters |
| P3 strong types | Named envelopes / model types as the contract | Primary in/out is `unknown` / `Record<string, unknown>` |
| P7 naming | Commands `Req`/`Resp`; compute `Params`/`Result`; fields PascalCase | Bare `boolean` / shared runtime type / anonymous object as the public result |
| No DTO layer | `Insertable` / `FieldSelection` | Parallel Entity DTO + Mapper packages |

### Identity and ACL

| Check | Ask |
| --- | --- |
| P4 actor identity | Is “who is calling” taken from session, not `principal` / client actor ids? |
| Target vs actor | Resource ids on the wire (e.g. admin `UserId` target) need RMA + record rules — and preferably negative tests — never as a substitute for session identity |
| Company context | Does `companyId` default to session `activeCompanyId`? An explicit id must stay in the session enabled set when that set is present. Can arbitrary client company ids probe ACL? |
| ACL narrative | Which Method Access / Record Rule gates the verb? Does the UI action id match? Soft-delete models: is Restore seeded with Delete ([initdata](./initdata.md))? |

### Boundary and leakage

| Check | Ask |
| --- | --- |
| Inbound assert | Are passwords / enums / money / dates asserted at the boundary? |
| Internal third args | Are install-only / trusted-hash knobs off the public RPC signature? |
| Cross-app (P8) | Same logical model ⇒ same `choysum.application` (IMD); different app ⇒ dial / `createServiceByModel`, not value-import |
| Workers (P5) | `Execute*` / cleaners off interactive roles and menus; negative ACL if still discoverable |
| System jobs | Grant-based job-token identity; stamp active companies onto execution ctx; do not grant `choybot` every company |
| Go hub → TS Service | PascalCase enqueue args; `AuthRPCContext` (`identity.userId`); Worker lookup by queued `JobId` |

## Review output

When reviewing a model or change, report:

- **Verb inventory** — discoverable PascalCase methods (and note intentional camelCase internals).
- **P1–P8 violations** — method / type names, severity (must-fix vs follow-up).
- **Classification** — envelope action, CRUD-only, worker-private, or move-to-other-model.
- **Identity story** — session vs wire; target-id ACL evidence.
- **Migration themes** — when a no-compat API hardcut is in scope, classify the
  change under one of these themes (labels are for review notes only — not
  source comments):
  - Workers / cleaners off interactive RPC; identity from session; `auth.Token`
    not a client session façade
  - `auth.User` session verbs → single Req envelopes (+ Register result shape)
  - task / meta / document / message envelopes; Schedule single write path;
    Params/Result vs Req/Resp naming
  - Boundary helpers only (`Normalized*` not exported from module entrypoints)
  - Domain additions that still must obey P1–P8 (UoM.Convert, Partner
    FindOrCreate/Lookup, LanguageId, …)

## Scope guardrails

- Primary surface: `modules/*/service/models/**/*.ts` and exported service entrypoints.
- Also check Go hubs that call those Service methods (`internal/*/hub`) for
  PascalCase args and `AuthRPCContext`.
- Skip generated protobuf/clients unless the user asks to update call sites after
  an API hardcut.
- `modules/core/service/**` platform changes follow BaseModel / protobuf
  conventions in-tree — not this reference’s domain author checklist alone.
