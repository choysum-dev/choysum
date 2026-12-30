// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { Compute, Decimal, Field, Model } from '@/core/service';
import MessageThreadModel from '@/core/service/mixins/message_thread_model';
import { Constraint, type ConstraintContext } from '@/core/service/api/constraint';
import { Onchange } from '@/core/service/api/onchange';
import type Currency from '@/base/service/models/currency';
import type Company from '@/base/service/models/company';
import { _lt, _t } from '../i18n';
import { GrpcCode, SandboxErrCode, throwSandboxError } from '../error';
import SandboxCategory from './sandbox_category';
import SandboxLine from './sandbox_line';
import SandboxRecordCategory from './sandbox_record_category';
import SandboxRecordTag from './sandbox_record_tag';
import SandboxRecordTagChip from './sandbox_record_tag_chip';
import SandboxTag from './sandbox_tag';

const RECORD_STATES = [
  { value: 'draft', label: 'Draft' },
  { value: 'open', label: 'Open' },
  { value: 'done', label: 'Done' },
] as const;

const RECORD_STATE_VALUES = RECORD_STATES.map(s => s.value);

/** CompanyNote prefix written by CategoryId onchange (cleared only when still matching). */
const CATEGORY_NOTE_PREFIX = 'Category: ';

/**
 * Kitchen-sink record covering every ORM FieldType plus depth options
 * (translate, companyDependent, condition, Compute, related, widgets).
 */
@Model('SandboxRecord')
export default class SandboxRecord extends MessageThreadModel {
  /** Short required name stored as char. */
  @Field({
    type: 'char',
    size: 64,
    notNull: true,
    tracking: true,
    string: _lt('Char Name', { scope: 'sandbox.model.SandboxRecord.fields' }),
  })
  NameChar: string;

  /** Translatable title shown as the form heading. */
  @Field({
    type: 'varchar',
    size: 120,
    notNull: true,
    translate: true,
    tracking: true,
    index: 'trigram',
    string: _lt('Title', { scope: 'sandbox.model.SandboxRecord.fields' }),
    help: _lt('Title can be translated per language.', {
      scope: 'sandbox.model.SandboxRecord.fields',
    }),
  })
  Title: string;

  /** Unique record code. */
  @Field({
    type: 'varchar',
    size: 40,
    notNull: true,
    unique: true,
    tracking: true,
    index: true,
    string: _lt('Code', { scope: 'sandbox.model.SandboxRecord.fields' }),
    help: _lt('Unique even among deleted records.', {
      scope: 'sandbox.model.SandboxRecord.fields',
    }),
  })
  Code: string;

  /** Optional translatable notes. */
  @Field({
    type: 'text',
    translate: true,
    string: _lt('Notes', { scope: 'sandbox.model.SandboxRecord.fields' }),
  })
  Notes?: string;

  /** Optional HTML body. */
  @Field({
    type: 'html',
    string: _lt('Body HTML', { scope: 'sandbox.model.SandboxRecord.fields' }),
  })
  BodyHtml?: string;

  /** Integer that cannot be negative. */
  @Field({
    type: 'int',
    default: () => 0,
    string: _lt('Int Value', { scope: 'sandbox.model.SandboxRecord.fields' }),
    help: _lt('Must be zero or positive.', {
      scope: 'sandbox.model.SandboxRecord.fields',
    }),
  })
  IntValue?: number;

  /** Optional 64-bit integer. */
  @Field({
    type: 'bigint',
    string: _lt('Bigint Value', { scope: 'sandbox.model.SandboxRecord.fields' }),
  })
  BigintValue?: string | number;

  /** Optional floating-point number. */
  @Field({
    type: 'number',
    string: _lt('Number Value', { scope: 'sandbox.model.SandboxRecord.fields' }),
  })
  NumberValue?: number;

  /** Optional decimal with scale 4. */
  @Field({
    type: 'decimal',
    scale: 4,
    string: _lt('Decimal Value', { scope: 'sandbox.model.SandboxRecord.fields' }),
  })
  DecimalValue?: Decimal;

