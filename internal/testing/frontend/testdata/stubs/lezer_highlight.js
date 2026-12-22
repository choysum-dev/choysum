// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

/** FE unit stub for `@lezer/highlight`. */

function tag(name) {
  return { name: name };
}

export const tags = {
  propertyName: tag('propertyName'),
  string: tag('string'),
  number: tag('number'),
  bool: tag('bool'),
  null: tag('null'),
  lineComment: tag('lineComment'),
  blockComment: tag('blockComment'),
  brace: tag('brace'),
  squareBracket: tag('squareBracket'),
  separator: tag('separator'),
  punctuation: tag('punctuation'),
};
