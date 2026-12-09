// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createPinia, setActivePinia } from 'pinia';
import { handoffCache } from '@/web/web/query/utils/handoff';
import { useBreadcrumbStore } from '@/web/web/stores/breadcrumbStore';
import {
  clearOpenRecordPageTitle,
  peekOpenRecordPageTitle,
  prepareOpenRecordPage,
} from './prepareOpenRecordPage';

test('prepareOpenRecordPage: arms pending tip + title flash without handoff by default', () => {
  setActivePinia(createPinia());
  const crumbs = useBreadcrumbStore();
  crumbs.clearBreadcrumb();

  prepareOpenRecordPage({
    recordId: 'evt-1',
    record: { Id: 'evt-1', DisplayName: '示例记录 10', Name: 'n' },
  });

  expect(handoffCache.get('evt-1')).toBeUndefined();
  expect(peekOpenRecordPageTitle('evt-1')).toBe('示例记录 10');

  crumbs.resetBreadcrumb('audit', 'Events', '/audit/record-events');
  crumbs.pushBreadcrumb('Details', '/audit/record-events/evt-1');
  expect(crumbs.replaceTipPageTitle('示例记录 10', { path: '/audit/record-events/evt-1' })).toBe(
    true
  );
  expect(crumbs.breadcrumbStack[crumbs.breadcrumbStack.length - 1]?.title).toBe('示例记录 10');
  clearOpenRecordPageTitle('evt-1');
  expect(peekOpenRecordPageTitle('evt-1')).toBe('');
});

test('prepareOpenRecordPage: handoff=true seeds beginDisplay cache', () => {
  setActivePinia(createPinia());
  useBreadcrumbStore().clearBreadcrumb();

  prepareOpenRecordPage({
    recordId: 'evt-2',
    record: { Id: 'evt-2', DisplayName: 'From Row' },
    pageTitle: 'Explicit Label',
    handoff: true,
  });

  expect(peekOpenRecordPageTitle('evt-2')).toBe('Explicit Label');
  expect(handoffCache.get('evt-2')).toMatchObject({ DisplayName: 'From Row' });
  handoffCache.delete('evt-2');
  clearOpenRecordPageTitle('evt-2');
});

test('prepareOpenRecordPage: no-op without recordId', () => {
  setActivePinia(createPinia());
  prepareOpenRecordPage({ recordId: '  ', record: { Id: 'noop', DisplayName: 'x' } });
  expect(handoffCache.get('noop')).toBeUndefined();
  expect(peekOpenRecordPageTitle('noop')).toBe('');
});
