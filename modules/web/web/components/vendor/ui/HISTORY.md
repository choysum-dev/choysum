<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

# vendor/ui product patches

Hand-adapted shadcn-vue L2 under this directory. Upstream is not synced by CLI;
product contract patches are recorded here so a future re-copy can replay them
after merging Reka/shadcn markup.

## Patch policy

**Allowed (must stay after an upstream refresh):**

- Bind default control height to `--choy-control-height` via theme utilities
  (`h-control`, `min-h-control`, `h-control-sm`, `h-control-lg`, `size-control`) — not hard-coded
  `h-9` / `h-10` / `h-8` on default Button / Input / Select trigger / Combobox
  input / TabsList (and icon Button → `size-control`).
- Logical inset/padding for directional chrome (`ps` / `pe` / `start` / `end`
  instead of physical `pl` / `pr` / `left` / `right` where the control mirrors).
- Focus rings: prefer `focus-visible:ring-*` on interactive L2 hosts.
- Token / theme color aliases (`bg-primary`, `ring-ring`, …) already mapped in
  `modules/web/web/styles/theme.css`.

**Not allowed here (put in Choy* L1 or pages instead):**

- Product layout, Field chrome, table hosts, shell chrome.
- One-off visual polish unrelated to the control ruler or a11y/RTL defaults.

**Replay after refresh:** re-apply every entry below that still applies, then
update `VENDOR.json` (`rekaVersion` / `lucideVersion` / `copiedAt`) and append a
new HISTORY entry describing what was re-copied vs re-patched.

---

## Entries (newest first)

### 2026-12-19 — Resizable panel pixel sizeUnit and imperative resize

- **What:** `resizable/ResizablePanel.vue` forwards Reka `sizeUnit` and exposes
  `resize` / `getSize` / `collapse` / `expand` from the inner `SplitterPanel`.
- **Why product-layer override was insufficient:** Pixel nav bounds need the
  upstream splitter contract (`sizeUnit="px"` and programmatic `resize`). The
  local kit wrapper previously dropped those props/methods, so `ChoySplitPane`
  could not size or restore the start pane in pixels from outside.
- **Do not regress:** Keep `sizeUnit` passthrough and the exposed panel methods.
  Do not restore reka type-only `defineProps<…>()`.

### 2026-12-19 — Resizable kit props without reka type imports

- **What:** `resizable/ResizablePanelGroup.vue`, `ResizablePanel.vue`, and
  `ResizableHandle.vue` declare local runtime props instead of
  `defineProps<Splitter*Props>()` imported from `reka-ui`.
- **Why product-layer override was insufficient:** First product import of the
  unused resizable kit failed QuickJS FE SFC compile (`Type import from
  non-relative sources is not supported`). The break is in the kit files
  themselves, same class of defect as Sonner avoiding `ToasterProps`.
- **Do not regress:** Keep local props; do not restore reka type-only
  `defineProps<…>()` on these three files.

### 2026-12-10 — Sheet supports non-modal docked panels

- **What:** `Sheet` accepts `modal` (default `true`, passed to Reka `DialogRoot`);
  `SheetContent` accepts `showOverlay` (default `true`) so product hosts can omit
  the dimming layer.
- **Why product-layer override was insufficient:** Chat / similar shell panels need
  the page behind to stay usable; overlay + modal focus trap are baked into the
  kit Sheet primitives, not overridable from `class` alone without forking markup.
- **Do not regress:** Keep defaults `modal=true` / `showOverlay=true` so existing
  Sheets stay modal; only opt-in hosts (e.g. Chat panel) flip them off.

### 2026-11-29 — DropdownMenuContent provides ChoyAction `menu-item` as

- **What:** `dropdown-menu/DropdownMenuContent.vue` `provide(ChoyActionAsKey,
  'menu-item')` so nested `ChoyAction` defaults to the DropdownMenuItem skin.
- **Why not product-only:** Menu-slot default presentation is an L2 content
  contract; stamping `as="menu-item"` on every overflow / IO / notification
  item from product hosts would be noisy and easy to miss. Explicit `as` on
  `ChoyAction` still wins over the inject.
- **Do not regress:** Keep the provide on Content (not Trigger/Root). Do not
  invent DOM parent detection for action skins.

