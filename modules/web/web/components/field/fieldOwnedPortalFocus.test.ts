// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  elementContains,
  focusMovedIntoOwnedPortal,
  handleFieldFocusOutEvent,
} from './fieldOwnedPortalFocus';

describe('elementContains', () => {
  test('uses native contains when available', () => {
    const ancestor = document.createElement('div');
    const child = document.createElement('span');
    ancestor.appendChild(child);
    let usedNativeContains = false;
    Object.defineProperty(ancestor, 'contains', {
      configurable: true,
      value: function (this: Element, node: Node) {
        usedNativeContains = true;
        return this === node || child === node;
      },
    });
    expect(elementContains(ancestor, child)).toBe(true);
    expect(usedNativeContains).toBe(true);
  });

  test('parent walk returns false when the node is outside the ancestor', () => {
    const ancestor = document.createElement('div');
    const other = document.createElement('span');
    document.body.appendChild(other);
    Object.defineProperty(ancestor, 'contains', {
      configurable: true,
      value: undefined,
    });
    try {
      expect(elementContains(ancestor, other)).toBe(false);
    } finally {
      other.remove();
    }
  });
});

describe('handleFieldFocusOutEvent', () => {
  test('does not reveal when focus moves into an owned portal', () => {
    const root = document.createElement('div');
    const trigger = document.createElement('button');
    trigger.setAttribute('aria-controls', 'focusout-portal');
    root.appendChild(trigger);
    Object.defineProperty(root, 'contains', {
      configurable: true,
      value: () => false,
    });
    const portal = document.createElement('div');
    portal.id = 'focusout-portal';
    const item = document.createElement('button');
    portal.appendChild(item);
    document.body.appendChild(portal);
    let revealed = false;
    handleFieldFocusOutEvent(
      { currentTarget: root, relatedTarget: item },
      () => {
        revealed = true;
      },
    );
    expect(revealed).toBe(false);
    portal.remove();
  });
});

describe('focusMovedIntoOwnedPortal', () => {
  test('returns false when related target is not an Element', () => {
    const root = document.createElement('div');
    expect(focusMovedIntoOwnedPortal(root, {} as Node)).toBe(false);
  });

  test('ignores triggers with empty aria-controls and missing portals', () => {
    const root = document.createElement('div');
    const skip = document.createElement('button');
    skip.setAttribute('aria-controls', '');
    root.appendChild(skip);
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    expect(focusMovedIntoOwnedPortal(root, outside)).toBe(false);
    outside.remove();
  });

  test('walks parentNode when Element.contains is unavailable', () => {
    const root = document.createElement('div');
    const portal = document.createElement('div');
    portal.id = 'walk-portal';
    const item = document.createElement('span');
    portal.appendChild(item);
    document.body.appendChild(portal);
    const trigger = document.createElement('button');
    trigger.setAttribute('aria-controls', 'walk-portal');
    root.appendChild(trigger);
    const originalContains = portal.contains;
    Object.defineProperty(portal, 'contains', {
      configurable: true,
      value: undefined,
    });
    try {
      expect(focusMovedIntoOwnedPortal(root, item)).toBe(true);
    } finally {
      Object.defineProperty(portal, 'contains', {
        configurable: true,
        value: originalContains,
      });
      portal.remove();
    }
  });

  test('returns true when focus moves into a portaled popup owned by the field', () => {
    const root = document.createElement('div');
    const trigger = document.createElement('button');
    trigger.setAttribute('aria-controls', 'owned-portal');
    root.appendChild(trigger);
    const portal = document.createElement('div');
    portal.id = 'owned-portal';
    const item = document.createElement('button');
    portal.appendChild(item);
    document.body.appendChild(portal);
    expect(focusMovedIntoOwnedPortal(root, item)).toBe(true);
    portal.remove();
  });
});