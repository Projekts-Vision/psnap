import { zipSync, type Zippable } from 'fflate';
import { z } from 'zod';
import {
  PSNAP_ARCHIVE_FORMAT,
  PSNAP_ARCHIVE_VERSION,
  assetRecordSchema,
  captureRecordSchema,
  collectionItemRecordSchema,
  collectionRecordSchema,
  projectRecordSchema,
  validateArchiveManifest,
  type ArchiveKind,
  type AssetRecord,
  type CaptureRecord,
  type CollectionItemRecord,
  type CollectionRecord,
  type PSnapArchiveEntry,
  type PSnapArchiveManifest,
  type ProjectRecord,
} from '@/domain/assets';
import { brandKitSchema, type BrandKit } from '@/domain/brand-kits';
import { collectAssetIds, studioDocumentSchema, type StudioDocument } from '@/domain/documents';
import { viewportPresetSchema, type ViewportPreset } from '@/domain/presets';
import { captureRecipeSchema, type CaptureRecipe } from '@/domain/recipes';
import { PSNAP_ERROR_CODES, PSnapError } from '@/shared/errors';
import { assertValid } from '@/shared/validation';
import {
  fromFavoriteFlag,
  getDatabase,
  toFavoriteFlag,
  type PSnapDatabase,
} from '@/storage/database';
import {
  DEFAULT_ARCHIVE_SECURITY_LIMITS,
  assertManifestSanitizedInvariant,
  computeSha256Hex,
  safeUnzipEntries,
  verifyEntryContentMatchesMime,
  type ArchiveSecurityLimits,
} from './archiveSecurity';

const APP_VERSION = '1.0.0';
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });

const MIME_TO_EXT: Readonly<Record<string, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
};

const projectBundleSchema = z.object({
  project: projectRecordSchema,
  document: studioDocumentSchema.optional(),
  assets: z.array(assetRecordSchema),
});

const workspaceBundleSchema = z.object({
  projects: z.array(projectRecordSchema),
  documents: z.record(z.string(), studioDocumentSchema),
  captures: z.array(captureRecordSchema),
  collections: z.array(collectionRecordSchema),
  collectionItems: z.array(collectionItemRecordSchema),
  presets: z.array(viewportPresetSchema),
  brandKits: z.array(brandKitSchema),
  recipes: z.array(captureRecipeSchema),
  assets: z.array(assetRecordSchema),
});

export interface ExportArchiveOptions {
  /** When true, marks archive as sanitized and rejects any unredacted source asset blobs. */
  sanitizedOnly?: boolean;
  appVersion?: string;
}

export interface InspectedArchive {
  manifest: PSnapArchiveManifest;
  entries: Map<string, Uint8Array>;
  document?: StudioDocument;
  warnings: string[];
}

export interface ImportArchiveOptions {
  limits?: Partial<ArchiveSecurityLimits>;
  overwriteExisting?: boolean;
}

export interface ImportArchiveResult {
  kind: ArchiveKind;
  sanitizedExport: boolean;
  importedCounts: {
    projects: number;
    captures: number;
    assets: number;
    collections: number;
    collectionItems: number;
    presets: number;
    brandKits: number;
    recipes: number;
  };
  warnings: string[];
}

function encodeJson(value: unknown): Uint8Array {
  return textEncoder.encode(JSON.stringify(value));
}

function decodeJson<T>(bytes: Uint8Array, entryPath: string): T {
  try {
    return JSON.parse(textDecoder.decode(bytes)) as T;
  } catch {
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.ARCHIVE_INVALID,
      message: `Failed to parse JSON in archive entry "${entryPath}".`,
      recoverable: false,
    });
  }
}

async function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  const buffer = await blob.arrayBuffer();
  return new Uint8Array(buffer);
}

function safeAssetFilePath(assetId: string, mimeType: string): string {
  const ext = MIME_TO_EXT[mimeType] ?? 'png';
  const safeId = assetId.replace(/[^a-zA-Z0-9._-]/g, '_');
  return `assets/${safeId}.${ext}`;
}

