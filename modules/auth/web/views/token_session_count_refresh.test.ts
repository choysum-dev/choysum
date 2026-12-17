// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  refreshTokenSessionCount,
  resetTokenSessionCountDisplay,
  type TokenSessionCountMutable,
} from './token_session_count_refresh';

function makeMutable(): TokenSessionCountMutable {
  return {
    sessionCount: { value: '' },
    sessionCountForTokenId: { value: '' },
  };
}

function makeSeq(): { bump: () => number; isLatest: (n: number) => boolean } {
  let latest = 0;
  return {
    bump: () => {
      latest += 1;
      return latest;
    },
    isLatest: (n: number) => n === latest,
  };
}

test('resetTokenSessionCountDisplay clears count and token id marker', () => {
  const mutable = makeMutable();
  mutable.sessionCount.value = 2;
  mutable.sessionCountForTokenId.value = 'tok';
  resetTokenSessionCountDisplay(mutable);
  expect(mutable.sessionCount.value).toBe('');
  expect(mutable.sessionCountForTokenId.value).toBe('');
});

test('refreshTokenSessionCount clears on empty tokenId', async () => {
  const mutable = makeMutable();
  mutable.sessionCount.value = 3;
  mutable.sessionCountForTokenId.value = 'old';
  const seq = makeSeq();
  await refreshTokenSessionCount('', mutable, seq, async () => 1);
  expect(String(mutable.sessionCount.value)).toBe('');
  expect(mutable.sessionCountForTokenId.value).toBe('');
});

test('refreshTokenSessionCount applies count and blanks when switching token', async () => {
  const mutable = makeMutable();
  const seq = makeSeq();
  await refreshTokenSessionCount('tok-a', mutable, seq, async () => 2);
  expect(mutable.sessionCount.value).toBe(2);
  expect(mutable.sessionCountForTokenId.value).toBe('tok-a');

  let fail = true;
  await refreshTokenSessionCount('tok-b', mutable, seq, async () => {
    if (fail) throw new Error('down');
    return 0;
  });
  expect(mutable.sessionCount.value).toBe('');

  fail = false;
  await refreshTokenSessionCount('tok-b', mutable, seq, async () => 0);
  expect(mutable.sessionCount.value).toBe(0);
});

test('refreshTokenSessionCount does not pin token id on non-finite count', async () => {
  const mutable = makeMutable();
  const seq = makeSeq();
  await refreshTokenSessionCount('tok-a', mutable, seq, async () => Number.NaN);
  expect(mutable.sessionCount.value).toBe('');
  expect(mutable.sessionCountForTokenId.value).toBe('');

  await refreshTokenSessionCount('tok-a', mutable, seq, async () => 1);
  expect(mutable.sessionCountForTokenId.value).toBe('tok-a');
  expect(mutable.sessionCount.value).toBe(1);
});

test('refreshTokenSessionCount ignores stale responses', async () => {
  const mutable = makeMutable();
  let latest = 0;
  const seq = {
    bump: () => {
      latest += 1;
      return latest;
    },
    isLatest: (n: number) => n === latest,
  };
  const first = refreshTokenSessionCount('tok-a', mutable, seq, async () => {
    await new Promise<void>(resolve => queueMicrotask(() => resolve()));
    return 9;
  });
  await refreshTokenSessionCount('tok-b', mutable, seq, async () => 1);
  await first;
  expect(mutable.sessionCount.value).toBe(1);
  expect(mutable.sessionCountForTokenId.value).toBe('tok-b');
});