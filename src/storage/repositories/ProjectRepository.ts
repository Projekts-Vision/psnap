import { projectRecordSchema, type ProjectRecord } from '@/domain/assets';
import { collectAssetIds, studioDocumentSchema, type StudioDocument } from '@/domain/documents';
import { PSNAP_ERROR_CODES, PSnapError } from '@/shared/errors';
import { assertValid } from '@/shared/validation';
import {
  fromFavoriteFlag,
  getDatabase,
  toFavoriteFlag,
  type PSnapDatabase,
  type ProjectRow,
} from '@/storage/database';

export interface ProjectQuery {
  favorite?: boolean;
  tag?: string;
  search?: string;
  sortBy?: 'updatedAt' | 'createdAt' | 'name';
  sortDir?: 'asc' | 'desc';
  offset?: number;
  limit?: number;
}

export interface SaveProjectOptions {
  expectedRevision?: number;
  /**
   * When true (default), updating an existing project preserves Library metadata
   * (`tags`, `thumbnailId`, `brandKitId`, `favorite`) when omitted/empty in the incoming record.
   */
  preserveExistingMetadata?: boolean;
}

export interface ProjectWithDocument {
  project: ProjectRecord;
  document?: StudioDocument;
}

function fromRow(row: ProjectRow): ProjectRecord {
  const { document: _doc, favorite, ...rest } = row;
  return {
    ...rest,
    favorite: fromFavoriteFlag(favorite),
  };
}

function toRow(record: ProjectRecord, document?: StudioDocument): ProjectRow {
  return {
    ...record,
    favorite: toFavoriteFlag(record.favorite),
    tags: [...record.tags],
    assetIds: [...record.assetIds],
    ...(document ? { document } : {}),
  };
}

export class ProjectRepository {
  constructor(private readonly db: PSnapDatabase = getDatabase()) {}

