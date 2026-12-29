// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Pixel bounds and content measurement for the left nav of ChoyTreeLayout.
 * Reka splitter sizes stay in px; these helpers only compute and clamp widths.
 */

import {
  createListCanvasTextMeasure,
  estimateListTextWidthByChars,
  getDefaultListTextMeasure,
  type ListTextMeasureFn,
} from '@/web/web/components/field/listColumnTextMeasure';

/** Readable floor so nested labels, icons, and row actions stay usable. */
export const CHOY_TREE_NAV_MIN_REM = 15;
/** Used until visible rows can be measured. Matches the product sidebar width. */
export const CHOY_TREE_NAV_FALLBACK_REM = 15;
/** Cap so a wide window does not keep growing the nav. */
export const CHOY_TREE_NAV_MAX_REM = 32;
/** Keep the main pane usable when the nav is dragged wide. */
export const CHOY_TREE_MAIN_MIN_REM = 32;

/** `p-2` on both sides of the nav slot. */
export const CHOY_TREE_NAV_PAD_PX = 16;
/** Expand / leaf spacer (`size-5`). */
export const CHOY_TREE_EXPAND_PX = 20;
/** `gap-1` between row chrome and the label. */
export const CHOY_TREE_ROW_GAP_PX = 4;
/** Checkbox plus the following gap. */
export const CHOY_TREE_CHECKBOX_PX = 20;
/** Slack so measured labels are not flush against the handle. */
export const CHOY_TREE_AUTO_SLACK_PX = 8;
/** Per-depth indent applied by ChoyTree rows. */
export const CHOY_TREE_INDENT_PX = 20;
/** Nav density base inline start/end padding (`8px`). */
export const CHOY_TREE_NAV_ROW_PAD_PX = 8;
/**
 * Reserve a vertical scrollbar lane so overflow does not squeeze labels.
 * Matches `scrollbar-gutter: stable` on the nav pane.
 */
export const CHOY_TREE_NAV_SCROLLBAR_GUTTER_PX = 16;
/** `gap-1.5` before trailing count badges inside a custom label slot. */
export const CHOY_TREE_TRAILING_GAP_PX = 6;
/** Trailing badge floor (`min-w-4`) when the element is not laid out yet. */
export const CHOY_TREE_TRAILING_MIN_PX = 16;
/** Horizontal padding inside a count badge (`px-1` both sides). */
export const CHOY_TREE_TRAILING_PAD_PX = 8;
/**
 * Mark count badges / trailing chrome inside `.choy-tree__label` so auto-width
 * can reserve their space without baking product class names into the kit.
 */
export const CHOY_TREE_NAV_TRAILING_ATTR = 'data-tree-nav-trailing';
/**
 * Matches ChoyTree `text-sm` nav rows. List column measure uses 13px; nav is 14px.
 */
export const CHOY_TREE_NAV_MEASURE_FONT =
  '14px system-ui, -apple-system, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei UI", "Microsoft YaHei", "Noto Sans SC", "Helvetica Neue", Arial, sans-serif';

export type ChoyTreeNavWidthBounds = {
  minPx: number;
  maxPx: number;
  fallbackPx: number;
  mainMinPx: number;
};

/** Logical tree used when auto-width should fit the full catalog, not only visible rows. */
export type TreeNavWidthNode = {
  label: string;
  /** Non-empty count text reserves trailing badge chrome. */
  count?: string | number | null;
  children?: TreeNavWidthNode[];
};

export type EstimateTreeNavWidthOptions = {
  measure?: ListTextMeasureFn | null;
  /** `nav` matches ChoyTree density=nav row padding. */
  density?: 'default' | 'nav';
};

/** Root rem size; falls back to 16 when the document is unavailable. */
export function readRootFontPx(): number {
  try {
    if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return 16;
    const n = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
    return Number.isFinite(n) && n > 0 ? n : 16;
  } catch {
    return 16;
  }
}

export function remToPx(rem: number, rootPx = readRootFontPx()): number {
  const remN = Number(rem);
  const root = Number(rootPx);
  if (!Number.isFinite(remN) || remN <= 0) return 0;
  return Math.round(remN * (Number.isFinite(root) && root > 0 ? root : 16));
}

/** Default min / fallback / max pixel bounds for the current root font. */
export function defaultTreeNavWidthBounds(rootPx = readRootFontPx()): ChoyTreeNavWidthBounds {
  return {
    minPx: remToPx(CHOY_TREE_NAV_MIN_REM, rootPx),
    fallbackPx: remToPx(CHOY_TREE_NAV_FALLBACK_REM, rootPx),
    maxPx: remToPx(CHOY_TREE_NAV_MAX_REM, rootPx),
    mainMinPx: remToPx(CHOY_TREE_MAIN_MIN_REM, rootPx),
  };
}

