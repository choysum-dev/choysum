// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import DataTransferJob from './data_transfer_job';
import Job from './job';

export type DataTransferJobQueueStatus = {
  dataTransferJobId: string;
  jobId: string;
  queueStatus: string;
  progressDone: number;
  progressTotal: number;
  reportJson?: Record<string, unknown>;
  reportRef?: string;
};

function relationRecordId(value: unknown): string {
  if (value && typeof value === 'object' && !Array.isArray(value) && 'Id' in (value as Record<string, unknown>)) {
    return String((value as { Id?: unknown }).Id ?? '').trim();
  }
  return String(value ?? '').trim();
}

function queueStatusPayload(
  dataTransferJobId: string,
  jobId: string,
  queueStatus: string,
  row: { ProgressDone?: unknown; ProgressTotal?: unknown; ReportJson?: unknown; ReportRef?: unknown },
): DataTransferJobQueueStatus {
  return {
    dataTransferJobId,
    jobId,
    queueStatus,
    progressDone: Number(row.ProgressDone ?? 0),
    progressTotal: Number(row.ProgressTotal ?? 0),
    reportJson: (row.ReportJson as Record<string, unknown>) || undefined,
    reportRef: String(row.ReportRef || '').trim() || undefined,
  };
}

/** Joins lean DataTransferJob domain fields with task.Job queue status. */
export async function getQueueStatus(dataTransferJobId: string): Promise<DataTransferJobQueueStatus> {
  const id = String(dataTransferJobId || '').trim();
  if (!id) {
    throw new Error('dataTransferJobId is required');
  }
  const row = await DataTransferJob.Browse(id, [
    'Id',
    'JobId',
    'ProgressDone',
    'ProgressTotal',
    'ReportJson',
    'ReportRef',
  ]);
  if (!row) {
    throw new Error(`data transfer job ${id} not found`);
  }
  const jobId = relationRecordId(row.JobId);
  if (!jobId) {
    return queueStatusPayload(id, '', '', row as any);
  }
  const taskJob = await Job.GetJob(jobId, ['Id', 'Status']);
  if (!taskJob) {
    return queueStatusPayload(id, jobId, '', row as any);
  }
  return queueStatusPayload(id, jobId, String(taskJob?.Status || ''), row as any);
}
