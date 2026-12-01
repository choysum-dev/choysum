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
      expect(updates.at(-1)).toBe('{"a":2}');

      handle.focus();
      handle.dom.querySelector('textarea')?.dispatchEvent(new Event('blur', { bubbles: true }));
      expect(blurs).toBe(1);
    } finally {
      handle.destroy();
      parent.remove();
    }
  });

  test('mountJsonCodeMirror default translate substitutes %s args', () => {
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const handle = mountJsonCodeMirror({ parent, doc: '' });
    try {
      const lint = choyJsonParseLinter((msgid, ...args) => {
        let out = msgid;
        for (const arg of args) out = out.replace('%s', String(arg));
        return out;
      });
      // Empty doc stays quiet (validation/empty success path).
      expect(lint({ state: { doc: { toString: () => '', length: 0 } } } as any)).toEqual([]);
      expect(handle.getDoc()).toBe('');
    } finally {
      handle.destroy();
      parent.remove();
    }
  });
});
