import { collectAssetIds } from '@/domain/documents';
import { getDatabase, type PSnapDatabase } from '@/storage/database';

export interface ReferencingItemSummary {
  id: string;
  label: string;
}

export interface SharedAssetImpact {
  assetId: string;
  projects: ReferencingItemSummary[];
  captures: ReferencingItemSummary[];
  brandKits: ReferencingItemSummary[];
  referenceCount: number;
  isShared: boolean;
  safeToDelete: boolean;
  warningMessage: string;
}

function buildWarningMessage(
  projects: readonly ReferencingItemSummary[],
  captures: readonly ReferencingItemSummary[],
  brandKits: readonly ReferencingItemSummary[],
): string {
  const parts: string[] = [];
  if (projects.length > 0) {
    parts.push(`${projects.length} project${projects.length === 1 ? '' : 's'}`);
  }
  if (captures.length > 0) {
    parts.push(`${captures.length} capture${captures.length === 1 ? '' : 's'}`);
  }
  if (brandKits.length > 0) {
    parts.push(`${brandKits.length} brand kit${brandKits.length === 1 ? '' : 's'}`);
  }
  if (parts.length === 0) {
    return 'No projects, captures, or brand kits reference this asset. Safe to remove.';
  }
  return `This asset is referenced by ${parts.join(', ')}. Removing or permanently overwriting it will affect those items.`;
}

/**
 * Inspects every project, capture, and brand kit referencing an asset so the UI
 * can display an explicit warning before destructive deletion or sanitization.
 */
export async function inspectSharedAsset(
  db: PSnapDatabase = getDatabase(),
  assetId: string,
): Promise<SharedAssetImpact> {
  const results = await inspectSharedAssets(db, [assetId]);
  return (
    results[0] ?? {
      assetId,
      projects: [],
      captures: [],
      brandKits: [],
      referenceCount: 0,
      isShared: false,
      safeToDelete: true,
      warningMessage: buildWarningMessage([], [], []),
    }
  );
}

export async function inspectSharedAssets(
  db: PSnapDatabase = getDatabase(),
  assetIds: readonly string[],
): Promise<SharedAssetImpact[]> {
  if (assetIds.length === 0) return [];
  const targetSet = new Set(assetIds);

  const [projects, captures, brandKits] = await Promise.all([
    db.projects.toArray(),
    db.captures.toArray(),
    db.brandKits.toArray(),
  ]);

  const byAsset = new Map<
    string,
    {
      projects: ReferencingItemSummary[];
      captures: ReferencingItemSummary[];
      brandKits: ReferencingItemSummary[];
    }
  >();
  for (const assetId of targetSet) {
    byAsset.set(assetId, { projects: [], captures: [], brandKits: [] });
  }

  for (const project of projects) {
    const referenced = new Set<string>(project.assetIds);
    if (project.document) {
      for (const id of collectAssetIds(project.document)) {
        referenced.add(id);
      }
    }
    for (const assetId of referenced) {
      const bucket = byAsset.get(assetId);
      if (bucket) {
        bucket.projects.push({ id: project.id, label: project.name });
      }
    }
  }

  for (const capture of captures) {
    const referenced = new Set<string>(capture.assetIds);
    referenced.add(capture.primaryAssetId);
    for (const assetId of referenced) {
      const bucket = byAsset.get(assetId);
      if (bucket) {
        bucket.captures.push({ id: capture.id, label: capture.title });
      }
    }
  }

  for (const kit of brandKits) {
    const referenced = new Set<string>();
    for (const logo of kit.logos) {
      if (logo.assetId) referenced.add(logo.assetId);
    }
    for (const assetId of referenced) {
      const bucket = byAsset.get(assetId);
      if (bucket) {
        bucket.brandKits.push({ id: kit.id, label: kit.name });
      }
    }
  }

  return assetIds.map((assetId) => {
    const bucket = byAsset.get(assetId) ?? { projects: [], captures: [], brandKits: [] };
    const referenceCount =
      bucket.projects.length + bucket.captures.length + bucket.brandKits.length;
    return {
      assetId,
      projects: bucket.projects,
      captures: bucket.captures,
      brandKits: bucket.brandKits,
      referenceCount,
      isShared: referenceCount > 1,
      safeToDelete: referenceCount === 0,
      warningMessage: buildWarningMessage(bucket.projects, bucket.captures, bucket.brandKits),
    };
  });
}
