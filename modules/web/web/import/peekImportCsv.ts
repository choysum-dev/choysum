// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/** Max data rows shown in Import Review (header excluded). */
export const IMPORT_REVIEW_SAMPLE_ROW_LIMIT = 5;

export type PeekImportCsvResult = {
  headers: string[];
  rows: string[][];
};

/**
 * Reads a UTF-8 CSV File and returns headers plus up to `rowLimit` data rows.
 * Uses a minimal delimiter-aware split (comma / semicolon / tab from the header line).
 */
async function readFileText(file: Blob): Promise<string> {
  const anyFile = file as Blob & { text?: () => Promise<string>; arrayBuffer?: () => Promise<ArrayBuffer> };
  if (typeof anyFile.text === 'function') {
    return anyFile.text();
  }
  if (typeof anyFile.arrayBuffer === 'function') {
    const buf = await anyFile.arrayBuffer();
    return new TextDecoder('utf-8').decode(buf);
  }
  return '';
}

export async function peekImportCsv(
  file: File,
  rowLimit: number = IMPORT_REVIEW_SAMPLE_ROW_LIMIT,
): Promise<PeekImportCsvResult> {
  const text = await readFileText(file);
  const lines = splitCsvLines(text);
  if (lines.length === 0) {
    return { headers: [], rows: [] };
  }
  const delimiter = detectDelimiter(lines[0] ?? '');
  const headers = parseCsvLine(lines[0] ?? '', delimiter).map(h => h.trim());
  const rows: string[][] = [];
  const limit = Math.max(0, rowLimit);
  for (let i = 1; i < lines.length && rows.length < limit; i += 1) {
    const raw = lines[i] ?? '';
    if (!String(raw).trim()) continue;
    const cells = parseCsvLine(raw, delimiter);
    const padded = headers.map((_, idx) => String(cells[idx] ?? ''));
    rows.push(padded);
  }
  return { headers, rows };
}

function splitCsvLines(text: string): string[] {
  const normalized = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  return normalized.split('\n').filter((line, idx, all) => !(idx === all.length - 1 && line === ''));
}

function detectDelimiter(headerLine: string): string {
  const candidates = [',', ';', '\t'];
  let best = ',';
  let bestCount = -1;
  for (const d of candidates) {
    const count = parseCsvLine(headerLine, d).length;
    if (count > bestCount) {
      best = d;
      bestCount = count;
    }
  }
  return best;
}

/** Minimal RFC4180-ish line parser for preview peeks (not a full CSV library). */
function parseCsvLine(line: string, delimiter: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      continue;
    }
    if (ch === delimiter) {
      out.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out;
}
