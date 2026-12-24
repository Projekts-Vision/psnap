import { PRESET_SCHEMA_VERSION, type PresetCategory, type ViewportPreset } from './types';

function gcd(a: number, b: number): number {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y !== 0) {
    const temp = y;
    y = x % y;
    x = temp;
  }
  return x || 1;
}

export function computeAspectRatioLabel(width: number, height: number): string {
  const divisor = gcd(width, height);
  return `${Math.round(width / divisor)}:${Math.round(height / divisor)}`;
}

interface BuiltInPresetSpec {
  id: string;
  name: string;
  category: Exclude<PresetCategory, 'custom'>;
  width: number;
  height: number;
  defaultScaleFactor: number;
  mobile?: boolean;
  favorite?: boolean;
  description: string;
  aspectRatioLabel?: string;
  tags: string[];
}

const BUILT_IN_SPECS: readonly BuiltInPresetSpec[] = [
  // Desktop (7)
  {
    id: 'preset-desktop-1280x720',
    name: 'HD Laptop',
    category: 'desktop',
    width: 1280,
    height: 720,
    defaultScaleFactor: 2,
    description: 'Compact 16:9 laptop viewport',
    tags: ['hd', 'laptop', '720p', 'desktop'],
  },
  {
    id: 'preset-desktop-1366x768',
    name: 'Standard Laptop',
    category: 'desktop',
    width: 1366,
    height: 768,
    defaultScaleFactor: 1,
    description: 'Common business laptop screen',
    tags: ['laptop', 'desktop', 'widescreen'],
  },
  {
    id: 'preset-desktop-1440x900',
    name: 'Desktop 1440',
    category: 'desktop',
    width: 1440,
    height: 900,
    defaultScaleFactor: 2,
    favorite: true,
    description: 'Balanced design and marketing viewport',
    aspectRatioLabel: '16:10',
    tags: ['desktop', 'macbook', '1440'],
  },
  {
    id: 'preset-desktop-1920x1080',
    name: 'Full HD',
    category: 'desktop',
    width: 1920,
    height: 1080,
    defaultScaleFactor: 2,
    favorite: true,
    description: 'Standard 1080p desktop monitor',
    tags: ['fhd', '1080p', 'desktop', 'monitor'],
  },
  {
    id: 'preset-desktop-2560x1440',
    name: 'QHD Monitor',
    category: 'desktop',
    width: 2560,
    height: 1440,
    defaultScaleFactor: 2,
    description: 'High-resolution 1440p desktop display',
    tags: ['qhd', '1440p', 'desktop', '2k'],
  },
  {
    id: 'preset-desktop-3440x1440',
    name: 'Ultrawide',
    category: 'desktop',
    width: 3440,
    height: 1440,
    defaultScaleFactor: 1,
    description: 'Ultrawide 21:9 workspace viewport',
    aspectRatioLabel: '21:9',
    tags: ['ultrawide', 'desktop', 'wide'],
  },
  {
    id: 'preset-desktop-3840x2160',
    name: '4K UHD',
    category: 'desktop',
    width: 3840,
    height: 2160,
    defaultScaleFactor: 1,
    description: 'Ultra HD 4K display viewport',
    tags: ['4k', 'uhd', 'desktop'],
  },
  // Mobile/tablet (6)
  {
    id: 'preset-mobile-360x640',
    name: 'Compact Android',
    category: 'mobile-tablet',
    width: 360,
    height: 640,
    defaultScaleFactor: 2,
    mobile: true,
    description: 'Small Android phone baseline',
    tags: ['mobile', 'android', 'phone'],
  },
  {
    id: 'preset-mobile-360x800',
    name: 'Modern Android',
    category: 'mobile-tablet',
    width: 360,
    height: 800,
    defaultScaleFactor: 2,
    mobile: true,
    description: 'Tall modern Android viewport',
    tags: ['mobile', 'android', 'phone'],
  },
  {
    id: 'preset-mobile-390x844',
    name: 'Phone Standard',
    category: 'mobile-tablet',
    width: 390,
    height: 844,
    defaultScaleFactor: 3,
    mobile: true,
    favorite: true,
    description: 'Standard flagship smartphone viewport',
    aspectRatioLabel: '9:19.5',
    tags: ['mobile', 'phone', 'ios'],
  },
  {
    id: 'preset-mobile-430x932',
    name: 'Phone Large',
    category: 'mobile-tablet',
    width: 430,
    height: 932,
    defaultScaleFactor: 3,
    mobile: true,
    description: 'Large smartphone display viewport',
    aspectRatioLabel: '9:19.5',
    tags: ['mobile', 'phone', 'large'],
  },
  {
    id: 'preset-tablet-768x1024',
    name: 'Tablet Portrait',
    category: 'mobile-tablet',
    width: 768,
    height: 1024,
    defaultScaleFactor: 2,
    mobile: true,
    favorite: true,
    description: 'Standard portrait tablet viewport',
    tags: ['tablet', 'portrait', 'ipad'],
  },
  {
    id: 'preset-tablet-1024x1366',
    name: 'Tablet Pro',
    category: 'mobile-tablet',
    width: 1024,
    height: 1366,
    defaultScaleFactor: 2,
    mobile: true,
    description: 'Large pro tablet portrait viewport',
    aspectRatioLabel: '3:4',
    tags: ['tablet', 'pro', 'portrait'],
  },
  // Social (6)
  {
    id: 'preset-social-1080x1080',
    name: 'Square Post',
    category: 'social',
    width: 1080,
    height: 1080,
    defaultScaleFactor: 1,
    description: 'Square social feed graphic',
    tags: ['social', 'square', 'instagram'],
  },
  {
    id: 'preset-social-1080x1350',
    name: 'Portrait Post',
    category: 'social',
    width: 1080,
    height: 1350,
    defaultScaleFactor: 1,
    description: '4:5 vertical social feed card',
    tags: ['social', 'portrait', 'feed'],
  },
  {
    id: 'preset-social-1080x1920',
    name: 'Story / Reel',
    category: 'social',
    width: 1080,
    height: 1920,
    defaultScaleFactor: 1,
    description: 'Full-screen vertical 9:16 canvas',
    tags: ['social', 'story', 'vertical', 'reel'],
  },
  {
    id: 'preset-social-1200x630',
    name: 'Open Graph Card',
    category: 'social',
    width: 1200,
    height: 630,
    defaultScaleFactor: 1,
    favorite: true,
    description: 'Standard web link preview image',
    aspectRatioLabel: '1.91:1',
    tags: ['social', 'og', 'seo', 'preview'],
  },
  {
    id: 'preset-social-1200x627',
    name: 'Feed Link Card',
    category: 'social',
    width: 1200,
    height: 627,
    defaultScaleFactor: 1,
    description: 'Wide professional feed share card',
    aspectRatioLabel: '1.91:1',
    tags: ['social', 'linkedin', 'card'],
  },
  {
    id: 'preset-social-1280x720',
    name: 'Video Thumbnail',
    category: 'social',
    width: 1280,
    height: 720,
    defaultScaleFactor: 1,
    description: 'Standard 16:9 video thumbnail',
    tags: ['social', 'youtube', 'thumbnail', 'video'],
  },
  // Creative (6)
  {
    id: 'preset-creative-1600x1200',
    name: 'Showcase 4:3',
    category: 'creative',
    width: 1600,
    height: 1200,
    defaultScaleFactor: 1,
    description: 'Classic 4:3 portfolio showcase shot',
    tags: ['creative', 'portfolio', 'dribbble'],
  },
  {
    id: 'preset-creative-1920x1080',
    name: 'Slide Deck 16:9',
    category: 'creative',
    width: 1920,
    height: 1080,
    defaultScaleFactor: 1,
    description: 'Presentation slide and hero frame',
    tags: ['creative', 'presentation', 'slide'],
  },
  {
    id: 'preset-creative-1500x500',
    name: 'Profile Banner',
    category: 'creative',
    width: 1500,
    height: 500,
    defaultScaleFactor: 1,
    description: 'Wide 3:1 header banner canvas',
    tags: ['creative', 'banner', 'header'],
  },
  {
    id: 'preset-creative-794x1123',
    name: 'A4 Document',
    category: 'creative',
    width: 794,
    height: 1123,
    defaultScaleFactor: 2,
    description: 'A4 portrait ratio at 96 DPI',
    aspectRatioLabel: 'A4',
    tags: ['creative', 'a4', 'document', 'pdf'],
  },
  {
    id: 'preset-creative-1600x1600',
    name: 'Square Showcase',
    category: 'creative',
    width: 1600,
    height: 1600,
    defaultScaleFactor: 1,
    description: 'High-resolution square artboard',
    tags: ['creative', 'square', 'artboard'],
  },
  {
    id: 'preset-creative-2560x1080',
    name: 'Wide Hero',
    category: 'creative',
    width: 2560,
    height: 1080,
    defaultScaleFactor: 1,
    description: 'Cinematic ultrawide hero banner',
    aspectRatioLabel: '64:27',
    tags: ['creative', 'hero', 'ultrawide'],
  },
];

export const BUILT_IN_PRESETS: readonly ViewportPreset[] = BUILT_IN_SPECS.map((spec, index) => ({
  schemaVersion: PRESET_SCHEMA_VERSION,
  id: spec.id,
  name: spec.name,
  category: spec.category,
  width: spec.width,
  height: spec.height,
  defaultScaleFactor: spec.defaultScaleFactor,
  mobile: spec.mobile,
  description: spec.description,
  aspectRatioLabel: spec.aspectRatioLabel ?? computeAspectRatioLabel(spec.width, spec.height),
  builtIn: true,
  favorite: spec.favorite ?? false,
  order: index,
  tags: spec.tags,
}));
