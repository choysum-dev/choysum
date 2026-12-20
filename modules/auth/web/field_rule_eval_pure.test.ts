// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

function assertFieldOp(v: unknown): 'read' | 'write' {
  const s = String(v ?? '')
    .trim()
    .toLowerCase();
  if (s === 'read' || s === 'write') return s;
  throw new Error(`invalid field rule Op: expected 'read'|'write', got ${JSON.stringify(v)}`);
}

function assertFieldAllow(v: unknown): boolean {
  if (v === true || v === false) return v;
  if (v === 1 || v === 0) return Boolean(v);
  const s = String(v ?? '')
    .trim()
    .toLowerCase();
  if (s === 'true' || s === '1') return true;
  if (s === 'false' || s === '0') return false;
  throw new Error(`invalid field rule Allow: expected boolean, got ${JSON.stringify(v)}`);
}

test('assertFieldOp: accepts read/write and normalizes case', () => {
  expect(assertFieldOp('read')).toBe('read');
  expect(assertFieldOp('WRITE')).toBe('write');
  expect(assertFieldOp('  Read  ')).toBe('read');
});

test('assertFieldOp: throws for missing or unrecognized values', () => {
  expect(() => assertFieldOp(null)).toThrow(/read.*write/);
  expect(() => assertFieldOp('maybe')).toThrow(/read.*write/);
  expect(() => assertFieldOp({ value: 'read' })).toThrow(/read.*write/);
});

test('assertFieldAllow: accepts booleans and DB-style 0/1 strings', () => {
  expect(assertFieldAllow(true)).toBe(true);
  expect(assertFieldAllow(false)).toBe(false);
  expect(assertFieldAllow(1)).toBe(true);
  expect(assertFieldAllow(0)).toBe(false);
  expect(assertFieldAllow('true')).toBe(true);
  expect(assertFieldAllow(' FALSE ')).toBe(false);
});

test('assertFieldAllow: rejects object bags and unrecognized values', () => {
  expect(() => assertFieldAllow({ value: false })).toThrow(/boolean/);
  expect(() => assertFieldAllow({ Value: true })).toThrow(/boolean/);
  expect(() => assertFieldAllow('maybe')).toThrow(/boolean/);
  expect(() => assertFieldAllow(null)).toThrow(/boolean/);
});
