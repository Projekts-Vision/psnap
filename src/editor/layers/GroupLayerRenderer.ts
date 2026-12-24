import type { GroupLayer, StudioLayer } from '@/domain/documents';
import { type CanvasContext2D, applyLayerTransform, clampOpacity } from './geometry';
import type { LayerRenderContext } from './types';

export type SingleLayerDrawer = (layer: StudioLayer, renderCtx: LayerRenderContext) => void;

/**
 * Recursively renders a GroupLayer's children with composed opacity and cycle protection.
 * Child layer transforms are stored in document space, so we apply group opacity and offset
 * only relative to the group's rotation/scale when non-identity.
 */
export function renderGroupLayer(
  ctx: CanvasContext2D,
  group: GroupLayer,
  renderCtx: LayerRenderContext,
  drawLayer: SingleLayerDrawer,
): void {
  if (!group.visible || renderCtx.visited.has(group.id)) return;
  renderCtx.visited.add(group.id);

  ctx.save();
  ctx.globalAlpha *= clampOpacity(group.opacity);

  const hasNonIdentityTransform =
    group.transform.rotation !== 0 || group.transform.scaleX !== 1 || group.transform.scaleY !== 1;

  if (hasNonIdentityTransform) {
    applyLayerTransform(ctx, group.transform);
    ctx.translate(-group.transform.x, -group.transform.y);
  }

  const layerById = new Map<string, StudioLayer>();
  for (const l of renderCtx.doc.layers) {
    layerById.set(l.id, l);
  }

  for (const childId of group.childIds) {
    const child = layerById.get(childId);
    if (child && child.visible) {
      drawLayer(child, renderCtx);
    }
  }

  ctx.restore();
  renderCtx.visited.delete(group.id);
}
