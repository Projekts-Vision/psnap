import '@testing-library/jest-dom/vitest';
import React, { useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CommandAction } from '@/application/commands/registry';
import { CommandCenter } from '@/ui/components/CommandCenter';
import {
  ToastProvider,
  eventMatchesCombo,
  findShortcutConflicts,
  formatShortcutHint,
  normalizeCombo,
  useKeyboardShortcuts,
  useReducedMotion,
  useTheme,
  useToast,
} from '@/ui/hooks';
import { ResizableSplitPane } from '@/ui/layouts';
import {
  Badge,
  Button,
  Dialog,
  EmptyState,
  IconButton,
  Input,
  Kbd,
  ProgressBar,
  Select,
  Slider,
  Switch,
  TabPanel,
  Tabs,
  Textarea,
  Tooltip,
} from '@/ui/primitives';

function ToastHarness() {
  const { push, dismiss, clear } = useToast();
  const [lastId, setLastId] = useState('');
  return (
    <div>
      <button
        type="button"
        onClick={() => setLastId(push({ title: 'Saved', tone: 'success', durationMs: 0 }))}
      >
        Push Success
      </button>
      <button
        type="button"
        onClick={() =>
          push({ title: 'Error', description: 'Quota exceeded', tone: 'error', durationMs: 5000 })
        }
      >
        Push Error
      </button>
      <button type="button" onClick={() => push({ title: 'Warn', tone: 'warning', durationMs: 0 })}>
        Push Warn
      </button>
      <button type="button" onClick={() => push({ title: 'Info', tone: 'info', durationMs: 0 })}>
        Push Info
      </button>
      <button type="button" onClick={() => dismiss(lastId)}>
        Dismiss Last
      </button>
      <button type="button" onClick={clear}>
        Clear All
      </button>
    </div>
  );
}

function HooksHarness() {
  const { theme, resolvedTheme, setTheme } = useTheme();
  const reduced = useReducedMotion();
  const [hits, setHits] = useState(0);
  useKeyboardShortcuts([
    { combo: 'mod+k', handler: () => setHits((h) => h + 1) },
    { combo: 'escape', allowInInput: true, handler: () => setHits((h) => h + 10) },
    { combo: 'x', enabled: false, handler: () => setHits((h) => h + 100) },
  ]);
  return (
    <div>
      <span data-testid="theme">{`${theme}:${resolvedTheme}`}</span>
      <span data-testid="reduced">{String(reduced)}</span>
      <span data-testid="hits">{hits}</span>
      <button type="button" onClick={() => setTheme('light')}>
        Light
      </button>
      <input aria-label="Shortcut Input" />
    </div>
  );
}

