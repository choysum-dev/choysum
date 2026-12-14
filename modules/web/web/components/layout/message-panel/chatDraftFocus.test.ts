// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { resolveChatDraftFocusable } from './chatDraftFocus';

describe('resolveChatDraftFocusable', () => {
  test('resolves textarea host, nested control, and scoped root fallback', () => {
    const textarea = document.createElement('textarea');
    expect(resolveChatDraftFocusable(textarea, null)).toBe(textarea);

    const wrap = document.createElement('div');
    const nested = document.createElement('textarea');
    wrap.appendChild(nested);
    expect(resolveChatDraftFocusable(wrap, null)).toBe(nested);

    expect(resolveChatDraftFocusable({ $el: textarea }, null)).toBe(textarea);

    const scope = document.createElement('div');
    const scoped = document.createElement('textarea');
    scope.appendChild(scoped);
    expect(resolveChatDraftFocusable(null, scope)).toBe(scoped);
    expect(resolveChatDraftFocusable({ $el: document.createElement('div') }, scope)).toBe(scoped);
    expect(resolveChatDraftFocusable(null, document.createElement('div'))).toBeNull();
  });
});