import { injectScopedStyle } from "./injectStyles";

export const FLOW_MATRIX_CSS = `
/* Stage-Gate matrix */
.cry-rd-root .rd-flow { container-type: inline-size; min-width: 0; background: var(--card); }
.cry-rd-root .rd-flow-bar, .cry-rd-root .rd-flow-stages {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}
.cry-rd-root .rd-flow-bar { padding-block: 8px; gap: 8px; }
.cry-rd-root .rd-flow-bar input { width: clamp(120px, 15vw, 216px); }
.cry-rd-root .rd-flow-bar [role=combobox] { width: auto; }
.cry-rd-root .rd-flow-stages { flex: 1; overflow-x: auto; }
.cry-rd-root .rd-flow-stages > * { flex-shrink: 0; }
.cry-rd-root .rd-flow-stages > svg { color: var(--muted-foreground); }
.cry-rd-root .rd-flow-stages button { padding-inline: 6px; gap: 6px; }
.cry-rd-root .rd-flow-stages [aria-pressed=true] { box-shadow: inset 0 0 0 1px var(--ring); }
.cry-rd-root .rd-flow [data-risk] {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--border);
}
.cry-rd-root .rd-flow [data-risk="延期"] { background: var(--destructive); }
.cry-rd-root .rd-flow [data-risk="待核验"] { background: var(--chart-4); }
.cry-rd-root .rd-flow [data-risk="正常"] { background: var(--chart-2); }
.cry-rd-root .ipd-matrix { table-layout: fixed; }
.cry-rd-root .ipd-matrix :is(th,td) { vertical-align: top; white-space: normal; }
.cry-rd-root .ipd-matrix :is(th,td):first-child {
  position: sticky;
  left: 0;
  width: 18%;
  z-index: 1;
  background: var(--card);
  box-shadow: 1px 0 var(--border);
}
.cry-rd-root .ipd-matrix thead th, .cry-rd-root .ipd-matrix thead th:first-child { background: var(--muted); }
.cry-rd-root .ipd-matrix tbody td:is(:first-child, [data-empty=false]) { cursor: pointer; }
.cry-rd-root .ipd-matrix td[data-current=true] { background: color-mix(in srgb, var(--primary) 5%, var(--card)); }
.cry-rd-root .ipd-matrix button {
  width: 100%;
  height: auto;
  white-space: normal;
  overflow-wrap: anywhere;
  padding: 4px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  text-align: start;
  gap: 4px;
}
.cry-rd-root .ipd-matrix [data-status] { white-space: normal; height: auto; max-width: 100%; padding-inline: 6px; }
.cry-rd-root .ipd-matrix [data-status="延期阻塞"] { background: var(--destructive); color: var(--destructive-foreground); }
.cry-rd-root .ipd-matrix [data-related=true] { outline: 1px solid var(--ring); }
.cry-rd-root .ipd-matrix [data-dim=true] { color: var(--muted-foreground); opacity: .65; }
.cry-rd-root .ipd-matrix [data-status="已通过"] { background: color-mix(in srgb, var(--chart-2) 16%, var(--card)); }
.cry-rd-root .ipd-matrix [data-status="评审中"] { background: color-mix(in srgb, var(--chart-4) 24%, var(--card)); }
.cry-rd-root .ipd-matrix [data-status="未开始"], .cry-rd-root .ipd-matrix summary { color: var(--muted-foreground); }
.cry-rd-root .ipd-matrix summary { font-size: 12px; cursor: pointer; padding: 4px; }
.cry-rd-root .ipd-l3-list { border-inline-start: 1px solid var(--border); padding-inline-start: 4px; }
@container (max-width: 840px) {
  .cry-rd-root .rd-flow-bar { overflow-x: auto; }
  .cry-rd-root .rd-flow-stages { flex: none; }
  .cry-rd-root .rd-flow-bar input { flex-shrink: 0; }
  .cry-rd-root .ipd-matrix thead { position: absolute; clip-path: inset(50%); }
  .cry-rd-root .ipd-matrix tbody tr {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(140px, 100%), 1fr));
  }
  .cry-rd-root .ipd-matrix tbody td:first-child {
    position: static;
    width: auto;
    grid-column: 1 / -1;
    background: var(--muted);
  }
  .cry-rd-root .ipd-matrix [data-empty=true] { display: none; }
  .cry-rd-root .ipd-matrix td[data-phase-label]::before {
    content: attr(data-phase-label);
    font-size: 12px;
    color: var(--muted-foreground);
  }
}
`;

export function injectFlowMatrixStyles(): void {
  injectScopedStyle("swb-rd-flow-matrix-styles", FLOW_MATRIX_CSS);
}
