import type { AnnotationLayer } from '@/domain/documents';
import {
  addStep,
  removeStep,
  renumberSteps,
  reorderSteps,
  stepSessionSchema,
  type StepExportFormat,
  type StepItem,
  type StepSession,
} from '@/domain/recipes';
import { createId } from '@/shared/utilities';

export interface StepSessionStorageAdapter {
  load(sessionId: string): Promise<StepSession | null>;
  save(session: StepSession): Promise<void>;
  delete?(sessionId: string): Promise<void>;
}

export interface AddCapturedStepInput {
  id?: string;
  title?: string;
  caption?: string;
  captureId?: string;
  assetId: string;
  thumbnailId?: string;
  annotationsCount?: number;
}

export interface UpdateStepPatch {
  title?: string;
  caption?: string;
  annotationsCount?: number;
  thumbnailId?: string;
}

export type StepSessionListener = (session: StepSession) => void;

export function createEmptyStepSession(
  overrides: Partial<
    Pick<StepSession, 'id' | 'title' | 'description' | 'brandKitId' | 'exportFormat'>
  > = {},
  now = Date.now(),
): StepSession {
  return {
    id: overrides.id ?? createId('steps'),
    title: overrides.title?.trim() || 'Untitled Guide',
    ...(overrides.description !== undefined ? { description: overrides.description } : {}),
    steps: [],
    ...(overrides.brandKitId !== undefined ? { brandKitId: overrides.brandKitId } : {}),
    exportFormat: overrides.exportFormat ?? 'markdown',
    createdAt: now,
    updatedAt: now,
  };
}

export function createInMemoryStepStorage(): StepSessionStorageAdapter {
  const store = new Map<string, StepSession>();
  return {
    async load(sessionId: string): Promise<StepSession | null> {
      const found = store.get(sessionId);
      if (!found) return null;
      return structuredClone(found);
    },
    async save(session: StepSession): Promise<void> {
      store.set(session.id, structuredClone(session));
    },
    async delete(sessionId: string): Promise<void> {
      store.delete(sessionId);
    },
  };
}

export function getStepDisplayNumber(step: Pick<StepItem, 'order'>): number {
  return step.order + 1;
}

export function buildStepBadgeLayer(
  step: StepItem,
  position: { x: number; y: number },
  options: { accentColor?: string; textColor?: string; size?: number } = {},
): AnnotationLayer {
  const displayNumber = getStepDisplayNumber(step);
  const size = options.size ?? 32;
  return {
    id: `step-badge-${step.id}`,
    name: `Step ${displayNumber} Badge`,
    type: 'annotation',
    kind: 'step',
    stepNumber: displayNumber,
    visible: true,
    locked: false,
    opacity: 1,
    transform: {
      x: position.x,
      y: position.y,
      width: size,
      height: size,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
    },
    stroke: {
      color: options.accentColor ?? '#B9A6FF',
      width: 2,
    },
    fill: options.accentColor ?? '#B9A6FF',
    textColor: options.textColor ?? '#050507',
    fontFamily: 'Outfit, system-ui, sans-serif',
    fontSize: Math.round(size * 0.48),
  };
}

/**
 * Manages multi-screenshot Step Builder documentation sessions:
 * auto-numbered steps, reorder renumbering, inline edits, and persistence.
 */
export class StepSessionController {
  private session: StepSession;
  private readonly listeners = new Set<StepSessionListener>();
  private readonly storage: StepSessionStorageAdapter;

  constructor(initialSession?: StepSession, storage?: StepSessionStorageAdapter) {
    this.session = initialSession
      ? { ...initialSession, steps: renumberSteps(initialSession.steps) }
      : createEmptyStepSession();
    this.storage = storage ?? createInMemoryStepStorage();
  }

  getSession(): StepSession {
    return this.session;
  }

