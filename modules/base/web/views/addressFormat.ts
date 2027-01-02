// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { ref, watch, type Ref } from 'vue';
import { createModelStore } from '@/web/web/stores/registry';
import { registerFieldPath, unregisterFieldPath } from '@/web/web/query/utils/registry/field';
import { relationId } from './addressPicker';

/** Browse paths the inline address form needs even when display mode mounts no inputs. */
export const ADDRESS_FORM_BROWSE_PATHS = [
  'Street1',
  'Street2',
  'Zip',
  'CountryId',
  'CountryId.DisplayName',
  'CountryId.Name',
  'CountryId.Code',
  'StateId',
  'StateId.DisplayName',
  'StateId.Name',
  'StateId.Code',
  'CityId',
  'CityId.DisplayName',
  'CityId.Name',
] as const;

/** Western fallback used when Country.AddressFormat is empty. */
export const DEFAULT_ADDRESS_FORMAT =
  '%(street1)s\n%(street2)s\n%(cityname)s %(statename)s %(zip)s\n%(countryname)s';

export type AddressFieldProp = 'Street1' | 'Street2' | 'Zip' | 'CityId' | 'StateId' | 'CountryId';

export type AddressFormatValues = {
  street1?: string;
  street2?: string;
  zip?: string;
  cityname?: string;
  statename?: string;
  statecode?: string;
  countryname?: string;
  countrycode?: string;
};

const TOKEN_TO_PROP: Record<string, AddressFieldProp> = {
  street1: 'Street1',
  street2: 'Street2',
  zip: 'Zip',
  cityname: 'CityId',
  statename: 'StateId',
  statecode: 'StateId',
  countryname: 'CountryId',
  countrycode: 'CountryId',
};

const ALL_PROPS: AddressFieldProp[] = ['CountryId', 'StateId', 'CityId', 'Zip', 'Street1', 'Street2'];

const TOKEN_RE = /%\(([A-Za-z][A-Za-z0-9_]*)\)s|\{([A-Za-z][A-Za-z0-9_]*)\}/g;

const formatCache = new Map<string, string>();

type FormatLoader = (countryId: string) => Promise<string>;

let formatLoader: FormatLoader | null = null;

/** Replace the Country.AddressFormat loader in unit tests. */
export function overrideAddressFormatLoader(loader: FormatLoader | null): void {
  formatLoader = loader;
}

function resolvedFormat(format: string | null | undefined): string {
  const text = String(format || '').trim();
  return text || DEFAULT_ADDRESS_FORMAT;
}

function tokenName(match: RegExpExecArray): string {
  return String(match[1] || match[2] || '').toLowerCase();
}

/** Parse AddressFormat into ordered form rows of unique address fields. */
export function parseAddressFormat(format: string | null | undefined): AddressFieldProp[][] {
  const src = resolvedFormat(format);
  const rows: AddressFieldProp[][] = [];
  const seen = new Set<AddressFieldProp>();
  for (const line of src.split(/\r?\n/)) {
    const props: AddressFieldProp[] = [];
    TOKEN_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = TOKEN_RE.exec(line)) !== null) {
      const prop = TOKEN_TO_PROP[tokenName(match)];
      if (!prop || seen.has(prop)) continue;
      seen.add(prop);
      props.push(prop);
    }
    if (props.length) rows.push(props);
  }
  for (const prop of ALL_PROPS) {
    if (!seen.has(prop)) rows.push([prop]);
  }
  return rows.length ? rows : parseAddressFormat(DEFAULT_ADDRESS_FORMAT);
}

/** Column span for one address field inside a format row of `cols` tracks. */
export function fieldSpan(row: AddressFieldProp[], prop: AddressFieldProp, cols = 12): number {
  const width = Math.max(1, Math.floor(Number(cols) || 12));
  if ((prop === 'Street1' || prop === 'Street2') && row.length === 1) return width;
  if (row.length <= 1) return Math.min(4, width);
  if (row.length === 2) return Math.max(1, Math.floor(width / 2));
  if (row.length === 3) return Math.max(1, Math.floor(width / 3));
  return Math.max(1, Math.floor(width / Math.max(1, row.length)));
}

