// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  collapseBreadcrumbAtTailStart,
  collapseBreadcrumbByBudget,
  collapseBreadcrumbByCount,
} from './collapseBreadcrumb';

describe('collapseBreadcrumbByCount', () => {
  test('returns empty plan for zero items', () => {
    expect(collapseBreadcrumbByCount(0, 4)).toEqual({
      visibleIndexes: [],
      hiddenIndexes: [],
      showEllipsis: false,
    });
  });

  test('returns full trail when within maxItems', () => {
    expect(collapseBreadcrumbByCount(4, 4)).toEqual({
      visibleIndexes: [0, 1, 2, 3],
      hiddenIndexes: [],
      showEllipsis: false,
    });
  });

  test('keeps first and trailing tail when collapsing', () => {
    expect(collapseBreadcrumbByCount(5, 4)).toEqual({
      visibleIndexes: [0, 3, 4],
      hiddenIndexes: [1, 2],
      showEllipsis: true,
    });
  });

  test('grows the tail when maxItems is larger', () => {
    expect(collapseBreadcrumbByCount(7, 6)).toEqual({
      visibleIndexes: [0, 3, 4, 5, 6],
      hiddenIndexes: [1, 2],
      showEllipsis: true,
    });
  });

  test('clamps maxItems below 3 up to the hard floor of 3', () => {
    expect(collapseBreadcrumbByCount(5, 1)).toEqual({
      visibleIndexes: [0, 4],
      hiddenIndexes: [1, 2, 3],
      showEllipsis: true,
    });
  });
});

describe('collapseBreadcrumbAtTailStart', () => {
  test('handles empty, single, and full-tailStart trails', () => {
    expect(collapseBreadcrumbAtTailStart(0, 2)).toEqual({
      visibleIndexes: [],
      hiddenIndexes: [],
      showEllipsis: false,
    });
    expect(collapseBreadcrumbAtTailStart(1, 0)).toEqual({
      visibleIndexes: [0],
      hiddenIndexes: [],
      showEllipsis: false,
    });
    expect(collapseBreadcrumbAtTailStart(4, 1)).toEqual({
      visibleIndexes: [0, 1, 2, 3],
      hiddenIndexes: [],
      showEllipsis: false,
    });
  });

  test('clamps tailStart into a collapsed middle range', () => {
    expect(collapseBreadcrumbAtTailStart(5, 99)).toEqual({
      visibleIndexes: [0, 4],
      hiddenIndexes: [1, 2, 3],
      showEllipsis: true,
    });
    expect(collapseBreadcrumbAtTailStart(5, 3)).toEqual({
      visibleIndexes: [0, 3, 4],
      hiddenIndexes: [1, 2],
      showEllipsis: true,
    });
  });
});

describe('collapseBreadcrumbByBudget', () => {
  const widths = [40, 50, 60, 70, 80]; // A B C D E
  const ellipsisWidth = 28;
  const separatorWidth = 16;

  test('shows the full trail when the budget fits', () => {
    // full = 40+50+60+70+80 + 4*16 = 300 + 64 = 364
    expect(
      collapseBreadcrumbByBudget({
        itemWidths: widths,
        availableWidth: 400,
        ellipsisWidth,
        separatorWidth,
      }),
    ).toEqual({
      visibleIndexes: [0, 1, 2, 3, 4],
      hiddenIndexes: [],
      showEllipsis: false,
    });
  });

  test('keeps first + ellipsis + last under a tight budget', () => {
    // floor: 40 + 28 + 80 + 2*16 = 180
    expect(
      collapseBreadcrumbByBudget({
        itemWidths: widths,
        availableWidth: 180,
        ellipsisWidth,
        separatorWidth,
      }),
    ).toEqual({
      visibleIndexes: [0, 4],
      hiddenIndexes: [1, 2, 3],
      showEllipsis: true,
    });
  });

  test('grows the contiguous tail when budget allows parent + current', () => {
    // first + ellipsis + D + E: 40+28+70+80 + 3*16 = 218 + 48 = 266
    expect(
      collapseBreadcrumbByBudget({
        itemWidths: widths,
        availableWidth: 270,
        ellipsisWidth,
        separatorWidth,
      }),
    ).toEqual({
      visibleIndexes: [0, 3, 4],
      hiddenIndexes: [1, 2],
      showEllipsis: true,
    });
  });

  test('still uses the hard floor when even first+last overflows', () => {
    expect(
      collapseBreadcrumbByBudget({
        itemWidths: widths,
        availableWidth: 10,
        ellipsisWidth,
        separatorWidth,
      }),
    ).toEqual({
      visibleIndexes: [0, 4],
      hiddenIndexes: [1, 2, 3],
      showEllipsis: true,
    });
  });

  test('covers empty, single, and two-item trails', () => {
    expect(
      collapseBreadcrumbByBudget({
        itemWidths: [],
        availableWidth: 100,
        ellipsisWidth,
        separatorWidth,
      }),
    ).toEqual({ visibleIndexes: [], hiddenIndexes: [], showEllipsis: false });
    expect(
      collapseBreadcrumbByBudget({
        itemWidths: [40],
        availableWidth: 10,
        ellipsisWidth,
        separatorWidth,
      }),
    ).toEqual({ visibleIndexes: [0], hiddenIndexes: [], showEllipsis: false });
    expect(
      collapseBreadcrumbByBudget({
        itemWidths: [40, 50],
        availableWidth: 10,
        ellipsisWidth,
        separatorWidth,
      }),
    ).toEqual({ visibleIndexes: [0, 1], hiddenIndexes: [], showEllipsis: false });
  });

  test('uses the hard floor when available width is non-positive', () => {
    expect(
      collapseBreadcrumbByBudget({
        itemWidths: widths,
        availableWidth: 0,
        ellipsisWidth,
        separatorWidth,
      }),
    ).toEqual({
      visibleIndexes: [0, 4],
      hiddenIndexes: [1, 2, 3],
      showEllipsis: true,
    });
  });
});