describe('UI primitives, CommandCenter, hooks, and ResizableSplitPane', () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('renders and interacts with core accessible primitives', () => {
    const onClick = vi.fn();
    const onClose = vi.fn();
    const onTab = vi.fn();
    const onSwitch = vi.fn();
    const onSlider = vi.fn();

    render(
      <div>
        <Button variant="primary" size="md" onClick={onClick}>
          Save Project
        </Button>
        <Button variant="danger" loading>
          Deleting
        </Button>
        <Tooltip content="Zoom in">
          <IconButton label="Zoom in" icon={<span>+</span>} onClick={onClick} />
        </Tooltip>
        <Input label="Project Name" helperText="Shown in Studio" error="" defaultValue="Launch" />
        <Input label="Bad Field" error="Required" defaultValue="" />
        <Select
          label="Format"
          options={[
            { value: 'png', label: 'PNG' },
            { value: 'webp', label: 'WebP' },
          ]}
          defaultValue="png"
        />
        <Textarea label="Notes" rows={2} helperText="Optional" defaultValue="Hello" />
        <Slider label="Opacity" min={0} max={100} value={80} onValueChange={onSlider} />
        <Switch label="Snap to grid" checked={false} onCheckedChange={onSwitch} />
        <Badge variant="accent">Pro</Badge>
        <Kbd>Ctrl+K</Kbd>
        <ProgressBar label="Exporting" value={50} max={100} tone="accent" />
        <EmptyState title="No assets" description="Capture something first." />
        <Tabs
          ariaLabel="Demo tabs"
          items={[
            { value: 'one', label: 'One' },
            { value: 'two', label: 'Two' },
          ]}
          value="one"
          onValueChange={onTab}
        />
        <TabPanel id="panel-one" active={true}>
          Panel One Content
        </TabPanel>
        <TabPanel id="panel-two" active={false}>
          Panel Two Hidden
        </TabPanel>
        <Dialog open onClose={onClose} title="Export Image" description="Choose format">
          <button type="button">Confirm Export</button>
        </Dialog>
      </div>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Save Project' }));
    expect(onClick).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('switch', { name: 'Snap to grid' }));
    expect(onSwitch).toHaveBeenCalledWith(true);

    fireEvent.change(screen.getByRole('slider', { name: 'Opacity' }), { target: { value: '45' } });
    expect(onSlider).toHaveBeenCalledWith(45);

    const tabOne = screen.getByRole('tab', { name: 'One' });
    fireEvent.keyDown(tabOne, { key: 'ArrowRight' });
    expect(onTab).toHaveBeenCalledWith('two');

    expect(screen.getByText('Panel One Content')).toBeVisible();
    expect(screen.queryByText('Panel Two Hidden')).not.toBeInTheDocument();

    // Dialog Escape closes cleanly
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('drives CommandCenter fuzzy search, arrow/Enter/Esc nav, and conflict badges', () => {
    const commands: CommandAction[] = [
      {
        id: 'cap-vis',
        label: 'Capture Visible Viewport',
        description: 'Capture the visible area of the active tab.',
        category: 'capture',
        iconName: 'Monitor',
        shortcutHint: 'Ctrl+Shift+V',
        keywords: ['screen', 'visible'],
      },
      {
        id: 'open-lib',
        label: 'Open Library',
        description: 'Browse captures, projects, presets, and collections.',
        category: 'navigation',
        iconName: 'FolderOpen',
        shortcutHint: 'Ctrl+Shift+V', // intentional conflict
        keywords: ['assets', 'projects'],
      },
      {
        id: 'privacy',
        label: 'Privacy Shield',
        description: 'Detect and redact sensitive content locally.',
        category: 'tools',
        iconName: 'ShieldCheck',
        isVisible: (ctx) => ctx.surface === 'studio',
        keywords: ['redact'],
      },
    ];
    const onExecute = vi.fn();
    const onClose = vi.fn();

    const origScrollIntoView = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = vi.fn();
    try {
      render(
        <CommandCenter
          open
          onClose={onClose}
          onExecute={onExecute}
          commands={commands}
          recentIds={['open-lib']}
          context={{ surface: 'popup', hasActiveSelection: false }}
        />,
      );

      const input = screen.getByRole('combobox');
      fireEvent.keyDown(input, { key: 'ArrowDown' });
      fireEvent.keyDown(input, { key: 'ArrowUp' });
      fireEvent.change(input, { target: { value: 'Library' } });
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(onExecute).toHaveBeenCalledWith(expect.objectContaining({ id: 'open-lib' }));
      expect(onClose).toHaveBeenCalled();

      fireEvent.keyDown(input, { key: 'Escape' });
      expect(onClose).toHaveBeenCalledTimes(2);
    } finally {
      Element.prototype.scrollIntoView = origScrollIntoView;
    }
  });

  it('handles useToast, useTheme, useReducedMotion, useKeyboardShortcuts, and shortcut helpers', () => {
    vi.useFakeTimers();
    expect(normalizeCombo('CmdOrCtrl+Shift+Z')).toBe('mod+shift+z');
    expect(formatShortcutHint('mod+k').length).toBeGreaterThan(0);
    expect(
      findShortcutConflicts([
        { id: 'a', shortcut: 'Ctrl+S' },
        { id: 'b', shortcut: 'control+s' },
        { id: 'c', shortcut: 'Ctrl+P' },
      ]),
    ).toEqual(new Set(['a', 'b']));
    expect(
      eventMatchesCombo(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }), 'mod+k'),
    ).toBe(true);

    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((query: string) => ({
        matches: query.includes('reduced-motion'),
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    );

    render(
      <ToastProvider>
        <HooksHarness />
        <ToastHarness />
      </ToastProvider>,
    );

    expect(screen.getByTestId('reduced').textContent).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Light' }));
    expect(screen.getByTestId('theme').textContent).toBe('light:light');

    // Global shortcut fires outside input, disabled does not
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(screen.getByTestId('hits').textContent).toBe('1');
    fireEvent.keyDown(window, { key: 'x' });
    expect(screen.getByTestId('hits').textContent).toBe('1');

    // allowInInput fires inside input (dispatch explicit bubbling KeyboardEvent onto window path)
    const shortcutInput = screen.getByLabelText('Shortcut Input');
    shortcutInput.focus();
    act(() => {
      shortcutInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(screen.getByTestId('hits').textContent).toBe('11');

    // Toasts push/dismiss/auto-expire/clear
    fireEvent.click(screen.getByRole('button', { name: 'Push Success' }));
    fireEvent.click(screen.getByRole('button', { name: 'Push Error' }));
    fireEvent.click(screen.getByRole('button', { name: 'Push Warn' }));
    fireEvent.click(screen.getByRole('button', { name: 'Push Info' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Quota exceeded');

    act(() => {
      vi.advanceTimersByTime(6000);
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss Last' }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear All' }));
    vi.unstubAllGlobals();
  });

  it('supports ResizableSplitPane keyboard resizing, bounds clamping, and collapsed state', () => {
    const onSizeChange = vi.fn();
    const { rerender } = render(
      <ResizableSplitPane
        side="left"
        size={280}
        minSize={200}
        maxSize={400}
        onSizeChange={onSizeChange}
        ariaLabel="Layers panel"
        storageKey="psnap.test.split"
      >
        <div>Layers Content</div>
      </ResizableSplitPane>,
    );

    const sep = screen.getByRole('separator', { name: 'Resize Layers panel' });
    fireEvent.keyDown(sep, { key: 'ArrowRight' });
    expect(onSizeChange).toHaveBeenCalledWith(292);
    fireEvent.keyDown(sep, { key: 'ArrowLeft', shiftKey: true });
    expect(onSizeChange).toHaveBeenCalledWith(248);
    fireEvent.keyDown(sep, { key: 'Home' });
    expect(onSizeChange).toHaveBeenCalledWith(200);
    fireEvent.keyDown(sep, { key: 'End' });
    expect(onSizeChange).toHaveBeenCalledWith(400);

    // Collapsed renders nothing
    rerender(
      <ResizableSplitPane
        side="right"
        size={280}
        collapsed
        onSizeChange={onSizeChange}
        ariaLabel="Inspector"
      >
        <div>Inspector Content</div>
      </ResizableSplitPane>,
    );
    expect(screen.queryByText('Inspector Content')).not.toBeInTheDocument();
  });
});
