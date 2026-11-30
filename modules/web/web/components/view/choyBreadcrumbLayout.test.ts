// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  estimateBreadcrumbLabelWidth,
  nextOverflowTailStart,
  planBreadcrumbCollapse,
} from './choyBreadcrumbLayout';

describe('estimateBreadcrumbLabelWidth', () => {
  test('weights CJK glyphs wider than Latin and floors empty labels', () => {
    expect(estimateBreadcrumbLabelWidth('')).toBe(12);
    expect(estimateBreadcrumbLabelWidth('AB')).toBe(16);
    expect(estimateBreadcrumbLabelWidth('访问')).toBe(28);
  });
});

describe('planBreadcrumbCollapse', () => {
  const widths = [40, 50, 60, 70, 80];

  test('returns empty and overflow-driven plans', () => {
    expect(
      planBreadcrumbCollapse({
        itemCount: 0,
        availableWidth: 100,
        itemWidths: [],
        ellipsisWidth: 28,
        separatorWidth: 16,
        maxItems: 4,
        overflowTailStart: null,
      }),
    ).toEqual({ visibleIndexes: [], hiddenIndexes: [], showEllipsis: false });

    expect(
      planBreadcrumbCollapse({
        itemCount: 5,
        availableWidth: 800,
        itemWidths: widths,
        ellipsisWidth: 28,
        separatorWidth: 16,
        maxItems: 4,
        overflowTailStart: 4,
      }),
    ).toEqual({
      visibleIndexes: [0, 4],
      hiddenIndexes: [1, 2, 3],
      showEllipsis: true,
    });
  });

  test('falls back to maxItems when width is not measurable', () => {
    expect(
      planBreadcrumbCollapse({
        itemCount: 5,
        availableWidth: 0,
        itemWidths: [],
        ellipsisWidth: 28,
        separatorWidth: 16,
        maxItems: 4,
        overflowTailStart: null,
      }),
    ).toEqual({
      visibleIndexes: [0, 3, 4],
      hiddenIndexes: [1, 2],
      showEllipsis: true,
    });
  });

  test('uses width plan on wide hosts even when longer than maxItems', () => {
    expect(
      planBreadcrumbCollapse({
        itemCount: 5,
        availableWidth: 800,
        itemWidths: [20, 20, 20, 20, 20],
        ellipsisWidth: 10,
        separatorWidth: 8,
        maxItems: 3,
        overflowTailStart: null,
      }),
    ).toEqual({
      visibleIndexes: [0, 1, 2, 3, 4],
      hiddenIndexes: [],
      showEllipsis: false,
    });
  });

  test('applies soft maxItems on mid-width hosts when pixels still fit', () => {
    expect(
      planBreadcrumbCollapse({
        itemCount: 5,
        availableWidth: 500,
        itemWidths: [20, 20, 20, 20, 20],
        ellipsisWidth: 10,
        separatorWidth: 8,
        maxItems: 4,
        overflowTailStart: null,
      }),
    ).toEqual({
      visibleIndexes: [0, 3, 4],
      hiddenIndexes: [1, 2],
      showEllipsis: true,
    });
  });

  test('prefers the tighter width plan under the soft-max threshold', () => {
    expect(
      planBreadcrumbCollapse({
        itemCount: 5,
        availableWidth: 180,
        itemWidths: widths,
        ellipsisWidth: 28,
        separatorWidth: 16,
        maxItems: 6,
        overflowTailStart: null,
      }),
    ).toEqual({
      visibleIndexes: [0, 4],
      hiddenIndexes: [1, 2, 3],
      showEllipsis: true,
    });
  });
});

describe('nextOverflowTailStart', () => {
  test('returns null when already at the hard floor or too short', () => {
    expect(
      nextOverflowTailStart({
        itemCount: 2,
        plan: {
          visibleIndexes: [0, 1],
          hiddenIndexes: [],
          showEllipsis: false,
        },
      }),
    ).toBeNull();
    expect(
      nextOverflowTailStart({
        itemCount: 5,
        plan: {
          visibleIndexes: [0, 4],
          hiddenIndexes: [1, 2, 3],
          showEllipsis: true,
        },
      }),
    ).toBeNull();
  });

  test('collapses a full trail to the hard floor on first overflow', () => {
    expect(
      nextOverflowTailStart({
        itemCount: 5,
        plan: {
          visibleIndexes: [0, 1, 2, 3, 4],
          hiddenIndexes: [],
          showEllipsis: false,
        },
      }),
    ).toBe(4);
  });

  test('steps the contiguous tail forward while ellipsis is showing', () => {
    expect(
      nextOverflowTailStart({
        itemCount: 5,
        plan: {
          visibleIndexes: [0, 2, 3, 4],
          hiddenIndexes: [1],
          showEllipsis: true,
        },
      }),
    ).toBe(3);
  });
});