### 2026-11-29 — Button `outline-brand` variant

- **What:** Added `outline-brand` on `button/Button.vue` and `button/index.ts`
  (`buttonVariants`): neutral `border-input` cage with brand hover
  (`hover:bg-primary/10 hover:text-primary`), distinct from `outline`
  (`hover:bg-accent`) and from `outline-primary` (primary border at rest).
- **Why not product-only:** Form statusbar domain CTAs need this token on the
  shared L1/L2 Button surface so `ChoyAction` + ActionTray `zone=statusbar`
  can drop the former `ChoyStatusbarButton` class overlay.
  A product `:deep` or chrome `class` string would hide a reusable look.
- **Do not regress:** Keep `outline` accent hover for dialog Cancel and other
  quiet dismiss controls; do not fold brand hover into plain `outline`.

### 2026-11-28 — InputGroup denser inline addon / control padding

**What:**
- `inputGroupAddonVariants` inline-start/end: outer inset stays `ps/pe-3` (12px);
  button/kbd nudge uses logical `-ms` / `-me` (was physical `ml` / `mr`).
- `InputGroup.vue` style: with an inline-end addon only, control
  `padding-inline-start: 0.75rem` (match addon outer 12px) and
  `padding-inline-end: 0.25rem` toward the counter; with inline-start addon,
  tighten start to `0.25rem`. Kit `has-[…]` utilities are not always emitted.

**Why not product-only:** Word-limit Varchar/Text and Search all share InputGroup;
density belongs on the kit host. Logical insets keep LTR/RTL mirrored.

**Do not regress:** Keep the `<style>` block (or equivalent emitted utilities)
and logical addon insets on re-copy.

### 2026-11-28 — Input / Textarea default `autocomplete="off"`

**What:** `Input` and `Textarea` set `autocomplete="off"` before `$attrs` so
callers (login `username` / `current-password`, etc.) can still override.

**Why not product-only:** Every ERP text control goes through these hosts;
patching each Choy* field is brittle vs kit defaults. FormView also sets
`autocomplete="off"` on the `<form>`; autofill color neutralization lives in
product `index.css`.

**Do not regress:** Keep the default before `$attrs` so explicit autocomplete
tokens win; do not hard-code `off` after attrs.

### 2026-11-28 — Invalid chrome: ComboboxTrigger / Button / Switch

**What:**
- `ComboboxTrigger`: open-state border-ring skips `[aria-invalid='true']`.
- `Button`: add `aria-invalid:border-destructive` / ring (Date/Time outline pickers).
- `Switch`: inline `borderColor` uses destructive when `aria-invalid` so it is not
  overridden by the checked/unchecked token style.

**Why not product-only:** These hosts own the border (or inline style); FieldBase
can paint some cases via `data-invalid`, but open-ring / Button / Switch still
need kit-level cooperation.

**Do not regress:** Keep the three behaviors above on re-copy.

### 2026-11-28 — InputGroup host `aria-invalid` border

**What:** Added `aria-invalid:border-destructive` / ring utilities on
`InputGroup` itself (alongside the existing nested
`has-[[data-slot][aria-invalid=true]]:` classes).

**Why not product-only:** Nested `has-[[…]]` utilities are not emitted by
tailwind-go, so word-limit Varchar/Text (border lives on the group, child
Input is `border-0`) never showed invalid chrome while plain `Input` did.
Host `aria-invalid:` variants are emitted and match Input/Combobox.

**Do not regress:** Keep host `aria-invalid:border-destructive` (and ring) when
re-copying InputGroup; product fields that use InputGroup with an invalid
inner control must also set `aria-invalid` on the group host.

### 2026-11-27 — InputGroupAddon focuses textarea as well as input

**What:** `InputGroupAddon` click-to-focus used `querySelector("input")` only;
with `InputGroupTextarea` the addon never focused the control.

**Why not product-only:** Every textarea InputGroup (e.g. field word-limit
`block-end` counters) needs the same focus contract; patching each call site
is brittle vs fixing the kit once.

**Do not regress:** Keep `querySelector("input, textarea")` (or equivalent)
when re-copying upstream InputGroupAddon.

### 2026-11-26 — Button `soft-primary` / `soft-destructive` variants

