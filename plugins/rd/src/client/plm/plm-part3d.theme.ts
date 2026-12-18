import { injectScopedStyle } from "../styles/injectStyles";

export const PLM_PART3D_CSS = `
/* ==================== Part Detail Drawer: Interactive 3D Preview Card & Upload Closure ==================== */
.cry-rd-root .plm-drawer-3d-card {
  margin-bottom: 12px;
  padding: 12px 13px;
  border-radius: var(--radius);
  border: 1px solid color-mix(in srgb, var(--primary) 24%, var(--border));
  background: linear-gradient(
    135deg,
    color-mix(in srgb, var(--primary) 5%, var(--card)) 0%,
    var(--card) 100%
  );
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 10px;
  transition: border-color 140ms var(--ease-out, ease-out), box-shadow 140ms var(--ease-out, ease-out),
    transform 100ms ease-out;
}
.cry-rd-root .plm-drawer-3d-card:hover {
  border-color: var(--primary);
  box-shadow: var(--shadow-card);
}
.cry-rd-root .plm-drawer-3d-card:active {
  transform: scale(0.992);
}
.cry-rd-root .plm-drawer-3d-card-main {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.cry-rd-root .plm-drawer-3d-icon {
  width: 36px;
  height: 36px;
  border-radius: 8px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--accent);
  color: var(--primary);
  border: 1px solid color-mix(in srgb, var(--primary) 18%, transparent);
}
.cry-rd-root .plm-drawer-3d-info {
  min-width: 0;
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.cry-rd-root .plm-drawer-3d-title-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.cry-rd-root .plm-drawer-3d-format {
  flex-shrink: 0;
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--primary);
  color: var(--primary-foreground);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.04em;
}
.cry-rd-root .plm-drawer-3d-filename {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 600;
  color: var(--foreground);
}
.cry-rd-root .plm-drawer-3d-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 11.5px;
}
.cry-rd-root .plm-drawer-3d-cta {
  flex-shrink: 0;
  white-space: nowrap;
}
.cry-rd-root .plm-drawer-3d-extra {
  padding-top: 8px;
  border-top: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 6px;
  cursor: default;
}
.cry-rd-root .plm-drawer-3d-extra-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.cry-rd-root .plm-drawer-3d-extra-name {
  min-width: 0;
  flex: 1 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  color: var(--foreground);
}

.cry-rd-root .plm-drawer-3d-empty {
  margin-bottom: 12px;
  padding: 9px 12px;
  border-radius: var(--radius);
  border: 1px solid var(--border);
  background: var(--background);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.cry-rd-root .plm-drawer-3d-empty-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.cry-rd-root .plm-drawer-3d-empty-text {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--muted-foreground);
  min-width: 0;
  flex: 1 1 200px;
}
.cry-rd-root .plm-drawer-3d-upload-btn {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.cry-rd-root .plm-drawer-3d-empty-err {
  font-size: 11.5px;
  color: var(--destructive);
}

`;

export function injectPlmPart3dStyles(): void {
  injectScopedStyle("swb-rd-plm-part3d-styles", PLM_PART3D_CSS);
}