  subscribe(listener: StepSessionListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private commit(next: StepSession): StepSession {
    this.session = next;
    for (const listener of this.listeners) {
      listener(this.session);
    }
    return this.session;
  }

  setTitle(title: string, now = Date.now()): StepSession {
    return this.commit({
      ...this.session,
      title: title.slice(0, 160),
      updatedAt: now,
    });
  }

  setDescription(description: string | undefined, now = Date.now()): StepSession {
    const normalized = description?.slice(0, 600);
    return this.commit({
      ...this.session,
      description: normalized && normalized.length > 0 ? normalized : undefined,
      updatedAt: now,
    });
  }

  setExportFormat(exportFormat: StepExportFormat, now = Date.now()): StepSession {
    return this.commit({ ...this.session, exportFormat, updatedAt: now });
  }

  setBrandKit(brandKitId: string | undefined, now = Date.now()): StepSession {
    return this.commit({ ...this.session, brandKitId, updatedAt: now });
  }

  addCapturedStep(input: AddCapturedStepInput, now = Date.now()): StepItem {
    const nextNumber = this.session.steps.length + 1;
    const rawTitle = input.title?.trim() ?? '';
    const step: StepItem = {
      id: input.id ?? createId('step'),
      order: this.session.steps.length,
      title: rawTitle.length > 0 ? rawTitle.slice(0, 160) : `Step ${nextNumber}`,
      caption: (input.caption ?? '').slice(0, 1000),
      ...(input.captureId !== undefined ? { captureId: input.captureId } : {}),
      assetId: input.assetId,
      ...(input.thumbnailId !== undefined ? { thumbnailId: input.thumbnailId } : {}),
      annotationsCount: Math.max(0, Math.floor(input.annotationsCount ?? 0)),
      createdAt: now,
      updatedAt: now,
    };
    const updated = addStep(this.session, step, now);
    this.commit(updated);
    return updated.steps[updated.steps.length - 1] ?? step;
  }

  updateStep(stepId: string, patch: UpdateStepPatch, now = Date.now()): StepSession {
    let changed = false;
    const steps = this.session.steps.map((step) => {
      if (step.id !== stepId) return step;
      changed = true;
      const nextTitle = patch.title !== undefined ? patch.title.slice(0, 160) : step.title;
      return {
        ...step,
        title: nextTitle,
        caption: patch.caption !== undefined ? patch.caption.slice(0, 1000) : step.caption,
        annotationsCount:
          patch.annotationsCount !== undefined
            ? Math.max(0, Math.floor(patch.annotationsCount))
            : step.annotationsCount,
        ...(patch.thumbnailId !== undefined ? { thumbnailId: patch.thumbnailId } : {}),
        updatedAt: now,
      };
    });
    if (!changed) return this.session;
    return this.commit({ ...this.session, steps: renumberSteps(steps), updatedAt: now });
  }

  reorderStep(fromIndex: number, toIndex: number, now = Date.now()): StepSession {
    const next = reorderSteps(this.session, fromIndex, toIndex, now);
    if (next === this.session) return this.session;
    return this.commit(next);
  }

  moveStepUp(stepId: string, now = Date.now()): StepSession {
    const idx = this.session.steps.findIndex((step) => step.id === stepId);
    if (idx <= 0) return this.session;
    return this.reorderStep(idx, idx - 1, now);
  }

  moveStepDown(stepId: string, now = Date.now()): StepSession {
    const idx = this.session.steps.findIndex((step) => step.id === stepId);
    if (idx < 0 || idx >= this.session.steps.length - 1) return this.session;
    return this.reorderStep(idx, idx + 1, now);
  }

  removeStep(stepId: string, now = Date.now()): StepSession {
    const exists = this.session.steps.some((step) => step.id === stepId);
    if (!exists) return this.session;
    return this.commit(removeStep(this.session, stepId, now));
  }

  clearSteps(now = Date.now()): StepSession {
    if (this.session.steps.length === 0) return this.session;
    return this.commit({ ...this.session, steps: [], updatedAt: now });
  }

  replaceSession(next: StepSession): StepSession {
    const parsed = stepSessionSchema.parse(next);
    return this.commit({ ...parsed, steps: renumberSteps(parsed.steps) });
  }

  async persist(): Promise<void> {
    // Trim titles only at persistence time so live typing preserves spaces.
    const normalized: StepSession = {
      ...this.session,
      title: this.session.title.trim() || 'Untitled Guide',
      steps: this.session.steps.map((step, idx) => ({
        ...step,
        title: step.title.trim() || `Step ${idx + 1}`,
      })),
    };
    const validated = stepSessionSchema.parse(normalized);
    await this.storage.save(validated);
  }

  async load(sessionId: string): Promise<StepSession | null> {
    const loaded = await this.storage.load(sessionId);
    if (!loaded) return null;
    const validated = stepSessionSchema.parse(loaded);
    return this.commit({ ...validated, steps: renumberSteps(validated.steps) });
  }
}
