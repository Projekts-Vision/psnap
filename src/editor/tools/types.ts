export type StudioToolId =
  | 'select'
  | 'hand'
  | 'crop'
  | 'text'
  | 'shape-rect'
  | 'shape-ellipse'
  | 'line'
  | 'arrow'
  | 'curved-arrow'
  | 'freehand'
  | 'highlight'
  | 'step'
  | 'callout'
  | 'magnifier'
  | 'measurement'
  | 'redact-blur'
  | 'redact-pixelate'
  | 'redact-mask';

export interface StudioToolDefinition {
  id: StudioToolId;
  label: string;
  shortcut: string;
  cursor: string;
  group: 'navigate' | 'draw' | 'annotate' | 'redact';
}

export const STUDIO_TOOLS: readonly StudioToolDefinition[] = [
  { id: 'select', label: 'Select', shortcut: 'V', cursor: 'default', group: 'navigate' },
  { id: 'hand', label: 'Pan Canvas', shortcut: 'H', cursor: 'grab', group: 'navigate' },
  { id: 'crop', label: 'Crop Image', shortcut: 'C', cursor: 'crosshair', group: 'navigate' },
  { id: 'text', label: 'Text', shortcut: 'T', cursor: 'text', group: 'draw' },
  { id: 'shape-rect', label: 'Rectangle', shortcut: 'R', cursor: 'crosshair', group: 'draw' },
  { id: 'shape-ellipse', label: 'Ellipse', shortcut: 'O', cursor: 'crosshair', group: 'draw' },
  { id: 'line', label: 'Line', shortcut: 'L', cursor: 'crosshair', group: 'draw' },
  { id: 'arrow', label: 'Arrow', shortcut: 'A', cursor: 'crosshair', group: 'annotate' },
  {
    id: 'curved-arrow',
    label: 'Curved Arrow',
    shortcut: 'Shift+A',
    cursor: 'crosshair',
    group: 'annotate',
  },
  { id: 'freehand', label: 'Freehand Pen', shortcut: 'P', cursor: 'crosshair', group: 'annotate' },
  {
    id: 'highlight',
    label: 'Highlight',
    shortcut: 'Shift+H',
    cursor: 'crosshair',
    group: 'annotate',
  },
  { id: 'step', label: 'Numbered Step', shortcut: 'N', cursor: 'cell', group: 'annotate' },
  { id: 'callout', label: 'Callout Bubble', shortcut: 'B', cursor: 'crosshair', group: 'annotate' },
  {
    id: 'magnifier',
    label: 'Magnifier Loupe',
    shortcut: 'M',
    cursor: 'zoom-in',
    group: 'annotate',
  },
  {
    id: 'measurement',
    label: 'Measurement',
    shortcut: 'D',
    cursor: 'crosshair',
    group: 'annotate',
  },
  {
    id: 'redact-mask',
    label: 'Opaque Mask (Secure)',
    shortcut: 'X',
    cursor: 'crosshair',
    group: 'redact',
  },
  {
    id: 'redact-blur',
    label: 'Blur (Visual Only)',
    shortcut: 'Shift+B',
    cursor: 'crosshair',
    group: 'redact',
  },
  {
    id: 'redact-pixelate',
    label: 'Pixelate (Visual Only)',
    shortcut: 'Shift+X',
    cursor: 'crosshair',
    group: 'redact',
  },
] as const;

export function getToolDefinition(id: StudioToolId): StudioToolDefinition {
  return STUDIO_TOOLS.find((tool) => tool.id === id) ?? STUDIO_TOOLS[0]!;
}
