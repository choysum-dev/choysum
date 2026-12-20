// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  isPlatformAclXmlName,
  platformAclFieldXmlName,
  platformAclMethodXmlName,
  platformAclXmlToken,
} from './platform_acl_templates';

test('platformAclXmlToken converts PascalCase host model names', () => {
  expect(platformAclXmlToken('FieldDefault')).toBe('field_default');
  expect(platformAclXmlToken('AppSetting')).toBe('app_setting');
  expect(platformAclXmlToken('PropertyDefinition')).toBe('property_definition');
  expect(platformAclXmlToken('Get')).toBe('get');
});

test('platform ACL xml names stay distinct from domain method seeds', () => {
  expect(platformAclFieldXmlName('base_user', 'FieldDefault', 'read')).toBe(
    'rfr_base_user_field_default_read'
  );
  expect(platformAclMethodXmlName('base_user', 'FieldDefault', 'Get')).toBe(
    'rma_base_user_field_default_get'
  );
  expect(isPlatformAclXmlName('rma_base_user_field_default_get')).toBe(true);
  expect(isPlatformAclXmlName('rfr_sys_admin_app_setting_write')).toBe(true);
  expect(isPlatformAclXmlName('rma_base_user_web_user_filter_search')).toBe(false);
  expect(isPlatformAclXmlName('rma_base_user_company_search')).toBe(false);
});
