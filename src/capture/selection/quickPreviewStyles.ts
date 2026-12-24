import { SHARED_OVERLAY_BASE_CSS } from './overlayStyles';

export const QUICK_PREVIEW_STYLES = `${SHARED_OVERLAY_BASE_CSS}
.preview-card {
  position: fixed;
  left: 20px;
  bottom: 20px;
  width: min(680px, calc(100vw - 32px));
  max-height: calc(100vh - 32px);
  display: flex;
  flex-direction: column;
  background: #0c0c11;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 14px;
  box-shadow: 0 20px 56px rgba(0, 0, 0, 0.58), 0 0 0 1px rgba(5, 5, 7, 0.72);
  color: #F4F4F8;
  overflow: hidden;
  pointer-events: auto;
  animation: psnap-pop-in 180ms cubic-bezier(0.22, 1, 0.36, 1);
}
@keyframes psnap-pop-in {
  from { opacity: 0; transform: translateY(10px) scale(0.985); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}
.qp-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  background: #13131b;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  cursor: grab;
  user-select: none;
}
.qp-header:active { cursor: grabbing; }
.qp-brand {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.qp-title {
  font-size: 13px;
  font-weight: 600;
  color: #F4F4F8;
  white-space: nowrap;
}
.qp-dims {
  padding: 2px 7px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.09);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: #C6C6D6;
  white-space: nowrap;
}
.qp-header-right {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.qp-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 24px;
  padding: 0 9px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.06);
  color: #C6C6D6;
  font-family: inherit;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}
.qp-status-pill[data-copied="true"] {
  background: rgba(52, 211, 153, 0.14);
  border-color: rgba(52, 211, 153, 0.42);
  color: #34D399;
}
.qp-status-pill:focus-visible,
.qp-swatch:focus-visible,
.qp-size:focus-visible,
.qp-tool:focus-visible,
.qp-close:focus-visible {
  outline: 2px solid #B9A6FF;
  outline-offset: 2px;
}
.qp-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border-radius: 7px;
  border: 1px solid transparent;
  background: transparent;
  color: #9A9AAE;
  cursor: pointer;
}
.qp-close:hover { background: rgba(255, 255, 255, 0.09); color: #F4F4F8; }
.qp-stage {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 12px;
  background: #050507;
  min-height: 160px;
  max-height: min(56vh, 460px);
  overflow: hidden;
}
.qp-canvas {
  display: block;
  max-width: 100%;
  max-height: calc(min(56vh, 460px) - 24px);
  width: auto;
  height: auto;
  border-radius: 6px;
  box-shadow: 0 4px 20px rgba(0, 0, 0, 0.5);
  cursor: crosshair;
  touch-action: none;
}
.qp-tools {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 6px;
  padding: 8px 12px;
  background: #13131b;
  border-top: 1px solid rgba(255, 255, 255, 0.07);
}
.qp-tool-group {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.qp-tool {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 8px;
  border-radius: 7px;
  border: 1px solid transparent;
  background: transparent;
  color: #C6C6D6;
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}
.qp-tool:hover:not(:disabled) { background: rgba(255, 255, 255, 0.08); color: #F4F4F8; }
.qp-tool[aria-pressed="true"] {
  background: rgba(185, 166, 255, 0.18);
  border-color: rgba(185, 166, 255, 0.45);
  color: #EFE6FF;
}
.qp-tool:disabled { opacity: 0.4; cursor: not-allowed; }
.qp-swatch {
  width: 18px;
  height: 18px;
  padding: 0;
  border-radius: 999px;
  border: 2px solid rgba(255, 255, 255, 0.22);
  cursor: pointer;
  transition: transform 100ms ease;
}
.qp-swatch[aria-pressed="true"] {
  border-color: #EFE6FF;
  box-shadow: 0 0 0 2px #B9A6FF;
  transform: scale(1.08);
}
.qp-size {
  height: 24px;
  min-width: 24px;
  padding: 0 6px;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: transparent;
  color: #9A9AAE;
  font-family: inherit;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}
.qp-size[aria-pressed="true"] {
  background: rgba(185, 166, 255, 0.2);
  border-color: rgba(185, 166, 255, 0.48);
  color: #EFE6FF;
}
.qp-divider {
  width: 1px;
  height: 18px;
  background: rgba(255, 255, 255, 0.12);
  margin: 0 2px;
}
.qp-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 9px 12px;
  background: #0c0c11;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
}
.qp-footer-left, .qp-footer-right {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.qp-action {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 12px;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: #13131b;
  color: #F4F4F8;
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}
.qp-action:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.1);
  border-color: rgba(255, 255, 255, 0.24);
}
.qp-action:focus-visible { outline: 2px solid #B9A6FF; outline-offset: 2px; }
.qp-action:disabled { opacity: 0.45; cursor: not-allowed; }
.qp-action-primary {
  background: #B9A6FF;
  border-color: #B9A6FF;
  color: #050507;
}
.qp-action-primary:hover:not(:disabled) {
  background: #EFE6FF;
  border-color: #EFE6FF;
  color: #050507;
}
@media (prefers-reduced-motion: reduce) {
  .preview-card { animation: none !important; }
  .qp-swatch { transition: none !important; }
}
`;
