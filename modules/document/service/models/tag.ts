// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Field, Model, type ModelCtor, type RowOf } from '@/core/service';
import type { Insertable, Updateable } from '@/core/service/api/input';
import type { FieldSelection } from '@/core/service/api/selection';
import type { QueryCondition, SoftDeleteOptions } from '@/core/service/api/query';
import { normalizeRefId } from '@/core/service/utils/normalization';
import type Company from '@/base/service/models/company';
import { _lt } from '../i18n';
import { resolveLibraryCompanyId } from './_library_company';
import { assertTagCompanyKeepsDocuments } from './document_tag';
import { lockLibraryRows } from './_library_lock';
import DocumentTag from './document_tag';
import type BaseModelType from '@/core/service/orm/model/model';

/** Company-scoped document tag. */
@Model('Tag', { companyField: 'CompanyId' })
export default class Tag extends BaseModel {
  /** Tag display name, unique within the company. */
  @Field({
    type: 'varchar',
    size: 80,
    notNull: true,
    tracking: true,
    index: 'trigram',
    uniqueIndex: 'uidx_document_tag_company_name',
    string: _lt('Name', { scope: 'document.model.Tag.fields' }),
  })
  Name: string;

  /** Owning company. */
  @Field<Company>({
    type: 'ManyToOneId',
    relation: { targetModel: 'base.Company' },
    condition: ['IsActive', '=', true],
    size: 20,
    notNull: true,
    index: true,
    uniqueIndex: 'uidx_document_tag_company_name',
    string: _lt('Company', { scope: 'document.model.Tag.fields' }),
  })
  CompanyId: string;

  /** Fill CompanyId from the session when the client omits it. */
  static override async Create<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    value: Partial<Insertable<RowOf<C>>>,
    returnFields?: F,
  ): Promise<any> {
    const payload = { ...(value as Record<string, unknown>) };
    payload.CompanyId = resolveLibraryCompanyId(payload.CompanyId);
    return super.Create(payload as any, returnFields as any);
  }

  /** Reject a company change that would leave documents linked in another company. */
  static override async Update<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    condition: QueryCondition<RowOf<C>>,
    values: Partial<Updateable<RowOf<C>>>,
    returnFields?: F,
    options?: SoftDeleteOptions,
  ): Promise<any> {
    await lockTagCompanyUpdates(condition as QueryCondition<Tag>, values as Record<string, unknown>);
    await assertTagCompanyUpdates(condition as QueryCondition<Tag>, values as Record<string, unknown>);
    return super.Update(condition as any, values as any, returnFields as any, options);
  }

  /** Reject a company change that would leave documents linked in another company. */
  static override async UpdateById<C extends ModelCtor, F extends FieldSelection<RowOf<C>> | undefined = undefined>(
    this: C,
    id: string,
    values: Partial<Updateable<RowOf<C>>>,
    returnFields?: F,
    options?: SoftDeleteOptions,
  ): Promise<any> {
    await lockTagCompanyUpdates({ And: [['Id', '=', id]] }, values as Record<string, unknown>);
    await assertTagCompanyUpdates({ And: [['Id', '=', id]] }, values as Record<string, unknown>);
    return super.UpdateById(id, values as any, returnFields as any, options);
  }
}

async function lockTagCompanyUpdates(
  condition: QueryCondition<Tag>,
  values: Record<string, unknown>,
): Promise<void> {
  if (!Object.prototype.hasOwnProperty.call(values, 'CompanyId')) return;
  const rows = await Tag.Search(condition, { fields: ['Id'] });
  const tagIds = rows.map(row => String(row.Id || '').trim()).filter(Boolean);
  const documentIds: string[] = [];
  if (tagIds.length) {
    const joins = await DocumentTag.Search({ And: [['TagId', 'in', tagIds]] }, { fields: ['DocumentId'] });
    for (const join of joins) {
      documentIds.push(normalizeRefId(join.DocumentId) || '');
    }
  }
  const Document = (await import('./document')).default;
  await lockLibraryRows(Document as unknown as ModelCtor<BaseModelType>, documentIds, { withDeleted: true });
  await lockLibraryRows(Tag as unknown as ModelCtor<BaseModelType>, tagIds);
}

async function assertTagCompanyUpdates(
  condition: QueryCondition<Tag>,
  values: Record<string, unknown>,
): Promise<void> {
  if (!Object.prototype.hasOwnProperty.call(values, 'CompanyId')) return;
  const nextCompanyId = normalizeRefId(values.CompanyId);
  if (!nextCompanyId) return;
  const rows = await Tag.Search(condition, { fields: ['Id', 'CompanyId'] });
  for (const row of rows) {
    const id = String(row.Id || '').trim();
    if (!id || String(row.CompanyId || '').trim() === nextCompanyId) continue;
    await assertTagCompanyKeepsDocuments(id, nextCompanyId);
  }
}