/** Register inline-address Browse paths before the nested Form loads. */
export function registerAddressFormBrowseFields(storeId: string): void {
  const id = String(storeId || '').trim();
  if (!id) return;
  for (const path of ADDRESS_FORM_BROWSE_PATHS) {
    registerFieldPath(id, path, { companion: true });
  }
}

/** Drop inline-address Browse paths registered for a nested store. */
export function unregisterAddressFormBrowseFields(storeId: string): void {
  const id = String(storeId || '').trim();
  if (!id) return;
  for (const path of ADDRESS_FORM_BROWSE_PATHS) {
    unregisterFieldPath(id, path);
  }
}

function relationText(value: unknown, keys: string[]): string {
  if (value == null) return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim();
  if (typeof value !== 'object') return '';
  const row = value as Record<string, unknown>;
  for (const key of keys) {
    const text = String(row[key] ?? '').trim();
    if (text) return text;
  }
  return '';
}

/** Collect AddressFormat token values from a form draft. */
export function addressFormatValues(formData: Record<string, unknown> | undefined): AddressFormatValues {
  return {
    street1: String(formData?.Street1 ?? '').trim(),
    street2: String(formData?.Street2 ?? '').trim(),
    zip: String(formData?.Zip ?? '').trim(),
    cityname: relationText(formData?.CityId, ['Name', 'DisplayName']),
    statename: relationText(formData?.StateId, ['Name', 'DisplayName']),
    statecode: relationText(formData?.StateId, ['Code']),
    countryname: relationText(formData?.CountryId, ['Name', 'DisplayName']),
    countrycode: relationText(formData?.CountryId, ['Code']),
  };
}

/** Render a postal address with Country.AddressFormat, dropping empty lines. */
export function renderAddressFormat(
  format: string | null | undefined,
  values: AddressFormatValues,
): string {
  const src = resolvedFormat(format);
  return src
    .split(/\r?\n/)
    .map(line => {
      TOKEN_RE.lastIndex = 0;
      const rendered = line.replace(TOKEN_RE, (_full, a, b) => {
        const token = String(a || b || '').toLowerCase() as keyof AddressFormatValues;
        return String(values[token] ?? '').trim();
      });
      return rendered.replace(/[ \t]+/g, ' ').trim();
    })
    .filter(Boolean)
    .join('\n');
}

async function browseCountryAddressFormat(countryId: string): Promise<string> {
  const store = createModelStore('base.Country', { storeId: 'address-format-country' });
  const row = await store.Browse(countryId, ['Id', 'AddressFormat'] as any);
  return String((row as any)?.AddressFormat || '').trim();
}

/** Load Country.AddressFormat, falling back to the western default. */
export async function loadCountryAddressFormat(countryId: string): Promise<string> {
  const id = String(countryId || '').trim();
  if (!id) return DEFAULT_ADDRESS_FORMAT;
  const cached = formatCache.get(id);
  if (cached) return cached;
  try {
    const loaded = formatLoader ? await formatLoader(id) : await browseCountryAddressFormat(id);
    const format = resolvedFormat(loaded);
    formatCache.set(id, format);
    return format;
  } catch {
    return DEFAULT_ADDRESS_FORMAT;
  }
}

/** Clear the in-memory AddressFormat cache. */
export function clearAddressFormatCache(): void {
  formatCache.clear();
}

/** Resolve the country id that should drive AddressFormat. */
export function formatCountryId(
  formData: Record<string, unknown> | undefined,
  fallbackCountryId?: unknown,
): string {
  return relationId(formData?.CountryId) || relationId(fallbackCountryId);
}

/** Keep the current Country.AddressFormat in sync with the selected country. */
export function useCountryAddressFormat(countryId: Ref<string>) {
  const addressFormat = ref(DEFAULT_ADDRESS_FORMAT);
  watch(
    countryId,
    async id => {
      const loaded = await loadCountryAddressFormat(id);
      if (countryId.value === id) {
        addressFormat.value = loaded;
      }
    },
    { immediate: true },
  );
  return addressFormat;
}