/**
 * Max nav width: the rem cap, further reduced so the main pane keeps `mainMinPx`.
 * Never drops below `minPx`.
 */
export function resolveTreeNavMaxPx(
  containerPx: number,
  bounds: ChoyTreeNavWidthBounds = defaultTreeNavWidthBounds(),
): number {
  const minPx = bounds.minPx;
  const cap = bounds.maxPx;
  if (!(containerPx > 0)) return Math.max(minPx, cap);
  const byMain = containerPx - bounds.mainMinPx;
  return Math.max(minPx, Math.min(cap, byMain));
}

/** Clamp a candidate nav width into [min, resolved max]. */
export function clampTreeNavWidthPx(
  px: unknown,
  containerPx: number,
  bounds: ChoyTreeNavWidthBounds = defaultTreeNavWidthBounds(),
): number {
  const minPx = bounds.minPx;
  const maxPx = resolveTreeNavMaxPx(containerPx, bounds);
  const n = typeof px === 'number' ? px : Number(px);
  if (!Number.isFinite(n) || n <= 0) return Math.min(maxPx, Math.max(minPx, bounds.fallbackPx));
  return Math.min(maxPx, Math.max(minPx, Math.round(n)));
}

/** Main-pane min size as a percent of the split container. */
export function treeNavMainMinPercent(
  containerPx: number,
  bounds: ChoyTreeNavWidthBounds = defaultTreeNavWidthBounds(),
): number {
  if (!(containerPx > 0)) return 40;
  const pct = (bounds.mainMinPx / containerPx) * 100;
  if (!Number.isFinite(pct)) return 40;
  return Math.min(80, Math.max(20, pct));
}

function measureLabelPx(text: string, measure?: ListTextMeasureFn | null): number {
  const s = String(text || '').trim();
  if (!s) return 0;
  const fn = measure === undefined ? getDefaultListTextMeasure() : measure;
  if (typeof fn === 'function') {
    const w = fn(s);
    if (Number.isFinite(w) && w > 0) return Math.ceil(w);
  }
  return estimateListTextWidthByChars(s);
}

function resolveMeasureFromFont(font: string): ListTextMeasureFn | null {
  const s = String(font || '').trim();
  if (!s) return null;
  return createListCanvasTextMeasure(s);
}

/** Prefer the live tree label font; fall back to the list canvas singleton. */
function resolveDomMeasure(
  root: ParentNode,
  measure?: ListTextMeasureFn | null,
): ListTextMeasureFn | null | undefined {
  if (measure !== undefined) return measure;
  try {
    if (typeof getComputedStyle !== 'function') return getDefaultListTextMeasure();
    const label = root.querySelector?.('.choy-tree__label');
    if (label) {
      const font = getComputedStyle(label as Element).font;
      const fromFont = resolveMeasureFromFont(font);
      if (fromFont) return fromFont;
    }
  } catch {
    // Fall through to the list default.
  }
  return getDefaultListTextMeasure();
}

function readPadPx(
  row: Element,
  keys: Array<'paddingInlineStart' | 'paddingInlineEnd' | 'paddingLeft' | 'paddingRight'>,
): number {
  const style = (row as HTMLElement).style;
  for (const key of keys) {
    const raw = style?.[key] || '';
    const n = Number.parseFloat(String(raw));
    if (Number.isFinite(n) && n >= 0) return n;
  }
  return 0;
}

function readIndentPx(row: Element): number {
  return readPadPx(row, ['paddingInlineStart', 'paddingLeft']);
}

function readEndPadPx(row: Element): number {
  return readPadPx(row, ['paddingInlineEnd', 'paddingRight']);
}

/** Primary label text excluding marked trailing chrome (count badges). */
export function readPrimaryTreeNavLabelText(label: Element | null | undefined): string {
  if (!label) return '';
  const trailing = label.querySelector(`[${CHOY_TREE_NAV_TRAILING_ATTR}]`);
  if (!trailing) return String(label.textContent || '');
  const host = trailing.parentElement;
  if (host) {
    for (const child of Array.from(host.children)) {
      if (child === trailing) continue;
      const t = String(child.textContent || '').trim();
      if (t) return t;
    }
  }
  const full = String(label.textContent || '');
  const trail = String(trailing.textContent || '');
  if (trail && full.endsWith(trail)) return full.slice(0, -trail.length);
  return full;
}

