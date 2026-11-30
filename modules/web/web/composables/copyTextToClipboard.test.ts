// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { fnRecorder } from '@/web/web/__tests__/mountApp';
import { copyTextToClipboard } from './copyTextToClipboard';

test('copyTextToClipboard writes trimmed text', async () => {
  const writeText = fnRecorder(async () => undefined);
  const g = globalThis as { navigator?: { clipboard?: { writeText?: unknown } } };
  const prev = g.navigator;
  g.navigator = { clipboard: { writeText } };
  try {
    await copyTextToClipboard('  hello  ');
    expect(writeText.calls.length).toBe(1);
    expect(writeText.calls[0]?.[0]).toBe('hello');
  } finally {
    g.navigator = prev;
  }
});

test('copyTextToClipboard no-ops on blank input', async () => {
  const writeText = fnRecorder(async () => undefined);
  const g = globalThis as { navigator?: { clipboard?: { writeText?: unknown } } };
  const prev = g.navigator;
  g.navigator = { clipboard: { writeText } };
  try {
    await copyTextToClipboard('   ');
    await copyTextToClipboard(null);
    expect(writeText.calls.length).toBe(0);
  } finally {
    g.navigator = prev;
  }
});

test('copyTextToClipboard throws when clipboard API missing', async () => {
  const g = globalThis as { navigator?: { clipboard?: { writeText?: unknown } } };
  const prev = g.navigator;
  g.navigator = { clipboard: {} };
  try {
    let threw = false;
    try {
      await copyTextToClipboard('x');
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
  } finally {
    g.navigator = prev;
  }
});
