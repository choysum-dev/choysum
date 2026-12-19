// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Pixel bounds and content measurement for the left nav of ChoyTreeLayout.
 * Reka splitter sizes stay in px; these helpers only compute and clamp widths.
 */

import {
  estimateListTextWidthByChars,
  getDefaultListTextMeasure,
  type ListTextMeasureFn,
} from '@/web/web/components/field/listColumnTextMeasure';

/** Readable floor so two-level labels stay usable. */
export const CHOY_TREE_NAV_MIN_REM = 12;
/** Used until visible rows can be measured. Matches the product sidebar width. */
export const CHOY_TREE_NAV_FALLBACK_REM = 15;
/** Cap so a wide window does not keep growing the nav. */
export const CHOY_TREE_NAV_MAX_REM = 24;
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

export type ChoyTreeNavWidthBounds = {
  minPx: number;
  maxPx: number;
  fallbackPx: number;
  mainMinPx: number;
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
  let content = 0;
  for (const row of rows) {
    const label = row.querySelector('.choy-tree__label');
    const labelPx = measureLabelPx(label?.textContent || '', measure);
    const checkPx = row.querySelector('.choy-tree__checkbox') ? CHOY_TREE_CHECKBOX_PX : 0;
    const loadingPx = row.querySelector('.choy-tree__node-loading') ? 12 : 0;
    const rowPx =
      readIndentPx(row) +
      readEndPadPx(row) +
      CHOY_TREE_EXPAND_PX +
      CHOY_TREE_ROW_GAP_PX +
      checkPx +
      labelPx +
      loadingPx;
    if (rowPx > content) content = rowPx;
  }
  return Math.ceil(content + CHOY_TREE_NAV_PAD_PX + CHOY_TREE_AUTO_SLACK_PX);
}
