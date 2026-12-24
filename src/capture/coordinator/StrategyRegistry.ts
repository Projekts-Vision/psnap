/**
 * Registry resolving CaptureRequest objects to concrete CaptureStrategy implementations.
 */

import { ContainerCaptureStrategy } from '../strategies/ContainerCaptureStrategy';
import { CustomViewportStrategy } from '../strategies/CustomViewportStrategy';
import { ElementCaptureStrategy } from '../strategies/ElementCaptureStrategy';
import { FullPageCaptureStrategy } from '../strategies/FullPageCaptureStrategy';
import { MultiRegionCaptureStrategy } from '../strategies/MultiRegionCaptureStrategy';
import { RegionCaptureStrategy } from '../strategies/RegionCaptureStrategy';
import { ResponsiveCaptureStrategy } from '../strategies/ResponsiveCaptureStrategy';
import { ViewportCaptureStrategy } from '../strategies/ViewportCaptureStrategy';
import type { CaptureRequest, CaptureStrategy, StrategyDependencies } from '../strategies/types';

export class StrategyRegistry {
  private readonly strategies: CaptureStrategy[] = [];
  private readonly byId = new Map<string, CaptureStrategy>();

  register(strategy: CaptureStrategy): this {
    if (this.byId.has(strategy.id)) {
      const idx = this.strategies.findIndex((s) => s.id === strategy.id);
      if (idx !== -1) this.strategies.splice(idx, 1);
    }
    this.strategies.push(strategy);
    this.byId.set(strategy.id, strategy);
    return this;
  }

  get(id: string): CaptureStrategy | undefined {
    return this.byId.get(id);
  }

  list(): readonly CaptureStrategy[] {
    return [...this.strategies];
  }

  async resolve(request: CaptureRequest): Promise<CaptureStrategy | undefined> {
    for (const strategy of this.strategies) {
      if (await strategy.supports(request)) {
        return strategy;
      }
    }
    return undefined;
  }
}

/**
 * Creates a StrategyRegistry preloaded with all 8 standard P-Snap capture strategies.
 */
export function createDefaultStrategyRegistry(deps: StrategyDependencies): StrategyRegistry {
  return new StrategyRegistry()
    .register(new ViewportCaptureStrategy(deps))
    .register(new RegionCaptureStrategy(deps))
    .register(new ElementCaptureStrategy(deps))
    .register(new FullPageCaptureStrategy(deps))
    .register(new ContainerCaptureStrategy(deps))
    .register(new CustomViewportStrategy(deps))
    .register(new ResponsiveCaptureStrategy(deps))
    .register(new MultiRegionCaptureStrategy(deps));
}
