/**
 * Shared Obsidian Shadow DOM base styles reused by capture overlays
 * (region, multi-region, element picker, container picker, clean capture).
 */
export const SHARED_OVERLAY_BASE_CSS = `
:host {
  all: initial !important;
  font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
  color: #F4F4F8;
}
* { box-sizing: border-box; }
.toolbar {
  position: fixed;
  display: flex;
  align-items: center;
  flex-wrap: nowrap;
  gap: 6px;
  padding: 6px 9px;
  border-radius: 10px;
  background: rgba(12, 12, 17, 0.96);
  border: 1px solid rgba(255, 255, 255, 0.14);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.6);
  color: #F4F4F8;
  pointer-events: auto;
  cursor: default;
}
.toolbar-bottom {
  bottom: 20px;
  left: 50%;
  transform: translateX(-50%);
}
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 28px;
  padding: 0 9px;
  border-radius: 6px;
  border: 1px solid transparent;
  background: transparent;
  color: #C6C6D6;
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}
.btn:hover:not(:disabled) { background: rgba(255, 255, 255, 0.08); color: #F4F4F8; }
.btn:disabled { opacity: 0.42; cursor: not-allowed; }
.btn[aria-pressed="true"] {
  background: rgba(185, 166, 255, 0.18);
  border-color: rgba(185, 166, 255, 0.45);
  color: #EFE6FF;
}
.btn:focus-visible,
.cancel-btn:focus-visible,
.remove-btn:focus-visible,
.select:focus-visible,
.num-input:focus-visible,
.handle:focus-visible {
  outline: 2px solid #B9A6FF;
  outline-offset: 2px;
}
.btn-primary {
  background: #B9A6FF;
  color: #050507;
  font-weight: 600;
  padding: 0 10px;
}
.btn-primary:hover:not(:disabled) { background: #EFE6FF; color: #050507; }
.hint {
  position: fixed;
  bottom: 18px;
  left: 50%;
  transform: translateX(-50%);
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 7px 14px;
  border-radius: 999px;
  background: rgba(12, 12, 17, 0.95);
  border: 1px solid rgba(255, 255, 255, 0.14);
  color: #C6C6D6;
  font-size: 12px;
  pointer-events: auto;
  box-shadow: 0 10px 26px rgba(0, 0, 0, 0.5);
}
.cancel-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 24px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: #13131b;
  color: #F4F4F8;
  font-family: inherit;
  font-size: 11.5px;
  cursor: pointer;
}
@media (prefers-reduced-motion: reduce) {
  .btn, .selection, .magnifier { transition: none !important; animation: none !important; }
}
`;