async function packZip(
  kind: ArchiveKind,
  files: ReadonlyArray<{
    path: string;
    mimeType: PSnapArchiveEntry['mimeType'];
    bytes: Uint8Array;
    assetId?: string;
    sanitized?: boolean;
  }>,
  options: {
    appVersion?: string;
    documentSchemaVersion?: number;
    sanitizedExport?: boolean;
  } = {},
): Promise<Uint8Array> {
  const zippable: Zippable = {};
  const entries: PSnapArchiveEntry[] = [];

  for (const file of files) {
    const sha256 = await computeSha256Hex(file.bytes);
    entries.push({
      path: file.path,
      mimeType: file.mimeType,
      byteSize: file.bytes.byteLength,
      ...(sha256 ? { sha256 } : {}),
      ...(file.assetId ? { assetId: file.assetId } : {}),
      ...(file.sanitized !== undefined ? { sanitized: file.sanitized } : {}),
    });
    zippable[file.path] = file.bytes;
  }

  const manifestCandidate: PSnapArchiveManifest = {
    format: PSNAP_ARCHIVE_FORMAT,
    version: PSNAP_ARCHIVE_VERSION,
    kind,
    createdAt: Date.now(),
    appVersion: options.appVersion ?? APP_VERSION,
    ...(options.documentSchemaVersion !== undefined
      ? { documentSchemaVersion: options.documentSchemaVersion }
      : {}),
    ...(options.sanitizedExport !== undefined ? { sanitizedExport: options.sanitizedExport } : {}),
    entries,
  };

  const validated = validateArchiveManifest(manifestCandidate);
  if (!validated.ok) {
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.ARCHIVE_INVALID,
      message: `Generated archive manifest is invalid: ${validated.error.message}`,
      recoverable: false,
    });
  }
  assertManifestSanitizedInvariant(validated.data);

  zippable['manifest.json'] = encodeJson(validated.data);
  return zipSync(zippable, { level: 6 });
}

function assertSanitizedExportAssetsClean(
  assets: readonly AssetRecord[],
  sanitizedOnly: boolean,
): void {
  if (!sanitizedOnly) return;
  const assetIds = new Set(assets.map((asset) => asset.id));
  for (const asset of assets) {
    if (!asset.sanitized) {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.REDACTION_FAILED,
        message: `Refusing sanitized export: asset "${asset.id}" is not permanently sanitized.`,
        recoverable: false,
      });
    }
    if (asset.sourceAssetId && assetIds.has(asset.sourceAssetId)) {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.REDACTION_FAILED,
        message: `Refusing sanitized export: unredacted source asset "${asset.sourceAssetId}" would leak alongside "${asset.id}".`,
        recoverable: false,
      });
    }
  }
}