  /** Currency used by Amount. */
  @Field<Currency>({
    type: 'ManyToOneId',
    relation: { targetModel: 'base.Currency' },
    condition: ['IsActive', '=', true],
    size: 20,
    index: true,
    string: _lt('Currency', { scope: 'sandbox.model.SandboxRecord.fields' }),
    help: _lt('Required when Amount is set.', {
      scope: 'sandbox.model.SandboxRecord.fields',
    }),
  })
  CurrencyId?: string;

  /** Monetary amount in CurrencyId. */
  @Field({
    type: 'monetary',
    // FieldOptions defaults to BaseModel, so CurrencyId is not in the public overload.
    // @ts-expect-error currencyField is validated against this model at Model() load
    currencyField: 'CurrencyId',
    string: _lt('Amount', { scope: 'sandbox.model.SandboxRecord.fields' }),
    help: _lt('Amount is stored in the selected currency.', {
      scope: 'sandbox.model.SandboxRecord.fields',
    }),
  })
  Amount?: Decimal;

  /** Whether the record is active. */
  @Field({
    type: 'boolean',
    notNull: true,
    default: () => true,
    tracking: true,
    string: _lt('Active', { scope: 'sandbox.model.SandboxRecord.fields' }),
    help: _lt('Inactive records keep their rows. When active, Category and Tags pickers show active rows only.', {
      scope: 'sandbox.model.SandboxRecord.fields',
    }),
  })
  IsActive: boolean;

  /** List and kanban order. */
  @Field({
    type: 'int',
    notNull: true,
    default: () => 10,
    index: true,
    string: _lt('Sequence', { scope: 'sandbox.model.SandboxRecord.fields' }),
  })
  Sequence: number;

  /** Optional calendar date. */
  @Field({
    type: 'date',
    string: _lt('Date Value', { scope: 'sandbox.model.SandboxRecord.fields' }),
  })
  DateValue?: Date | string;

  /** Optional timestamp. */
  @Field({
    type: 'datetime',
    string: _lt('Datetime Value', { scope: 'sandbox.model.SandboxRecord.fields' }),
  })
  DatetimeValue?: Date | string;

  /** Optional time of day. */
  @Field({
    type: 'time',
    string: _lt('Time Value', { scope: 'sandbox.model.SandboxRecord.fields' }),
  })
  TimeValue?: Date | string;

  /**
   * Copy State into Progress when create omits Progress, so a non-draft State
   * is not rejected against the Progress column default. Null, undefined, and
   * empty Progress count as omitted.
   */
  static override async DefaultGet(value: any): Promise<any> {
    const omittedProgress =
      value == null ||
      !Object.prototype.hasOwnProperty.call(value, 'Progress') ||
      value.Progress == null ||
      value.Progress === '';
    const next = (await super.DefaultGet(value)) as Record<string, unknown>;
    if (omittedProgress) {
      next.Progress = String(next.State || 'draft');
    }
    return next;
  }

  /** Workflow state. */
  @Field({
    type: 'selection',
    selection: () => [...RECORD_STATES],
    size: 16,
    notNull: true,
    default: () => 'draft',
    tracking: true,
    index: true,
    string: _lt('State', { scope: 'sandbox.model.SandboxRecord.fields' }),
    help: _lt('Keep Progress on the same value as State.', {
      scope: 'sandbox.model.SandboxRecord.fields',
    }),
  })
  State: string;

  /** Progress mirror of State. */
  @Field({
    type: 'selection',
    selection: () => [...RECORD_STATES],
    size: 16,
    notNull: true,
    default: () => 'draft',
    string: _lt('Progress', { scope: 'sandbox.model.SandboxRecord.fields' }),
    help: _lt('Must stay equal to State.', {
      scope: 'sandbox.model.SandboxRecord.fields',
    }),
  })
  Progress: string;

  /** Optional binary attachment. */
  @Field({
    type: 'binary',
    string: _lt('Attachment', { scope: 'sandbox.model.SandboxRecord.fields' }),
  })
  Attachment?: string;

