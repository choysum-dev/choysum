// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Field, Model, type ModelCtor, type RowOf } from '@/core/service';
import type { Insertable } from '@/core/service/api/input';
import type { FieldSelection } from '@/core/service/api/selection';
import type Company from '@/base/service/models/company';
import { _lt } from '../i18n';
import { resolveLibraryCompanyId } from './_library_company';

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
}