export async function exportProjectArchive(
  db: PSnapDatabase = getDatabase(),
  projectId: string,
  options: ExportArchiveOptions = {},
): Promise<Uint8Array> {
  const row = await db.projects.get(projectId);
  if (!row) {
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.NOT_FOUND,
      message: `Project "${projectId}" not found.`,
      recoverable: false,
    });
  }

  const { document, favorite, ...projectBase } = row;
  const project: ProjectRecord = { ...projectBase, favorite: fromFavoriteFlag(favorite) };
  const referencedIds = new Set<string>(project.assetIds);
  if (document) {
    for (const id of collectAssetIds(document)) referencedIds.add(id);
  }

  const assetRows = await db.assets.bulkGet([...referencedIds]);
  const assets: AssetRecord[] = [];
  const files: Array<{
    path: string;
    mimeType: PSnapArchiveEntry['mimeType'];
    bytes: Uint8Array;
    assetId?: string;
    sanitized?: boolean;
  }> = [];

  for (const assetRow of assetRows) {
    if (!assetRow) continue;
    const { blob, ...meta } = assetRow;
    if (options.sanitizedOnly && !meta.sanitized) {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.REDACTION_FAILED,
        message: `Refusing sanitized export: project references unredacted asset "${meta.id}".`,
        recoverable: false,
      });
    }
    assets.push(meta);
    const bytes = await readBlobBytes(blob);
    files.push({
      path: safeAssetFilePath(meta.id, meta.mimeType),
      mimeType: meta.mimeType as PSnapArchiveEntry['mimeType'],
      bytes,
      assetId: meta.id,
      sanitized: Boolean(meta.sanitized),
    });
  }

  assertSanitizedExportAssetsClean(assets, Boolean(options.sanitizedOnly));

  files.unshift({
    path: 'document.json',
    mimeType: 'application/json',
    bytes: encodeJson({ project, document, assets }),
  });

  if (project.thumbnailId) {
    const thumb = await db.thumbnails.get(project.thumbnailId);
    if (thumb && !options.sanitizedOnly) {
      files.push({
        path: `previews/${thumb.id.replace(/[^a-zA-Z0-9._-]/g, '_')}.${MIME_TO_EXT[thumb.mimeType] ?? 'png'}`,
        mimeType: thumb.mimeType as PSnapArchiveEntry['mimeType'],
        bytes: await readBlobBytes(thumb.blob),
      });
    }
  }

  return packZip('project', files, {
    appVersion: options.appVersion,
    documentSchemaVersion: document?.schemaVersion,
    sanitizedExport: options.sanitizedOnly,
  });
}

export async function exportPackArchive(
  db: PSnapDatabase = getDatabase(),
  kind: 'preset-pack' | 'brand-kit' | 'recipe-pack',
  ids?: readonly string[],
  options: ExportArchiveOptions = {},
): Promise<Uint8Array> {
  const files: Array<{
    path: string;
    mimeType: PSnapArchiveEntry['mimeType'];
    bytes: Uint8Array;
  }> = [];

  if (kind === 'preset-pack') {
    const allRows = await db.presets.toArray();
    const selected = ids ? allRows.filter((row) => ids.includes(row.id)) : allRows;
    const presets: ViewportPreset[] = selected.map((row) => ({
      ...row,
      favorite: fromFavoriteFlag(row.favorite),
    }));
    files.push({
      path: 'presets/presets.json',
      mimeType: 'application/json',
      bytes: encodeJson(presets),
    });
  } else if (kind === 'brand-kit') {
    const allRows = await db.brandKits.toArray();
    const selected = ids ? allRows.filter((row) => ids.includes(row.id)) : allRows;
    files.push({
      path: 'brand-kits/brand-kits.json',
      mimeType: 'application/json',
      bytes: encodeJson(selected),
    });
  } else {
    const allRows = await db.recipes.toArray();
    const selected = ids ? allRows.filter((row) => ids.includes(row.id)) : allRows;
    files.push({
      path: 'recipes/recipes.json',
      mimeType: 'application/json',
      bytes: encodeJson(selected),
    });
  }

  return packZip(kind, files, { appVersion: options.appVersion });
}

