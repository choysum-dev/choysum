// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { resolveChatDraftFocusable } from './chatDraftFocus';

describe('resolveChatDraftFocusable', () => {
  test('resolves textarea host, nested control, and fallback selector', () => {
    const textarea = document.createElement('textarea');
    textarea.setAttribute('data-test', 'chat-draft-fallback');
    document.body.appendChild(textarea);

    expect(resolveChatDraftFocusable(textarea, '[data-test=missing]')).toBe(textarea);

    const wrap = document.createElement('div');
    const nested = document.createElement('textarea');
    wrap.appendChild(nested);
    expect(resolveChatDraftFocusable(wrap, '[data-test=missing]')).toBe(nested);

    expect(resolveChatDraftFocusable({ $el: textarea }, '[data-test=missing]')).toBe(textarea);

    expect(resolveChatDraftFocusable(null, '[data-test=chat-draft-fallback]')).toBe(textarea);
    expect(resolveChatDraftFocusable({ $el: document.createElement('div') }, '[data-test=missing]')).toBeNull();

    textarea.remove();
  });
});