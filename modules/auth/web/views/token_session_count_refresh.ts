// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { sessionCountStatValue, shouldBlankSessionCountBeforeFetch } from './token_form_stats';

export type TokenSessionCountMutable = {
  sessionCount: { value: number | string };
  sessionCountForTokenId: { value: string };
};

export function resetTokenSessionCountDisplay(mutable: TokenSessionCountMutable): void {
  mutable.sessionCountForTokenId.value = '';
  mutable.sessionCount.value = '';
}

export type TokenSessionCountSeq = {
  bump: () => number;
  isLatest: (seq: number) => boolean;
};

export async function refreshTokenSessionCount(
  tokenId: string,
  mutable: TokenSessionCountMutable,
  seq: TokenSessionCountSeq,
  countSessions: (tokenId: string) => Promise<number>,
): Promise<void> {
  const requestSeq = seq.bump();
  if (!tokenId) {
    resetTokenSessionCountDisplay(mutable);
    return;
  }
  if (shouldBlankSessionCountBeforeFetch(tokenId, mutable.sessionCountForTokenId.value)) {
    mutable.sessionCount.value = '';
  }
  try {
    const n = Number(await countSessions(tokenId));
    if (!seq.isLatest(requestSeq)) return;
    if (!Number.isFinite(n)) {
      mutable.sessionCount.value = '';
      return;
    }
    mutable.sessionCountForTokenId.value = tokenId;
    mutable.sessionCount.value = sessionCountStatValue(n);
  } catch {
    if (!seq.isLatest(requestSeq)) return;
    mutable.sessionCount.value = '';
    if (tokenId !== mutable.sessionCountForTokenId.value) {
      mutable.sessionCountForTokenId.value = '';
    }
  }
}