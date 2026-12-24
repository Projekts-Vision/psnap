import React, { useCallback, useEffect, useRef, useState } from 'react';

export interface ResizableSplitPaneProps {
  side: 'left' | 'right';
  size: number;
  defaultSize?: number;
  minSize?: number;
  maxSize?: number;
  collapsed?: boolean;
  onSizeChange: (nextSize: number) => void;
  ariaLabel: string;
  className?: string;
  storageKey?: string;
  children: React.ReactNode;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function ResizableSplitPane({
  side,
  size,
  defaultSize = 280,
  minSize = 200,
  maxSize = 480,
  collapsed = false,
  onSizeChange,
  ariaLabel,
  className = '',
  storageKey,
  children,
}: ResizableSplitPaneProps): React.ReactElement | null {
  const [dragging, setDragging] = useState(false);
  const startRef = useRef<{ x: number; size: number } | null>(null);
  const hydratedRef = useRef(false);

  useEffect(() => {
    if (!storageKey || hydratedRef.current) return;
    hydratedRef.current = true;
    try {
      const saved = window.localStorage.getItem(storageKey);
      if (saved === null) return;
      const parsed = Number(saved);
      if (Number.isFinite(parsed)) {
        onSizeChange(Math.round(clamp(parsed, minSize, maxSize)));
      }
    } catch {
      // Ignore storage errors.
    }
  }, [maxSize, minSize, onSizeChange, storageKey]);

  const commitSize = useCallback(
    (next: number): void => {
      const clamped = Math.round(clamp(next, minSize, maxSize));
      onSizeChange(clamped);
      if (storageKey) {
        try {
          window.localStorage.setItem(storageKey, String(clamped));
        } catch {
          // Ignore storage errors.
        }
      }
    },
    [maxSize, minSize, onSizeChange, storageKey],
  );

  useEffect(() => {
    if (!dragging) return undefined;

    const onPointerMove = (event: PointerEvent): void => {
      if (!startRef.current) return;
      const delta = event.clientX - startRef.current.x;
      const signed = side === 'left' ? delta : -delta;
      commitSize(startRef.current.size + signed);
    };
    const onPointerUp = (): void => {
      setDragging(false);
      startRef.current = null;
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
    };

    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'col-resize';
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
    };
  }, [commitSize, dragging, side]);

  if (collapsed) return null;

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    startRef.current = { x: event.clientX, size };
    setDragging(true);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    const step = event.shiftKey ? 32 : 12;
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      commitSize(size + (side === 'left' ? -step : step));
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      commitSize(size + (side === 'left' ? step : -step));
    } else if (event.key === 'Home') {
      event.preventDefault();
      commitSize(minSize);
    } else if (event.key === 'End') {
      event.preventDefault();
      commitSize(maxSize);
    }
  };

  const handlePositionClass = side === 'left' ? '-right-1' : '-left-1';

  return (
    <aside
      className={`relative shrink-0 flex flex-col min-h-0 ${className}`}
      style={{ width: `${clamp(size, minSize, maxSize)}px` }}
      aria-label={ariaLabel}
    >
      {children}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={`Resize ${ariaLabel}`}
        aria-valuemin={minSize}
        aria-valuemax={maxSize}
        aria-valuenow={Math.round(clamp(size, minSize, maxSize))}
        tabIndex={0}
        onPointerDown={handlePointerDown}
        onDoubleClick={() => commitSize(defaultSize)}
        onKeyDown={handleKeyDown}
        className={`absolute top-0 bottom-0 ${handlePositionClass} w-2 z-20 cursor-col-resize group focus-visible:outline-2 focus-visible:outline-[var(--halo,#B9A6FF)]`}
      >
        <div
          className={`mx-auto h-full w-px transition-colors ${
            dragging
              ? 'bg-[var(--halo,#B9A6FF)]'
              : 'bg-transparent group-hover:bg-[var(--halo,#B9A6FF)]/60'
          }`}
        />
      </div>
    </aside>
  );
}
