export type CommandCategory = 'capture' | 'tools' | 'navigation' | 'recipes' | 'settings';

export type CommandContextSurface = 'popup' | 'studio' | 'library' | 'options' | 'global';

export interface CommandContextState {
  surface: CommandContextSurface;
  isRestrictedPage?: boolean;
  hasActiveSelection?: boolean;
  hasDebuggerPermission?: boolean;
}

export interface CommandAction {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly category: CommandCategory;
  readonly keywords: readonly string[];
  readonly shortcutHint?: string;
  readonly iconName: string;
  readonly chromeCommandName?: string;
  readonly isVisible?: (ctx: CommandContextState) => boolean;
  readonly isDisabled?: (ctx: CommandContextState) => boolean;
  readonly disabledReason?: (ctx: CommandContextState) => string | undefined;
}

export interface RankedCommand {
  command: CommandAction;
  score: number;
  isRecent: boolean;
  disabled: boolean;
  disabledReason?: string;
}

export const CORE_COMMANDS: readonly CommandAction[] = [
  {
    id: 'capture.visible',
    label: 'Capture Visible Viewport',
    description: 'Capture the currently visible browser viewport at native DPR.',
    category: 'capture',
    keywords: ['visible', 'viewport', 'screen', 'screenshot', 'snap'],
    shortcutHint: 'Alt+Shift+V',
    iconName: 'Monitor',
    chromeCommandName: 'capture-visible',
    isDisabled: (ctx) => Boolean(ctx.isRestrictedPage),
    disabledReason: (ctx) => (ctx.isRestrictedPage ? 'Restricted browser page' : undefined),
  },
  {
    id: 'capture.full-page',
    label: 'Capture Full Page',
    description: 'Scroll and stitch the entire webpage into a high-resolution image.',
    category: 'capture',
    keywords: ['full', 'page', 'scroll', 'stitch', 'entire', 'long'],
    shortcutHint: 'Alt+Shift+F',
    iconName: 'ScrollText',
    chromeCommandName: 'capture-full-page',
    isDisabled: (ctx) => Boolean(ctx.isRestrictedPage),
    disabledReason: (ctx) => (ctx.isRestrictedPage ? 'Restricted browser page' : undefined),
  },
  {
    id: 'capture.region',
    label: 'Capture Area',
    description: 'Drag a precision region with rulers, magnifier, and aspect locks.',
    category: 'capture',
    keywords: ['area', 'region', 'crop', 'select', 'marquee'],
    shortcutHint: 'Alt+Shift+Q',
    iconName: 'Crop',
    chromeCommandName: 'capture-region',
    isDisabled: (ctx) => Boolean(ctx.isRestrictedPage),
    disabledReason: (ctx) => (ctx.isRestrictedPage ? 'Restricted browser page' : undefined),
  },
  {
    id: 'capture.element',
    label: 'Capture Element',
    description: 'Highlight and capture a specific DOM element with hierarchy stepping.',
    category: 'capture',
    keywords: ['element', 'dom', 'node', 'component', 'pick'],
    shortcutHint: 'Alt+Shift+E',
    iconName: 'BoxSelect',
    isDisabled: (ctx) => Boolean(ctx.isRestrictedPage),
    disabledReason: (ctx) => (ctx.isRestrictedPage ? 'Restricted browser page' : undefined),
  },
  {
    id: 'capture.container',
    label: 'Capture Scrollable Container',
    description: 'Stitch a nested scrollable table, chat, modal, or Kanban panel.',
    category: 'capture',
    keywords: ['container', 'table', 'modal', 'kanban', 'nested', 'scroll'],
    iconName: 'PanelTop',
    isDisabled: (ctx) => Boolean(ctx.isRestrictedPage),
    disabledReason: (ctx) => (ctx.isRestrictedPage ? 'Restricted browser page' : undefined),
  },
  {
    id: 'capture.responsive',
    label: 'Capture Responsive Showcase',
    description: 'Capture multiple device viewports and compose them with vector frames.',
    category: 'capture',
    keywords: ['responsive', 'showcase', 'mobile', 'tablet', 'desktop', 'devices'],
    iconName: 'Smartphone',
    isDisabled: (ctx) => Boolean(ctx.isRestrictedPage),
    disabledReason: (ctx) => (ctx.isRestrictedPage ? 'Restricted browser page' : undefined),
  },
  {
    id: 'tools.privacy-shield',
    label: 'Privacy Shield Scan',
    description: 'Detect emails, phone numbers, cards, IPs, and sensitive form fields locally.',
    category: 'tools',
    keywords: ['privacy', 'redact', 'mask', 'sanitize', 'pii', 'blur', 'shield'],
    iconName: 'ShieldCheck',
  },
  {
    id: 'tools.developer-lens',
    label: 'Developer Lens Inspect',
    description: 'Inspect computed spacing, typography, radius, colors, and contrast ratios.',
    category: 'tools',
    keywords: ['developer', 'lens', 'css', 'inspect', 'contrast', 'spacing', 'font'],
    iconName: 'Ruler',
  },
  {
    id: 'tools.clean-capture',
    label: 'Clean Capture Mode',
    description: 'Temporarily hide banners/popups and freeze animations during capture.',
    category: 'tools',
    keywords: ['clean', 'hide', 'banner', 'cookie', 'freeze', 'animation'],
    iconName: 'Sparkles',
    isDisabled: (ctx) => Boolean(ctx.isRestrictedPage),
    disabledReason: (ctx) => (ctx.isRestrictedPage ? 'Restricted browser page' : undefined),
  },
  {
    id: 'nav.studio',
    label: 'Open Studio',
    description: 'Open the full non-destructive composition and annotation editor.',
    category: 'navigation',
    keywords: ['studio', 'editor', 'canvas', 'annotate', 'compose'],
    shortcutHint: 'Alt+Shift+S',
    iconName: 'Layers',
    chromeCommandName: 'open-studio',
  },
  {
    id: 'nav.library',
    label: 'Open Library',
    description: 'Browse captures, projects, collections, favorites, and backups.',
    category: 'navigation',
    keywords: ['library', 'assets', 'history', 'projects', 'search', 'collections'],
    iconName: 'FolderOpen',
  },
  {
    id: 'recipes.run',
    label: 'Run Capture Recipe',
    description: 'Execute a declarative, schema-validated multi-step capture workflow.',
    category: 'recipes',
    keywords: ['recipe', 'workflow', 'preset', 'automation', 'batch'],
    iconName: 'Workflow',
  },
  {
    id: 'settings.open',
    label: 'Open Settings',
    description: 'Configure theme, shortcuts, privacy, storage budgets, and permissions.',
    category: 'settings',
    keywords: ['settings', 'options', 'preferences', 'theme', 'shortcuts', 'permissions'],
    iconName: 'Settings',
  },
  {
    id: 'settings.shortcuts',
    label: 'Configure Keyboard Shortcuts',
    description: 'Review shortcut assignments and detect conflicts.',
    category: 'settings',
    keywords: ['keyboard', 'shortcuts', 'hotkeys', 'keybindings'],
    iconName: 'Keyboard',
  },
] as const;

