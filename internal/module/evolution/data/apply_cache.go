// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package dataloader

import (
	"strings"

	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/ettle/strcase"
	"gorm.io/gorm"
)

func metaModelCacheKey(app, name string) string {
	return strings.TrimSpace(app) + "\x00" + strings.TrimSpace(name)
}

func fieldCacheKey(modelID, fieldName string) string {
	return strings.TrimSpace(modelID) + "\x00" + strings.TrimSpace(fieldName)
}

func refCacheKey(module, name string) string {
	return strings.TrimSpace(module) + "\x00" + strings.TrimSpace(name)
}

// loadMetaModel returns the meta.Model for app+name, caching within this Loader.
func (l *Loader) loadMetaModel(tx *gorm.DB, app, modelName string) (*meta.Model, error) {
	app = strings.TrimSpace(app)
	modelName = strings.TrimSpace(modelName)
	key := metaModelCacheKey(app, modelName)
	if l != nil {
		l.mu.RLock()
		if cached, ok := l.metaModelCache[key]; ok {
			l.mu.RUnlock()
			return cached, nil
		}
		l.mu.RUnlock()
	}
	model := &meta.Model{}
	if err := tx.Where("application = ? AND name = ?", app, modelName).First(model).Error; err != nil {
		return nil, err
	}
	if l != nil {
		l.mu.Lock()
		if l.metaModelCache == nil {
			l.metaModelCache = make(map[string]*meta.Model)
		}
		l.metaModelCache[key] = model
		if id := strings.TrimSpace(model.Id.String); id != "" {
			if l.modelCache == nil {
				l.modelCache = make(map[string]string)
			}
			l.modelCache[strcase.ToSnake(app+"."+modelName)] = id
		}
		l.mu.Unlock()
	}
	return model, nil
}

// rememberRef stores module.name → res_id for later resolveRef hits in this apply.
func (l *Loader) rememberRef(module, name, resID string) {
	if l == nil {
		return
	}
	module = strings.TrimSpace(module)
	name = strings.TrimSpace(name)
	resID = strings.TrimSpace(resID)
	if module == "" || name == "" || resID == "" {
		return
	}
	l.mu.Lock()
	if l.refIDCache == nil {
		l.refIDCache = make(map[string]string)
	}
	l.refIDCache[refCacheKey(module, name)] = resID
	l.mu.Unlock()
}
