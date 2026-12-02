// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package dataloader

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	importcaller "github.com/choysum-dev/choysum/internal/import/caller"
	"github.com/choysum-dev/choysum/internal/import/writer/ormupsert"
	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/ettle/strcase"
	xfmt "golang.org/x/exp/errors/fmt"
	"gorm.io/gorm"
)

// ApplyFilesORM applies initdata files like ApplyFiles but persists business rows through TS ORM.
// MetaModelData mapping is still written with GORM on the same transaction as ref resolution.
func (l *Loader) ApplyFilesORM(ctx context.Context, mod *meta.Module, files []string, caller importcaller.Caller) error {
	if l == nil || l.runtimeScope == nil {
		return xfmt.Errorf("nil loader")
	}
	if mod == nil {
		return nil
	}
	if strings.TrimSpace(mod.Path) == "" {
		return xfmt.Errorf("module %s has empty Path", mod.Name)
	}
	if caller == nil {
		return xfmt.Errorf("nil caller")
	}
	return l.applyFilesORM(ctx, mod, files, caller)
}

func (l *Loader) applyFilesORM(ctx context.Context, mod *meta.Module, relPaths []string, caller importcaller.Caller) error {
	if len(relPaths) == 0 {
		return nil
	}

	batch := make([]batchRecord, 0, 64)
	cleaned := make([]string, 0, len(relPaths))
	for _, rel := range relPaths {
		rel = strings.TrimSpace(rel)
		if rel == "" {
			continue
		}
		rel = filepath.Clean(rel)
		if rel == "." {
			continue
		}
		cleaned = append(cleaned, rel)
	}
	sort.Strings(cleaned)
	for _, rel := range cleaned {
		abs := filepath.Join(mod.Path, rel)
		b, err := os.ReadFile(abs)
		if err != nil {
			return xfmt.Errorf("read data file %s: %w", abs, err)
		}
		records, err := decodeDataFileRecords(abs, mod.Name, b)
		if err != nil {
			return err
		}
		for idx, rec := range records {
			batch = append(batch, batchRecord{FileRel: rel, FilePath: abs, RecordIndex: idx, Rec: rec})
		}
	}
	if len(batch) == 0 {
		return nil
	}

	return l.withApplyTransaction(ctx, func(tx *gorm.DB) error {
		order, err := l.planBatchRecordOrder(tx, mod, batch)
		if err != nil {
			return err
		}
		now := time.Now()
		for _, idx := range order {
			br := batch[idx]
			if err := l.applyRecordORM(ctx, tx, caller, br.FilePath, br.RecordIndex, br.Rec, now); err != nil {
				return err
			}
		}
		return nil
	})
}

