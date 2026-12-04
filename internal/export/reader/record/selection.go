// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package record

import "strings"

type selectionNode struct {
	scalars   []string
	scalarSet map[string]struct{}
	relOrder  []string
	rels      map[string]*selectionNode
}

func newSelectionNode() *selectionNode {
	return &selectionNode{
		scalarSet: map[string]struct{}{},
		rels:      map[string]*selectionNode{},
	}
}

func (n *selectionNode) addScalar(name string) {
	if _, ok := n.scalarSet[name]; ok {
		return
	}
	n.scalarSet[name] = struct{}{}
	n.scalars = append(n.scalars, name)
}

func (n *selectionNode) child(name string) *selectionNode {
	if existing, ok := n.rels[name]; ok {
		return existing
	}
	child := newSelectionNode()
	n.rels[name] = child
	n.relOrder = append(n.relOrder, name)
	return child
}

func (n *selectionNode) addPath(parts []string) {
	if len(parts) == 0 {
		return
	}
	if len(parts) == 1 {
		n.addScalar(parts[0])
		return
	}
	n.child(parts[0]).addPath(parts[1:])
}

func (n *selectionNode) toSelection(isRoot bool) []any {
	out := make([]any, 0, len(n.scalars)+len(n.rels))
	scalars := append([]string(nil), n.scalars...)
	// Nested relation selections always carry Id so callers can join / format FK columns.
	if !isRoot {
		if _, ok := n.scalarSet["Id"]; !ok {
			scalars = append([]string{"Id"}, scalars...)
		}
	}
	for _, name := range scalars {
		out = append(out, name)
	}
	for _, rel := range n.relOrder {
		child := n.rels[rel]
		out = append(out, map[string]any{rel: child.toSelection(false)})
	}
	return out
}

func splitExportPath(field string) []string {
	field = strings.TrimSpace(field)
	if field == "" {
		return nil
	}
	raw := strings.Split(field, "/")
	parts := make([]string, 0, len(raw))
	for _, part := range raw {
		part = strings.TrimSpace(part)
		if part != "" {
			parts = append(parts, part)
		}
	}
	return parts
}

// searchSelectionFields converts export slash paths into ORM FieldSelection values.
// Same-relation leaves are merged ({CompanyId: ["Id","DisplayName"]}) so Search can
// load nested ManyToOne payloads in one shot; bare FK scalars stay when requested.
func searchSelectionFields(fields []string) []any {
	root := newSelectionNode()
	for _, field := range fields {
		parts := splitExportPath(field)
		if len(parts) == 0 {
			continue
		}
		root.addPath(parts)
	}
	return root.toSelection(true)
}
