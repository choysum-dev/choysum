// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { ref, unref, type MaybeRefOrGetter, toValue } from 'vue';
import {
  runExport as defaultRunExport,
  ExportMode,
  type ExportClient,
} from '@/core/web/export/client';
import {
  downloadExportCsvBytes as defaultDownloadExportCsvBytes,
  suggestExportFileName,
} from '@/core/web/export/download_csv';
import { exportReportErrorText, exportReportHasErrors } from '@/core/web/export/report';
import { normalizeExportFieldPaths } from '@/core/web/export/field_paths';
import { stripConnectErrorMessage } from '@/web/web/composables/stripConnectErrorMessage';
import { ChoyMessage } from '@/web/web/composables/useChoyMessage';
import { createTranslate } from '@/web/web/i18n';

export type UseQuickRecordExportOptions = {
  model: MaybeRefOrGetter<string>;
  companyId: MaybeRefOrGetter<string>;
  ids: MaybeRefOrGetter<string[]>;
  domain: MaybeRefOrGetter<string>;
  fields: MaybeRefOrGetter<string[]>;
  runExport?: ExportClient['runExport'];
  downloadExportCsvBytes?: typeof defaultDownloadExportCsvBytes;
};

function read<T>(source: MaybeRefOrGetter<T>): T {
  return typeof source === 'function' ? toValue(source) : unref(source);
}

/**
 * One-click list-column CSV export (EX22 scope). Does not open the wizard or apply templates.
 */
export function useQuickRecordExport(options: UseQuickRecordExportOptions) {
  const { _t } = createTranslate('web', { scope: 'web/composables/export/useQuickRecordExport' });
  const run = options.runExport ?? defaultRunExport;
  const download = options.downloadExportCsvBytes ?? defaultDownloadExportCsvBytes;
  const busy = ref(false);

  async function runQuickExport(): Promise<boolean> {
    if (busy.value) return false;

    const model = String(read(options.model) ?? '').trim();
    if (!model) {
      ChoyMessage.warning(_t('No model/store available for this action.'));
      return false;
    }

    // Prefer an explicit companyId when the host has one; otherwise leave empty so
    // ExportHub falls back to the request-context active company (same as ExportPanel).
    const companyId = String(read(options.companyId) ?? '').trim();

    const fields = normalizeExportFieldPaths(read(options.fields) ?? []);
    if (fields.length === 0) {
      ChoyMessage.warning(_t('No columns available to export.'));
      return false;
    }

    const ids = (read(options.ids) ?? []).map(String).filter(Boolean);
    const domain = ids.length > 0 ? '' : String(read(options.domain) ?? '');

    busy.value = true;
    try {
      const resp = await run({
        model,
        companyId,
        fields,
        ids,
        domain,
        mode: ExportMode.DATA,
      });
      const report = resp.report ?? null;
      if (exportReportHasErrors(report)) {
        ChoyMessage.error(exportReportErrorText(report));
        return false;
      }
      if (resp.csvData?.length) {
        download(resp.csvData, suggestExportFileName(model));
        return true;
      }
      if (report?.artifactRef) {
        ChoyMessage.success(_t('Export finished.'));
        return true;
      }
      ChoyMessage.warning(_t('Export returned no file.'));
      return false;
    } catch (err) {
      const message =
        stripConnectErrorMessage(err) || (err instanceof Error ? err.message : String(err ?? ''));
      ChoyMessage.error(message || _t('Export failed.'));
      return false;
    } finally {
      busy.value = false;
    }
  }

  return { busy, runQuickExport };
}
