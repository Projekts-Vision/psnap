import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AlertCircle, AlertTriangle, Check, Info, X } from '@/ui/icons';
import { cn } from '@/ui/primitives';

export type ToastTone = 'info' | 'success' | 'warning' | 'error';

export interface ToastOptions {
  title: string;
  description?: string;
  tone?: ToastTone;
  durationMs?: number;
}

interface ToastItem extends ToastOptions {
  id: string;
  tone: ToastTone;
}

interface ToastContextValue {
  push: (options: ToastOptions) => string;
  dismiss: (id: string) => void;
  clear: () => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const MAX_TOASTS = 4;
let toastSeq = 0;

function ToastIcon({ tone }: { tone: ToastTone }): React.ReactElement {
  const cls = 'h-4 w-4 shrink-0 mt-0.5';
  switch (tone) {
    case 'success':
      return <Check className={cn(cls, 'text-[var(--status-success)]')} aria-hidden="true" />;
    case 'warning':
      return (
        <AlertTriangle className={cn(cls, 'text-[var(--status-warning)]')} aria-hidden="true" />
      );
    case 'error':
      return <AlertCircle className={cn(cls, 'text-[var(--status-error)]')} aria-hidden="true" />;
    default:
      return <Info className={cn(cls, 'text-[var(--accent-primary)]')} aria-hidden="true" />;
  }
}

export function ToastProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, number>>(new Map());

  const clearTimer = useCallback((id: string): void => {
    const timer = timersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
  }, []);

  const dismiss = useCallback(
    (id: string): void => {
      clearTimer(id);
      setToasts((prev) => prev.filter((item) => item.id !== id));
    },
    [clearTimer],
  );

  const push = useCallback(
    (options: ToastOptions): string => {
      toastSeq += 1;
      const id = `toast_${toastSeq}`;
      const tone = options.tone ?? 'info';
      const durationMs = options.durationMs ?? (tone === 'error' ? 6000 : 3800);
      setToasts((prev) => {
        const next = [{ ...options, id, tone }, ...prev];
        if (next.length > MAX_TOASTS) {
          for (const evicted of next.slice(MAX_TOASTS)) {
            clearTimer(evicted.id);
          }
          return next.slice(0, MAX_TOASTS);
        }
        return next;
      });
      if (durationMs > 0) {
        const timer = window.setTimeout(() => dismiss(id), durationMs);
        timersRef.current.set(id, timer);
      }
      return id;
    },
    [clearTimer, dismiss],
  );

  const clear = useCallback((): void => {
    for (const timer of timersRef.current.values()) {
      window.clearTimeout(timer);
    }
    timersRef.current.clear();
    setToasts([]);
  }, []);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) {
        window.clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const value = useMemo<ToastContextValue>(
    () => ({ push, dismiss, clear }),
    [push, dismiss, clear],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        className="pointer-events-none fixed bottom-4 right-4 z-[var(--z-dialog)] flex w-[min(360px,calc(100vw-2rem))] flex-col gap-2"
        aria-live="polite"
        aria-relevant="additions text"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            role={toast.tone === 'error' ? 'alert' : 'status'}
            className={cn(
              'pointer-events-auto flex items-start gap-2.5 rounded-[var(--radius-md)] border bg-[var(--surface-elevated)] px-3.5 py-2.5 shadow-[var(--shadow-lg)]',
              toast.tone === 'error'
                ? 'border-[var(--status-error)]/40'
                : toast.tone === 'warning'
                  ? 'border-[var(--status-warning)]/40'
                  : toast.tone === 'success'
                    ? 'border-[var(--status-success)]/40'
                    : 'border-[var(--border-default)]',
            )}
          >
            <ToastIcon tone={toast.tone} />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium leading-4 text-[var(--text-primary)]">
                {toast.title}
              </p>
              {toast.description && (
                <p className="mt-0.5 text-[11px] leading-4 text-[var(--text-muted)]">
                  {toast.description}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismiss(toast.id)}
              aria-label="Dismiss notification"
              className="rounded-[var(--radius-xs)] p-0.5 text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    return {
      push: () => '',
      dismiss: () => undefined,
      clear: () => undefined,
    };
  }
  return ctx;
}