- **What:** Added Action Bar accents `soft-primary`
  (`text-primary`, hover `bg-primary/10`) and `soft-destructive`
  (`text-destructive`, hover `bg-destructive/10`) beside the outline-* pair.
  Wired in `button/index.ts` `buttonVariants` and `Button.vue` variant maps.
  Both are text-only at rest (no fill/stroke); danger differs by color only.
- **Why not product-only class:** View Action Bar wants light hierarchy
  (main text-primary, secondary ghost, danger text-destructive); kit variants
  keep L1/L3 and `buttonVariants` consumers in sync.
- **Do not regress:** Keep `outline-primary` / `outline-destructive` for hosts
  that need a stroke; soft variants must stay `border-0` (base recipe). Replay
  both `index.ts` and `Button.vue` if upstream re-copies Button.

### 2026-11-25 — Button `outline-primary` variant

- **What:** Added `outline-primary` beside `outline` / `outline-destructive`
  (`border-primary` + `text-primary`, soft primary hover fill). Wired in
  `button/index.ts` `buttonVariants` and `Button.vue` variant maps.
- **Why not product-only class:** View Action Bar primary CTAs need a stable
  kit variant (same pattern as `outline-destructive`); one-off `class` on every
  host would drift and skip L2 composers that use `buttonVariants`.
- **Do not regress:** Keep `outline` as neutral `border-input`; do not fold
  primary chrome into default `outline`. Replay both `index.ts` and `Button.vue`
  if upstream re-copies Button.

### 2026-11-19 — AlertDialogHeader `sm:text-left` → `sm:text-start`

- **What:** `AlertDialogHeader.vue` default classes now use logical
  `sm:text-start` (same as `DialogHeader`), not physical `sm:text-left`.
- **Why product CSS alone was insufficient:** Portaled confirm copy under
  `html[dir=rtl]` stayed left-aligned because the kit utility is physical left;
  `DialogHeader` already used the logical form — this is kit-default alignment.
- **Do not regress:** Keep `sm:text-start` on refresh; do not restore
  `sm:text-left`.

### 2026-11-19 — Switch thumb via margin-inline-start (RTL-safe)

- **Why product override was insufficient:** Thumb “on” position must live in the
  kit control; ChoyBooleanField only hosts the Switch.
- **Change:** Drop class `ms-auto` for the checked thumb; set
  `marginInlineStart: auto | 0` on the thumb via Vue style binding (same pattern
  as checked track colors). Parks the thumb on the **inline-end** edge under both
  `dir=ltr` and `dir=rtl` without depending on utility emit.
- **Do not regress:** Do not restore physical `translate-x-*` / `left-*` for the
  thumb; keep Vue style binding so checked chrome does not rely on
  `data-[state=checked]:*` or `ms-auto` being present in FullCSS.

### 2026-11-18 — Sonner error-icon slot forward

- **What:** `#error-icon` wraps kit default `OctagonX` in `<slot name="error-icon">`
  so product hosts can override (e.g. `ChoyToaster` → `CircleAlert`).
- **Why kit (not App-only CSS):** status icons are kit slots; product hosts cannot
  replace them without a forwardable surface. Prefer this over baking product
  glyphs into kit defaults.
- **Do not regress:** keep `OctagonX` as the slot fallback; do not hard-code
  product `CircleAlert` into the kit SFC.

### 2026-11-09 — DialogContent showCloseButton + attr forward

- **Files:** `dialog/DialogContent.vue` (re-patched).
- **What:** `showCloseButton` (default true) gates the corner `DialogClose`;
  `inheritAttrs: false` + `v-bind="$attrs"` on Reka `DialogContent` so hosts can
  prevent Esc / pointer-outside dismiss (`@escape-key-down.prevent`, etc.).
- **Why not product-only:** close control is baked into the kit content chrome;
  hiding via CSS still leaves a focusable control, and dismiss listeners never
  reached Reka without attr forwarding.
- **Do not regress:** keep default close button for existing dialogs; do not move
  product lock copy into this file. With `inheritAttrs: false`, hosts that rely on
  `@escape-key-down` / pointer-outside dismiss must confirm `$attrs` is forwarded
  to Reka `DialogContent`, otherwise those listeners are silently dropped.

### 2026-11-04 — Stepper props declared locally

