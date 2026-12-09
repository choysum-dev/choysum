// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { Repository } from './repository';
import { MetadataStorage } from '../metadata/storage';
import type { default as BaseModel } from '../model/model';
import type { ModelCtor } from '../metadata/field';

/**
 * Repository factory responsible for creating, caching, and retrieving repository instances associated with models.
 */
export class RepositoryFactory {
  // Map model classes to repository instances through a WeakMap.
  private static readonly repositoryMap = new WeakMap<Function, Repository>();

  /**
   * Get the repository instance associated with the provided model class.
   * Create and cache a new instance when one does not already exist.
   *
   * @param modelClass Model class.
   * @returns Repository instance.
   */
  static getRepository<T extends BaseModel>(modelClass: ModelCtor<T>): Repository {
    // Re-read merged metadata so late @Model application/fullModelName wins over an
    // early-cached repository snapshot (dual-bundle / circular import can construct first).
    // Custom setRepository stubs (plain objects in tests) are left untouched.
    const meta = MetadataStorage.instance.getModelMetadata(modelClass);
    let repository = this.repositoryMap.get(modelClass);
    if (!repository) {
      repository = new Repository(meta);
      this.repositoryMap.set(modelClass, repository);
    } else if (repository instanceof Repository) {
      repository.replaceMetadata(meta);
    }
    return repository;
  }

  /**
   * Set a custom repository instance for a model class.
   * This is mainly used by tests or advanced integration scenarios.
   *
   * @param modelClass Model class.
   * @param repository Custom repository instance.
   */
  static setRepository<T extends BaseModel>(modelClass: ModelCtor<T>, repository: Repository): void {
    this.repositoryMap.set(modelClass, repository);
  }
}