  async createProject(
    record: ProjectRecord,
    document?: StudioDocument,
  ): Promise<ProjectWithDocument> {
    const validatedDoc = document
      ? assertValid(studioDocumentSchema, document, PSNAP_ERROR_CODES.VALIDATION_FAILED)
      : undefined;
    const derivedAssets = validatedDoc
      ? Array.from(new Set([...record.assetIds, ...collectAssetIds(validatedDoc)]))
      : record.assetIds;
    const validated = assertValid(
      projectRecordSchema,
      { ...record, assetIds: derivedAssets },
      PSNAP_ERROR_CODES.VALIDATION_FAILED,
    );

    const existing = await this.db.projects.get(validated.id);
    if (existing) {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.STORAGE_FAILED,
        message: `Project "${validated.id}" already exists.`,
        recoverable: false,
      });
    }

    await this.db.projects.put(toRow(validated, validatedDoc));
    return { project: validated, document: validatedDoc };
  }

  async saveProject(
    record: ProjectRecord,
    document?: StudioDocument,
    options: SaveProjectOptions = {},
  ): Promise<ProjectWithDocument> {
    const validatedDoc = document
      ? assertValid(studioDocumentSchema, document, PSNAP_ERROR_CODES.VALIDATION_FAILED)
      : undefined;

    return this.db.transaction('rw', this.db.projects, async () => {
      const existing = await this.db.projects.get(record.id);
      if (
        options.expectedRevision !== undefined &&
        existing &&
        existing.revision !== options.expectedRevision
      ) {
        throw new PSnapError({
          code: PSNAP_ERROR_CODES.VALIDATION_FAILED,
          message: `Project revision conflict: expected ${options.expectedRevision}, found ${existing.revision}.`,
          recoverable: true,
          details: {
            projectId: record.id,
            expectedRevision: options.expectedRevision,
            actualRevision: existing.revision,
          },
        });
      }

      const preserveMeta = options.preserveExistingMetadata !== false;
      const nextDoc = validatedDoc ?? existing?.document;
      const derivedAssets = nextDoc
        ? Array.from(new Set([...record.assetIds, ...collectAssetIds(nextDoc)]))
        : record.assetIds;

      const mergedRecord: ProjectRecord =
        existing && preserveMeta
          ? {
              ...record,
              tags: record.tags.length > 0 ? record.tags : existing.tags,
              favorite: fromFavoriteFlag(existing.favorite) || record.favorite,
              thumbnailId: record.thumbnailId ?? existing.thumbnailId,
              brandKitId: record.brandKitId ?? existing.brandKitId,
              assetIds: derivedAssets,
              updatedAt: record.updatedAt || Date.now(),
            }
          : {
              ...record,
              assetIds: derivedAssets,
              updatedAt: record.updatedAt || Date.now(),
            };

      const validated = assertValid(
        projectRecordSchema,
        mergedRecord,
        PSNAP_ERROR_CODES.VALIDATION_FAILED,
      );

      await this.db.projects.put(toRow(validated, nextDoc));
      return { project: validated, document: nextDoc };
    });
  }

  async autosaveDocument(
    projectId: string,
    document: StudioDocument,
    expectedRevision?: number,
  ): Promise<ProjectWithDocument> {
    const validatedDoc = assertValid(
      studioDocumentSchema,
      document,
      PSNAP_ERROR_CODES.VALIDATION_FAILED,
    );

    return this.db.transaction('rw', this.db.projects, async () => {
      const existing = await this.db.projects.get(projectId);
      if (!existing) {
        throw new PSnapError({
          code: PSNAP_ERROR_CODES.NOT_FOUND,
          message: `Project "${projectId}" not found.`,
          recoverable: false,
        });
      }
      if (expectedRevision !== undefined && existing.revision !== expectedRevision) {
        throw new PSnapError({
          code: PSNAP_ERROR_CODES.VALIDATION_FAILED,
          message: `Autosave revision conflict: expected ${expectedRevision}, found ${existing.revision}.`,
          recoverable: true,
          details: { projectId, expectedRevision, actualRevision: existing.revision },
        });
      }

      const now = Date.now();
      const nextRevision = Math.max(existing.revision + 1, validatedDoc.revision);
      const updatedDoc: StudioDocument = {
        ...validatedDoc,
        revision: nextRevision,
        updatedAt: now,
      };
      const updatedRecord: ProjectRecord = {
        ...fromRow(existing),
        documentId: updatedDoc.id,
        name: updatedDoc.name || existing.name,
        assetIds: collectAssetIds(updatedDoc),
        revision: nextRevision,
        updatedAt: now,
      };

      const validated = assertValid(
        projectRecordSchema,
        updatedRecord,
        PSNAP_ERROR_CODES.VALIDATION_FAILED,
      );
      await this.db.projects.put(toRow(validated, updatedDoc));
      return { project: validated, document: updatedDoc };
    });
  }

  async getProject(id: string): Promise<ProjectRecord | undefined> {
    const row = await this.db.projects.get(id);
    return row ? fromRow(row) : undefined;
  }

  async getProjectWithDocument(id: string): Promise<ProjectWithDocument | undefined> {
    const row = await this.db.projects.get(id);
    if (!row) return undefined;
    return { project: fromRow(row), document: row.document };
  }

  async getDocument(projectId: string): Promise<StudioDocument | undefined> {
    const row = await this.db.projects.get(projectId);
    return row?.document;
  }

  async listProjects(filter: ProjectQuery = {}): Promise<ProjectRecord[]> {
    let rows: ProjectRow[];
    if (filter.favorite !== undefined) {
      rows = await this.db.projects
        .where('favorite')
        .equals(toFavoriteFlag(filter.favorite))
        .toArray();
    } else {
      rows = await this.db.projects.toArray();
    }

    if (filter.tag) {
      const needle = filter.tag.toLowerCase();
      rows = rows.filter((row) => row.tags.some((tag) => tag.toLowerCase() === needle));
    }
    if (filter.search?.trim()) {
      const queryLower = filter.search.trim().toLowerCase();
      rows = rows.filter(
        (row) =>
          row.name.toLowerCase().includes(queryLower) ||
          row.tags.some((tag) => tag.toLowerCase().includes(queryLower)),
      );
    }

    const sortBy = filter.sortBy ?? 'updatedAt';
    const dir = filter.sortDir === 'asc' ? 1 : -1;
    rows.sort((a, b) => {
      if (sortBy === 'name') return a.name.localeCompare(b.name) * dir;
      return (a[sortBy] - b[sortBy]) * dir;
    });

    const offset = filter.offset ?? 0;
    const sliced =
      filter.limit !== undefined ? rows.slice(offset, offset + filter.limit) : rows.slice(offset);
    return sliced.map(fromRow);
  }

  async setFavorite(id: string, favorite: boolean): Promise<ProjectRecord> {
    return this.db.transaction('rw', this.db.projects, async () => {
      const existing = await this.db.projects.get(id);
      if (!existing) {
        throw new PSnapError({
          code: PSNAP_ERROR_CODES.NOT_FOUND,
          message: `Project "${id}" not found.`,
          recoverable: false,
        });
      }
      const updated: ProjectRow = {
        ...existing,
        favorite: toFavoriteFlag(favorite),
        updatedAt: Date.now(),
      };
      await this.db.projects.put(updated);
      return fromRow(updated);
    });
  }

  async updateTags(id: string, tags: readonly string[]): Promise<ProjectRecord> {
    return this.db.transaction('rw', this.db.projects, async () => {
      const existing = await this.db.projects.get(id);
      if (!existing) {
        throw new PSnapError({
          code: PSNAP_ERROR_CODES.NOT_FOUND,
          message: `Project "${id}" not found.`,
          recoverable: false,
        });
      }
      const normalized = Array.from(new Set(tags.map((tag) => tag.trim()).filter(Boolean)));
      const validated = assertValid(
        projectRecordSchema,
        { ...fromRow(existing), tags: normalized, updatedAt: Date.now() },
        PSNAP_ERROR_CODES.VALIDATION_FAILED,
      );
      await this.db.projects.put(toRow(validated, existing.document));
      return validated;
    });
  }

  async renameProject(id: string, name: string): Promise<ProjectRecord> {
    const trimmed = name.trim();
    if (!trimmed) {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.VALIDATION_FAILED,
        message: 'Project name cannot be empty.',
        recoverable: false,
      });
    }
    return this.db.transaction('rw', this.db.projects, async () => {
      const existing = await this.db.projects.get(id);
      if (!existing) {
        throw new PSnapError({
          code: PSNAP_ERROR_CODES.NOT_FOUND,
          message: `Project "${id}" not found.`,
          recoverable: false,
        });
      }
      const now = Date.now();
      const updatedDoc = existing.document
        ? { ...existing.document, name: trimmed, updatedAt: now }
        : undefined;
      const validated = assertValid(
        projectRecordSchema,
        { ...fromRow(existing), name: trimmed, updatedAt: now },
        PSNAP_ERROR_CODES.VALIDATION_FAILED,
      );
      await this.db.projects.put(toRow(validated, updatedDoc));
      return validated;
    });
  }

  async deleteProject(id: string): Promise<boolean> {
    const existing = await this.db.projects.get(id);
    if (!existing) return false;
    await this.db.transaction('rw', this.db.projects, this.db.collectionItems, async () => {
      await this.db.collectionItems.where('itemId').equals(id).delete();
      await this.db.projects.delete(id);
    });
    return true;
  }
}
