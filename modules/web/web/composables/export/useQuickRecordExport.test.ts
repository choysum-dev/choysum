// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { ExportMode } from '@/core/web/export/client';
import { ChoyMessage } from '@/web/web/composables/useChoyMessage';
import { fnRecorder } from '@/web/web/__tests__/mountApp';
import { useQuickRecordExport } from './useQuickRecordExport';

describe('useQuickRecordExport', () => {
  const origWarn = ChoyMessage.warning;
  const origError = ChoyMessage.error;
  const origSuccess = ChoyMessage.success;

  afterEach(() => {
    ChoyMessage.warning = origWarn;
    ChoyMessage.error = origError;
    ChoyMessage.success = origSuccess;
  });

  test('runs export with EX22 ids and downloads CSV', async () => {
    const runExport = fnRecorder(async () => ({
      csvData: new Uint8Array([1, 2, 3]),
      report: { stats: { ok: 1, error: 0, total: 1 } },
    }));
    const download = fnRecorder();
    const { runQuickExport } = useQuickRecordExport({
      model: 'partner.Partner',
      companyId: 'c1',
      ids: ['a'],
      domain: '{"And":[]}',
      fields: ['Name', 'Email'],
      runExport: runExport as any,
      downloadExportCsvBytes: download as any,
    });

    expect(await runQuickExport()).toBe(true);
    expect(runExport.calls[0]?.[0]).toEqual({
      model: 'partner.Partner',
      companyId: 'c1',
      fields: ['Name', 'Email'],
      ids: ['a'],
      domain: '',
      mode: ExportMode.DATA,
    });
    expect(download.calls[0]?.[1]).toBe('Partner.csv');
  });

  test('warns when fields are empty and does not call runExport', async () => {
    const warnings: string[] = [];
    ChoyMessage.warning = ((msg: string) => {
      warnings.push(String(msg));
    }) as typeof ChoyMessage.warning;
    const runExport = fnRecorder(async () => ({}));
    const { runQuickExport } = useQuickRecordExport({
      model: 'partner.Partner',
      companyId: 'c1',
      ids: [],
      domain: '',
      fields: [],
      runExport: runExport as any,
    });
    expect(await runQuickExport()).toBe(false);
    expect(runExport.calls.length).toBe(0);
    expect(warnings[0]).toMatch(/column/i);
  });

  test('allows empty companyId so the hub can use request-context active company', async () => {
    const runExport = fnRecorder(async () => ({
      csvData: new Uint8Array([1]),
      report: { stats: { ok: 1, error: 0, total: 1 } },
    }));
    const download = fnRecorder();
    const { runQuickExport } = useQuickRecordExport({
      model: 'base.Company',
      companyId: '',
      ids: [],
      domain: '{"And":[]}',
      fields: ['Name'],
      runExport: runExport as any,
      downloadExportCsvBytes: download as any,
    });
    expect(await runQuickExport()).toBe(true);
    expect(runExport.calls[0]?.[0]).toMatchObject({
      model: 'base.Company',
      companyId: '',
      fields: ['Name'],
    });
    expect(download.calls.length).toBe(1);
  });

  test('warns when model is blank', async () => {
    const warnings: string[] = [];
    ChoyMessage.warning = ((msg: string) => {
      warnings.push(String(msg));
    }) as typeof ChoyMessage.warning;
    const runExport = fnRecorder(async () => ({}));
    const { runQuickExport } = useQuickRecordExport({
      model: '  ',
      companyId: 'c1',
      ids: [],
      domain: '',
      fields: ['Name'],
      runExport: runExport as any,
    });
    expect(await runQuickExport()).toBe(false);
    expect(runExport.calls.length).toBe(0);
    expect(warnings[0]).toMatch(/model/i);
  });

  test('returns false while busy without re-entering run', async () => {
    const runExport = fnRecorder(async () => ({ csvData: new Uint8Array([1]) }));
    const { runQuickExport, busy } = useQuickRecordExport({
      model: 'partner.Partner',
      companyId: 'c1',
      ids: [],
      domain: '',
      fields: ['Name'],
      runExport: runExport as any,
    });
    busy.value = true;
    expect(await runQuickExport()).toBe(false);
    expect(runExport.calls.length).toBe(0);
  });

  test('success toast when only artifactRef is returned', async () => {
    const successes: string[] = [];
    ChoyMessage.success = ((msg: string) => {
      successes.push(String(msg));
    }) as typeof ChoyMessage.success;
    const runExport = fnRecorder(async () => ({
      report: { stats: { ok: 1, error: 0, total: 1 }, artifactRef: 'doc-1' },
    }));
    const { runQuickExport } = useQuickRecordExport({
      model: 'partner.Partner',
      companyId: 'c1',
      ids: [],
      domain: '',
      fields: ['Name'],
      runExport: runExport as any,
    });
    expect(await runQuickExport()).toBe(true);
    expect(successes[0]).toMatch(/finished|Export/i);
  });

  test('warns when export returns no file', async () => {
    const warnings: string[] = [];
    ChoyMessage.warning = ((msg: string) => {
      warnings.push(String(msg));
    }) as typeof ChoyMessage.warning;
    const runExport = fnRecorder(async () => ({ report: { stats: { ok: 0, error: 0, total: 0 } } }));
    const { runQuickExport } = useQuickRecordExport({
      model: 'partner.Partner',
      companyId: 'c1',
      ids: [],
      domain: '',
      fields: ['Name'],
      runExport: runExport as any,
    });
    expect(await runQuickExport()).toBe(false);
    expect(warnings[0]).toMatch(/no file/i);
  });

  test('surfaces transport errors via ChoyMessage.error', async () => {
    const errors: string[] = [];
    ChoyMessage.error = ((msg: string) => {
      errors.push(String(msg));
    }) as typeof ChoyMessage.error;
    const runExport = fnRecorder(async () => {
      throw new Error('network down');
    });
    const { runQuickExport } = useQuickRecordExport({
      model: 'partner.Partner',
      companyId: 'c1',
      ids: [],
      domain: '',
      fields: ['Name'],
      runExport: runExport as any,
    });
    expect(await runQuickExport()).toBe(false);
    expect(errors[0]).toContain('network down');
  });

  test('surfaces report errors via ChoyMessage.error', async () => {
    const errors: string[] = [];
    ChoyMessage.error = ((msg: string) => {
      errors.push(String(msg));
    }) as typeof ChoyMessage.error;
    const runExport = fnRecorder(async () => ({
      report: { stats: { ok: 0, error: 1, total: 1 }, messages: [{ text: 'boom', type_: 1 }] },
    }));
    const { runQuickExport } = useQuickRecordExport({
      model: 'partner.Partner',
      companyId: 'c1',
      ids: [],
      domain: '{}',
      fields: ['Name'],
      runExport: runExport as any,
    });
    expect(await runQuickExport()).toBe(false);
    expect(errors[0]).toMatch(/boom|error/i);
  });
});
