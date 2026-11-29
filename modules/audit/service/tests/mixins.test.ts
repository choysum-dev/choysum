// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import PolymorphicRecordModel from '@/core/service/mixins/polymorphic_record_model';
import RecordEvent from '../models/record_event';

test('RecordEvent extends core PolymorphicRecordModel and exposes SearchByRecord', () => {
  expect(typeof RecordEvent.SearchByRecord).toBe('function');
  expect(RecordEvent.prototype instanceof PolymorphicRecordModel).toBe(true);
  expect((RecordEvent as any).polymorphicOrderByField()).toBe('CreatedAt');
});
