// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package dataloader

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"sort"
	"strconv"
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
	// Keep choysum.data / caller order (manifest order); do not lexicographically resort.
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
		l.clearPendingLanguageCodes()
		topoStarted := time.Now()
		order, err := l.planBatchRecordOrder(tx, mod, batch)
		if err != nil {
			return err
		}
		topoMs := time.Since(topoStarted).Milliseconds()

		var prepareNs, ormMs, mappingMs, updateNs int64
		var createManyCalls, createCalls, updateCalls, createManyRows int
		flushCalls := map[string]int{}
		flushRows := map[string]int{}
		flushSingles := map[string]int{}
		singleByModel := map[string]int{}
		ormByModel := map[string]int64{}
		pending := make([]preparedORMCreate, 0, 8)
		flush := func(reason string) error {
			if len(pending) == 0 {
				return nil
			}
			n := len(pending)
			modelFull := pending[0].ormModelFull
			ormDelta, mapDelta, err := l.flushPreparedCreatesTimed(ctx, tx, caller, pending)
			ormMs += ormDelta
			mappingMs += mapDelta
			ormByModel[modelFull] += ormDelta
			flushCalls[reason]++
			flushRows[reason] += n
			if n == 1 {
				createCalls++
				flushSingles[reason]++
				singleByModel[modelFull]++
			} else {
				createManyCalls++
				createManyRows += n
			}
			if l.runtimeScope != nil && l.runtimeScope.Logger() != nil {
				l.runtimeScope.Logger().Debug("initdata apply orm flush",
					"module", mod.Name,
					"reason", reason,
					"model", modelFull,
					"rows", n,
					"orm_ms", ormDelta,
					"mapping_ms", mapDelta,
				)
			}
			pending = pending[:0]
			return err
		}
		for _, idx := range order {
			br := batch[idx]
			// CreateMany cannot satisfy refs until Ids exist; flush deps first.
			if len(pending) > 0 && recordRefsPendingCreates(br.Rec, pending) {
				if err := flush("ref_dep"); err != nil {
					return err
				}
			}
			prepStarted := time.Now()
			prep, err := l.prepareRecordORM(tx, br.FilePath, br.RecordIndex, br.Rec)
			prepareNs += time.Since(prepStarted).Nanoseconds()
			if err != nil {
				_ = flush("error")
				return err
			}
			if prep.existing {
				if err := flush("existing"); err != nil {
					return err
				}
				updStarted := time.Now()
				if err := l.applyPreparedExisting(ctx, tx, caller, prep); err != nil {
					return err
				}
				updateNs += time.Since(updStarted).Nanoseconds()
				updateCalls++
				continue
			}
			if len(pending) > 0 && pending[0].ormModelFull != prep.ormModelFull {
				if err := flush("model_switch"); err != nil {
					return err
				}
			}
			pending = append(pending, preparedORMCreate{
				filePath:     prep.filePath,
				recordIndex:  prep.recordIndex,
				rec:          prep.rec,
				moduleName:   prep.moduleName,
				localName:    prep.localName,
				app:          prep.app,
				modelName:    prep.modelName,
				ormModelFull: prep.ormModelFull,
				model:        prep.model,
				vals:         prep.vals,
				noUpdate:     prep.noUpdate,
			})
			// In-flight Language.Code is visible to later translated-seed checks
			// without flushing the CreateMany run early.
			if strings.EqualFold(prep.modelName, "Language") {
				if code, ok := prep.vals["Code"].(string); ok {
					l.rememberPendingLanguageCode(code)
				}
			}
		}
		if err := flush("end"); err != nil {
			return err
		}
		if l.runtimeScope != nil && l.runtimeScope.Logger() != nil {
			l.runtimeScope.Logger().Info("initdata apply orm timing",
				"module", mod.Name,
				"records", len(batch),
				"topo_ms", topoMs,
				"prepare_ms", prepareNs/int64(time.Millisecond),
				"orm_ms", ormMs,
				"update_ms", updateNs/int64(time.Millisecond),
				"mapping_ms", mappingMs,
				"create_calls", createCalls,
				"create_many_calls", createManyCalls,
				"create_many_rows", createManyRows,
				"update_calls", updateCalls,
				"flush_ref_dep", flushCalls["ref_dep"],
				"flush_ref_dep_rows", flushRows["ref_dep"],
				"flush_ref_dep_singles", flushSingles["ref_dep"],
				"flush_model_switch", flushCalls["model_switch"],
				"flush_model_switch_rows", flushRows["model_switch"],
				"flush_model_switch_singles", flushSingles["model_switch"],
				"flush_existing", flushCalls["existing"],
				"flush_existing_rows", flushRows["existing"],
				"flush_existing_singles", flushSingles["existing"],
				"flush_end", flushCalls["end"],
				"flush_end_rows", flushRows["end"],
				"flush_end_singles", flushSingles["end"],
				"single_models", formatSingleModelCounts(singleByModel),
				"orm_by_model", formatSingleModelCounts(intMapFromInt64(ormByModel)),
			)
		}
		return nil
	})
}

