import { useId } from 'react';

export const ICON_STROKE_WIDTH = 1.75;

export interface PSnapMarkProps {
  size?: number;
  /**
   * 'color' adapts cleanly to both dark and light surfaces using CSS variables.
   * 'badge' renders the obsidian squircle icon matching extension PNGs and p-snap-mark.svg.
   * 'mono' renders single-color currentColor.
   */
  variant?: 'color' | 'badge' | 'mono';
  title?: string;
  className?: string;
}

/**
 * Official P-Snap brand mark: exact Projekts Vision isometric P polygons
 * fused with camera-viewfinder crop reticles and a crisp top-right snap spark.
 */
export function PSnapMark({ size = 24, variant = 'color', title, className }: PSnapMarkProps) {
  const uid = useId().replace(/:/g, '');
  const tileId = `psnap-tile-${uid}`;
  const rimId = `psnap-rim-${uid}`;
  const maskId = `psnap-notch-${uid}`;
  const isMono = variant === 'mono';
  const isBadge = variant === 'badge';
  const decorative = !title;

  const upperFill = isMono ? 'currentColor' : isBadge ? '#f4f4f8' : 'var(--text-primary, #f4f4f8)';
  const legFill = isMono ? 'currentColor' : isBadge ? '#a9a9bc' : 'var(--lavender, #a9a9bc)';
  const reticleStroke = isMono ? 'currentColor' : isBadge ? '#b9a6ff' : 'var(--halo, #b9a6ff)';
  const sparkFill = isMono ? 'currentColor' : isBadge ? '#efe6ff' : 'var(--halo, #b9a6ff)';

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 128 128"
      width={size}
      height={size}
      fill="none"
      className={className}
      role={decorative ? undefined : 'img'}
      aria-hidden={decorative ? true : undefined}
      aria-label={decorative ? undefined : title}
    >
      {title && <title>{title}</title>}
      <defs>
        {isBadge && (
          <>
            <linearGradient
              id={tileId}
              x1="64"
              y1="4"
              x2="64"
              y2="124"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor="#12121a" />
              <stop offset="100%" stopColor="#0a0a0f" />
            </linearGradient>
            <linearGradient
              id={rimId}
              x1="8"
              y1="8"
              x2="120"
              y2="120"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor="#b9a6ff" stopOpacity="0.38" />
              <stop offset="45%" stopColor="#b9a6ff" stopOpacity="0.16" />
              <stop offset="100%" stopColor="#ffffff" stopOpacity="0.08" />
            </linearGradient>
          </>
        )}
        <mask id={maskId}>
          <rect x="0" y="0" width="128" height="128" fill="#fff" />
          <path
            d="M102 10L105.6 20.4L116 24L105.6 27.6L102 38L98.4 27.6L88 24L98.4 20.4Z"
            fill="#000"
          />
        </mask>
      </defs>
      {isBadge && (
        <rect
          x="4"
          y="4"
          width="120"
          height="120"
          rx="28"
          fill={`url(#${tileId})`}
          stroke={`url(#${rimId})`}
          strokeWidth="2"
        />
      )}
      <g
        stroke={reticleStroke}
        strokeWidth={isBadge ? '5.5' : '6.5'}
        strokeLinecap="round"
        strokeLinejoin="round"
        mask={`url(#${maskId})`}
      >
        <path d="M22 44V26a4 4 0 0 1 4-4h18" />
        <path d="M84 22h18a4 4 0 0 1 4 4v18" />
        <path d="M22 84v18a4 4 0 0 0 4 4h18" />
        <path d="M84 106h18a4 4 0 0 0 4-4V84" />
      </g>
      <g transform="translate(34, 26) scale(0.60)">
        <polygon
          points="46,12 92,38.5 92,90 50,114.5 50,92.5 74,78.5 74,49.5 27,22.5"
          fill={upperFill}
        />
        <polygon points="8,64 28.5,52 47,62.5 26.5,74.5 26.5,118 8,107.5" fill={legFill} />
      </g>
      <path
        d="M102 14L104.2 21.8L112 24L104.2 26.2L102 34L99.8 26.2L92 24L99.8 21.8Z"
        fill={sparkFill}
      />
    </svg>
  );
}

// Curated Lucide icon re-exports (zero emoji icons across P-Snap UI)
export {
  AlertCircle,
  AlertTriangle,
  AlignCenter,
  AlignLeft,
  AlignRight,
  Archive,
  ArrowRight,
  ArrowUpRight,
  Ban,
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Circle,
  Clock,
  Code2,
  Columns2,
  Command,
  Copy,
  Crop,
  Crosshair,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  FileImage,
  FileJson,
  FileText,
  FlipHorizontal,
  Folder,
  FolderOpen,
  Globe,
  Grid3x3,
  GripVertical,
  HardDrive,
  Hash,
  Heart,
  Highlighter,
  Image,
  Info,
  Keyboard,
  Laptop,
  Layers,
  List,
  ListOrdered,
  Lock,
  Maximize2,
  MessageSquare,
  Minimize2,
  Minus,
  Monitor,
  MonitorSmartphone,
  Moon,
  MoreHorizontal,
  MoreVertical,
  MousePointerClick,
  Move,
  Palette,
  Pause,
  PenTool,
  Play,
  Plus,
  Redo2,
  RefreshCw,
  RotateCw,
  Rows2,
  Ruler,
  ScrollText,
  Search,
  Settings,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Square,
  Star,
  Sun,
  Tablet,
  Trash2,
  Type,
  Undo2,
  Unlock,
  Upload,
  Workflow,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
