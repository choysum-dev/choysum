// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

export function fieldText(value: unknown): string {
  return value == null ? '' : String(value).trim();
}

export function relationId(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim();
  if (typeof value === 'object') {
    return String((value as { Id?: unknown }).Id ?? '').trim();
  }
  return '';
}

export function userStatLabel(formData: Record<string, unknown> | undefined): string {
  const raw = formData?.UserId;
  if (raw != null && typeof raw === 'object') {
    const row = raw as { Username?: unknown; DisplayName?: unknown };
    const label = fieldText(row.Username) || fieldText(row.DisplayName);
    if (label) return label;
  }
  return relationId(raw);
}

export function shortTokenId(value: unknown): string {
  const id = fieldText(value);
  if (!id) return '';
  return id.length > 8 ? `${id.slice(0, 8)}…` : id;
}

export function tokenJtiFromForm(formData: Record<string, unknown> | undefined): string {
  return fieldText(formData?.TokenId);
}

export function accessTokenIdFromSessionForm(
  formData: Record<string, unknown> | undefined,
): string {
  return fieldText(formData?.AccessTokenId);
}