func recordRefsPendingCreates(rec record, pending []preparedORMCreate) bool {
	if len(pending) == 0 {
		return false
	}
	keys := make(map[string]struct{}, len(pending))
	for _, p := range pending {
		keys[p.moduleName+"."+p.localName] = struct{}{}
	}
	for _, occ := range collectRefOccurrences(rec.Values) {
		mod, localName, err := splitRef(occ.Ref)
		if err != nil {
			continue
		}
		if _, ok := keys[mod+"."+localName]; ok {
			return true
		}
	}
	return false
}

// formatSingleModelCounts returns "model:n,..." sorted by count desc then model name.
func formatSingleModelCounts(counts map[string]int) string {
	if len(counts) == 0 {
		return ""
	}
	type pair struct {
		model string
		n     int
	}
	pairs := make([]pair, 0, len(counts))
	for model, n := range counts {
		pairs = append(pairs, pair{model: model, n: n})
	}
	sort.Slice(pairs, func(i, j int) bool {
		if pairs[i].n != pairs[j].n {
			return pairs[i].n > pairs[j].n
		}
		return pairs[i].model < pairs[j].model
	})
	parts := make([]string, 0, len(pairs))
	for _, p := range pairs {
		parts = append(parts, p.model+":"+strconv.Itoa(p.n))
	}
	return strings.Join(parts, ",")
}

func intMapFromInt64(in map[string]int64) map[string]int {
	if len(in) == 0 {
		return nil
	}
	out := make(map[string]int, len(in))
	for k, v := range in {
		out[k] = int(v)
	}
	return out
}

type preparedORMRecord struct {
	filePath     string
	recordIndex  int
	rec          record
	moduleName   string
	localName    string
	app          string
	modelName    string
	ormModelFull string
	model        *meta.Model
	vals         map[string]any
	noUpdate     bool
	existing     bool
	mapping      *modmeta.ModelData
}

type preparedORMCreate struct {
	filePath     string
	recordIndex  int
	rec          record
	moduleName   string
	localName    string
	app          string
	modelName    string
	ormModelFull string
	model        *meta.Model
	vals         map[string]any
	noUpdate     bool
}

func (l *Loader) prepareRecordORM(tx *gorm.DB, filePath string, recordIndex int, rec record) (*preparedORMRecord, error) {
	moduleName := strings.TrimSpace(rec.Module)
	if moduleName == "" {
		return nil, &LoadError{Kind: LoadErrorKindValidation, Code: LoadErrorCodeMissingModule, FilePath: filePath, RecordIndex: recordIndex, Message: "missing module"}
	}
	localName := strings.TrimSpace(rec.Name)
	if localName == "" {
		return nil, &LoadError{Kind: LoadErrorKindValidation, Code: LoadErrorCodeMissingName, FilePath: filePath, RecordIndex: recordIndex, Module: moduleName, Message: "missing name"}
	}
	app, modelName, err := validateRecordTargetModel(filePath, recordIndex, rec)
	if err != nil {
		return nil, err
	}
	modelFull := app + "." + modelName
	model, err := l.loadMetaModel(tx, app, modelName)
	if err != nil {
		return nil, wrapLoadErrorWithCode(xfmt.Errorf("resolve model %s: %w", modelFull, err), filePath, recordIndex, rec, LoadErrorKindDB, LoadErrorCodeDBResolveModel, "resolve model")
	}
	if strings.TrimSpace(model.ModelTable) == "" {
		return nil, &LoadError{Kind: LoadErrorKindDB, Code: LoadErrorCodeDBModelTableEmpty, FilePath: filePath, RecordIndex: recordIndex, Module: moduleName, Name: localName, Application: app, Model: modelName, Message: "model has empty model_table"}
	}

	noUpdate := false
	if rec.NoUpdate != nil {
		noUpdate = *rec.NoUpdate
	}

	vals, err := l.resolveAndMapValuesPascal(tx, filePath, recordIndex, rec, model, rec.Values)
	if err != nil {
		return nil, err
	}
	ormModelFull := recordModelFull(rec, model)

	mapping := &modmeta.ModelData{}
	err = tx.Where("module = ? AND name = ?", moduleName, localName).First(mapping).Error
	if err != nil {
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, wrapLoadErrorWithCode(xfmt.Errorf("lookup model_data: %w", err), filePath, recordIndex, rec, LoadErrorKindDB, LoadErrorCodeDBLookupModelData, "lookup model_data")
		}
		return &preparedORMRecord{
			filePath:     filePath,
			recordIndex:  recordIndex,
			rec:          rec,
			moduleName:   moduleName,
			localName:    localName,
			app:          app,
			modelName:    modelName,
			ormModelFull: ormModelFull,
			model:        model,
			vals:         vals,
			noUpdate:     noUpdate,
			existing:     false,
		}, nil
	}
	return &preparedORMRecord{
		filePath:     filePath,
		recordIndex:  recordIndex,
		rec:          rec,
		moduleName:   moduleName,
		localName:    localName,
		app:          app,
		modelName:    modelName,
		ormModelFull: ormModelFull,
		model:        model,
		vals:         vals,
		noUpdate:     noUpdate,
		existing:     true,
		mapping:      mapping,
	}, nil
}

