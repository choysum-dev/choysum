// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { BaseModel, Field, Model } from '@/core/service';
import { _lt } from '../i18n';

/** Tag master for ManyToMany and ManyToManyIds Tags widget. */
@Model('SandboxTag')
export default class SandboxTag extends BaseModel {
  /** Tag display name. */
  @Field({
    type: 'varchar',
    size: 80,
    notNull: true,
    index: 'trigram',
    string: _lt('Name', { scope: 'sandbox.model.SandboxTag.fields' }),
  })
  Name: string;

  /** Unique tag code. */
  @Field({
    type: 'varchar',
    size: 40,
    notNull: true,
    unique: true,
    index: true,
    string: _lt('Code', { scope: 'sandbox.model.SandboxTag.fields' }),
    help: _lt('Unique even among deleted tags.', {
      scope: 'sandbox.model.SandboxTag.fields',
    }),
  })
  Code: string;

  /** Whether pickers include this tag by default. */
  @Field({
    type: 'boolean',
    notNull: true,
    default: () => true,
    index: true,
    string: _lt('Active', { scope: 'sandbox.model.SandboxTag.fields' }),
    help: _lt('Inactive tags stay on existing records; default pickers hide them.', {
      scope: 'sandbox.model.SandboxTag.fields',
    }),
  })
  IsActive: boolean;
}
