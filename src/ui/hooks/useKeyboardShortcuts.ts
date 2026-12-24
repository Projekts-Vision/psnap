import { useEffect, useRef } from 'react';

export interface KeyboardShortcut {
  /** Normalized combo, e.g. "mod+k", "mod+shift+z", "v", "arrowup", "escape" */
  combo: string;
  handler: (event: KeyboardEvent) => void;
  enabled?: boolean;
  allowInInput?: boolean;
  preventDefault?: boolean;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  return target.isContentEditable;
}

function isInteractiveActivationTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  if (tag === 'button' || tag === 'a' || tag === 'summary') return true;
  const role = target.getAttribute('role');
  return role === 'button' || role === 'radio' || role === 'tab' || role === 'menuitem';
}

export function normalizeCombo(combo: string): string {
  const parts = combo
    .toLowerCase()
    .split('+')
    .map((part) => part.trim())
    .filter(Boolean);
  const modifiers = new Set<string>();
  let key = '';
  for (const part of parts) {
    if (part === 'mod' || part === 'cmdorctrl' || part === 'commandorcontrol') {
      modifiers.add('mod');
    } else if (part === 'ctrl' || part === 'control' || part === 'cmd' || part === 'meta') {
      modifiers.add(part === 'control' ? 'ctrl' : part);
    } else if (part === 'shift' || part === 'alt' || part === 'option') {
      modifiers.add(part === 'option' ? 'alt' : part);
    } else {
      key = part === ' ' ? 'space' : part;
    }
  }
  const ordered = ['mod', 'ctrl', 'meta', 'alt', 'shift'].filter((m) => modifiers.has(m));
  return [...ordered, key].filter(Boolean).join('+');
}

export function eventMatchesCombo(event: KeyboardEvent, combo: string): boolean {
  const normalized = normalizeCombo(combo);
  const parts = normalized.split('+');
  const expectedKey = parts[parts.length - 1] ?? '';
  const mods = new Set(parts.slice(0, -1));

  const eventKey = event.key === ' ' ? 'space' : event.key.toLowerCase();
  const isShiftedDigit1 =
    expectedKey === '1' && mods.has('shift') && (event.code === 'Digit1' || event.key === '!');
  if (eventKey !== expectedKey && !isShiftedDigit1) return false;

  const hasMod = event.metaKey || event.ctrlKey;
  if (mods.has('mod') && !hasMod) return false;
  if (!mods.has('mod')) {
    if (mods.has('ctrl') !== event.ctrlKey) return false;
    if (mods.has('meta') !== event.metaKey) return false;
  }
  if (mods.has('alt') !== event.altKey) return false;
  if (mods.has('shift') !== event.shiftKey) return false;
  return true;
}

export function formatShortcutHint(combo: string): string {
  const isMac = typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform);
  const parts = normalizeCombo(combo).split('+');
  const labels: Record<string, string> = {
    mod: isMac ? '⌘' : 'Ctrl',
    ctrl: isMac ? '⌃' : 'Ctrl',
    meta: isMac ? '⌘' : 'Meta',
    alt: isMac ? '⌥' : 'Alt',
    shift: isMac ? '⇧' : 'Shift',
    escape: 'Esc',
    enter: '↵',
    backspace: '⌫',
    delete: 'Del',
    space: 'Space',
    arrowup: '↑',
    arrowdown: '↓',
    arrowleft: '←',
    arrowright: '→',
  };
  return parts.map((part) => labels[part] ?? part.toUpperCase()).join(isMac ? '' : '+');
}

export function findShortcutConflicts(
  shortcuts: ReadonlyArray<{ id: string; shortcut?: string }>,
): Set<string> {
  const seen = new Map<string, string[]>();
  for (const item of shortcuts) {
    if (!item.shortcut) continue;
    const key = normalizeCombo(item.shortcut);
    const list = seen.get(key) ?? [];
    list.push(item.id);
    seen.set(key, list);
  }
  const conflicts = new Set<string>();
  for (const ids of seen.values()) {
    if (ids.length > 1) {
      for (const id of ids) conflicts.add(id);
    }
  }
  return conflicts;
}

export function useKeyboardShortcuts(shortcuts: ReadonlyArray<KeyboardShortcut>): void {
  const ref = useRef<ReadonlyArray<KeyboardShortcut>>(shortcuts);
  ref.current = shortcuts;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const inInput = isEditableTarget(event.target);
      const onInteractive = isInteractiveActivationTarget(event.target);
      for (const shortcut of ref.current) {
        if (shortcut.enabled === false) continue;
        if (inInput && !shortcut.allowInInput) continue;
        if (onInteractive && normalizeCombo(shortcut.combo) === 'enter' && !shortcut.allowInInput) {
          continue;
        }
        if (eventMatchesCombo(event, shortcut.combo)) {
          if (shortcut.preventDefault !== false) {
            event.preventDefault();
          }
          shortcut.handler(event);
          return;
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