func (l *Loader) flushPreparedCreates(ctx context.Context, tx *gorm.DB, caller importcaller.Caller, pending []preparedORMCreate) error {
	_, _, err := l.flushPreparedCreatesTimed(ctx, tx, caller, pending)
	return err
}

func (l *Loader) flushPreparedCreatesTimed(
	ctx context.Context,
	tx *gorm.DB,
	caller importcaller.Caller,
	pending []preparedORMCreate,
) (ormMs, mappingMs int64, err error) {
	if len(pending) == 0 {
		return 0, 0, nil
	}
	if len(pending) == 1 {
		return l.insertPreparedCreateTimed(ctx, tx, caller, pending[0])
	}

	ormModelFull := pending[0].ormModelFull
	vals := make([]map[string]any, len(pending))
	for i := range pending {
		vals[i] = pending[i].vals
	}
	ormStarted := time.Now()
	ids, err := ormupsert.CreateMany(ctx, caller, ormModelFull, vals)
	ormMs = time.Since(ormStarted).Milliseconds()
	if err != nil {
		p0 := pending[0]
		return ormMs, 0, wrapLoadErrorWithCode(xfmt.Errorf("orm create many %s: %w", ormModelFull, err), p0.filePath, p0.recordIndex, p0.rec, LoadErrorKindDB, LoadErrorCodeDBInsertRecord, "insert record")
	}
	if len(ids) != len(pending) {
		p0 := pending[0]
		return ormMs, 0, wrapLoadErrorWithCode(xfmt.Errorf("orm create many %s: got %d ids, want %d", ormModelFull, len(ids), len(pending)), p0.filePath, p0.recordIndex, p0.rec, LoadErrorKindDB, LoadErrorCodeDBInsertRecord, "insert record")
	}

	mappings := make([]*modmeta.ModelData, 0, len(pending))
	for i, p := range pending {
		mapping := &modmeta.ModelData{
			Module:      p.moduleName,
			Name:        p.localName,
			Application: p.app,
			ModelId:     p.model.Id.String,
			ModelName:   p.model.Name,
			ResID:       ids[i],
			NoUpdate:    p.noUpdate,
		}
		mappings = append(mappings, mapping)
		l.rememberRef(p.moduleName, p.localName, ids[i])
	}
	mapStarted := time.Now()
	if err := tx.CreateInBatches(mappings, 100).Error; err != nil {
		p0 := pending[0]
		return ormMs, time.Since(mapStarted).Milliseconds(), wrapLoadErrorWithCode(xfmt.Errorf("insert model_data: %w", err), p0.filePath, p0.recordIndex, p0.rec, LoadErrorKindDB, LoadErrorCodeDBInsertModelData, "insert model_data")
	}
	mappingMs = time.Since(mapStarted).Milliseconds()
	return ormMs, mappingMs, nil
}