export async function exportWorkspaceArchive(
  db: PSnapDatabase = getDatabase(),
  options: ExportArchiveOptions = {},
): Promise<Uint8Array> {
  const [
    projectRows,
    captureRows,
    collections,
    collectionItems,
    presetRows,
    brandKits,
    recipes,
    assetRows,
  ] = await db.transaction(
    'r',
    [
      db.projects,
      db.captures,
      db.collections,
      db.collectionItems,
      db.presets,
      db.brandKits,
      db.recipes,
      db.assets,
    ],
    () =>
      Promise.all([
        db.projects.toArray(),
        db.captures.toArray(),
        db.collections.toArray(),
        db.collectionItems.toArray(),
        db.presets.toArray(),
        db.brandKits.toArray(),
        db.recipes.toArray(),
        db.assets.toArray(),
      ]),
  );

  const documents: Record<string, StudioDocument> = {};
  const projects: ProjectRecord[] = projectRows.map((row) => {
    const { document, favorite, ...rest } = row;
    if (document) documents[row.id] = document;
    return { ...rest, favorite: fromFavoriteFlag(favorite) };
  });

  const captures: CaptureRecord[] = captureRows.map((row) => ({
    ...row,
    favorite: fromFavoriteFlag(row.favorite),
  }));
  const presets: ViewportPreset[] = presetRows.map((row) => ({
    ...row,
    favorite: fromFavoriteFlag(row.favorite),
  }));

  const assets: AssetRecord[] = [];
  const files: Array<{
    path: string;
    mimeType: PSnapArchiveEntry['mimeType'];
    bytes: Uint8Array;
    assetId?: string;
    sanitized?: boolean;
  }> = [];

  for (const row of assetRows) {
    const { blob, ...meta } = row;
    if (options.sanitizedOnly && !meta.sanitized) {
      continue;
    }
    assets.push(meta);
    files.push({
      path: safeAssetFilePath(meta.id, meta.mimeType),
      mimeType: meta.mimeType as PSnapArchiveEntry['mimeType'],
      bytes: await readBlobBytes(blob),
      assetId: meta.id,
      sanitized: Boolean(meta.sanitized),
    });
  }

  assertSanitizedExportAssetsClean(assets, Boolean(options.sanitizedOnly));

  files.unshift({
    path: 'document.json',
    mimeType: 'application/json',
    bytes: encodeJson({
      projects,
      documents,
      captures,
      collections,
      collectionItems,
      presets,
      brandKits,
      recipes,
      assets,
    }),
  });

  return packZip('workspace', files, {
    appVersion: options.appVersion,
    sanitizedExport: options.sanitizedOnly,
  });
}

function assertAllReferencedAssetsPresent(
  referencedIds: Iterable<string>,
  presentAssetIds: ReadonlySet<string>,
): void {
  for (const assetId of referencedIds) {
    if (!presentAssetIds.has(assetId)) {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.ARCHIVE_INVALID,
        message: `Archive references missing asset "${assetId}".`,
        recoverable: false,
      });
    }
  }
}

export async function inspectArchive(
  zipBytes: Uint8Array,
  limitOverrides: Partial<ArchiveSecurityLimits> = {},
): Promise<InspectedArchive> {
  const limits: ArchiveSecurityLimits = { ...DEFAULT_ARCHIVE_SECURITY_LIMITS, ...limitOverrides };
  const rawEntries = safeUnzipEntries(zipBytes, limits);
  const warnings: string[] = [];

  const manifestBytes = rawEntries.get('manifest.json');
  if (!manifestBytes) {
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.ARCHIVE_INVALID,
      message: 'Invalid .psnap archive: missing manifest.json.',
      recoverable: false,
    });
  }

  const parsedManifest = validateArchiveManifest(decodeJson(manifestBytes, 'manifest.json'));
  if (!parsedManifest.ok) {
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.ARCHIVE_INVALID,
      message: `Invalid .psnap manifest: ${parsedManifest.error.message}`,
      recoverable: false,
    });
  }

  const manifest = parsedManifest.data;
  assertManifestSanitizedInvariant(manifest);

  const manifestPaths = new Set(manifest.entries.map((entry) => entry.path));
  for (const actualPath of rawEntries.keys()) {
    if (actualPath === 'manifest.json') continue;
    if (!manifestPaths.has(actualPath)) {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.ARCHIVE_INVALID,
        message: `Archive contains undeclared entry "${actualPath}".`,
        recoverable: false,
      });
    }
  }

  for (const entry of manifest.entries) {
    const bytes = rawEntries.get(entry.path);
    if (!bytes) {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.ARCHIVE_INVALID,
        message: `Archive is missing declared entry "${entry.path}".`,
        recoverable: false,
      });
    }
    if (bytes.byteLength !== entry.byteSize) {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.ARCHIVE_INVALID,
        message: `Entry size mismatch for "${entry.path}": manifest=${entry.byteSize}, actual=${bytes.byteLength}.`,
        recoverable: false,
      });
    }
    verifyEntryContentMatchesMime(entry.path, entry.mimeType, bytes);

    if (entry.sha256) {
      const actualHash = await computeSha256Hex(bytes);
      if (actualHash && actualHash !== entry.sha256.toLowerCase()) {
        throw new PSnapError({
          code: PSNAP_ERROR_CODES.ARCHIVE_INVALID,
          message: `Checksum mismatch for archive entry "${entry.path}".`,
          recoverable: false,
        });
      }
    }
  }

  let document: StudioDocument | undefined;
  const docEntry = rawEntries.get('document.json');
  if (manifest.kind === 'project' && docEntry) {
    const payload = assertValid(
      projectBundleSchema,
      decodeJson(docEntry, 'document.json'),
      PSNAP_ERROR_CODES.ARCHIVE_INVALID,
    );
    document = payload.document;
  }

  return { manifest, entries: rawEntries, document, warnings };
}