- **What:** `stepper/*.vue` replace `defineProps<StepperXxxProps & { class }>()` (types
  imported from `reka-ui`) with inline prop declarations of the same Reka props
  (`Stepper` keeps `linear` default `true` and declares the `update:modelValue` emit
  inline). Markup, classes, and forwarding are unchanged.
- **Why not product-only:** The embedded `@vue/compiler-sfc` browser build cannot
  resolve type imports from non-relative sources, so the copied files failed to
  compile; `ChoyStepper` (L1) cannot use them at all until the kit compiles.
- **Do not regress:** When re-copying stepper from upstream, keep prop types local
  (no `import type { … } from "reka-ui"` inside `defineProps` / `defineEmits`).

### 2026-11-03 — runtime UI stack (no EP / echarts)

- Product runtime uses Choy L1 + vendor L2 + Unovis charts only; **no** Element Plus
  or echarts packages are linked or imported.
- CI `forbid_*` / forbidden UI import guards still ban those deps; runtime absence
  does not replace the guards.

### 2026-10-31 — SidebarMenuSub `data-sidebar` tag

- **What:** `SidebarMenuSub.vue` `data-sidebar` corrected from `menu-badge` to
  `menu-sub` (matches `data-slot="sidebar-menu-sub"` and sibling
  `menu-sub-button` / `menu-sub-item` naming).
- **Why not product-only:** Product CSS that keys on `data-sidebar='menu-sub'`
  never matched; the wrong attribute is a kit contract defect, not skin.
- **Do not regress:** Keep `data-sidebar="menu-sub"` on the sub list `<ul>` when
  re-copying sidebar primitives from upstream.

### 2026-10-26 — Input `type` wins over `$attrs`

- **Why kit (not Choy* only):** `Input` declares `type` (default `text`) with
  `inheritAttrs: false`, then binds `v-bind="$attrs"` onto the native
  `<input>`. When `:type` was listed *before* `$attrs`, a leftover attrs
  `type` (e.g. fallthrough from field hosts) silently overrode the prop, so
  callers that set `type="password"` could still render as plaintext. Product
  CSS/`class` cannot fix attribute merge order.
- **input/Input.vue:** bind `:type="type"` after `v-bind="$attrs"` so the
  declared prop always wins.
- **Do not regress:** keep `:type` after `$attrs`; do not bake product field
  chrome into Input defaults.

### 2026-10-26 — Sonner richColors level tokens

- **Why kit (not App-only CSS):** Toaster already binds `--normal-*` to theme
  tokens in this SFC; level vars (`--success|info|warning|error-*`) belong on
  the same host so vue-sonner `richColors` paints with choy tokens after a
  refresh. Product host (`App.vue`) still opts in with `rich-colors` /
  `close-button` (kit defaults mirror that so other mounts stay consistent).
- **Sonner.vue:** default `richColors` / `closeButton` / `position=bottom-right`;
  style map for level CSS vars; `choy-sonner` class + unscoped rules so
  `[data-type]` chrome uses `--choy-color-*` / `--destructive` (sonner inline
  richColors styles need override).
- **Do not regress:** keep level token binding on the kit Toaster host; do not
  bake unrelated product toast copy/layout into this SFC.

### 2026-10-20 — Combobox trigger / viewport split + item check

- **Why kit (not Choy* only):** product hosts cannot import `reka-ui` directly;
  sticky in-list search needs Content without a baked-in Viewport; selected-item
  ✓ matches existing `SelectItem` kit contract (ItemIndicator + Check).
- **ComboboxContent:** stop wrapping an inner Viewport; slot is free composition
  (search chrome outside scroll + list Viewport).
- **Added:** `ComboboxTrigger` (button trigger + a11y attrs), `ComboboxViewport`
  (`max-h-60` scrollport), `ComboboxEmpty`; barrel exports.
- **ComboboxItem:** absolute end check via `ComboboxItemIndicator` + `Check`
  (shadcn Combobox / SelectItem parity; logical `pe`/`end`).
- **Combobox / ComboboxInput:** forward `disabled` (and Input keeps
  `displayValue`); heights stay `h-control*`.
- **Product-only (not kit):** Selection search-icon row + clear control stay in
  `ChoySelectionField`.
