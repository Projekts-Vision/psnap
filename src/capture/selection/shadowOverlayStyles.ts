import { SHARED_OVERLAY_BASE_CSS } from './overlayStyles';

export const SHADOW_OVERLAY_STYLES = `${SHARED_OVERLAY_BASE_CSS}
.root {
  position: fixed;
  inset: 0;
  width: 100vw;
  height: 100vh;
  cursor: crosshair;
  user-select: none;
  touch-action: none;
  outline: none;
}
.dim {
  position: fixed;
  background: rgba(5, 5, 7, 0.56);
  pointer-events: none;
}
.dim-full { inset: 0; }
.selection {
  position: fixed;
  border: 1.5px solid #B9A6FF;
  box-shadow: 0 0 0 1px rgba(5, 5, 7, 0.72), 0 0 16px rgba(185, 166, 255, 0.3);
  cursor: move;
  background: transparent;
}
.handle {
  position: absolute;
  width: 10px;
  height: 10px;
  border-radius: 3px;
  background: #F4F4F8;
  border: 1.5px solid #B9A6FF;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.55);
  padding: 0;
  margin: 0;
}
.handle-nw { top: -5px; left: -5px; cursor: nwse-resize; }
.handle-n { top: -5px; left: 50%; margin-left: -5px; cursor: ns-resize; }
.handle-ne { top: -5px; right: -5px; cursor: nesw-resize; }
.handle-e { top: 50%; right: -5px; margin-top: -5px; cursor: ew-resize; }
.handle-se { bottom: -5px; right: -5px; cursor: nwse-resize; }
.handle-s { bottom: -5px; left: 50%; margin-left: -5px; cursor: ns-resize; }
.handle-sw { bottom: -5px; left: -5px; cursor: nesw-resize; }
.handle-w { top: 50%; left: -5px; margin-top: -5px; cursor: ew-resize; }
.crosshair-x, .crosshair-y {
  position: fixed;
  pointer-events: none;
  background: rgba(185, 166, 255, 0.38);
}
.crosshair-x { left: 0; right: 0; height: 1px; }
.crosshair-y { top: 0; bottom: 0; width: 1px; }
.guide-x, .guide-y { position: fixed; pointer-events: none; display: none; }
.guide-x { top: 0; bottom: 0; width: 0; border-left: 1px dashed #B9A6FF; }
.guide-y { left: 0; right: 0; height: 0; border-top: 1px dashed #B9A6FF; }
.ruler { position: fixed; background: rgba(12, 12, 17, 0.88); pointer-events: none; z-index: 2; }
.ruler-top { top: 0; left: 0; right: 0; height: 20px; border-bottom: 1px solid rgba(255, 255, 255, 0.1); }
.ruler-left { top: 20px; left: 0; bottom: 0; width: 20px; border-right: 1px solid rgba(255, 255, 255, 0.1); }
.dim-pill {
  position: fixed;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  border-radius: 6px;
  background: #0c0c11;
  border: 1px solid rgba(185, 166, 255, 0.35);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.5);
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: #F4F4F8;
  pointer-events: none;
  white-space: nowrap;
  z-index: 4;
}
.dim-pill-px { color: #A9A9BC; font-weight: 500; }
.magnifier {
  position: fixed;
  width: 124px;
  padding: 6px;
  border-radius: 10px;
  background: #13131b;
  border: 1px solid rgba(255, 255, 255, 0.14);
  box-shadow: 0 10px 26px rgba(0, 0, 0, 0.55);
  pointer-events: none;
  z-index: 5;
  display: none;
}
.magnifier canvas {
  display: block;
  width: 112px;
  height: 112px;
  border-radius: 6px;
  background: #050507;
  image-rendering: pixelated;
}
.mag-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  margin-top: 5px;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  color: #C6C6D6;
}
.mag-swatch {
  width: 10px;
  height: 10px;
  border-radius: 2px;
  border: 1px solid rgba(255, 255, 255, 0.25);
  flex-shrink: 0;
}
.toolbar { z-index: 6; }
.divider { width: 1px; height: 18px; background: rgba(255, 255, 255, 0.12); }
.select {
  height: 28px;
  padding: 0 6px;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: #13131b;
  color: #F4F4F8;
  font-family: inherit;
  font-size: 11.5px;
  cursor: pointer;
}
.num-group { display: inline-flex; align-items: center; gap: 4px; font-size: 11px; color: #9A9AAE; }
.num-input {
  width: 48px;
  height: 26px;
  padding: 0 5px;
  border-radius: 5px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: #13131b;
  color: #F4F4F8;
  font-family: inherit;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.hint-bar {
  position: fixed;
  top: 30px;
  left: 50%;
  transform: translateX(-50%);
  padding: 6px 12px;
  border-radius: 999px;
  background: rgba(12, 12, 17, 0.92);
  border: 1px solid rgba(255, 255, 255, 0.14);
  color: #C6C6D6;
  font-size: 12px;
  pointer-events: none;
  z-index: 4;
}
`;
