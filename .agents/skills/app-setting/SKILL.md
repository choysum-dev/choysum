---
name: app-setting
description: >-
  Review and set Choysum per-application AppSetting keys (Parameters page,
  `/web/web/app-settings/<app>`). Use when deciding which values belong in
  AppSetting versus host config, wire protocol, user fields, or master data;
  seeding bootstrap defaults; wiring Get/Set call sites; exposing public policy
  to anonymous or signed-in clients; or reviewing auth keys such as
  allow_self_registration, password.min_length, username.min_length,
  persist_browser_timezone, and setup.completed_at.
---

# AppSetting review and settings

Authoritative rules for **what may live in `*.AppSetting`**, how admins edit it,
and how runtime code must consume it. Menu / route wiring for the Parameters
list stays in [`module-dev` web-resources](../module-dev/references/web-resources.md).
Bootstrap ownership stays in [`module-dev` initdata](../module-dev/references/initdata.md).

Do not treat gitignored draft trees as the source of these rules.

## What AppSetting is

- Per-application Key/Value store: `@Model('AppSetting', { softDelete: false })`.
  The `{app}_app_setting` table is SchemaPlan-owned. Runtime Get/Set must not
  `CreateTable` when it is missing; see [`schema-authority`](../schema-authority/SKILL.md).
- Admin UI: Settings → Parameters → `/web/web/app-settings/<app>` (raw Key/Value).
  Do **not** invent a parallel settings app. A curated Settings page is optional
  product work, not a prerequisite for a key to exist.
- Runtime read/write: `pool<AppSettingModelCtor>('<app>', 'AppSetting').Get/Set`.
  Business readers that must ignore record/field rules use
  `withRecordRuleAndFieldRuleBypass`.
- `Get(key, default)` returns `default` when the row is missing. `Set(key, null)`
  hard-deletes. Get is memoized **per request**, not per process.
- Keys are table-local names (`password.min_length`), not `auth.password.min_length`.

## Review pipeline

Use this order. Stop and fix earlier layers before UI polish.

```text
1 Classify the candidate (store vs not)
2 Name, type, default, writer, readers
3 Seed vs Get fallback
4 Backend enforcement
5 Client delivery (only if a client must see the value)
6 Parameters visibility / curated page
7 Tests
```

### 1. Classify: does it belong in AppSetting?

Put a value in AppSetting only when **all** of these hold:

- An administrator may change it at runtime without restarting the process.
- Changing it must not invalidate stored secrets, tokens, or the wire protocol.
- It is application policy, not a user preference and not master data.
- Call sites will actually `Get` it. A row that nothing reads is decoration.

**Do not store:**

| Kind | Examples | Where it belongs |
| --- | --- | --- |
| Wire / crypto protocol | `$CH$` client hash, bcrypt cost | Code + host; not an admin toggle |
| Process / host secrets | JWT expiry and keys, `internalKey`, cookie names | `config.yaml` / env |
| User preference | Theme, Density, user Timezone | User fields / FieldDefault |
| Org master data | Company language, currency, timezone | `base.Company` / Language |
| Unrelated probe payload | Mixing setup-complete into a policy RPC | Keep probes separate |

A system marker may still be a row (visible on Parameters) when operators need
to see it. Mark it as **not an admin toggle**.

### 2. Key contract

For every accepted key, pin:

| Field | Rule |
| --- | --- |
| Key | Stable local name; document allowed values |
| Default | Used by `Get(key, default)` when the row is missing or illegal |
| Writer | Admin Set, or a single product verb (never both casually) |
| Readers | Backend paths that enforce; client surfaces that only display/gate UX |
| Parse | Booleans: only `'1'` is on. Positive ints: `/^[0-9]+$/` and `>= 1`, else default |

Illegal stored values fall back to the product default. Do not crash guest shells
on a bad admin edit.

### 3. Seed vs Get fallback

- **Admin-tunable keys:** seed in that module’s `data/bootstrap.json` on
  install/upgrade so Parameters lists them. Set `"noupdate": true` so later
  upgrades do not overwrite an admin’s Value. `record.model` is the short name
  `AppSetting`. Do **not** put these seeds in demo.
- **System markers** written by a product verb (auth `setup.completed_at`):
  do **not** pre-seed. The verb writes the row. Fixtures may insert it separately.