function measureTrailingChromePx(
  label: Element | null | undefined,
  measure?: ListTextMeasureFn | null,
): number {
  if (!label) return 0;
  const nodes = label.querySelectorAll(`[${CHOY_TREE_NAV_TRAILING_ATTR}]`);
  if (!nodes.length) return 0;
  let extra = 0;
  for (const el of Array.from(nodes)) {
    extra += CHOY_TREE_TRAILING_GAP_PX;
    const rect =
      typeof (el as HTMLElement).getBoundingClientRect === 'function'
        ? (el as HTMLElement).getBoundingClientRect().width
        : 0;
    if (Number.isFinite(rect) && rect > 0) {
      extra += Math.ceil(rect);
      continue;
    }
    const text = String(el.textContent || '').trim();
    extra += Math.max(CHOY_TREE_TRAILING_MIN_PX, measureLabelPx(text, measure) + CHOY_TREE_TRAILING_PAD_PX);
  }
  return extra;
}

function finishNavWidth(contentPx: number): number {
  return Math.ceil(
    contentPx + CHOY_TREE_NAV_PAD_PX + CHOY_TREE_AUTO_SLACK_PX + CHOY_TREE_NAV_SCROLLBAR_GUTTER_PX,
  );
}

function estimateCountBadgePx(count: unknown, measure?: ListTextMeasureFn | null): number {
  if (count == null || count === '') return 0;
  const text = String(count).trim();
  if (!text || text === '0') return 0;
  return (
    CHOY_TREE_TRAILING_GAP_PX +
    Math.max(CHOY_TREE_TRAILING_MIN_PX, measureLabelPx(text, measure) + CHOY_TREE_TRAILING_PAD_PX)
  );
}

/**
 * Width needed to show currently visible tree rows without truncation.
 * Returns null when the nav has no measurable rows yet.
 */
export function measureTreeNavContentWidthPx(
  root: ParentNode | null | undefined,
  measure?: ListTextMeasureFn | null,
): number | null {
  if (!root || typeof root.querySelectorAll !== 'function') return null;
  const rows = Array.from(root.querySelectorAll('.choy-tree__row'));
  if (!rows.length) return null;
  const resolved = resolveDomMeasure(root, measure);
  let content = 0;
  for (const row of rows) {
    const label = row.querySelector('.choy-tree__label');
    const labelPx = measureLabelPx(readPrimaryTreeNavLabelText(label), resolved);
    const trailingPx = measureTrailingChromePx(label, resolved);
    const checkPx = row.querySelector('.choy-tree__checkbox') ? CHOY_TREE_CHECKBOX_PX : 0;
    const loadingPx = row.querySelector('.choy-tree__node-loading') ? 12 : 0;
    const rowPx =
      readIndentPx(row) +
      readEndPadPx(row) +
      CHOY_TREE_EXPAND_PX +
      CHOY_TREE_ROW_GAP_PX +
      checkPx +
      labelPx +
      trailingPx +
      loadingPx;
    if (rowPx > content) content = rowPx;
  }
  return finishNavWidth(content);
}

/**
 * Width needed to fit an entire catalog tree, including collapsed descendants.
 * Used when expand/collapse must not resize the nav.
 */
function resolveTreeNavMeasure(measure?: ListTextMeasureFn | null): ListTextMeasureFn | null | undefined {
  if (measure !== undefined) return measure;
  return resolveMeasureFromFont(CHOY_TREE_NAV_MEASURE_FONT) || getDefaultListTextMeasure();
}

export function estimateTreeNavWidthFromNodes(
  nodes: TreeNavWidthNode[] | null | undefined,
  options?: EstimateTreeNavWidthOptions,
): number | null {
  const roots = Array.isArray(nodes) ? nodes : [];
  if (!roots.length) return null;
  const measure = resolveTreeNavMeasure(options?.measure);
  const density = options?.density === 'default' ? 'default' : 'nav';
  const basePad = density === 'nav' ? CHOY_TREE_NAV_ROW_PAD_PX : 0;
  const endPad = density === 'nav' ? CHOY_TREE_NAV_ROW_PAD_PX : 0;
  let content = 0;

  const walk = (list: TreeNavWidthNode[], depth: number) => {
    for (const node of list) {
      if (!node) continue;
      const labelPx = measureLabelPx(node.label, measure);
      const badgePx = estimateCountBadgePx(node.count, measure);
      const rowPx =
        basePad +
        depth * CHOY_TREE_INDENT_PX +
        endPad +
        CHOY_TREE_EXPAND_PX +
        CHOY_TREE_ROW_GAP_PX +
        labelPx +
        badgePx;
      if (rowPx > content) content = rowPx;
      if (Array.isArray(node.children) && node.children.length) {
        walk(node.children, depth + 1);
      }
    }
  };

  walk(roots, 0);
  return finishNavWidth(content);
}