- **Do not regress:** do not re-wrap Viewport inside Content; do not bake Field
  search chrome into ComboboxInput defaults.

### 2026-10-19 — ChartLegendContent class prop + denser swatches

- **ChartLegendContent:** accept optional `class` (merged via `cn`) so product
  hosts can place the legend (e.g. pie top-end overlay) without forking the kit.
- **ChartLegendContent:** slightly denser swatch (`size-2` / `rounded-sm`) and
  `text-xs` labels to match Odoo-like pie legend chrome.

### 2026-10-15 — ComboboxInput displayValue + Select class

- `combobox/ComboboxInput.vue`: forward Reka `displayValue` so callers can show
  a label while the model stays a technical id/prop (filter field picker).
- `select/Select.vue`: forward `class` onto `SelectRoot` (plus default
  `min-w-0`) so grid/flex hosts can constrain the select cell width.

### 2026-10-15 — Toggle / ToggleGroup QuickJS-safe props

- **Toggle / ToggleGroup / ToggleGroupItem:** drop `defineProps` typed from
  `reka-ui` and `@vueuse/core` `reactiveOmit`; use local props + `defineModel`.
- **toggleVariants:** moved to `toggle/toggleVariants.ts` so ToggleGroupItem does
  not pull `Toggle.vue` via directory `"."` import (same pattern as
  `sidebarMenuButtonVariants`).
- Defaults stay upstream-aligned (`type=single`, `spacing=0`); no product density
  baked into kit chrome.

### 2026-10-15 — PopoverAnchor + Combobox Root props

- **PopoverAnchor:** thin Reka wrapper + barrel export so hosts can position
  `PopoverContent` against a custom shell (Search anchors the menu to the whole
  input group while open state is controlled separately from the chevron).
  Product layer cannot import `reka-ui` directly; Anchor is missing from the
  prior L2 surface (Trigger-only).
- **Combobox:** forward `ignoreFilter` / `openOnFocus` / `openOnClick` to
  `ComboboxRoot` (all default `false`) so callers that filter the item list
  themselves (Search custom group-by) can opt in without baking Search behavior
  into kit defaults.
- **Do not regress:** keep defaults off; do not restyle Combobox/Popover chrome
  here for Search density.

### 2026-10-12 — DropdownMenu modal prop

- **DropdownMenu:** expose `modal` (default `true`) so hover-open hosts (L1 rail
  flyout) can set `modal=false` and avoid the dismiss overlay stealing pointer
  events from the trigger (open/close flicker).

### 2026-10-12 — DropdownMenu Sub + Group

- Added `DropdownMenuSub` / `SubTrigger` / `SubContent` / `Group` and barrel exports
  (QuickJS-safe props; no `reka-ui` type imports / `@vueuse` omit).
- Needed for AppShell L1 collapsed multi-level flyout; thin Reka wrappers aligned
  with existing DropdownMenu Item/Label/Separator style.

### 2026-10-12 — DropdownMenuContent positioning props

- **DropdownMenuContent:** expose `align` / `side` / `sideOffset` / `alignOffset`
  (same contract as PopoverContent) so AppShell company/account menus can open
  `side="right"` into the inset instead of covering the nav rail.
- **Attrs:** `inheritAttrs: false` + `v-bind="$attrs"` on the Reka content node so
  `side` / `align` are not swallowed by the portal wrapper.

### 2026-10-11 — DropdownMenu Label + Separator

- Added `DropdownMenuLabel.vue` / `DropdownMenuSeparator.vue` and barrel exports.
- Needed for AppShell account menu section grouping (theme / language); thin
  Reka wrappers, no product density baked into defaults.

### 2026-10-10 — PopoverContent positioning props

- **PopoverContent:** expose `align` / `side` / `sideOffset` / `alignOffset` so product
  hosts (Guest mobile nav) can match SiteHeader MobileNav placement without editing
  kit defaults for every call site.
- **Attrs:** `inheritAttrs: false` + `v-bind="$attrs"` on the Reka content node so
  callers can set `style` / data attrs on the panel (not the portal wrapper).

### 2026-10-10 — NavigationMenu QuickJS FE props + Link outline

