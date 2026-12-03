// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { appendExportPath, moveExportPath, removeExportPath } from './exportPathsSelection';

describe('exportPathsSelection', () => {
  test('appendExportPath dedupes and preserves order', () => {
    expect(appendExportPath(['Name'], 'Email')).toEqual(['Name', 'Email']);
    expect(appendExportPath(['Name', 'Email'], 'Email')).toEqual(['Name', 'Email']);
    expect(appendExportPath([], '  ')).toEqual([]);
  });

  test('removeExportPath drops the matching path', () => {
    expect(removeExportPath(['Name', 'Email'], 'Name')).toEqual(['Email']);
    expect(removeExportPath(['Name'], 'Missing')).toEqual(['Name']);
  });

  test('moveExportPath reorders', () => {
    expect(moveExportPath(['A', 'B', 'C'], 2, 0)).toEqual(['C', 'A', 'B']);
    expect(moveExportPath(['A', 'B'], 0, 0)).toEqual(['A', 'B']);
  });
});
