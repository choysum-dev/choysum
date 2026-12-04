// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

export function elementContains(ancestor: Element, node: Node): boolean {
  const contains = ancestor.contains;
  if (typeof contains === 'function') {
    return contains.call(ancestor, node);
  }
  let cur: Node | null = node;
  while (cur) {
    if (cur === ancestor) return true;
    cur = cur.parentNode;
  }
  return false;
}

/**
 * Portaled overlays (Combobox/Select content) live outside the field DOM, but
 * focus moving into a popup owned by this field is not a real blur.
 */
export function focusMovedIntoOwnedPortal(root: HTMLElement, next: Node): boolean {
  if (!(next instanceof Element)) return false;
  const triggers = root.querySelectorAll('[aria-controls]');
  for (let i = 0; i < triggers.length; i++) {
    const id = triggers[i]?.getAttribute('aria-controls');
    if (!id) continue;
    const content = document.getElementById(id);
    if (content && elementContains(content, next)) return true;
  }
  return false;
}

export function handleFieldFocusOutEvent(
  ev: Pick<FocusEvent, 'currentTarget' | 'relatedTarget'>,
  reveal: () => void,
): void {
  const root = ev.currentTarget as HTMLElement | null;
  const next = ev.relatedTarget as Node | null;
  if (root && next && root.contains(next)) return;
  if (root && next && typeof document !== 'undefined' && focusMovedIntoOwnedPortal(root, next)) return;
  reveal();
}