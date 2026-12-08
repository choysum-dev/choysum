// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { ClassValue } from '../../lib/utils';

/** True when a class token is a full (both-axis) Tailwind `gap-*` utility. */
export function isFullGapToken(token: string): boolean {
  const base = token.includes(':') ? token.slice(token.lastIndexOf(':') + 1) : token;
  // Axis-specific gap-x-*/gap-y-* must not suppress the container's default gap-3.
  return /^(?:!)?gap-(?!x-|y-)/.test(base);
}

/** Collect full gap-* tokens from a ClassValue tree (first wins for scroll column). */
export function collectFullGapTokens(value: ClassValue | undefined, out: string[]): void {
  if (value == null || value === false || value === '') return;
  if (typeof value === 'string') {
    for (const part of value.split(/\s+/)) {
      if (part && isFullGapToken(part)) out.push(part);
    }
    return;
  }
  if (typeof value === 'number') return;
  if (Array.isArray(value)) {
    for (const item of value) collectFullGapTokens(item as ClassValue, out);
    return;
  }
  if (typeof value === 'object') {
    for (const [key, on] of Object.entries(value)) {
      if (on && isFullGapToken(key)) out.push(key);
    }
  }
}

/** Gap class for the shared body+footer scroller (explicit token or default gap-3). */
export function resolveRegionGapClass(value: ClassValue | undefined): string {
  const found: string[] = [];
  collectFullGapTokens(value, found);
  return found[0] || 'gap-3';
}

/** True when `class` already sets a Tailwind gap-* (so the default gap-3 is skipped). */
export function hasGapUtility(value: ClassValue | undefined): boolean {
  if (value == null || value === false || value === '') return false;
  if (typeof value === 'string') return value.split(/\s+/).some((part) => isFullGapToken(part));
  if (typeof value === 'number') return false;
  if (Array.isArray(value)) return value.some((item) => hasGapUtility(item as ClassValue));
  if (typeof value === 'object') {
    return Object.entries(value).some(([key, on]) => !!on && isFullGapToken(key));
  }
  return false;
}
