// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { peekImportCsv } from './peekImportCsv';

function makeFile(contents: string, name = 'sample.csv'): File {
  const g = globalThis as any;
  if (typeof g.File !== 'function') {
    g.Blob =
      g.Blob ||
      class Blob {
        parts: unknown[];
        constructor(parts: unknown[] = []) {
          this.parts = parts;
        }
        async arrayBuffer(): Promise<ArrayBuffer> {
          const text = this.parts.map(p => String(p ?? '')).join('');
          const bytes = new Uint8Array(text.length);
          for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i) & 0xff;
          return bytes.buffer;
        }
      };
    g.File = class File extends g.Blob {
      name: string;
      constructor(parts: unknown[], fileName: string) {
        super(parts);
        this.name = fileName || '';
      }
    };
  }
  return new g.File([contents], name, { type: 'text/csv' });
}

describe('peekImportCsv', () => {
  test('parses headers and sample rows with comma delimiter', async () => {
    const file = makeFile('Name,Code\nAlpha,A1\nBeta,B2\nGamma,G3\n');
    const peeked = await peekImportCsv(file, 2);
    expect(peeked.headers).toEqual(['Name', 'Code']);
    expect(peeked.rows).toEqual([
      ['Alpha', 'A1'],
      ['Beta', 'B2'],
    ]);
  });

  test('supports quoted commas', async () => {
    const file = makeFile('Name,Note\n"A, B",ok\n');
    const peeked = await peekImportCsv(file);
    expect(peeked.headers).toEqual(['Name', 'Note']);
    expect(peeked.rows).toEqual([['A, B', 'ok']]);
  });

  test('returns empty for blank file', async () => {
    const peeked = await peekImportCsv(makeFile(''));
    expect(peeked).toEqual({ headers: [], rows: [] });
  });

  test('decodes arrayBuffer when text() is missing and unescapes doubled quotes', async () => {
    const g = globalThis as any;
    if (typeof g.TextDecoder !== 'function') {
      g.TextDecoder = class TextDecoder {
        decode(buf: ArrayBuffer): string {
          const bytes = new Uint8Array(buf);
          let out = '';
          for (let i = 0; i < bytes.length; i += 1) out += String.fromCharCode(bytes[i]!);
          return out;
        }
      };
    }
    const text = 'Name,Note\n"Say ""hi""",ok\n';
    const bytes = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i += 1) bytes[i] = text.charCodeAt(i) & 0xff;
    const peeked = await peekImportCsv({
      arrayBuffer: async () => bytes.buffer,
    } as File);
    expect(peeked.headers).toEqual(['Name', 'Note']);
    expect(peeked.rows).toEqual([['Say "hi"', 'ok']]);
  });

  test('returns empty when the blob cannot be read', async () => {
    const peeked = await peekImportCsv({} as File);
    expect(peeked).toEqual({ headers: [], rows: [] });
  });
});