- **NavigationMenu*:** drop `defineProps<NavigationMenu*Props>()` / `import type` from
  `reka-ui` and `@vueuse/core` `reactiveOmit` forwarding so GuestShell can import the
  family under QuickJS FE (same rule as Sheet / Sidebar / DropdownMenu).
- **navigationMenuTriggerStyle:** moved out of `index.ts` into
  `navigationMenuTriggerStyle.ts` (avoid directory `"."` import in Trigger).
- **NavigationMenuLink:** add `outline-none` and drop always-on `outline-ring` /
  `ring-ring` color utilities (upstream has `outline-none`; without it top-nav links
  painted a primary-colored outline box).
- **Do not regress:** inline local props only; keep `h-control` on trigger style.
  Top-nav ghost density stays in product hosts (`ChoyGuestHeader`), not kit defaults.

### 2026-10-03 — Card surface + control icon inherit

- **Card:** `bg-card text-card-foreground` (light `--choy-color-card` is solid white).
- **Button / Input / Checkbox:** new-york-v4 focus (`ring-3 ring-ring/50`, no `ring-offset`);
  default Button `border-0` / `appearance-none` (defense-in-depth with FullCSS
  preflight; preflight sets `appearance: button`, solid variants still clear chrome);
  Checkbox checked fill via Vue `on ? bg-primary : …` (covers indeterminate) plus
  `p-0` for control chrome. SVG `text-current`. Heights stay `h-control*`.
  Switch uses the same pattern (Vue `checked` + CSS variables / `ms-auto` thumb):
  `tailwind-go` can emit `data-[state=checked]:*`, but kit control chrome stays on
  explicit bindings so visuals do not depend on that utility being present in the
  served main CSS.

### 2026-10-03 — W4 density / domain import CI gates

- **Epic:** shadcn-vue alignment W4 (cleanup + gates).
- **Sheet Trigger/Close:** local `as` / `asChild` props (no `defineProps<Dialog*Props>()`)
  so kit `ChoySheet*` can load under QuickJS FE.
- **Gates:** forbid `h-8` / `h-9` / `h-10` class tokens under this directory, domain
  `vendor/ui` / `reka-ui` / `@unovis/*` imports, and kit-host Import/Search/Field
  Dialog imports that bypass `layout/choyDialog.ts`.
- **Do not regress:** `rg 'h-9|h-10|\\bh-8\\b' modules/web/web/components/vendor/ui`

### 2026-10-03 — W1 shell hard-cut FE SFC / Sheet adaptations

- **Epic:** shadcn-vue alignment W1 (`ChoyWebShell` → Sidebar*).
- **QuickJS FE:** avoid `defineProps<X>` where `X` is imported from `reka-ui`
  (compiler rejects non-relative type imports). Inlined local props on Sidebar
  Primitive hosts, Collapsible, Sheet, Avatar Fallback/Image.
- **Sheet:** `Sheet.vue` uses `defineModel('open')` like product Dialog; Content /
  Title / Description / Overlay drop `Dialog*Props` type imports; logical
  `start`/`end` / `border-s`/`border-e` on left/right sheets.
- **Sidebar:** `Sidebar.vue` no longer imports types from `"."` (directory); Sheet
  children imported as concrete `.vue` files; cookie defaultOpen null-safe;
  `sidebarMenuButtonVariants` moved to `sidebarMenuButtonVariants.ts`.
- **Do not regress:** density `h-control*` / `size-control` on menu button variants.

### 2026-10-03 — W0 full L2 vendoring + semantic token pairs

- **Epic:** shadcn-vue alignment W0 (`choy-shadcn-vue-alignment.md`).
- **Upstream:** `unovue/shadcn-vue@67c9a392` `apps/v4/registry/new-york-v4/ui` via
  `scripts/web/vendor_shadcn_ui_w0.py` (missing families only; existing 19 kept).
- **Tokens / theme (outside this folder, required together):**
  - `tokens.css`: add `primary-foreground`, `card`/`popover`/`secondary`/`accent`/
    `input`, full `sidebar-*`, `--choy-radius` base; short shadcn aliases
    (`--popover`, `--primary`, …) for upstream `var(--*)` usage.
  - `theme.css`: map new `--color-*` utilities (incl. `sidebar-*`, `chart-*`).