export function fuzzyScore(query: string, candidate: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;
  const target = candidate.toLowerCase();
  if (target === q) return 120;
  if (target.startsWith(q)) return 95;
  const wordIndex = target.indexOf(` ${q}`);
  if (wordIndex >= 0) return 80;
  const subIndex = target.indexOf(q);
  if (subIndex >= 0) return 60 - Math.min(subIndex, 20);

  let qi = 0;
  let consecutive = 0;
  let score = 0;
  for (let ti = 0; ti < target.length && qi < q.length; ti += 1) {
    if (target[ti] === q[qi]) {
      consecutive += 1;
      score += 4 + consecutive * 3;
      qi += 1;
    } else {
      consecutive = 0;
    }
  }
  return qi === q.length ? score : 0;
}

export class CommandRegistry {
  private readonly commands = new Map<string, CommandAction>();
  private recentIds: string[] = [];
  private readonly maxRecent: number;

  constructor(initialCommands: readonly CommandAction[] = CORE_COMMANDS, maxRecent = 6) {
    this.maxRecent = maxRecent;
    for (const cmd of initialCommands) {
      this.commands.set(cmd.id, cmd);
    }
  }

  register(command: CommandAction): void {
    this.commands.set(command.id, command);
  }

  unregister(id: string): void {
    this.commands.delete(id);
    this.recentIds = this.recentIds.filter((item) => item !== id);
  }

  get(id: string): CommandAction | undefined {
    return this.commands.get(id);
  }

  listAll(): CommandAction[] {
    return Array.from(this.commands.values());
  }

  recordRecent(id: string): void {
    if (!this.commands.has(id)) return;
    this.recentIds = [id, ...this.recentIds.filter((item) => item !== id)].slice(0, this.maxRecent);
  }

  getRecentIds(): string[] {
    return [...this.recentIds];
  }

  setRecentIds(ids: string[]): void {
    this.recentIds = ids.filter((id) => this.commands.has(id)).slice(0, this.maxRecent);
  }

  search(query: string, context: CommandContextState): RankedCommand[] {
    const trimmed = query.trim();
    const recentSet = new Set(this.recentIds);
    const ranked: RankedCommand[] = [];

    for (const command of this.commands.values()) {
      if (command.isVisible && !command.isVisible(context)) continue;

      const labelScore = fuzzyScore(trimmed, command.label);
      const descScore = trimmed ? Math.round(fuzzyScore(trimmed, command.description) * 0.45) : 0;
      const keywordScore = trimmed
        ? Math.max(0, ...command.keywords.map((kw) => Math.round(fuzzyScore(trimmed, kw) * 0.85)))
        : 0;
      const baseScore = Math.max(labelScore, descScore, keywordScore);

      if (trimmed && baseScore <= 0) continue;

      const recentRank = this.recentIds.indexOf(command.id);
      const recentBoost = recentRank >= 0 ? (this.maxRecent - recentRank) * 6 : 0;
      const disabled = command.isDisabled ? command.isDisabled(context) : false;

      ranked.push({
        command,
        score: baseScore + recentBoost - (disabled ? 10 : 0),
        isRecent: recentSet.has(command.id),
        disabled,
        disabledReason: disabled ? command.disabledReason?.(context) : undefined,
      });
    }

    ranked.sort((a, b) => b.score - a.score || a.command.label.localeCompare(b.command.label));
    return ranked;
  }
}

export function mapChromeCommandToActionId(chromeCommandName: string): string | undefined {
  return CORE_COMMANDS.find((cmd) => cmd.chromeCommandName === chromeCommandName)?.id;
}