  /** Optional image. */
  @Field({
    type: 'image',
    string: _lt('Image', { scope: 'sandbox.model.SandboxRecord.fields' }),
  })
  Image?: string;

  /** Optional JSON object payload. */
  @Field({
    type: 'jsonobject',
    string: _lt('JSON Payload', { scope: 'sandbox.model.SandboxRecord.fields' }),
  })
  JsonPayload?: Record<string, unknown>;

  /** App-level properties bag. */
  @Field({
    type: 'properties',
    string: _lt('Properties', { scope: 'sandbox.model.SandboxRecord.fields' }),
  })
  Properties?: Record<string, unknown>;

  /** Per-company varchar stored against the session company. */
  @Field({
    type: 'varchar',
    size: 200,
    companyDependent: true,
    string: _lt('Company Note', { scope: 'sandbox.model.SandboxRecord.fields' }),
    help: _lt('Stored for the current company, independent of the Company field.', {
      scope: 'sandbox.model.SandboxRecord.fields',
    }),
  })
  CompanyNote?: string;

  /** Optional company reference; not row ownership. */
  @Field<Company>({
    type: 'ManyToOneId',
    relation: { targetModel: 'base.Company' },
    condition: ['IsActive', '=', true],
    size: 20,
    index: true,
    string: _lt('Company', { scope: 'sandbox.model.SandboxRecord.fields' }),
    help: _lt('Optional company reference. Company Note still follows the session company.', {
      scope: 'sandbox.model.SandboxRecord.fields',
    }),
  })
  CompanyId?: string;