- **Adaptations on new L2:**
  - `@/lib/utils` → relative `lib/utils`; `@lucide/vue` → `lucide-vue-next`
    (strip `Icon` suffix); `@/registry/.../ui/X` → relative sibling imports.
  - `class-variance-authority` → local `lib/cva.ts`.
  - Default heights `h-9`/`h-10`/`h-8`/`size-9` → `h-control*` / `size-control`;
    `shadow-xs` → `shadow-sm`; `pl`/`pr` → `ps`/`pe`.
  - Kept `button/index.ts` exports `buttonVariants` for AlertDialog/Calendar/
    Pagination composers; Button.vue / Badge.vue recipes use `*-foreground` pairs.
- **Peers added on `@choysum-dev/web` for niche L2:** `vue-sonner`,
  `embla-carousel-vue`, `vue-input-otp`, `vee-validate`.
- **Do not regress:** density ruler + domain ban on `vendor/ui` imports.

### 2026-09-30 — control-height ruler + logical chrome

- **Commit:** `a3addc60` (`feat(web): bind L2 controls to density control-height tokens`).
- **Tokens / theme (outside this folder, required together):**
  - `tokens.css`: `--choy-control-height` 32px comfortable / 28px under
    `html[data-density=compact]`; `--choy-component-size-base` aliases it;
    sm/lg companion sizes.
  - `theme.css`: `--height-control` → `h-control`; `--height-control-sm` /
    `--height-control-lg`; `--size-control` → `size-control`.
  - `index.css`: `.choy-input` height reads `--choy-control-height`.
- **L2 SFCs:**
  - `button/Button.vue`: size map → `h-control` / `h-control-sm` /
    `h-control-lg` / `size-control`.
  - `input/Input.vue`, `combobox/ComboboxInput.vue`, `select/SelectTrigger.vue`,
    `tabs/TabsList.vue`: default height → `h-control`.
  - `select/SelectTrigger.vue`: `focus` → `focus-visible` for the ring.
  - `select/SelectItem.vue`: `pl`/`pr`/`left` → `ps`/`pe`/`start`.
  - `dropdown-menu/DropdownMenuItem.vue`: inset `pl-8` → `ps-8`.
  - `dialog/DialogContent.vue`: close control `right-4` → `end-4`; close focus →
    `focus-visible:ring-*` (centering stays physical `left-1/2` + translate).
  - `toast/Toaster.vue`: viewport `right-0` → `end-0`; ToastClose ring →
    `focus-visible:ring-*`.
  - `switch/Switch.vue`: checked thumb uses mutually exclusive
    `ltr:data-[state=checked]:translate-x-4` /
    `rtl:data-[state=checked]:-translate-x-4`.
  - `index.ts`: note that domain modules must not import this tree directly.
- **Do not regress:** `rg 'h-9|h-10|\bh-8\b' modules/web/web/components/vendor/ui`
  should stay empty for control-height classes (Switch track `w-9` is unrelated).
  Go guard: `TestControlHeightThemeUtilitiesEmit` (theme must still emit
  `h-control` / `size-control`).
### 2026-09-22 — initial hand-adapted import

- **Recorded in:** `VENDOR.json` (`copiedAt`, `source: shadcn-vue (hand-adapted)`).
- L2 `data-slot` kept; colors via `--choy-*` / theme aliases; chart shell for
  Unovis; no Element Plus / echarts / shadcn CLI. Exact per-file class diffs from
  upstream at copy time were not itemized here.

## 2026-10-03 — W2 product wiring (AlertDialog / Sonner / Label / BreadcrumbLink)

- Product hosts now mount AlertDialog (Confirm) and Sonner (ChoyMessage).
- QuickJS FE: inlined local `defineProps` on AlertDialog*, Sonner, Label,
  BreadcrumbLink (same rule as Sidebar* — no `defineProps` from `reka-ui` /
  `vue-sonner` type imports).

## 2026-10-03 — W3 product wiring (Bubble / Message / Item / Attachment / AspectRatio)

- Product hosts mount Bubble/Message (Chatter), Attachment (Binary/Image), Item
  (Notification inbox), AspectRatio (image preview).
- QuickJS FE: inlined local `as`/`asChild` (and AspectRatio `ratio`) on those
  vendor SFCs — no `defineProps` from `reka-ui` type imports.
