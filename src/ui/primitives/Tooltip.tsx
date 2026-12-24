import {
  cloneElement,
  isValidElement,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import { cn } from './cn';

export type TooltipPlacement = 'top' | 'bottom' | 'left' | 'right';

export interface TooltipProps {
  content: ReactNode;
  children: ReactElement<{
    'aria-describedby'?: string;
    onMouseEnter?: (event: React.MouseEvent) => void;
    onMouseLeave?: (event: React.MouseEvent) => void;
    onFocus?: (event: React.FocusEvent) => void;
    onBlur?: (event: React.FocusEvent) => void;
    onKeyDown?: (event: React.KeyboardEvent) => void;
  }>;
  placement?: TooltipPlacement;
  delayMs?: number;
  disabled?: boolean;
  className?: string;
}

const PLACEMENT_CLASSES: Record<TooltipPlacement, string> = {
  top: 'bottom-full left-1/2 -translate-x-1/2 mb-1.5',
  bottom: 'top-full left-1/2 -translate-x-1/2 mt-1.5',
  left: 'right-full top-1/2 -translate-y-1/2 mr-1.5',
  right: 'left-full top-1/2 -translate-y-1/2 ml-1.5',
};

export function Tooltip({
  content,
  children,
  placement = 'top',
  delayMs = 240,
  disabled = false,
  className,
}: TooltipProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimer = () => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  useEffect(() => clearTimer, []);

  const show = () => {
    if (disabled) return;
    clearTimer();
    timerRef.current = setTimeout(() => setOpen(true), delayMs);
  };

  const hide = () => {
    clearTimer();
    setOpen(false);
  };

  if (!isValidElement(children)) {
    return children;
  }

  const prevDescribedBy = children.props['aria-describedby'];
  const describedBy = open ? [prevDescribedBy, id].filter(Boolean).join(' ') : prevDescribedBy;

  const trigger = cloneElement(children, {
    'aria-describedby': describedBy,
    onMouseEnter: (event: React.MouseEvent) => {
      children.props.onMouseEnter?.(event);
      show();
    },
    onMouseLeave: (event: React.MouseEvent) => {
      children.props.onMouseLeave?.(event);
      hide();
    },
    onFocus: (event: React.FocusEvent) => {
      children.props.onFocus?.(event);
      show();
    },
    onBlur: (event: React.FocusEvent) => {
      children.props.onBlur?.(event);
      hide();
    },
    onKeyDown: (event: React.KeyboardEvent) => {
      children.props.onKeyDown?.(event);
      if (event.key === 'Escape') {
        hide();
      }
    },
  });

  return (
    <span className="relative inline-flex">
      {trigger}
      {open && !disabled && (
        <span
          id={id}
          role="tooltip"
          className={cn(
            'pointer-events-none absolute z-[var(--z-tooltip)] whitespace-nowrap',
            'rounded-[var(--radius-sm)] border border-[var(--border-default)]',
            'bg-[var(--surface-elevated)] px-2 py-1 text-xs font-medium text-[var(--text-primary)]',
            'shadow-[var(--shadow-md)]',
            PLACEMENT_CLASSES[placement],
            className,
          )}
        >
          {content}
        </span>
      )}
    </span>
  );
}
