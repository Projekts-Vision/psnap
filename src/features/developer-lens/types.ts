export interface BoxSides {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface CornerRadii {
  topLeft: number;
  topRight: number;
  bottomRight: number;
  bottomLeft: number;
}

export interface ElementStyleMetrics {
  id: string;
  tagName: string;
  selector?: string;
  rect: { x: number; y: number; width: number; height: number };
  margin: BoxSides;
  padding: BoxSides;
  borderWidth: BoxSides;
  borderRadius: CornerRadii;
  borderColor?: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: string | number;
  lineHeight: number | string;
  letterSpacing?: number;
  color: string;
  backgroundColor: string;
}

export interface RgbaColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface ContrastResult {
  ratio: number;
  formatted: string;
  passesAA: boolean;
  passesAALarge: boolean;
  passesAAA: boolean;
  passesAAALarge: boolean;
  level: 'AAA' | 'AA' | 'AA Large' | 'Fail';
}

export interface DevLensSpecSelection {
  dimensions: boolean;
  spacing: boolean;
  border: boolean;
  typography: boolean;
  colors: boolean;
  contrast: boolean;
}

export const DEFAULT_DEV_LENS_SELECTION: DevLensSpecSelection = {
  dimensions: true,
  spacing: true,
  border: true,
  typography: true,
  colors: true,
  contrast: true,
};
