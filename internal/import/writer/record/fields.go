// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package record

// DefaultImportFields returns curated default CSV columns for a model.
// Hand-curated lists are retired: defaults are always empty. Callers auto-map
// CSV headers against the DescribeImportFields catalog by path identity.
func DefaultImportFields(model string) ([]string, error) {
	_ = model
	return nil, nil
}
