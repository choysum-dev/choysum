// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  CHOY_TREE_NAV_PAD_PX,
  clampTreeNavWidthPx,
  defaultTreeNavWidthBounds,
  measureTreeNavContentWidthPx,
  resolveTreeNavMaxPx,
  treeNavMainMinPercent,
} from './choyTreeLayoutWidth';

const bounds = defaultTreeNavWidthBounds(16);

test('defaultTreeNavWidthBounds uses rem floors at 16px root', () => {
  expect(bounds.minPx).toBe(192);
  expect(bounds.fallbackPx).toBe(240);
  expect(bounds.maxPx).toBe(384);
  expect(bounds.mainMinPx).toBe(512);
});

test('resolveTreeNavMaxPx keeps the rem cap on a wide container', () => {
  expect(resolveTreeNavMaxPx(1200, bounds)).toBe(384);
});

test('resolveTreeNavMaxPx shrinks so the main pane keeps its floor', () => {
  expect(resolveTreeNavMaxPx(800, bounds)).toBe(288);
});

test('clampTreeNavWidthPx raises short content to the min and caps overflow', () => {
  expect(clampTreeNavWidthPx(80, 1200, bounds)).toBe(192);
  expect(clampTreeNavWidthPx(900, 1200, bounds)).toBe(384);
  expect(clampTreeNavWidthPx(260, 1200, bounds)).toBe(260);
});

test('clampTreeNavWidthPx falls back when the candidate is missing', () => {
  expect(clampTreeNavWidthPx(undefined, 1200, bounds)).toBe(240);
});

test('treeNavMainMinPercent stays within a usable band', () => {
  expect(treeNavMainMinPercent(0, bounds)).toBe(40);
  expect(treeNavMainMinPercent(1280, bounds)).toBe(40);
});

test('measureTreeNavContentWidthPx returns null without rows', () => {
  const root = document.createElement('div');
  expect(measureTreeNavContentWidthPx(root, (text) => text.length * 10)).toBeNull();
});

test('measureTreeNavContentWidthPx uses the widest visible row', () => {
  const root = document.createElement('div');
  const shortRow = document.createElement('div');
  shortRow.className = 'choy-tree__row';
  shortRow.style.paddingInlineStart = '0px';
  const shortLabel = document.createElement('div');
  shortLabel.className = 'choy-tree__label';
  shortLabel.textContent = 'All';
  shortRow.appendChild(shortLabel);
  const longRow = document.createElement('div');
  longRow.className = 'choy-tree__row';
  longRow.style.paddingInlineStart = '16px';
  const longLabel = document.createElement('div');
  longLabel.className = 'choy-tree__label';
  longLabel.textContent = 'Long category';
  longRow.appendChild(longLabel);
  root.appendChild(shortRow);
  root.appendChild(longRow);
  const width = measureTreeNavContentWidthPx(root, (text) => text.length * 10);
  // indent 16 + expand 20 + gap 4 + label 130 + pad 16 + slack 8
  expect(width).toBe(16 + 20 + 4 + 130 + CHOY_TREE_NAV_PAD_PX + 8);
});

test('measureTreeNavContentWidthPx includes nav row inline padding', () => {
  const root = document.createElement('div');
  const row = document.createElement('div');
  row.className = 'choy-tree__row';
  row.style.paddingInlineStart = '8px';
  row.style.paddingInlineEnd = '8px';
  const label = document.createElement('div');
  label.className = 'choy-tree__label';
  label.textContent = 'All';
  row.appendChild(label);
  root.appendChild(row);
  const width = measureTreeNavContentWidthPx(root, (text) => text.length * 10);
  // start 8 + end 8 + expand 20 + gap 4 + label 30 + pad 16 + slack 8
  expect(width).toBe(8 + 8 + 20 + 4 + 30 + CHOY_TREE_NAV_PAD_PX + 8);
});