- Always keep `Get(key, default)` for missing rows, tests without bootstrap, and
  the case where an admin hard-deletes a seeded row. `noupdate` will not recreate
  a deleted mapping.
- Do **not** fake Parameters rows in the UI with virtual defaults. Either seed a
  real row or leave the list showing only stored keys.

### 4. Backend is the source of truth

- Write paths re-read AppSetting on the next request. Request memoize is fine.
  No process-level settings cache. No “save then restart”.
- Frontend checks are UX. The backend re-validates gates and lengths.
- Shared parsers live in one reader module so RPC and write paths cannot drift.
- Password wire: `$CH$` payloads stay format-only (64 hex). Length applies to
  the original plaintext on the client, and to plaintext API paths on the server.
- Login password stays required-only unless a later product decision says otherwise.

### 5. Delivering values to clients

- Product web code must **not** Search/Get `*.AppSetting`. That table is an
  admin surface and may hold non-public keys.
- If a guest or signed-in page needs a value, add a **typed RPC** that returns
  only the public fields (PascalCase). Do not dump raw Key/Value. Do not fold
  the payload into an unrelated probe (`GetInitialSetupState` stays setup-only).
- Anonymous probes copy the existing guest policy:
  `SkipAuthentication`, `SkipMethodAccess`, `SkipCompanyFilter`,
  `SkipRecordRule`, `SkipFieldRule`. Do **not** put a post-setup policy RPC on
  the setup-window list; Ready still needs it.
- Client cache is a snapshot: refetch on entering the consuming page, opening
  the consuming dialog, and `visibilitychange` / `pageshow` when visible.
  Probe failure falls back to product defaults and must not brick the shell.
- No WebSocket / polling push. An already-open form may lag until the next fetch;
  submit still hits backend enforcement.
- Drop compile-time env flags that duplicate a runtime AppSetting (example:
  `CHOYSUM_ENABLE_REGISTRATION`). Routes stay registered; runtime policy hides
  the entry and the backend still rejects.
- Parameters save does **not** require editing the generic AppSetting form.
  The next visit to a consuming page refetches.

### 6. Review checklist

Copy and tick:

```text
- [ ] Candidate classified: AppSetting vs host / protocol / user / master data
- [ ] Key, default, writer, readers, and parse rules pinned
- [ ] Admin-tunable keys seeded with noupdate; system markers not pre-seeded
- [ ] Get(key, default) still used when the row is missing or illegal
- [ ] Every reader actually Get()s; backend enforces, FE only assists
- [ ] FE does not Search/Get AppSetting
- [ ] Public client fields go through a typed RPC; probes stay unmixed
- [ ] Anonymous policy + setup-gate membership checked
- [ ] Snapshot refetch on page/dialog/visibility; failure uses defaults
- [ ] No process cache, no push, no compile-time duplicate switch
- [ ] Tests: default / override / illegal fallback; gate off; FE fallback
```

## Auth inventory (pinned)

`auth.AppSetting` currently holds these keys. Do not add `$CH$`, bcrypt, JWT,
or Theme/Density here.

| Key | Default | Kind | Readers |
| --- | --- | --- | --- |
| `setup.completed_at` | missing = pending | System marker; written by `CompleteInitialSetup` | Backend gate; FE uses `GetInitialSetupState.Complete` only |
| `persist_browser_timezone` | `'1'` | Admin `'1'`/`'0'` | Backend Login/Register only |
| `allow_self_registration` | `'1'` | Admin `'1'`/`'0'` | Backend `Register`; public policy |
| `password.min_length` | `'6'` | Admin positive int | Set-password forms; plaintext server paths |
| `username.min_length` | `'3'` | Admin positive int | Register/setup FE + BE |

Public client snapshot: `auth.User/GetPublicAuthPolicy` →
`{ AllowSelfRegistration, PasswordMinLength, UsernameMinLength }`.
Failure fallback: `true / 6 / 3`. `/register` is always registered; when
self-registration is off, hide the login link and redirect `/register` → `/login`.

## Related skills

- [`schema-authority`](../schema-authority/SKILL.md) — AppSetting table DDL owner; Set must not CreateTable
- [`module-dev`](../module-dev/SKILL.md) — Parameters menu/route wiring, bootstrap ownership, Service RPC shape
