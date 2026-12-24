import { describe, expect, it, vi } from 'vitest';
import { CleanupManager } from '@/capture/cleanup';

describe('CleanupManager', () => {
  it('executes registered callbacks in LIFO order and is idempotent on repeat run()', async () => {
    const order: string[] = [];
    const manager = new CleanupManager();

    manager.register('first', () => {
      order.push('first');
    });
    manager.register('second', () => {
      order.push('second');
    });
    manager.register('third', () => {
      order.push('third');
    });

    expect(manager.size).toBe(3);
    const firstRun = await manager.run();
    expect(firstRun).toEqual({ alreadyCleaned: false, executedCount: 3, errors: [] });
    expect(order).toEqual(['third', 'second', 'first']);
    expect(manager.isCleanedUp).toBe(true);

    const secondRun = await manager.run();
    expect(secondRun).toEqual({ alreadyCleaned: true, executedCount: 0, errors: [] });
    expect(order).toEqual(['third', 'second', 'first']);
  });

  it('continues running remaining cleanup tasks when one throws', async () => {
    const executed: string[] = [];
    const manager = new CleanupManager();

    manager.register('survivor', () => {
      executed.push('survivor');
    });
    manager.register('failing', () => {
      executed.push('failing');
      throw new Error('cleanup boom');
    });

    const result = await manager.run();
    expect(result.executedCount).toBe(2);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]?.label).toBe('failing');
    expect(executed).toEqual(['failing', 'survivor']);
  });

  it('deduplicates entries registered with the same id', async () => {
    const fn = vi.fn();
    const manager = new CleanupManager();

    manager.register('a', fn, 'same-id');
    manager.register('b', fn, 'same-id');

    expect(manager.size).toBe(1);
    await manager.run();
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('restores hidden element styles, overflow, frozen animations, and injected nodes', async () => {
    const manager = new CleanupManager();
    const el = document.createElement('div');
    el.style.setProperty('visibility', 'visible');
    el.style.setProperty('overflow', 'auto');
    document.body.appendChild(el);

    const styleEl = document.createElement('style');
    document.head.appendChild(styleEl);
    const host = document.createElement('div');
    document.body.appendChild(host);

    manager.hideElement(el, 'visibility');
    expect(el.style.getPropertyValue('visibility')).toBe('hidden');
    expect(el.style.getPropertyValue('pointer-events')).toBe('none');

    manager.setOverflow(el, 'hidden', 'hidden', 'hidden');
    expect(el.style.getPropertyValue('overflow')).toBe('hidden');

    manager.freezeAnimations(document);
    expect(document.querySelector('style[data-psnap-freeze-style]')).not.toBeNull();

    manager.registerStyle(styleEl);
    manager.registerHost(host);

    await manager.run();

    expect(el.style.getPropertyValue('visibility')).toBe('visible');
    expect(el.style.getPropertyValue('pointer-events')).toBe('');
    expect(el.style.getPropertyValue('overflow')).toBe('auto');
    expect(document.querySelector('style[data-psnap-freeze-style]')).toBeNull();
    expect(styleEl.isConnected).toBe(false);
    expect(host.isConnected).toBe(false);

    el.remove();
  });

  it('restores element scroll positions and supports synchronous runSync()', () => {
    const manager = new CleanupManager();
    const scroller = document.createElement('div');
    scroller.scrollLeft = 42;
    scroller.scrollTop = 180;

    manager.saveScrollPosition(scroller);
    scroller.scrollLeft = 0;
    scroller.scrollTop = 999;

    const result = manager.runSync();
    expect(result.alreadyCleaned).toBe(false);
    expect(scroller.scrollLeft).toBe(42);
    expect(scroller.scrollTop).toBe(180);

    expect(manager.runSync().alreadyCleaned).toBe(true);
  });

  it('clears pending timers when cleaned up', async () => {
    vi.useFakeTimers();
    const onTimeout = vi.fn();
    const manager = new CleanupManager();
    manager.registerTimeout(500, onTimeout);
    await manager.run();
    vi.advanceTimersByTime(1000);
    expect(onTimeout).not.toHaveBeenCalled();
    vi.useRealTimers();
  });
});