func (l *Loader) applyRecordORM(ctx context.Context, tx *gorm.DB, caller importcaller.Caller, filePath string, recordIndex int, rec record, now time.Time) error {
	moduleName := strings.TrimSpace(rec.Module)
	if moduleName == "" {
		return &LoadError{Kind: LoadErrorKindValidation, Code: LoadErrorCodeMissingModule, FilePath: filePath, RecordIndex: recordIndex, Message: "missing module"}
	}
	localName := strings.TrimSpace(rec.Name)
	if localName == "" {
		return &LoadError{Kind: LoadErrorKindValidation, Code: LoadErrorCodeMissingName, FilePath: filePath, RecordIndex: recordIndex, Module: moduleName, Message: "missing name"}
	}
	app, modelName, err := validateRecordTargetModel(filePath, recordIndex, rec)
	if err != nil {
		return err
	}
	modelFull := app + "." + modelName
	model, err := l.loadMetaModel(tx, app, modelName)
	if err != nil {
		return wrapLoadErrorWithCode(xfmt.Errorf("resolve model %s: %w", modelFull, err), filePath, recordIndex, rec, LoadErrorKindDB, LoadErrorCodeDBResolveModel, "resolve model")
	}
	if strings.TrimSpace(model.ModelTable) == "" {
		return &LoadError{Kind: LoadErrorKindDB, Code: LoadErrorCodeDBModelTableEmpty, FilePath: filePath, RecordIndex: recordIndex, Module: moduleName, Name: localName, Application: app, Model: modelName, Message: "model has empty model_table"}
	}

	noUpdate := false
	if rec.NoUpdate != nil {
		noUpdate = *rec.NoUpdate
	}

	vals, err := l.resolveAndMapValuesPascal(tx, filePath, recordIndex, rec, model, rec.Values)
	if err != nil {
		return err
	}
	ormModelFull := recordModelFull(rec, model)

	mapping := &modmeta.ModelData{}
	err = tx.Where("module = ? AND name = ?", moduleName, localName).First(mapping).Error
	if err != nil {
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return wrapLoadErrorWithCode(xfmt.Errorf("lookup model_data: %w", err), filePath, recordIndex, rec, LoadErrorKindDB, LoadErrorCodeDBLookupModelData, "lookup model_data")
		}

		resID, err := ormupsert.Create(ctx, caller, ormModelFull, vals)
		if err != nil {
			return wrapLoadErrorWithCode(xfmt.Errorf("orm create %s: %w", ormModelFull, err), filePath, recordIndex, rec, LoadErrorKindDB, LoadErrorCodeDBInsertRecord, "insert record")
		}

		mapping.Module = moduleName
		mapping.Name = localName
		mapping.Application = app
		mapping.ModelId = model.Id.String
		mapping.ModelName = model.Name
		mapping.ResID = resID
		mapping.NoUpdate = noUpdate
		if err := tx.Create(mapping).Error; err != nil {
			return wrapLoadErrorWithCode(xfmt.Errorf("insert model_data: %w", err), filePath, recordIndex, rec, LoadErrorKindDB, LoadErrorCodeDBInsertModelData, "insert model_data")
		}
		l.rememberRef(moduleName, localName, resID)
		return nil
	}

	l.rememberRef(moduleName, localName, mapping.ResID)
	if mapping.NoUpdate {
		return nil
	}

	if err := ormupsert.UpdateById(ctx, caller, ormModelFull, mapping.ResID, vals); err != nil {
		return wrapLoadErrorWithCode(xfmt.Errorf("orm update %s id=%s: %w", ormModelFull, mapping.ResID, err), filePath, recordIndex, rec, LoadErrorKindDB, LoadErrorCodeDBUpdateRecord, "update record")
	}

	mappingUpdates := map[string]any{}
	if mapping.Application != app {
		mappingUpdates["application"] = app
	}
	modelID := model.Id.String
	if mapping.ModelId != modelID {
		mappingUpdates["model_id"] = modelID
	}
	if mapping.ModelName != model.Name {
		mappingUpdates["model_name"] = model.Name
	}
	if noUpdate && !mapping.NoUpdate {
		mappingUpdates["no_update"] = true
	}
	if len(mappingUpdates) > 0 {
		if err := tx.Model(mapping).Updates(mappingUpdates).Error; err != nil {
			return wrapLoadErrorWithCode(xfmt.Errorf("update model_data mapping: %w", err), filePath, recordIndex, rec, LoadErrorKindDB, LoadErrorCodeDBUpdateModelDataNoUpdate, "update model_data mapping")
		}
	}
	return nil
}

func (l *Loader) resolveAndMapValuesPascal(tx *gorm.DB, filePath string, recordIndex int, rec record, model *meta.Model, values map[string]any) (map[string]any, error) {
	out := make(map[string]any, len(values))
	keys := make([]string, 0, len(values))
	for k := range values {
		k = strings.TrimSpace(k)
		if k == "" {
			continue
		}
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, fieldName := range keys {
		raw := values[fieldName]
		if fieldName == "Id" || fieldName == "CreatedAt" || fieldName == "UpdatedAt" || fieldName == "DeletedAt" {
			continue
		}

		resolved, err := l.resolveValue(tx, filePath, recordIndex, rec, "values."+fieldName, raw)
		if err != nil {
			return nil, err
		}

		if ids, ok := resolved.([]string); ok {
			cardinality := l.detectSearchCardinality(tx, recordModelFull(rec, model), fieldName, raw)
			resolved, err = enforceReferenceCardinality(ids, cardinality, filePath, recordIndex, rec, "values."+fieldName, "search")
			if err != nil {
				return nil, err
			}
		}

		resolved, err = l.normalizeTranslatedSeedValue(tx, filePath, recordIndex, rec, model, fieldName, resolved, values)
		if err != nil {
			return nil, err
		}

		out[ormFieldName(fieldName)] = resolved
	}
	return out, nil
}

func ormFieldName(fieldName string) string {
	fieldName = strings.TrimSpace(fieldName)
	if fieldName == "" {
		return fieldName
	}
	return strcase.ToPascal(strcase.ToSnake(fieldName))
}
