import { injectScopedStyle } from "../styles/injectStyles";

export const PLM_TR_READINESS_CSS = `
/* Cross-Module Flow TR Readiness Card */
.cry-rd-root .plm-tr-card {
  margin-top: 10px;
  padding: 12px 14px;
  border-radius: var(--radius);
  border: 1px solid var(--border);
  background: var(--background);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.cry-rd-root .plm-tr-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.cry-rd-root .plm-tr-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.cry-rd-root .plm-tr-row {
  width: 100%;
  padding: 8px 10px;
  border: 1px solid transparent;
  border-radius: var(--radius);
  background: var(--card);
  color: inherit;
  font: inherit;
  font-size: 12px;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 3px;
  cursor: pointer;
  text-align: left;
  transition: border-color 110ms ease-out, background-color 110ms ease-out;
}
.cry-rd-root .plm-tr-row:hover {
  border-color: var(--border);
  background: var(--accent);
}
.cry-rd-root .plm-tr-row-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}
.cry-rd-root .plm-tr-row-left {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  flex: 1 1 auto;
}
.cry-rd-root .plm-tr-label {
  font-weight: 500;
  color: var(--foreground);
  line-height: 1.35;
}
.cry-rd-root .plm-tr-arrow {
  color: var(--muted-foreground);
  font-size: 11.5px;
  flex-shrink: 0;
}
.cry-rd-root .plm-tr-detail {
  color: var(--muted-foreground);
  font-size: 11.5px;
  line-height: 1.45;
  padding-left: 14px;
  white-space: normal;
  word-break: break-word;
}

`;

export function injectPlmTrReadinessStyles(): void {
  injectScopedStyle("swb-rd-plm-tr-readiness-styles", PLM_TR_READINESS_CSS);
}