  /** Primary category ManyToOne. */
  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => SandboxCategory },
    condition: ['IsActive', '=', true],
    index: true,
    string: _lt('Category', { scope: 'sandbox.model.SandboxRecord.fields' }),
    help: _lt('Default picker lists active categories only.', {
      scope: 'sandbox.model.SandboxRecord.fields',
    }),
  })
  CategoryId?: SandboxCategory;

  /** Related category name. */
  @Field({
    type: 'varchar',
    size: 100,
    related: { path: 'CategoryId.Name', store: false },
    string: _lt('Category Name', { scope: 'sandbox.model.SandboxRecord.fields' }),
  })
  readonly CategoryName?: string;

  /** Same-app ManyToOneId to category. */
  @Field<SandboxCategory>({
    type: 'ManyToOneId',
    relation: { targetModel: 'sandbox.SandboxCategory' },
    condition: ['IsActive', '=', true],
    size: 36,
    string: _lt('Category Ref', { scope: 'sandbox.model.SandboxRecord.fields' }),
  })
  CategoryRefId?: string;

  /** ManyToMany tags with a list widget. */
  @Field({
    type: 'ManyToMany',
    relation: {
      joinModel: () => SandboxRecordTag,
      targetModel: () => SandboxTag,
      joinField: 'RecordId',
      inverseJoinField: 'TagId',
    },
    condition: ['IsActive', '=', true],
    string: _lt('Tags', { scope: 'sandbox.model.SandboxRecord.fields' }),
  })
  Tags?: SandboxTag[];

  /** ManyToMany tags with a chips widget. */
  @Field({
    type: 'ManyToMany',
    relation: {
      joinModel: () => SandboxRecordTagChip,
      targetModel: () => SandboxTag,
      joinField: 'RecordId',
      inverseJoinField: 'TagId',
    },
    condition: ['IsActive', '=', true],
    string: _lt('Tag Chips', { scope: 'sandbox.model.SandboxRecord.fields' }),
  })
  TagChips?: SandboxTag[];

  /** ManyToMany categories with a tree widget. */
  @Field({
    type: 'ManyToMany',
    relation: {
      joinModel: () => SandboxRecordCategory,
      targetModel: () => SandboxCategory,
      joinField: 'RecordId',
      inverseJoinField: 'CategoryId',
    },
    condition: ['IsActive', '=', true],
    string: _lt('Categories', { scope: 'sandbox.model.SandboxRecord.fields' }),
  })
  Categories?: SandboxCategory[];

  /** ManyToManyIds tag projection. */
  @Field<SandboxTag>({
    type: 'ManyToManyIds',
    relation: { targetModel: 'sandbox.SandboxTag' },
    string: _lt('Tag Refs', { scope: 'sandbox.model.SandboxRecord.fields' }),
  })
  TagRefIds?: string[];

  /** ManyToManyIds tag table projection. */
  @Field<SandboxTag>({
    type: 'ManyToManyIds',
    relation: { targetModel: 'sandbox.SandboxTag' },
    string: _lt('Tag Ref Table', { scope: 'sandbox.model.SandboxRecord.fields' }),
  })
  TagTableRefIds?: string[];

  /** ManyToManyIds category path projection. */
  @Field<SandboxCategory>({
    type: 'ManyToManyIds',
    relation: { targetModel: 'sandbox.SandboxCategory' },
    condition: ['IsActive', '=', true],
    string: _lt('Category Path', { scope: 'sandbox.model.SandboxRecord.fields' }),
  })
  CategoryPathIds?: string[];

  /** Child lines. */
  @Field({
    type: 'OneToMany',
    relation: { targetModel: () => SandboxLine, inverseField: 'RecordId' },
    string: _lt('Lines', { scope: 'sandbox.model.SandboxRecord.fields' }),
  })
  Lines?: SandboxLine[];

  /** Computed count of persisted lines. */
  @Field({
    type: 'int',
    readonly: true,
    string: _lt('Line Count', { scope: 'sandbox.model.SandboxRecord.fields' }),
    help: _lt('Counted from saved Lines.', {
      scope: 'sandbox.model.SandboxRecord.fields',
    }),
  })
  readonly LineCount?: number;

  /** Count persisted Lines. */
  @Compute<SandboxRecord>('LineCount', { deps: ['Lines.Id'], store: false })
  computeLineCount() {
    return (this.Lines || []).filter(line => !!line?.Id).length;
  }

  /** First line by Sequence then Id. */
  @Field({
    type: 'ManyToOne',
    relation: { targetModel: () => SandboxLine },
    index: true,
    readonly: true,
    string: _lt('Primary Line', { scope: 'sandbox.model.SandboxRecord.fields' }),
    help: _lt('First saved line by Sequence, then Id.', {
      scope: 'sandbox.model.SandboxRecord.fields',
    }),
  })
  readonly PrimaryLineId?: SandboxLine;

  /** Pick the first persisted line by Sequence then Id. */
  @Compute<SandboxRecord>('PrimaryLineId', {
    deps: ['Lines.Id', 'Lines.Name', 'Lines.Sequence'],
    store: false,
  })
  computePrimaryLineId() {
    const lines = [...(this.Lines || [])]
      .filter(line => !!line?.Id)
      .sort((a, b) => {
        const seq = (a.Sequence ?? 0) - (b.Sequence ?? 0);
        if (seq !== 0) return seq;
        return String(a.Id).localeCompare(String(b.Id));
      });
    return lines[0];
  }

  /**
   * Reject a negative IntValue on Create and Update.
   */
  @Constraint<SandboxRecord>(['IntValue'])
  assertIntValueNonNegative() {
    if (this.IntValue == null) return;
    const n = Number(this.IntValue);
    if (Number.isFinite(n) && n < 0) {
      throwSandboxError(
        SandboxErrCode.INVALID_ARGUMENT,
        _t('Int Value must be zero or positive.'),
        GrpcCode.InvalidArgument,
        { field: 'IntValue' },
      );
    }
  }

  /**
   * Keep Progress aligned with State. A State-only patch copies into Progress;
   * writing both values or Progress alone rejects a mismatch. Create fills an
   * omitted Progress from State in DefaultGet before this constraint runs.
   */
  @Constraint<SandboxRecord>(['State', 'Progress'])
  static syncStateAndProgress(record: SandboxRecord, ctx: ConstraintContext<SandboxRecord>) {
    const state = String(record.State || 'draft');
    const progress = String(record.Progress || 'draft');
    const stateChanged = ctx.changedFields.has('State');
    const progressChanged = ctx.changedFields.has('Progress');
    if (stateChanged && !progressChanged) {
      record.Progress = state;
      (ctx.values as { Progress?: string }).Progress = state;
      return;
    }
    if (progress !== state) {
      throwSandboxError(
        SandboxErrCode.INVALID_ARGUMENT,
        _t('Progress must match State.'),
        GrpcCode.InvalidArgument,
        { field: 'Progress' },
      );
    }
  }

  /**
   * Narrow or widen Category/Tags pickers from Active; warn when inactive.
   */
  @Onchange<SandboxRecord>('IsActive')
  OnchangeIsActive() {
    const activeOnly = this.IsActive !== false;
    const domain = activeOnly
      ? (['IsActive', '=', true] as const)
      : (['IsActive', 'in', [true, false]] as const);
    const fields = ['CategoryId', 'CategoryRefId', 'Tags', 'TagChips', 'Categories'] as const;
    return {
      condition: fields.map(field => ({ field, condition: [...domain] })),
      // Onchange messages must be plain strings (engine drops non-string message values).
      ...(activeOnly
        ? {}
        : {
            messages: [
              {
                level: 'warn' as const,
                message: _t('Inactive record: Category/Tags pickers also include inactive rows.'),
              },
            ],
          }),
    };
  }

  /**
   * Mirror State into Progress; keep full Progress options and disable invalid clicks.
   */
  @Onchange<SandboxRecord>('State')
  OnchangeState() {
    const state = String(this.State || 'draft');
    this.Progress = state;

    const all = [...RECORD_STATE_VALUES];
    let disabled: string[] = [];
    let messages: Array<{ level: 'warn'; message: string }> | undefined;
    if (state === 'draft') {
      // Draft cannot jump to terminal done in one click.
      disabled = ['done'];
    } else if (state === 'done') {
      disabled = all.filter(v => v !== 'done');
      messages = [
        {
          level: 'warn',
          message: _t('Record marked done; Progress is locked to done.'),
        },
      ];
    }

    return {
      selection: [
        {
          field: 'Progress',
          selection: all,
          ...(disabled.length ? { disabled } : {}),
        },
      ],
      ...(messages ? { messages } : {}),
    };
  }

  /**
   * Clear Amount when currency is cleared; seed Amount when currency is set and Amount empty.
   */
  @Onchange<SandboxRecord>('CurrencyId')
  OnchangeCurrencyId() {
    const currency = String(this.CurrencyId || '').trim();
    if (!currency) {
      (this as { Amount?: Decimal | null }).Amount = null;
      return;
    }
    if (isEmptyAmount(this.Amount)) {
      this.Amount = new Decimal('10');
    }
  }

  /**
   * Write CompanyNote from Category.Name; clear only when note still matches the prefix.
   */
  @Onchange<SandboxRecord>('CategoryId', { reads: ['CategoryId.Name'] })
  OnchangeCategoryId() {
    const cat = this.CategoryId as { Name?: unknown } | null | undefined;
    const name = cat && cat.Name != null ? String(cat.Name).trim() : '';
    const note = String(this.CompanyNote || '');
    if (!name) {
      if (note.startsWith(CATEGORY_NOTE_PREFIX)) {
        this.CompanyNote = undefined;
      }
      return;
    }
    this.CompanyNote = `${CATEGORY_NOTE_PREFIX}${name}`;
  }

  /**
   * Field-scoped hard error for a negative IntValue (inline fieldErrors; skips value patch).
   */
  @Onchange<SandboxRecord>('IntValue')
  OnchangeIntValue() {
    const n = Number(this.IntValue);
    if (Number.isFinite(n) && n < 0) {
      return {
        messages: [
          {
            level: 'error' as const,
            field: 'IntValue' as const,
            message: _t('Int Value must be zero or positive.'),
          },
        ],
      };
    }
  }
}

function isEmptyAmount(amount: unknown): boolean {
  if (amount == null || amount === '') return true;
  return String(amount).trim() === '';
}
