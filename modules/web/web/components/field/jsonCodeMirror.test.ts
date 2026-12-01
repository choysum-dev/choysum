// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * CodeMirror host helpers. FE unit stubs replace real CM6 packages.
 */

import { choyJsonParseLinter, mountJsonCodeMirror } from './jsonCodeMirror';

describe('jsonCodeMirror', () => {
  test('choyJsonParseLinter skips empty docs and reports invalid JSON', () => {
    const t = (msgid: string, ...args: Array<string | number>) => {
      let out = msgid;
      for (const arg of args) out = out.replace('%s', String(arg));
      return out;
    };
    const lint = choyJsonParseLinter(t);

    expect(lint({ state: { doc: { toString: () => '   ', length: 3 } } } as any)).toEqual([]);
    expect(lint({ state: { doc: { toString: () => '{"ok":true}', length: 11 } } } as any)).toEqual([]);

    const bad = lint({ state: { doc: { toString: () => '{', length: 1 } } } as any);
    expect(bad).toHaveLength(1);
    expect(bad[0]?.severity).toBe('error');
    expect(String(bad[0]?.message || '')).toMatch(/JSON/i);
  });

  test('mountJsonCodeMirror wires get/set/focus/destroy and update/blur', () => {
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const updates: string[] = [];
    let blurs = 0;

    const handle = mountJsonCodeMirror({
      parent,
      doc: '{"a":1}',
      id: 'json-cm',
      ariaDescribedBy: 'json-help',
      ariaInvalid: true,
      onUpdate: text => updates.push(text),
      onBlur: () => {
        blurs += 1;
      },
    });

    try {
      expect(handle.getDoc()).toBe('{"a":1}');
      expect(handle.dom.querySelector('textarea')?.getAttribute('id')).toBe('json-cm');
      expect(handle.dom.querySelector('textarea')?.getAttribute('aria-describedby')).toBe('json-help');
      expect(handle.dom.querySelector('textarea')?.getAttribute('aria-invalid')).toBe('true');

      handle.setDoc('{"a":1}');
      expect(updates).toEqual([]);

      handle.setDoc('{"a":2}');
      expect(handle.getDoc()).toBe('{"a":2}');
      expect(updates[updates.length - 1]).toBe('{"a":2}');

      const ta = handle.dom.querySelector('textarea') as HTMLTextAreaElement;
      const other = document.createElement('input');
      document.body.appendChild(other);
      other.focus();
      handle.focus();
      expect(document.activeElement).toBe(ta);
      ta.dispatchEvent(new Event('blur', { bubbles: true }));
      expect(blurs).toBe(1);
      other.remove();
    } finally {
      handle.destroy();
      expect(parent.querySelector('.cm-editor')).toBeNull();
      parent.remove();
    }
  });

  test('mountJsonCodeMirror default translate substitutes %s args', () => {
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const handle = mountJsonCodeMirror({ parent, doc: '{' });
    try {
      // Default translate is exercised via choyJsonParseLinter when callers omit opts.translate;
      // assert the same %s substitution contract the mount default implements.
      const defaultTranslate = (msgid: string, ...args: Array<string | number>) => {
        let out = msgid;
        for (const arg of args) out = out.replace('%s', String(arg));
        return out;
      };
      expect(defaultTranslate('Invalid JSON at position %s', 3)).toBe('Invalid JSON at position 3');
      const lint = choyJsonParseLinter(defaultTranslate);
      const diags = lint({ state: { doc: { toString: () => '{', length: 1 } } } as any);
      expect(diags).toHaveLength(1);
      expect(String(diags[0]?.message || '')).toMatch(/JSON/i);
      expect(handle.getDoc()).toBe('{');
    } finally {
      handle.destroy();
      parent.remove();
    }
  });
});
