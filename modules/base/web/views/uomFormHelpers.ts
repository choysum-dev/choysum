// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

export type UoMFactorPreviewInput = {
  unitName?: unknown;
  factor?: unknown;
  isReference?: unknown;
  referenceName?: unknown;
  hasCategory?: boolean;
};

function text(value: unknown): string {
  return String(value ?? '').trim();
}

function factorText(value: unknown): string {
  if (value == null || value === '') return '';
  if (typeof value === 'object' && value && 'toString' in value) {
    return String((value as { toString: () => string }).toString()).trim();
  }
  return String(value).trim();
}

/** Read-only conversion caption for the UoM form. Empty when the draft is incomplete. */
export function uomFactorPreviewText(input: UoMFactorPreviewInput): {
  kind: 'need-category' | 'need-reference' | 'reference' | 'factor' | 'incomplete';
  unitName: string;
  factor: string;
  referenceName: string;
} {
  if (!input.hasCategory) {
    return { kind: 'need-category', unitName: '', factor: '', referenceName: '' };
  }
  const unitName = text(input.unitName);
  const referenceName = text(input.referenceName);
  const factor = factorText(input.factor);
  const isReference = input.isReference === true;
  if (!referenceName && !isReference) {
    return { kind: 'need-reference', unitName, factor, referenceName };
  }
  if (isReference) {
    return { kind: 'reference', unitName, factor: factor || '1', referenceName: referenceName || unitName };
  }
  if (!unitName || !factor || !referenceName) {
    return { kind: 'incomplete', unitName, factor, referenceName };
  }
  return { kind: 'factor', unitName, factor, referenceName };
}

export function relationId(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim();
  if (value && typeof value === 'object') return String((value as { Id?: unknown }).Id ?? '').trim();
  return '';
}
