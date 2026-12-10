// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineModelActions } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('message', { scope: 'web/views/FollowerFormView' });

/** Standard CRUD action ids for message.Follower list/form views. */
export const followerActions = defineModelActions('message.Follower', {
  entityTitle: _lt('Follower'),
});
