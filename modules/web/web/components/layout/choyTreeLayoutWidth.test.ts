// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  CHOY_TREE_NAV_PAD_PX,
  CHOY_TREE_NAV_SCROLLBAR_GUTTER_PX,
  CHOY_TREE_NAV_TRAILING_ATTR,
  clampTreeNavWidthPx,
  defaultTreeNavWidthBounds,
  estimateTreeNavWidthFromNodes,
  measureTreeNavContentWidthPx,
  readPrimaryTreeNavLabelText,
  readRootFontPx,
  resolveTreeNavMaxPx,
  treeNavMainMinPercent,
} from './choyTreeLayoutWidth';

const bounds = defaultTreeNavWidthBounds(16);
const gutter = CHOY_TREE_NAV_SCROLLBAR_GUTTER_PX;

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
  // indent 16 + expand 20 + gap 4 + label 130 + pad 16 + slack 8 + gutter
  expect(width).toBe(16 + 20 + 4 + 130 + CHOY_TREE_NAV_PAD_PX + 8 + gutter);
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
  // start 8 + end 8 + expand 20 + gap 4 + label 30 + pad 16 + slack 8 + gutter
  expect(width).toBe(8 + 8 + 20 + 4 + 30 + CHOY_TREE_NAV_PAD_PX + 8 + gutter);
});

test('measureTreeNavContentWidthPx reserves marked trailing chrome separately from label text', () => {
  const root = document.createElement('div');
  const row = document.createElement('div');
  row.className = 'choy-tree__row';
  row.style.paddingInlineStart = '28px';
  row.style.paddingInlineEnd = '8px';
  const label = document.createElement('div');
  label.className = 'choy-tree__label';
  const host = document.createElement('span');
  const text = document.createElement('span');
  text.textContent = '记录规则（全局）';
  const badge = document.createElement('span');
  badge.setAttribute(CHOY_TREE_NAV_TRAILING_ATTR, '');
  badge.textContent = '1';
  host.appendChild(text);
  host.appendChild(badge);
  label.appendChild(host);
  row.appendChild(label);
  root.appendChild(row);

  expect(readPrimaryTreeNavLabelText(label)).toBe('记录规则（全局）');
  const width = measureTreeNavContentWidthPx(root, (t) => t.length * 10);
  // indent 28 + end 8 + expand 20 + gap 4 + label 80 + trailing gap 6 + badge max(16, 10+8)=18
  // + pad 16 + slack 8 + gutter
  expect(width).toBe(28 + 8 + 20 + 4 + 80 + 6 + 18 + CHOY_TREE_NAV_PAD_PX + 8 + gutter);
});

test('estimateTreeNavWidthFromNodes walks collapsed descendants', () => {
  const width = estimateTreeNavWidthFromNodes(
    [
      {
        label: '数据规则',
        count: 4,
        children: [
          { label: '记录规则（全局）', count: 1 },
          {
            label: 'audit',
            children: [{ label: 'PropertyDefinition', count: 3 }],
          },
        ],
      },
    ],
    { measure: (text) => text.length * 10, density: 'nav' },
  );
  // deepest: pad 8 + depth2*20 + end 8 + expand 20 + gap 4 + label 180 + badge(6+max(16,10+8)=18)
  // + pad 16 + slack 8 + gutter
  expect(width).toBe(8 + 40 + 8 + 20 + 4 + 180 + 6 + 18 + CHOY_TREE_NAV_PAD_PX + 8 + gutter);
});

test('estimateTreeNavWidthFromNodes returns null for an empty catalog', () => {
  expect(estimateTreeNavWidthFromNodes([])).toBeNull();
  expect(estimateTreeNavWidthFromNodes(null)).toBeNull();
});

test('readRootFontPx falls back to 16 and trailing-only labels keep remaining text', () => {
  const gcs = globalThis.getComputedStyle;
  (globalThis as any).getComputedStyle = undefined;
  expect(readRootFontPx()).toBe(16);
  (globalThis as any).getComputedStyle = () => {
    throw new Error('style down');
  };
  expect(readRootFontPx()).toBe(16);
  globalThis.getComputedStyle = gcs;
  expect(readRootFontPx()).toBeGreaterThan(0);
  const label = document.createElement('div');
  const primary = document.createElement('span');
  primary.textContent = 'Users';
  const trailing = document.createElement('span');
  trailing.setAttribute(CHOY_TREE_NAV_TRAILING_ATTR, '');
  trailing.textContent = '12';
  label.appendChild(primary);
  label.appendChild(trailing);
  expect(readPrimaryTreeNavLabelText(label)).toBe('Users');
  expect(readPrimaryTreeNavLabelText(null)).toBe('');
  const leftover = document.createElement('div');
  leftover.appendChild(document.createTextNode('Inbox'));
  const onlyTrail = document.createElement('span');
  onlyTrail.setAttribute(CHOY_TREE_NAV_TRAILING_ATTR, '');
  onlyTrail.textContent = '12';
  leftover.appendChild(onlyTrail);
  expect(readPrimaryTreeNavLabelText(leftover)).toBe('Inbox');
  const unsuffixed = document.createElement('div');
  unsuffixed.appendChild(document.createTextNode('Inbox'));
  const emptyTrail = document.createElement('span');
  emptyTrail.setAttribute(CHOY_TREE_NAV_TRAILING_ATTR, '');
  unsuffixed.appendChild(emptyTrail);
  expect(readPrimaryTreeNavLabelText(unsuffixed)).toBe('Inbox');
  const measured = document.createElement('div');
  const row = document.createElement('div');
  row.className = 'choy-tree__row';
  const rowLabel = document.createElement('div');
  rowLabel.className = 'choy-tree__label';
  const badge = document.createElement('span');
  badge.setAttribute(CHOY_TREE_NAV_TRAILING_ATTR, '');
  badge.textContent = '3';
  badge.getBoundingClientRect = () => ({ width: 12, height: 12, top: 0, left: 0, bottom: 12, right: 12 }) as DOMRect;
  rowLabel.appendChild(document.createTextNode('Users'));
  rowLabel.appendChild(badge);
  row.appendChild(rowLabel);
  measured.appendChild(row);
  const trailingWidth = measureTreeNavContentWidthPx(measured);
  expect(trailingWidth == null || trailingWidth >= 12).toBe(true);
});