func (l *Loader) insertPreparedCreate(ctx context.Context, tx *gorm.DB, caller importcaller.Caller, p preparedORMCreate) error {
	_, _, err := l.insertPreparedCreateTimed(ctx, tx, caller, p)
	return err
}

func (l *Loader) insertPreparedCreateTimed(
	ctx context.Context,
	tx *gorm.DB,
	caller importcaller.Caller,
	p preparedORMCreate,
) (ormMs, mappingMs int64, err error) {
	ormStarted := time.Now()
	resID, err := ormupsert.Create(ctx, caller, p.ormModelFull, p.vals)
	ormMs = time.Since(ormStarted).Milliseconds()
	if err != nil {
		return ormMs, 0, wrapLoadErrorWithCode(xfmt.Errorf("orm create %s: %w", p.ormModelFull, err), p.filePath, p.recordIndex, p.rec, LoadErrorKindDB, LoadErrorCodeDBInsertRecord, "insert record")
	}
	mapping := &modmeta.ModelData{
		Module:      p.moduleName,
		Name:        p.localName,
		Application: p.app,
		ModelId:     p.model.Id.String,
		ModelName:   p.model.Name,
		ResID:       resID,
		NoUpdate:    p.noUpdate,
	}
	mapStarted := time.Now()
	if err := tx.Create(mapping).Error; err != nil {
		return ormMs, time.Since(mapStarted).Milliseconds(), wrapLoadErrorWithCode(xfmt.Errorf("insert model_data: %w", err), p.filePath, p.recordIndex, p.rec, LoadErrorKindDB, LoadErrorCodeDBInsertModelData, "insert model_data")
	}
	mappingMs = time.Since(mapStarted).Milliseconds()
	l.rememberRef(p.moduleName, p.localName, resID)
	return ormMs, mappingMs, nil
}

func (l *Loader) applyPreparedExisting(ctx context.Context, tx *gorm.DB, caller importcaller.Caller, prep *preparedORMRecord) error {
	l.rememberRef(prep.moduleName, prep.localName, prep.mapping.ResID)
	if prep.mapping.NoUpdate {
		return nil
	}

	if err := ormupsert.UpdateById(ctx, caller, prep.ormModelFull, prep.mapping.ResID, prep.vals); err != nil {
		return wrapLoadErrorWithCode(xfmt.Errorf("orm update %s id=%s: %w", prep.ormModelFull, prep.mapping.ResID, err), prep.filePath, prep.recordIndex, prep.rec, LoadErrorKindDB, LoadErrorCodeDBUpdateRecord, "update record")
	}

	mappingUpdates := map[string]any{}
	if prep.mapping.Application != prep.app {
		mappingUpdates["application"] = prep.app
	}
	modelID := prep.model.Id.String
	if prep.mapping.ModelId != modelID {
		mappingUpdates["model_id"] = modelID
	}
	if prep.mapping.ModelName != prep.model.Name {
		mappingUpdates["model_name"] = prep.model.Name
	}
	if prep.noUpdate && !prep.mapping.NoUpdate {
		mappingUpdates["no_update"] = true
	}
	if len(mappingUpdates) > 0 {
		if err := tx.Model(prep.mapping).Updates(mappingUpdates).Error; err != nil {
			return wrapLoadErrorWithCode(xfmt.Errorf("update model_data mapping: %w", err), prep.filePath, prep.recordIndex, prep.rec, LoadErrorKindDB, LoadErrorCodeDBUpdateModelDataNoUpdate, "update model_data mapping")
		}
	}
	return nil
}

func (l *Loader) applyRecordORM(ctx context.Context, tx *gorm.DB, caller importcaller.Caller, filePath string, recordIndex int, rec record, _ time.Time) error {
	prep, err := l.prepareRecordORM(tx, filePath, recordIndex, rec)
	if err != nil {
		return err
	}
	if prep.existing {
		return l.applyPreparedExisting(ctx, tx, caller, prep)
	}
	return l.insertPreparedCreate(ctx, tx, caller, preparedORMCreate{
		filePath:     prep.filePath,
		recordIndex:  prep.recordIndex,
		rec:          prep.rec,
		moduleName:   prep.moduleName,
		localName:    prep.localName,
		app:          prep.app,
		modelName:    prep.modelName,
		ormModelFull: prep.ormModelFull,
		model:        prep.model,
		vals:         prep.vals,
		noUpdate:     prep.noUpdate,
	})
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
