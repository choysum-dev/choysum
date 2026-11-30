// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/** Plan for which crumb indexes stay visible vs fold into the ellipsis menu. */
export type BreadcrumbCollapsePlan = {
  /** Ascending indexes rendered in the trail (excludes the ellipsis slot). */
  visibleIndexes: number[];
  /** Ascending indexes listed under the ellipsis dropdown (middle crumbs). */
  hiddenIndexes: number[];
  showEllipsis: boolean;
};

function range(n: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i += 1) out.push(i);
  return out;
}

/**
 * Count-based collapse: keep first + trailing tail, fold the middle.
 * Used when width measurement is unavailable (tests / zero layout width).
 */
export function collapseBreadcrumbByCount(
  itemCount: number,
  maxItems: number,
): BreadcrumbCollapsePlan {
  const n = Math.max(0, itemCount | 0);
  if (n === 0) {
    return { visibleIndexes: [], hiddenIndexes: [], showEllipsis: false };
  }
  const cap = Math.max(3, maxItems | 0);
  if (n <= cap) {
    return { visibleIndexes: range(n), hiddenIndexes: [], showEllipsis: false };
  }
  const tailCount = Math.max(1, cap - 2);
  const tailStart = n - tailCount;
  const visibleIndexes = [0, ...range(n).slice(tailStart)];
  const hiddenIndexes = range(n).slice(1, tailStart);
  return { visibleIndexes, hiddenIndexes, showEllipsis: hiddenIndexes.length > 0 };
}

function widthForTail(
  widths: number[],
  tailStart: number,
  ellipsisWidth: number,
  separatorWidth: number,
): number {
  const n = widths.length;
  // Segments: first crumb + ellipsis + items[tailStart..n-1]
  let total = (widths[0] ?? 0) + ellipsisWidth;
  let segments = 2;
  for (let i = tailStart; i < n; i += 1) {
    total += widths[i] ?? 0;
    segments += 1;
  }
  return total + Math.max(0, segments - 1) * separatorWidth;
}

/**
 * Build a collapsed plan for a concrete contiguous tail start (first + ellipsis
 * + items[tailStart..]). `tailStart === 1` means no ellipsis (full trail).
 */
export function collapseBreadcrumbAtTailStart(
  itemCount: number,
  tailStart: number,
): BreadcrumbCollapsePlan {
  const n = Math.max(0, itemCount | 0);
  if (n === 0) {
    return { visibleIndexes: [], hiddenIndexes: [], showEllipsis: false };
  }
  if (n === 1 || tailStart <= 1) {
    return { visibleIndexes: range(n), hiddenIndexes: [], showEllipsis: false };
  }
  const start = Math.min(Math.max(2, tailStart | 0), n - 1);
  const visibleIndexes = [0, ...range(n).slice(start)];
  const hiddenIndexes = range(n).slice(1, start);
  return {
    visibleIndexes,
    hiddenIndexes,
    showEllipsis: hiddenIndexes.length > 0,
  };
}

/**
 * Width-budget collapse: show the full trail when it fits; otherwise keep
 * first + ellipsis + as much contiguous tail as fits (prefer parent + current).
 * Hard floor is first + ellipsis + last even when that overflows.
 */
export function collapseBreadcrumbByBudget(args: {
  itemWidths: number[];
  availableWidth: number;
  ellipsisWidth: number;
  separatorWidth: number;
}): BreadcrumbCollapsePlan {
  const widths = args.itemWidths || [];
  const n = widths.length;
  if (n === 0) {
    return { visibleIndexes: [], hiddenIndexes: [], showEllipsis: false };
  }
  if (n === 1) {
    return { visibleIndexes: [0], hiddenIndexes: [], showEllipsis: false };
  }

  const sep = Math.max(0, args.separatorWidth);
  const ellipsisW = Math.max(0, args.ellipsisWidth);
  const available = args.availableWidth;

  let full = 0;
  for (const w of widths) full += w;
  full += (n - 1) * sep;
  if (available > 0 && full <= available) {
    return { visibleIndexes: range(n), hiddenIndexes: [], showEllipsis: false };
  }

  // Need at least one hidden middle for an ellipsis to be meaningful.
  if (n === 2) {
    return { visibleIndexes: [0, 1], hiddenIndexes: [], showEllipsis: false };
  }

  // Hard floor: first + ellipsis + last (tailStart = n-1). Grow the contiguous
  // tail toward the head while the budget still fits.
  let bestTailStart = n - 1;
  if (available > 0) {
    for (let t = n - 2; t >= 2; t -= 1) {
      if (widthForTail(widths, t, ellipsisW, sep) <= available) {
        bestTailStart = t;
      } else {
        break;
      }
    }
  }

  return collapseBreadcrumbAtTailStart(n, bestTailStart);
}
