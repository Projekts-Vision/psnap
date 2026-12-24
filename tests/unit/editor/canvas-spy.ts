export interface DrawCallRecord {
  op: string;
  args: unknown[];
}

export interface CanvasStateSnapshot {
  fillStyle: string | CanvasGradient | CanvasPattern;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  globalAlpha: number;
  lineWidth: number;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  globalCompositeOperation: GlobalCompositeOperation;
  filter: string;
  shadowColor: string;
  shadowBlur: number;
  shadowOffsetX: number;
  shadowOffsetY: number;
  transform: [number, number, number, number, number, number];
}

function makeFakeGradient(type: 'linear' | 'radial', coords: number[]) {
  const stops: Array<{ offset: number; color: string }> = [];
  return {
    type,
    coords,
    stops,
    addColorStop(offset: number, color: string) {
      stops.push({ offset, color });
    },
  };
}

export interface CanvasSpyHandle {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  calls: DrawCallRecord[];
  resetCalls(): void;
}

/**
 * Deterministic Canvas2D recording spy for Vitest/jsdom unit tests where native raster
 * backends are absent. Real pixel-parity tests run inside Chromium via Playwright or offscreen.
 */
export function createCanvasSpy(width = 800, height = 600): CanvasSpyHandle {
  const calls: DrawCallRecord[] = [];
  const stateStack: CanvasStateSnapshot[] = [];
  const backing = new Uint8ClampedArray(width * height * 4);

  const state: CanvasStateSnapshot = {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    globalAlpha: 1,
    lineWidth: 1,
    font: '14px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    globalCompositeOperation: 'source-over',
    filter: 'none',
    shadowColor: 'rgba(0,0,0,0)',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    transform: [1, 0, 0, 1, 0, 0],
  };

  const record = (op: string, args: unknown[]) => {
    calls.push({ op, args });
  };

  const fakeCanvas = {
    width,
    height,
    getContext: () => ctx,
    toDataURL: () => 'data:image/png;base64,',
  } as unknown as HTMLCanvasElement;

  const ctxImpl: Record<string, unknown> = {
    canvas: fakeCanvas,
    get fillStyle() {
      return state.fillStyle;
    },
    set fillStyle(v: string | CanvasGradient | CanvasPattern) {
      state.fillStyle = v;
    },
    get strokeStyle() {
      return state.strokeStyle;
    },
    set strokeStyle(v: string | CanvasGradient | CanvasPattern) {
      state.strokeStyle = v;
    },
    get globalAlpha() {
      return state.globalAlpha;
    },
    set globalAlpha(v: number) {
      state.globalAlpha = v;
    },
    get lineWidth() {
      return state.lineWidth;
    },
    set lineWidth(v: number) {
      state.lineWidth = v;
    },
    get font() {
      return state.font;
    },
    set font(v: string) {
      state.font = v;
    },
    get textAlign() {
      return state.textAlign;
    },
    set textAlign(v: CanvasTextAlign) {
      state.textAlign = v;
    },
    get textBaseline() {
      return state.textBaseline;
    },
    set textBaseline(v: CanvasTextBaseline) {
      state.textBaseline = v;
    },
    get globalCompositeOperation() {
      return state.globalCompositeOperation;
    },
    set globalCompositeOperation(v: GlobalCompositeOperation) {
      state.globalCompositeOperation = v;
    },
    get filter() {
      return state.filter;
    },
    set filter(v: string) {
      state.filter = v;
    },
    get shadowColor() {
      return state.shadowColor;
    },
    set shadowColor(v: string) {
      state.shadowColor = v;
    },
    get shadowBlur() {
      return state.shadowBlur;
    },
    set shadowBlur(v: number) {
      state.shadowBlur = v;
    },
    get shadowOffsetX() {
      return state.shadowOffsetX;
    },
    set shadowOffsetX(v: number) {
      state.shadowOffsetX = v;
    },
    get shadowOffsetY() {
      return state.shadowOffsetY;
    },
    set shadowOffsetY(v: number) {
      state.shadowOffsetY = v;
    },
    imageSmoothingEnabled: true,
    imageSmoothingQuality: 'high',
    lineCap: 'butt',
    lineJoin: 'miter',
    miterLimit: 10,
    save() {
      stateStack.push({ ...state, transform: [...state.transform] });
      record('save', []);
    },
    restore() {
      const prev = stateStack.pop();
      if (prev) Object.assign(state, prev);
      record('restore', []);
    },
    setTransform(a: number, b: number, c: number, d: number, e: number, f: number) {
      state.transform = [a, b, c, d, e, f];
      record('setTransform', [a, b, c, d, e, f]);
    },
    resetTransform() {
      state.transform = [1, 0, 0, 1, 0, 0];
      record('resetTransform', []);
    },
    transform(a: number, b: number, c: number, d: number, e: number, f: number) {
      record('transform', [a, b, c, d, e, f]);
    },
    translate(x: number, y: number) {
      state.transform[4] += x;
      state.transform[5] += y;
      record('translate', [x, y]);
    },
    scale(sx: number, sy: number) {
      state.transform[0] *= sx;
      state.transform[3] *= sy;
      record('scale', [sx, sy]);
    },
    rotate(rad: number) {
      record('rotate', [rad]);
    },
    beginPath() {
      record('beginPath', []);
    },
    closePath() {
      record('closePath', []);
    },
    moveTo(x: number, y: number) {
      record('moveTo', [x, y]);
    },
    lineTo(x: number, y: number) {
      record('lineTo', [x, y]);
    },
    quadraticCurveTo(cpx: number, cpy: number, x: number, y: number) {
      record('quadraticCurveTo', [cpx, cpy, x, y]);
    },
    bezierCurveTo(cp1x: number, cp1y: number, cp2x: number, cp2y: number, x: number, y: number) {
      record('bezierCurveTo', [cp1x, cp1y, cp2x, cp2y, x, y]);
    },
    arc(...args: unknown[]) {
      record('arc', args);
    },
    ellipse(...args: unknown[]) {
      record('ellipse', args);
    },
    rect(...args: unknown[]) {
      record('rect', args);
    },
    roundRect(...args: unknown[]) {
      record('roundRect', args);
    },
    clip() {
      record('clip', []);
    },
    fill(...args: unknown[]) {
      record('fill', args);
    },
    stroke(...args: unknown[]) {
      record('stroke', args);
    },
    clearRect(x: number, y: number, w: number, h: number) {
      record('clearRect', [x, y, w, h]);
    },
    fillRect(x: number, y: number, w: number, h: number) {
      record('fillRect', [x, y, w, h, state.fillStyle]);
    },
    strokeRect(x: number, y: number, w: number, h: number) {
      record('strokeRect', [x, y, w, h, state.strokeStyle]);
    },
    fillText(text: string, x: number, y: number) {
      record('fillText', [text, x, y, state.fillStyle, state.font]);
    },
    strokeText(text: string, x: number, y: number) {
      record('strokeText', [text, x, y]);
    },
    measureText(text: string) {
      return { width: text.length * 8 } as TextMetrics;
    },
    drawImage(...args: unknown[]) {
      record('drawImage', args);
    },
    setLineDash(segments: number[]) {
      record('setLineDash', [segments]);
    },
    getLineDash() {
      return [];
    },
    createLinearGradient(x0: number, y0: number, x1: number, y1: number) {
      return makeFakeGradient('linear', [x0, y0, x1, y1]);
    },
    createRadialGradient(x0: number, y0: number, r0: number, x1: number, y1: number, r1: number) {
      return makeFakeGradient('radial', [x0, y0, r0, x1, y1, r1]);
    },
    createPattern() {
      return {} as CanvasPattern;
    },
    getImageData(sx: number, sy: number, sw: number, sh: number) {
      const data = new Uint8ClampedArray(sw * sh * 4);
      for (let y = 0; y < sh; y += 1) {
        const srcY = sy + y;
        if (srcY < 0 || srcY >= height) continue;
        for (let x = 0; x < sw; x += 1) {
          const srcX = sx + x;
          if (srcX < 0 || srcX >= width) continue;
          const srcIdx = (srcY * width + srcX) * 4;
          const dstIdx = (y * sw + x) * 4;
          data[dstIdx] = backing[srcIdx];
          data[dstIdx + 1] = backing[srcIdx + 1];
          data[dstIdx + 2] = backing[srcIdx + 2];
          data[dstIdx + 3] = backing[srcIdx + 3];
        }
      }
      return { data, width: sw, height: sh, colorSpace: 'srgb' } as ImageData;
    },
    putImageData(img: ImageData, dx: number, dy: number) {
      record('putImageData', [dx, dy, img.width, img.height]);
      for (let y = 0; y < img.height; y += 1) {
        const dstY = dy + y;
        if (dstY < 0 || dstY >= height) continue;
        for (let x = 0; x < img.width; x += 1) {
          const dstX = dx + x;
          if (dstX < 0 || dstX >= width) continue;
          const srcIdx = (y * img.width + x) * 4;
          const dstIdx = (dstY * width + dstX) * 4;
          backing[dstIdx] = img.data[srcIdx];
          backing[dstIdx + 1] = img.data[srcIdx + 1];
          backing[dstIdx + 2] = img.data[srcIdx + 2];
          backing[dstIdx + 3] = img.data[srcIdx + 3];
        }
      }
    },
  };

  const ctx = ctxImpl as unknown as CanvasRenderingContext2D;
  return {
    canvas: fakeCanvas,
    ctx,
    calls,
    resetCalls() {
      calls.length = 0;
    },
  };
}
