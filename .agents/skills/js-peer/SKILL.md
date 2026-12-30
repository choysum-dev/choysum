---
name: js-peer
description: >-
  Upgrade or review Choysum module JS peerDependencies and frontend library
  majors. Use when editing modules/**/package.json peerDependencies, reviewing
  chore/js-peer-* PRs, bumping @tiptap/*, @tanstack/*, @vueuse/core, vue, or
  other host-supplied packages, aligning FE unit stubs under
  internal/testing/frontend/testdata/stubs, or checking whether a caret peer
  is runtime-pinned.
---

# JS peer upgrades

Authoritative for **host-supplied JS peers** and major frontend library bumps.
Where packages are declared stays in
[`module-layout`](../module-dev/references/module-layout.md).
Do not treat gitignored draft trees as the source of these rules.

The repo has no npm / `package-lock.json`. Peers resolve through the Go
esm.sh path. Do not add a Node lockfile to “pin” a module peer.

## Declare peers

- Third-party JS belongs in top-level `peerDependencies` only.
- Shared packages use the same range string in every module that declares them.
  `vue` is the exception: `modules/web` pins it exactly; other modules use `^`
  plus that pin.
- Check alignment with `python3 scripts/ci/check_js_dep_alignment.py`.
- Preview upgrade groups with `python3 scripts/ci/js_peer_upgrade.py --dry-run`.
  The scanner opens **one package per PR**. That default is not enough when a
  family must share a major.

## Runtime version is not the declared range

Bare-import pins apply only to **exact** `peerDependencies` versions
(`internal/esmresolver/package_pins.go`). `^` / `~` ranges are skipped, so the
runtime bare import can float on esm.sh.

Type fetch strips `^~=>` and downloads the **lower bound** of the range
(`internal/esmresolver/typefetch.go`). `modules/tsconfig.json` may therefore
point at `@pkg@14.3.0` while a caret `^14.3.0` runtime import resolves newer.

When a review claims “this version lacked API X”:

1. Read the declared peer string.
2. If it is exact, that is the runtime pin.
3. If it is a caret/tilde range, do not assume the lower bound is what runs.
4. Confirm the API on the version the resolver actually loads.

Exact-pin a package when a major renames call sites (`vue`, `reka-ui`,
`@tanstack/vue-table`, `@tanstack/vue-virtual`, `@unovis/*`, …). Leave caret
ranges only when the host already treats that package as floating.

## Major bumps

A major peer bump is incomplete if it only edits `package.json`.

1. Read the library’s breaking changes for the APIs this repo calls.
2. Migrate production call sites in the same change.
3. Update matching FE unit stubs in
   `internal/testing/frontend/testdata/stubs/`.
4. Run `./choysum test typecheck web` and the affected
   `./choysum test unit web --fe` suites.

Current exemplars:

| Library | Call-site contract |
| --- | --- |
| `@tanstack/vue-table` 9 | `useTable` + `tableFeatures`; DataTable features live in `dataTableFeatures.ts`. |
| TipTap 3 | `StarterKit.configure({ link: false })` because StarterKit ships Link. `setContent(content, { emitUpdate })`; omitted options emit. Silent loads go through `htmlEditorSetContent`. |
| `@vueuse/core` | `useDebounceFn` exposes `cancel()` from 14.4 onward. Call sites that optional-chain `cancel()` must still reschedule work the cancel dropped. |

## Coupled families

These packages must stay on one major in `modules/web/package.json`:

- `@tiptap/vue-3`
- `@tiptap/starter-kit`
- `@tiptap/extension-link`

If the upgrade bot opened one PR per package, fold the family into a single
PR and migrate TipTap 3 call sites there. Close leftover one-package PRs
after that combined bump lands.

`@codemirror/*` and `@lezer/highlight` should stay on compatible majors with
each other when those peers move.

## FE coverage

`codecov/patch` for web sources can report a miss until
`pr / unit-shard (web)` uploads FE coverage. Re-read the Codecov comment
after that shard finishes before adding tests for a false miss.

## Review checklist

```text
- [ ] Peers stay in peerDependencies; shared packages keep one range string
- [ ] `vue` is exact in `modules/web` and `^` plus that pin elsewhere
- [ ] No npm lockfile added
- [ ] Coupled TipTap majors match
- [ ] Major bump migrated call sites, not only package.json
- [ ] FE stubs match the new library signatures
- [ ] Runtime version checked: exact pin vs floating caret
- [ ] Type-fetch lower bound not treated as the runtime version
- [ ] Obsolete one-package PRs closed after a combined family bump
```

## Related skills

- [`module-dev`](../module-dev/SKILL.md) — module `package.json` and web sources
- [`code-comment`](../code-comment/SKILL.md) — comment quality on migrated sources
