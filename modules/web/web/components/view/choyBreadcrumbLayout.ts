// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  collapseBreadcrumbAtTailStart,
  collapseBreadcrumbByBudget,
  collapseBreadcrumbByCount,
  type BreadcrumbCollapsePlan,
} from './collapseBreadcrumb';

/** Leave air so a barely-fitting trail still collapses instead of packing edge-to-edge. */
export const BREADCRUMB_BUDGET_SAFETY_PX = 48;
/** Below this host width, also enforce maxItems so deep trails collapse on phones. */
export const BREADCRUMB_SOFT_MAX_ITEMS_BELOW_PX = 720;

/**
 * Estimates crumb width when the measure strip reports 0 (CJK vs Latin).
 */
export function estimateBreadcrumbLabelWidth(label: string): number {
  const units = Array.from(label || '').reduce((sum, ch) => {
    return sum + (/[\u3400-\u9fff\uf900-\ufaff]/.test(ch) ? 14 : 8);
  }, 0);
  return Math.max(12, units);
}

/**
 * Picks the visible/hidden plan from measured widths, count fallback, and an
 * optional overflow-driven tail start.
 */
export function planBreadcrumbCollapse(args: {
  itemCount: number;
  availableWidth: number;
  itemWidths: number[];
  ellipsisWidth: number;
  separatorWidth: number;
  maxItems: number;
  overflowTailStart: number | null;
  softMaxBelowPx?: number;
  budgetSafetyPx?: number;
  listGapPx?: number;
}): BreadcrumbCollapsePlan {
  const n = Math.max(0, args.itemCount | 0);
  if (!n) {
    return { visibleIndexes: [], hiddenIndexes: [], showEllipsis: false };
  }

  if (args.overflowTailStart != null) {
    return collapseBreadcrumbAtTailStart(n, args.overflowTailStart);
  }

  const maxItems = args.maxItems || 4;
  const countPlan = collapseBreadcrumbByCount(n, maxItems);
  const budget = args.availableWidth;
  const widths = args.itemWidths || [];
  if (!(budget > 0 && widths.length === n)) {
    return countPlan;
  }

  const listGap = args.listGapPx ?? 6;
  const safety = args.budgetSafetyPx ?? BREADCRUMB_BUDGET_SAFETY_PX;
  const softBelow = args.softMaxBelowPx ?? BREADCRUMB_SOFT_MAX_ITEMS_BELOW_PX;
  const widthPlan = collapseBreadcrumbByBudget({
    itemWidths: widths,
    availableWidth: Math.max(0, budget - safety),
    ellipsisWidth: args.ellipsisWidth || 28,
    separatorWidth: (args.separatorWidth || 16) + 2 * listGap,
  });

  if (budget < softBelow) {
    return widthPlan.visibleIndexes.length <= countPlan.visibleIndexes.length
      ? widthPlan
      : countPlan;
  }
  return widthPlan;
}

/**
 * Next overflow tail start when the rendered list still overflows its box.
 * Returns null when no further tighten is possible / needed.
 * Full trails step to tailStart=2 first (hide one middle), then walk toward
 * the hard floor instead of jumping straight to first+last.
 */
export function nextOverflowTailStart(args: {
  itemCount: number;
  plan: BreadcrumbCollapsePlan;
}): number | null {
  const n = args.itemCount;
  if (n < 3) return null;
  const plan = args.plan;
  if (!plan.showEllipsis) {
    return 2;
  }
  const tail = plan.visibleIndexes[1] ?? n - 1;
  if (tail >= n - 1) return null;
  return Math.min(n - 1, tail + 1);
}
