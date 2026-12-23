export const VIEWER3D_CORE_CSS = `
/* ==================== Browser-Native 3D CAD Viewer (SoundWorkbench 2.0 Light & Dark) ==================== */
.cry-rd-root.plm-3d-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1250;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: color-mix(in srgb, var(--muted) 88%, var(--foreground) 8%);
  backdrop-filter: blur(4px);
  -webkit-backdrop-filter: blur(4px);
}

.cry-rd-root.plm-3d-embedded {
  flex: 1 1 auto;
  min-height: 0;
  width: 100%;
  height: 100%;
  display: flex;
}

.cry-rd-root .plm-3d-shell {
  width: 100%;
  height: 100%;
  max-width: 1480px;
  max-height: 940px;
  border-radius: 12px;
  border: 1px solid var(--border);
  background: var(--card);
  color: var(--foreground);
  box-shadow: 0 16px 48px rgb(0 0 0 / 14%);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.cry-rd-root .plm-3d-shell--embedded {
  max-width: none;
  max-height: none;
  border: 0;
  border-radius: 0;
  box-shadow: none;
}

.cry-rd-root .plm-3d-header {
  height: 48px;
  flex: 0 0 48px;
  padding: 0 12px;
  border-bottom: 1px solid var(--border);
  background: var(--card);
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  gap: 10px;
}

.cry-rd-root .plm-3d-title-group {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.cry-rd-root .plm-3d-ghost-btn {
  height: 28px;
  padding: 0 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--muted-foreground);
  font: inherit;
  font-size: 12.5px;
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
  transition: background-color 120ms ease-out, color 120ms ease-out;
}

.cry-rd-root .plm-3d-ghost-btn:hover {
  background: var(--accent);
  color: var(--foreground);
}

.cry-rd-root .plm-3d-brand-icon {
  color: var(--primary);
  flex-shrink: 0;
}

.cry-rd-root .plm-3d-filename {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--foreground);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cry-rd-root .plm-3d-ver-pill {
  font-size: 11px;
  font-weight: 500;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--muted);
  color: var(--muted-foreground);
  white-space: nowrap;
  flex-shrink: 0;
}

.cry-rd-root .plm-3d-meta-chip {
  font-size: 11.5px;
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--accent);
  color: var(--muted-foreground);
  flex-shrink: 0;
}

.cry-rd-root .plm-3d-dims {
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  color: var(--muted-foreground);
  padding-left: 6px;
  border-left: 1px solid var(--border);
  white-space: nowrap;
  flex-shrink: 0;
}

.cry-rd-root .plm-3d-tools {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  flex-shrink: 0;
}

.cry-rd-root .plm-3d-right-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  min-width: 0;
}

.cry-rd-root .plm-3d-vsep {
  width: 1px;
  height: 16px;
  background: var(--border);
  flex-shrink: 0;
}

.cry-rd-root .plm-3d-tool-btn {
  height: 28px;
  padding: 0 9px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--card);
  color: var(--foreground);
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  cursor: pointer;
  transition: background-color 120ms ease-out, border-color 120ms ease-out, color 120ms ease-out;
}

.cry-rd-root .plm-3d-tool-btn:hover {
  background: var(--accent);
}

.cry-rd-root .plm-3d-tool-btn.is-active {
  border-color: var(--primary);
  background: var(--accent);
  color: var(--primary);
  font-weight: 600;
}

.cry-rd-root .plm-3d-count-pill {
  min-width: 17px;
  height: 17px;
  padding: 0 5px;
  border-radius: 9999px;
  background: var(--primary);
  color: var(--primary-foreground);
  font-size: 10.5px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-variant-numeric: tabular-nums;
}

.cry-rd-root .plm-3d-close-btn {
  width: 28px;
  height: 28px;
  border-radius: 6px;
  border: 0;
  background: transparent;
  color: var(--muted-foreground);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background-color 120ms ease-out, color 120ms ease-out;
}

.cry-rd-root .plm-3d-close-btn:hover {
  background: var(--accent);
  color: var(--foreground);
}

.cry-rd-root .plm-3d-body {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  position: relative;
  overflow: hidden;
  background: var(--background);
}

.cry-rd-root .plm-3d-stage {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  position: relative;
  overflow: hidden;
  background: var(--background);
}

.cry-rd-root .plm-3d-stage.is-picking .plm-3d-canvas {
  cursor: crosshair;
}

.cry-rd-root .plm-3d-canvas-host {
  position: absolute;
  inset: 0;
}

.cry-rd-root .plm-3d-canvas {
  display: block;
  width: 100%;
  height: 100%;
  outline: none;
}

/* Floating Standard View Bar */
.cry-rd-root .plm-3d-viewbar {
  position: absolute;
  top: 14px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 12;
  padding: 4px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--popover);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  box-shadow: var(--shadow-card);
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.cry-rd-root .plm-3d-view-btn {
  height: 26px;
  padding: 0 9px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--muted-foreground);
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 110ms ease-out, color 110ms ease-out;
}

.cry-rd-root .plm-3d-view-btn:hover {
  background: var(--accent);
  color: var(--foreground);
}

.cry-rd-root .plm-3d-view-btn.is-active {
  background: var(--accent);
  color: var(--primary);
  font-weight: 600;
}

.cry-rd-root .plm-3d-view-sep {
  width: 1px;
  height: 14px;
  margin: 0 4px;
  background: var(--border);
}

/* Placement Hint Banner */
.cry-rd-root .plm-3d-pick-banner {
  position: absolute;
  top: 56px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 14;
  padding: 6px 12px;
  border-radius: 9999px;
  background: var(--primary);
  color: var(--primary-foreground);
  font-size: 12px;
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  box-shadow: var(--shadow-card);
}

.cry-rd-root .plm-3d-pick-banner .plm-3d-link-btn {
  color: inherit;
  text-decoration: underline;
}

/* Projected Pin & Measurement Overlay */
.cry-rd-root .plm-3d-overlay {
  position: absolute;
  inset: 0;
  pointer-events: none;
  overflow: hidden;
  z-index: 10;
}

.cry-rd-root .plm-3d-pin {
  position: absolute;
  top: 0;
  left: 0;
  opacity: 0;
  width: 24px;
  height: 24px;
  border-radius: 9999px;
  border: 2px solid var(--card);
  background: var(--primary);
  color: var(--primary-foreground);
  font: inherit;
  font-size: 11px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  box-shadow: var(--shadow-card);
  transition: opacity 100ms ease-out, box-shadow 120ms ease-out;
  will-change: transform;
}

.cry-rd-root .plm-3d-pin.is-resolved {
  background: var(--chart-2);
  color: var(--primary-foreground);
}

.cry-rd-root .plm-3d-pin.is-selected {
  outline: 2px solid var(--ring);
  outline-offset: 2px;
  z-index: 2;
}

.cry-rd-root .plm-3d-pin--draft {
  background: var(--chart-5);
  color: var(--primary-foreground);
  pointer-events: none;
}

.cry-rd-root .plm-3d-measure-pill {
  position: absolute;
  top: 0;
  left: 0;
  opacity: 0;
  padding: 3px 9px;
  border-radius: 9999px;
  background: var(--primary);
  color: var(--primary-foreground);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11.5px;
  font-weight: 600;
  white-space: nowrap;
  box-shadow: var(--shadow-card);
  pointer-events: none;
  will-change: transform;
}

/* Bottom Floating Tool Dock (Explode / Section / Measure) */
.cry-rd-root .plm-3d-dock {
  position: absolute;
  bottom: 16px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 12;
  min-width: 340px;
  max-width: calc(100% - 32px);
  padding: 8px 14px;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: var(--popover);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  box-shadow: var(--shadow-card);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.cry-rd-root .plm-3d-dock-row {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 12px;
}

.cry-rd-root .plm-3d-dock-label {
  font-weight: 600;
  color: var(--foreground);
  white-space: nowrap;
  min-width: 52px;
}

.cry-rd-root .plm-3d-slider {
  flex: 1 1 auto;
  min-width: 140px;
  accent-color: var(--primary);
  cursor: pointer;
}

.cry-rd-root .plm-3d-dock-val {
  min-width: 56px;
  text-align: right;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--foreground);
  font-variant-numeric: tabular-nums;
}

.cry-rd-root .plm-3d-axis-group {
  display: inline-flex;
  padding: 2px;
  border-radius: 6px;
  background: var(--accent);
  gap: 2px;
}

.cry-rd-root .plm-3d-axis-btn {
  width: 26px;
  height: 22px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--muted-foreground);
  font: inherit;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
}

.cry-rd-root .plm-3d-axis-btn.is-active {
  background: var(--primary);
  color: var(--primary-foreground);
}

.cry-rd-root .plm-3d-measure-text {
  color: var(--foreground);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.cry-rd-root .plm-3d-mini-btn {
  height: 24px;
  padding: 0 8px;
  border-radius: 5px;
  border: 1px solid var(--border);
  background: var(--card);
  color: var(--foreground);
  font: inherit;
  font-size: 11.5px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
  white-space: nowrap;
}

.cry-rd-root .plm-3d-mini-btn:hover {
  background: var(--accent);
}

.cry-rd-root .plm-3d-mini-btn.is-active {
  border-color: var(--primary);
  background: var(--accent);
  color: var(--primary);
  font-weight: 600;
}

.cry-rd-root .plm-3d-mini-btn--danger {
  border-color: var(--destructive);
  background: var(--destructive);
  color: var(--primary-foreground);
}

.cry-rd-root .plm-3d-link-btn {
  border: 0;
  background: transparent;
  color: var(--primary);
  font: inherit;
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  padding: 0;
}

`;
