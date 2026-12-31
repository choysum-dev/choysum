// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Field, Model } from '@/core/service';
import { Constraint } from '@/core/service/api/constraint';
import { Onchange } from '@/core/service/api/onchange';
import { _lt } from '../i18n';
import SandboxRecord from './sandbox_record';

const LINE_STATES = [
  { value: 'todo', label: 'Todo' },
  { value: 'doing', label: 'Doing' },
  { value: 'done', label: 'Done' },
] as const;

/** OneToMany line belonging to a sandbox record. */
@Model('SandboxLine')
export default class SandboxLine extends BaseModel {
  /** Parent record. Physical delete of the record removes the line. */
  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => SandboxRecord, onDelete: 'CASCADE' },
    notNull: true,
    index: true,
    string: _lt('Record', { scope: 'sandbox.model.SandboxLine.fields' }),
  })
  RecordId: SandboxRecord;

  /** Line display name. */
  @Field({
    type: 'varchar',
    size: 120,
    notNull: true,
    string: _lt('Name', { scope: 'sandbox.model.SandboxLine.fields' }),
  })
  Name: string;

  /** Quantity stored after write-path clamping. */
  @Field({
    type: 'int',
    notNull: true,
    default: () => 1,
    string: _lt('Quantity', { scope: 'sandbox.model.SandboxLine.fields' }),
    help: _lt('Saved values are kept between 1 and 999.', {
      scope: 'sandbox.model.SandboxLine.fields',
    }),
  })
  Quantity: number;

  /** Line workflow state. */
  @Field({
    type: 'selection',
    selection: () => [...LINE_STATES],
    size: 16,
    notNull: true,
    default: () => 'todo',
    index: true,
    string: _lt('State', { scope: 'sandbox.model.SandboxLine.fields' }),
  })
  State: string;

  /** Display order within the parent record. */
  @Field({
    type: 'int',
    notNull: true,
    default: () => 10,
    index: true,
    string: _lt('Sequence', { scope: 'sandbox.model.SandboxLine.fields' }),
  })
  Sequence: number;

  /**
   * Clamp Quantity into 1…999 and drop fractional parts before persist.
   * Non-finite values become 1.
   */
  @Constraint<SandboxLine>(['Quantity'])
  clampQuantity() {
    const raw = Number(this.Quantity);
    const qty = Number.isFinite(raw) ? Math.trunc(raw) : 1;
    if (qty < 1) {
      this.Quantity = 1;
      return;
    }
    if (qty > 999) {
      this.Quantity = 999;
      return;
    }
    this.Quantity = qty;
  }

  /**
   * Silently clamp Quantity to 1…999 (correction without notification).
   */
  @Onchange<SandboxLine>('Quantity')
  OnchangeQuantity() {
    this.clampQuantity();
  }
}
