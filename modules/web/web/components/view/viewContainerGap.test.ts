// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  collectFullGapTokens,
  hasGapUtility,
  isFullGapToken,
  resolveRegionGapClass,
} from './viewContainerGap';

describe('viewContainerGap', () => {
  test('isFullGapToken accepts full gap utilities and rejects axis-only', () => {
    expect(isFullGapToken('gap-3')).toBe(true);
    expect(isFullGapToken('!gap-8')).toBe(true);
    expect(isFullGapToken('md:gap-4')).toBe(true);
    expect(isFullGapToken('gap-x-2')).toBe(false);
    expect(isFullGapToken('sm:gap-y-1')).toBe(false);
  });

  test('hasGapUtility walks ClassValue trees', () => {
    expect(hasGapUtility(undefined)).toBe(false);
    expect(hasGapUtility(null as any)).toBe(false);
    expect(hasGapUtility(false)).toBe(false);
    expect(hasGapUtility('')).toBe(false);
    expect(hasGapUtility('px-2 gap-x-1')).toBe(false);
    expect(hasGapUtility('px-2 gap-4')).toBe(true);
    expect(hasGapUtility(1 as any)).toBe(false);
    expect(hasGapUtility(['px-2', 'gap-4'])).toBe(true);
    expect(hasGapUtility(['gap-x-2', false, null, ''])).toBe(false);
    expect(hasGapUtility({ 'gap-5': true, 'gap-x-2': true })).toBe(true);
    expect(hasGapUtility({ 'gap-x-2': true })).toBe(false);
    expect(hasGapUtility(true as any)).toBe(false);
  });

  test('collectFullGapTokens / resolveRegionGapClass prefer the first full token', () => {
    const fromString: string[] = [];
    collectFullGapTokens('gap-x-2 gap-4 gap-6', fromString);
    expect(fromString).toEqual(['gap-4', 'gap-6']);
    expect(resolveRegionGapClass('gap-x-2 gap-4')).toBe('gap-4');

    collectFullGapTokens(undefined, fromString);
    collectFullGapTokens(false, fromString);
    collectFullGapTokens('', fromString);
    collectFullGapTokens(9 as any, fromString);
    expect(fromString).toEqual(['gap-4', 'gap-6']);

    const nested: string[] = [];
    collectFullGapTokens(
      [['sm:gap-2', 0 as any, null], { 'gap-x-1': true, 'lg:gap-6': false, 'gap-7': true }] as any,
      nested,
    );
    expect(nested).toEqual(['sm:gap-2', 'gap-7']);
    expect(resolveRegionGapClass(nested as any)).toBe('sm:gap-2');
    expect(resolveRegionGapClass({ 'gap-x-1': true })).toBe('gap-3');
    expect(resolveRegionGapClass(undefined)).toBe('gap-3');
  });
});