export async function importArchive(
  db: PSnapDatabase = getDatabase(),
  zipBytes: Uint8Array,
  options: ImportArchiveOptions = {},
): Promise<ImportArchiveResult> {
  const inspected = await inspectArchive(zipBytes, options.limits);
  const { manifest, entries, warnings } = inspected;

  const assetsById = new Map<string, { entry: PSnapArchiveEntry; bytes: Uint8Array }>();
  for (const entry of manifest.entries) {
    if (entry.path.startsWith('assets/') && entry.assetId) {
      const bytes = entries.get(entry.path);
      if (bytes) {
        assetsById.set(entry.assetId, { entry, bytes });
      }
    }
  }

  const counts = {
    projects: 0,
    captures: 0,
    assets: 0,
    collections: 0,
    collectionItems: 0,
    presets: 0,
    brandKits: 0,
    recipes: 0,
  };

  const overwriteExisting = options.overwriteExisting !== false;

  async function selectWritable<TRow, TKey extends string | [string, string]>(
    table: { get(key: TKey): Promise<unknown> },
    items: readonly TRow[],
    getKey: (item: TRow) => TKey,
    kindLabel: string,
  ): Promise<TRow[]> {
    if (overwriteExisting || items.length === 0) return [...items];
    const writable: TRow[] = [];
    let skipped = 0;
    for (const item of items) {
      const existing = await table.get(getKey(item));
      if (existing) {
        skipped += 1;
      } else {
        writable.push(item);
      }
    }
    if (skipped > 0) {
      warnings.push(
        `Skipped ${skipped} existing ${kindLabel}${skipped === 1 ? '' : 's'} (overwrite disabled).`,
      );
    }
    return writable;
  }

  if (manifest.kind === 'project') {
    const docBytes = entries.get('document.json');
    if (!docBytes) {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.ARCHIVE_INVALID,
        message: 'Project archive is missing document.json.',
        recoverable: false,
      });
    }
    const bundle = assertValid(
      projectBundleSchema,
      decodeJson(docBytes, 'document.json'),
      PSNAP_ERROR_CODES.ARCHIVE_INVALID,
    );

    const refs = new Set<string>(bundle.project.assetIds);
    if (bundle.document) {
      for (const id of collectAssetIds(bundle.document)) refs.add(id);
    }
    assertAllReferencedAssetsPresent(refs, new Set(assetsById.keys()));

    if (manifest.sanitizedExport) {
      assertSanitizedExportAssetsClean(bundle.assets, true);
    }

    await db.transaction('rw', db.assets, db.projects, async () => {
      if (!overwriteExisting) {
        const existingProject = await db.projects.get(bundle.project.id);
        if (existingProject) {
          warnings.push(`Skipped existing project "${bundle.project.id}" (overwrite disabled).`);
          return;
        }
      }
      for (const meta of bundle.assets) {
        if (!overwriteExisting && (await db.assets.get(meta.id))) {
          continue;
        }
        const packed = assetsById.get(meta.id);
        if (!packed) {
          throw new PSnapError({
            code: PSNAP_ERROR_CODES.ARCHIVE_INVALID,
            message: `Asset metadata "${meta.id}" has no binary entry in archive.`,
            recoverable: false,
          });
        }
        const blob = new Blob([packed.bytes as BlobPart], { type: meta.mimeType });
        await db.assets.put({ ...meta, byteSize: blob.size, blob });
        counts.assets += 1;
      }

      await db.projects.put({
        ...bundle.project,
        favorite: toFavoriteFlag(bundle.project.favorite),
        ...(bundle.document ? { document: bundle.document } : {}),
      });
      counts.projects = 1;
    });
  } else if (manifest.kind === 'preset-pack') {
    const bytes = entries.get('presets/presets.json');
    if (!bytes) {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.ARCHIVE_INVALID,
        message: 'Missing presets/presets.json.',
        recoverable: false,
      });
    }
    const presets = assertValid(
      z.array(viewportPresetSchema),
      decodeJson(bytes, 'presets/presets.json'),
      PSNAP_ERROR_CODES.ARCHIVE_INVALID,
    );
    await db.transaction('rw', db.presets, async () => {
      const writable = await selectWritable(
        db.presets,
        presets.map((p) => ({ ...p, favorite: toFavoriteFlag(p.favorite) })),
        (p) => p.id,
        'preset',
      );
      if (writable.length > 0) {
        await db.presets.bulkPut(writable);
      }
      counts.presets = writable.length;
    });
  } else if (manifest.kind === 'brand-kit') {
    const bytes = entries.get('brand-kits/brand-kits.json');
    if (!bytes) {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.ARCHIVE_INVALID,
        message: 'Missing brand-kits/brand-kits.json.',
        recoverable: false,
      });
    }
    const kits = assertValid(
      z.array(brandKitSchema),
      decodeJson(bytes, 'brand-kits/brand-kits.json'),
      PSNAP_ERROR_CODES.ARCHIVE_INVALID,
    );
    await db.transaction('rw', db.brandKits, async () => {
      const writable = await selectWritable(db.brandKits, kits, (k) => k.id, 'brand kit');
      if (writable.length > 0) {
        await db.brandKits.bulkPut(writable);
      }
      counts.brandKits = writable.length;
    });
  } else if (manifest.kind === 'recipe-pack') {
    const bytes = entries.get('recipes/recipes.json');
    if (!bytes) {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.ARCHIVE_INVALID,
        message: 'Missing recipes/recipes.json.',
        recoverable: false,
      });
    }
    const recipes = assertValid(
      z.array(captureRecipeSchema),
      decodeJson(bytes, 'recipes/recipes.json'),
      PSNAP_ERROR_CODES.ARCHIVE_INVALID,
    );
    await db.transaction('rw', db.recipes, async () => {
      const writable = await selectWritable(db.recipes, recipes, (r) => r.id, 'recipe');
      if (writable.length > 0) {
        await db.recipes.bulkPut(writable);
      }
      counts.recipes = writable.length;
    });
  } else if (manifest.kind === 'workspace') {
    const docBytes = entries.get('document.json');
    if (!docBytes) {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.ARCHIVE_INVALID,
        message: 'Workspace archive is missing document.json.',
        recoverable: false,
      });
    }
    const bundle = assertValid(
      workspaceBundleSchema,
      decodeJson(docBytes, 'document.json'),
      PSNAP_ERROR_CODES.ARCHIVE_INVALID,
    );

    const refs = new Set<string>();
    for (const project of bundle.projects) {
      for (const id of project.assetIds) refs.add(id);
      const doc = bundle.documents[project.id];
      if (doc) {
        for (const id of collectAssetIds(doc)) refs.add(id);
      }
    }
    for (const capture of bundle.captures) {
      refs.add(capture.primaryAssetId);
      for (const id of capture.assetIds) refs.add(id);
    }
    assertAllReferencedAssetsPresent(refs, new Set(assetsById.keys()));

    if (manifest.sanitizedExport) {
      assertSanitizedExportAssetsClean(bundle.assets, true);
    }

    await db.transaction(
      'rw',
      [
        db.assets,
        db.projects,
        db.captures,
        db.collections,
        db.collectionItems,
        db.presets,
        db.brandKits,
        db.recipes,
      ],
      async () => {
        const writableAssets = await selectWritable(db.assets, bundle.assets, (a) => a.id, 'asset');
        for (const meta of writableAssets) {
          const packed = assetsById.get(meta.id);
          if (!packed) {
            throw new PSnapError({
              code: PSNAP_ERROR_CODES.ARCHIVE_INVALID,
              message: `Asset metadata "${meta.id}" has no binary entry in workspace archive.`,
              recoverable: false,
            });
          }
          const blob = new Blob([packed.bytes as BlobPart], { type: meta.mimeType });
          await db.assets.put({ ...meta, byteSize: blob.size, blob });
          counts.assets += 1;
        }
        const writableProjects = await selectWritable(
          db.projects,
          bundle.projects.map((p) => ({
            ...p,
            favorite: toFavoriteFlag(p.favorite),
            ...(bundle.documents[p.id] ? { document: bundle.documents[p.id] } : {}),
          })),
          (p) => p.id,
          'project',
        );
        if (writableProjects.length > 0) {
          await db.projects.bulkPut(writableProjects);
          counts.projects = writableProjects.length;
        }
        const writableCaptures = await selectWritable(
          db.captures,
          bundle.captures.map((c) => ({ ...c, favorite: toFavoriteFlag(c.favorite) })),
          (c) => c.id,
          'capture',
        );
        if (writableCaptures.length > 0) {
          await db.captures.bulkPut(writableCaptures);
          counts.captures = writableCaptures.length;
        }
        const writableCollections = await selectWritable(
          db.collections,
          bundle.collections as CollectionRecord[],
          (c) => c.id,
          'collection',
        );
        if (writableCollections.length > 0) {
          await db.collections.bulkPut(writableCollections);
          counts.collections = writableCollections.length;
        }
        const writableItems = await selectWritable(
          db.collectionItems,
          bundle.collectionItems as CollectionItemRecord[],
          (item) => [item.collectionId, item.itemId] as [string, string],
          'collection item',
        );
        if (writableItems.length > 0) {
          await db.collectionItems.bulkPut(writableItems);
          counts.collectionItems = writableItems.length;
        }
        const writablePresets = await selectWritable(
          db.presets,
          bundle.presets.map((p) => ({ ...p, favorite: toFavoriteFlag(p.favorite) })),
          (p) => p.id,
          'preset',
        );
        if (writablePresets.length > 0) {
          await db.presets.bulkPut(writablePresets);
          counts.presets = writablePresets.length;
        }
        const writableKits = await selectWritable(
          db.brandKits,
          bundle.brandKits as BrandKit[],
          (k) => k.id,
          'brand kit',
        );
        if (writableKits.length > 0) {
          await db.brandKits.bulkPut(writableKits);
          counts.brandKits = writableKits.length;
        }
        const writableRecipes = await selectWritable(
          db.recipes,
          bundle.recipes as CaptureRecipe[],
          (r) => r.id,
          'recipe',
        );
        if (writableRecipes.length > 0) {
          await db.recipes.bulkPut(writableRecipes);
          counts.recipes = writableRecipes.length;
        }
      },
    );
  }

  return {
    kind: manifest.kind,
    sanitizedExport: Boolean(manifest.sanitizedExport),
    importedCounts: counts,
    warnings,
  };
}
