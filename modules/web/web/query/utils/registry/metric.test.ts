// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { _debugMetrics, clearMetricsByStore, exportMetrics, registerMetric, unregisterMetric } from './metric';

test('registerMetric: count without alias uses __count key', () => {
  const storeId = 'demo.Task:metric-count';
  clearMetricsByStore(storeId);
  registerMetric(storeId, { field: 'Id', agg: 'COUNT' });
  const metrics = exportMetrics(storeId);
  expect(metrics).toHaveLength(1);
  expect(metrics[0].field).toBe('Id');
  expect(metrics[0].agg).toBe('count');
  expect(metrics[0].alias).toBeUndefined();
  expect(_debugMetrics(storeId).map(m => m.key)).toEqual(['__count']);
  clearMetricsByStore(storeId);
});

test('registerMetric: duplicate registration increases refCount', () => {
  const storeId = 'demo.Task:metric-dup';
  clearMetricsByStore(storeId);
  registerMetric(storeId, { field: 'Amount', agg: 'sum', alias: 'total' });
  registerMetric(storeId, { field: 'Amount', agg: 'sum', alias: 'total' });
  unregisterMetric(storeId, { field: 'Amount', agg: 'sum', alias: 'total' });
  expect(exportMetrics(storeId)).toEqual([{ field: 'Amount', agg: 'sum', alias: 'total' }]);
  unregisterMetric(storeId, { field: 'Amount', agg: 'sum', alias: 'total' });
  expect(exportMetrics(storeId)).toEqual([]);
});

test('registerMetric: alias wins as export key over field__agg', () => {
  const storeId = 'demo.Task:metric-alias';
  clearMetricsByStore(storeId);
  registerMetric(storeId, { field: 'Qty', agg: 'avg', alias: 'avg_qty' });
  expect(exportMetrics(storeId)[0].alias).toBe('avg_qty');
  expect(_debugMetrics(storeId).map(m => m.key)).toEqual(['avg_qty']);
  clearMetricsByStore(storeId);
});
