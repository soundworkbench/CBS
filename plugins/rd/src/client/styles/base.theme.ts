export const SCOPED_WORKBENCH_CSS = `
/* Compatibility for older panels that still consume inline style variables. */
.cry-rd-root {
  --sh-sheet: var(--shadow-card);
  --cs-bg: var(--background);
  --cs-border: var(--border);
  --cs-border-subtle: var(--border);
  --cs-brand: var(--primary);
  --cs-brand-hover: color-mix(in srgb, var(--primary) 90%, var(--foreground));
  --cs-danger-bg: color-mix(in srgb, var(--destructive) 10%, var(--card));
  --cs-danger-fg: var(--destructive);
  --cs-dialog-overlay-bg: color-mix(in srgb, var(--foreground) 35%, transparent);
  --cs-divider: var(--border);
  --cs-font-mono: var(--font-mono, monospace);
  --cs-font-sans: var(--font-sans, system-ui, sans-serif);
  --cs-info-bg: var(--accent);
  --cs-info-fg: var(--primary);
  --cs-muted: var(--muted-foreground);
  --cs-on-brand: var(--primary-foreground);
  --cs-selected: var(--accent);
  --cs-subtle: var(--muted);
  --cs-success-bg: color-mix(in srgb, var(--chart-2) 12%, var(--card));
  --cs-success-fg: color-mix(in srgb, var(--chart-2) 60%, var(--foreground));
  --cs-surface: var(--card);
  --cs-table-header: var(--muted);
  --cs-text: var(--foreground);
  --cs-text-heading: var(--foreground);
  --cs-warning-bg: color-mix(in srgb, var(--chart-5) 12%, var(--card));
  --cs-warning-fg: color-mix(in srgb, var(--chart-5) 60%, var(--foreground));
}

.cry-rd-root, .cry-rd-root *, .cry-rd-root *::before, .cry-rd-root *::after{
  box-sizing: border-box;
}

.cry-rd-root{
  margin: 0;
  padding: 0;
  background: var(--background);
  color: var(--foreground);
  font-family: 'PingFang SC', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Microsoft YaHei', sans-serif;
  font-size: 13.5px;
  line-height: 1.5;
  font-optical-sizing: auto;
  -webkit-font-smoothing: antialiased;
  -webkit-tap-highlight-color: transparent;
}

.cry-rd-root{
  min-height: 100vh;
}


.cry-rd-root .cs-app{
  --t-h: 15px;
  --t-body: 13.5px;
  --t-sm: 12px;

  --r-ctrl: var(--radius);
  --r-panel: var(--radius);
  --r-pill: 99999px;
  --ease-out: cubic-bezier(.165, .84, .44, 1);
  --ease-swift: cubic-bezier(.16, 1, .3, 1);
  --ease-snap: cubic-bezier(.32, .72, 0, 1);

  display: grid;
  grid-template-columns: 196px minmax(0, 1fr);
  width: 100%;
  min-height: 100vh;
  border: 0;
  border-radius: 0;
  background: var(--background);
  color: var(--foreground);
  position: relative;
  font-variant-numeric: tabular-nums;
  transition: grid-template-columns 220ms var(--ease-snap);
}

.cry-rd-root .cs-app[data-collapsed='true']{
  grid-template-columns: 58px minmax(0, 1fr);
}



.cry-rd-root .cs-app :focus-visible{
  outline: 2px solid var(--ring);
  outline-offset: 1px;
}


.cry-rd-root .ops-sidebar{
  background: var(--card);
  border-right: 1px solid var(--border);
  padding: 10px 10px 14px;
  display: flex;
  flex-direction: column;
  gap: 18px;
  min-width: 0;
  z-index: 20;
  position: sticky;
  top: 0;
  height: 100vh;
}

.cry-rd-root .ops-sidebar-head{
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-height: 36px;
  padding-left: 6px;
}

.cry-rd-root .ops-logo{
  display: flex;
  align-items: center;
  gap: 9px;
  text-decoration: none;
  color: var(--primary);
  white-space: nowrap;
  overflow: hidden;
  min-width: 0;
  transition: opacity 120ms var(--ease-out);
}

.cry-rd-root .ops-logo:active{
  opacity: 0.72;
}

.cry-rd-root .ops-logo-mark{
  width: 21px;
  height: 21px;
  flex-shrink: 0;
  color: var(--primary);
}

.cry-rd-root .ops-logo-title{
  font-size: 14.5px;
  font-weight: 600;
  letter-spacing: -0.015em;
  color: var(--foreground);
  line-height: 1.2;
}

.cry-rd-root .ops-side-toggle{
  color: var(--muted-foreground);
}

.cry-rd-root .ops-side-toggle:hover{
  color: var(--foreground);
}

.cry-rd-root .cs-app[data-collapsed='true'] .ops-sidebar-head{
  flex-direction: column;
  align-items: center;
  padding-left: 0;
  gap: 8px;
}

.cry-rd-root .cs-app[data-collapsed='true'] .ops-logo{
  justify-content: center;
}

.cry-rd-root .cs-app[data-collapsed='true'] .ops-logo-title{
  display: none;
}

.cry-rd-root .ops-nav{
  position: relative;
  display: grid;
  gap: 2px;
}

.cry-rd-root .ops-nav-glide{
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  height: 38px;
  border-radius: var(--r-ctrl);
  background: var(--accent);
  pointer-events: none;
  z-index: 0;
  transition: transform 240ms var(--ease-swift), opacity 140ms var(--ease-out);
}

.cry-rd-root .ops-nav-btn{
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  height: 38px;
  border: 0;
  border-radius: var(--r-ctrl);
  padding: 0 10px;
  background: transparent;
  color: var(--foreground);
  font: inherit;
  font-size: var(--t-body);
  font-weight: 400;
  text-align: left;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 120ms var(--ease-out), color 140ms var(--ease-out), transform 90ms ease-out;
}

.cry-rd-root .ops-nav-btn svg{
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  color: var(--muted-foreground);
  transition: color 140ms var(--ease-out);
}

.cry-rd-root .ops-nav-btn:hover:not([aria-current='page']){
  background: var(--accent);
}

.cry-rd-root .ops-nav-btn:active{
  transform: scale(0.982);
}

.cry-rd-root .ops-nav-btn[aria-current='page']{
  color: var(--primary);
  font-weight: 500;
}

.cry-rd-root .ops-nav-btn[aria-current='page'] svg{
  color: var(--primary);
}

.cry-rd-root .cs-app[data-collapsed='true'] .ops-nav-btn{
  justify-content: center;
  padding: 0;
}

.cry-rd-root .cs-app[data-collapsed='true'] .ops-nav-btn span{
  display: none;
}


.cry-rd-root .ops-main{
  min-width: 0;
  display: flex;
  flex-direction: column;
  background: var(--background);
}

.cry-rd-root .ops-topbar{
  position: sticky;
  top: 0;
  z-index: 25;
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 52px;
  padding: 6px 22px;
  background: var(--background);
  -webkit-backdrop-filter: blur(20px) saturate(180%);
  backdrop-filter: blur(20px) saturate(180%);
  border-bottom: 1px solid transparent;
  flex-wrap: wrap;
  transition: border-color 180ms var(--ease-out), box-shadow 180ms var(--ease-out);
}

.cry-rd-root .ops-topbar[data-scrolled='true']{
  border-bottom-color: var(--border);
  box-shadow: var(--shadow-card);
}

.cry-rd-root .ops-icon-btn{
  width: 30px;
  height: 30px;
  border: 0;
  border-radius: var(--r-ctrl);
  background: transparent;
  color: var(--foreground);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition: background-color 120ms var(--ease-out), color 120ms var(--ease-out), transform 90ms ease-out;
}

.cry-rd-root .ops-icon-btn:hover{
  background: var(--accent);
}

.cry-rd-root .ops-icon-btn:active{
  transform: scale(0.92);
}

.cry-rd-root .ops-icon-btn:disabled{
  opacity: 0.55;
  cursor: default;
}

.cry-rd-root .ops-icon-btn--muted{
  color: var(--muted-foreground);
}

.cry-rd-root .ops-icon-btn--muted:hover{
  color: var(--foreground);
}

@keyframes csSpin {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}

.cry-rd-root .is-spinning svg{
  animation: csSpin 900ms linear infinite;
}

.cry-rd-root .ops-mobile-toggle{
  display: none;
}

.cry-rd-root .ops-topbar-title{
  font-size: var(--t-h);
  font-weight: 600;
  letter-spacing: -0.015em;
  color: var(--foreground);
  white-space: nowrap;
}

.cry-rd-root .ops-topbar-right{
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
}

.cry-rd-root .ops-content{
  padding: 14px 22px 24px;
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}

.cry-rd-root .cs-enter{
  animation: csEnter 190ms var(--ease-swift) both;
}

@keyframes csEnter {
  from {
    opacity: 0;
    transform: translateY(3px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.cry-rd-root .cs-sheet-panel{
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: var(--shadow-card);
  min-width: 0;
  overflow: hidden;
}


.cry-rd-root .cs-btn{
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 32px;
  padding: 0 12px;
  border-radius: var(--r-ctrl);
  font: inherit;
  font-size: var(--t-body);
  font-weight: 500;
  text-decoration: none;
  cursor: pointer;
  white-space: nowrap;
  border: 1px solid transparent;
  transition: background-color 120ms var(--ease-out), border-color 120ms var(--ease-out), transform 90ms ease-out;
}

.cry-rd-root .cs-btn:active{
  transform: scale(0.975);
}

.cry-rd-root .cs-btn--primary{
  background: var(--primary);
  color: var(--primary-foreground);
}

.cry-rd-root .cs-btn--primary:hover{
  background: color-mix(in srgb, var(--primary) 90%, var(--foreground));
}

.cry-rd-root .cs-btn--secondary{
  background: var(--card);
  border-color: var(--border);
  color: var(--foreground);
}

.cry-rd-root .cs-btn--secondary:hover{
  background: var(--accent);
  color: var(--foreground);
}

.cry-rd-root .cs-select{
  height: 32px;
  padding: 0 28px 0 11px;
  border: 1px solid var(--border);
  border-radius: var(--r-ctrl);
  background-color: var(--card);
  color: var(--foreground);
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%23737373' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: right 9px center;
  background-size: 12px 12px;
  -webkit-appearance: none;
  appearance: none;
  font: inherit;
  font-size: var(--t-body);
  cursor: pointer;
  transition: border-color 120ms var(--ease-out);
}

.cry-rd-root .cs-select:hover{
  border-color: var(--muted-foreground);
}

.cry-rd-root .cs-select--strong{
  font-weight: 600;
  letter-spacing: -0.01em;
  max-width: 280px;
}

.cry-rd-root .cs-search{
  height: 32px;
  width: 200px;
  padding: 0 11px 0 30px;
  border: 1px solid var(--border);
  border-radius: var(--r-ctrl);
  background-color: var(--card);
  color: var(--foreground);
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='13' height='13' viewBox='0 0 24 24' fill='none' stroke='%23737373' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Ccircle cx='11' cy='11' r='7'/%3E%3Cpath d='M20 20l-3.5-3.5'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: 10px center;
  background-size: 13px 13px;
  font: inherit;
  font-size: var(--t-body);
  outline: none;
  transition: border-color 120ms var(--ease-out);
}

.cry-rd-root .cs-search:hover{
  border-color: var(--muted-foreground);
}

.cry-rd-root .cs-search:focus{
  border-color: var(--primary);
}

.cry-rd-root .cs-search::placeholder{
  color: var(--muted-foreground);
}


.cry-rd-root .cs-tabs-pill{
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  background: var(--muted);
  padding: 3px;
  border-radius: 6px;
}

.cry-rd-root .cs-tab-pill-thumb{
  position: absolute;
  top: 3px;
  bottom: 3px;
  left: 0;
  border-radius: var(--r-ctrl);
  background: var(--card);
  box-shadow: var(--shadow-card);
  pointer-events: none;
  z-index: 0;
  transition: transform 240ms var(--ease-swift), width 240ms var(--ease-swift);
}

.cry-rd-root .cs-tab-pill{
  position: relative;
  z-index: 1;
  border: 0;
  border-radius: var(--r-ctrl);
  padding: 0 11px;
  height: 26px;
  background: transparent;
  color: var(--muted-foreground);
  font: inherit;
  font-size: var(--t-sm);
  font-weight: 500;
  letter-spacing: 0.008em;
  cursor: pointer;
  white-space: nowrap;
  transition: color 140ms var(--ease-out), transform 90ms ease-out;
}

.cry-rd-root .cs-tab-pill:hover{
  color: var(--foreground);
}

.cry-rd-root .cs-tab-pill:active{
  transform: scale(0.965);
}

.cry-rd-root .cs-tab-pill[data-state='active']{
  color: var(--foreground);
  font-weight: 600;
}

.cry-rd-root .cs-badge{
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border-radius: var(--r-pill);
  padding: 2px 9px;
  font-size: var(--t-sm);
  letter-spacing: 0.008em;
  font-weight: 500;
  line-height: 18px;
  white-space: nowrap;
  flex-shrink: 0;
  background: var(--muted);
  color: var(--muted-foreground);
}

.cry-rd-root .cs-dot{
  width: 5.5px;
  height: 5.5px;
  border-radius: 50%;
  background: currentColor;
  flex-shrink: 0;
  display: inline-block;
}

.cry-rd-root .cs-badge--success{
  background: color-mix(in srgb, var(--chart-2) 12%, var(--card));
  color: color-mix(in srgb, var(--chart-2) 60%, var(--foreground));
}

.cry-rd-root .cs-badge--info{
  background: var(--accent);
  color: var(--primary);
}

.cry-rd-root .cs-badge--warning{
  background: color-mix(in srgb, var(--chart-5) 12%, var(--card));
  color: color-mix(in srgb, var(--chart-5) 60%, var(--foreground));
}

.cry-rd-root .cs-badge--danger{
  background: color-mix(in srgb, var(--destructive) 10%, var(--card));
  color: var(--destructive);
}

.cry-rd-root .cs-switch-wrap{
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: var(--t-sm);
  color: var(--muted-foreground);
  cursor: pointer;
  user-select: none;
  white-space: nowrap;
}

.cry-rd-root .cs-switch-wrap input{
  appearance: none;
  width: 32px;
  height: 18px;
  border-radius: var(--r-pill);
  background: var(--border);
  position: relative;
  cursor: pointer;
  margin: 0;
  transition: background-color 160ms var(--ease-out);
}

.cry-rd-root .cs-switch-wrap input::after{
  content: '';
  position: absolute;
  top: 2px;
  left: 2px;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: var(--card);
  box-shadow: var(--shadow-card);
  transition: transform 200ms var(--ease-swift);
}

.cry-rd-root .cs-switch-wrap input:checked{
  background: var(--primary);
}

.cry-rd-root .cs-switch-wrap input:checked::after{
  transform: translateX(14px);
}


.cry-rd-root .rm-scroll{
  width: 100%;
  overflow-x: auto;
  cursor: grab;
  -webkit-overflow-scrolling: touch;
}

.cry-rd-root .rm-scroll.is-panning{
  cursor: grabbing;
  user-select: none;
}

.cry-rd-root .rm-canvas{
  min-width: 1020px;
  width: 100%;
}

.cry-rd-root .rm-axis-row{
  display: grid;
  grid-template-columns: 108px 1fr;
  background: var(--muted);
  border-bottom: 1px solid var(--border);
}

.cry-rd-root .rm-axis-corner{
  padding: 9px 14px 9px 22px;
  font-size: var(--t-sm);
  letter-spacing: 0.008em;
  font-weight: 500;
  color: var(--muted-foreground);
  border-right: 1px solid var(--border);
  display: flex;
  align-items: center;
  position: sticky;
  left: 0;
  z-index: 9;
  background: var(--muted);
}

.cry-rd-root .rm-axis-months{
  display: grid;
  grid-template-columns: repeat(13, 1fr);
  height: 34px;
}

.cry-rd-root .rm-month{
  font-size: var(--t-sm);
  letter-spacing: 0.008em;
  color: var(--muted-foreground);
  border-right: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: center;
}

.cry-rd-root .rm-month:last-child{
  border-right: 0;
}

.cry-rd-root .rm-month.is-now{
  color: var(--primary);
  font-weight: 600;
}

.cry-rd-root .rm-lane{
  display: grid;
  grid-template-columns: 108px 1fr;
  border-bottom: 1px solid var(--border);
}

.cry-rd-root .rm-lane-lbl{
  padding: 14px 12px 14px 22px;
  border-right: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 2px;
  position: sticky;
  left: 0;
  z-index: 8;
  background: var(--card);
}

.cry-rd-root .rm-lane-name{
  font-size: var(--t-body);
  font-weight: 600;
  letter-spacing: -0.01em;
  color: var(--foreground);
}

.cry-rd-root .rm-track{
  position: relative;
  width: 100%;
  background: linear-gradient(
    to right,
    transparent calc(100% - 1px),
    var(--border) calc(100% - 1px)
  );
  background-size: calc(100% / 13) 100%;
}

.cry-rd-root .rm-today-line{
  position: absolute;
  top: 0;
  bottom: 0;
  width: 1.5px;
  background: var(--primary);
  z-index: 2;
  pointer-events: none;
  opacity: 0.62;
}

.cry-rd-root .rm-today-tag{
  position: absolute;
  top: 0;
  transform: translateX(-50%);
  background: var(--primary);
  color: var(--primary-foreground);
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.01em;
  padding: 1px 7px;
  border-radius: 0 0 4px 4px;
  white-space: nowrap;
  z-index: 6;
}

.cry-rd-root .rm-item{
  position: absolute;
  height: 38px;
  padding: 4px 10px;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--border);
  background: var(--card);
  color: var(--foreground);
  box-shadow: var(--shadow-card);
  cursor: pointer;
  text-align: left;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  z-index: 5;
  width: max-content;
  min-width: 158px;
  max-width: 256px;
  transition: border-color 140ms var(--ease-out), box-shadow 140ms var(--ease-out), transform 90ms ease-out;
}

.cry-rd-root .rm-item:hover{
  border-color: var(--primary);
  box-shadow: var(--shadow-card);
  z-index: 9;
}

.cry-rd-root .rm-item:active{
  transform: scale(0.978);
}

.cry-rd-root .rm-item.is-selected{
  border-color: var(--primary);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--ring) 20%, transparent);
  z-index: 10;
}

.cry-rd-root .rm-item-main{
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.cry-rd-root .rm-item-name{
  font-size: var(--t-body);
  font-weight: 500;
  color: var(--foreground);
  white-space: nowrap;
  line-height: 1.25;
}

.cry-rd-root .rm-item-sub{
  font-size: var(--t-sm);
  letter-spacing: 0.008em;
  color: var(--muted-foreground);
  white-space: nowrap;
  line-height: 1.2;
}

.cry-rd-root .rm-item-date{
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: var(--t-sm);
  letter-spacing: 0.008em;
  font-weight: 600;
  white-space: nowrap;
  flex-shrink: 0;
  color: var(--primary);
}

.cry-rd-root .rm-item.is-overdue .rm-item-date{
  color: var(--destructive);
}

.cry-rd-root .rm-star{
  color: var(--primary);
  font-size: 11px;
  margin-right: 3px;
}

.cry-rd-root .rm-unsched{
  padding: 14px 22px;
  background: var(--muted);
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
}

.cry-rd-root .rm-unsched-title{
  font-size: var(--t-sm);
  font-weight: 600;
  color: var(--muted-foreground);
  white-space: nowrap;
}

.cry-rd-root .rm-unsched-list{
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  flex: 1;
}

.cry-rd-root .rm-unsched-btn{
  padding: 5px 10px;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--border);
  background: var(--card);
  color: var(--foreground);
  font: inherit;
  font-size: var(--t-sm);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  transition: border-color 120ms var(--ease-out), transform 90ms ease-out;
}

.cry-rd-root .rm-unsched-btn:hover{
  border-color: var(--primary);
}

.cry-rd-root .rm-unsched-btn:active{
  transform: scale(0.975);
}

.cry-rd-root .rm-unsched-btn span{
  color: var(--muted-foreground);
}


.cry-rd-root .rm-m-wrap{
  padding: 14px 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.cry-rd-root .rm-m-gtitle{
  font-size: var(--t-sm);
  font-weight: 600;
  color: var(--muted-foreground);
  margin-top: 8px;
}

.cry-rd-root .rm-m-gtitle:first-child{
  margin-top: 0;
}

.cry-rd-root .rm-m-gtitle.is-danger{
  color: var(--destructive);
}

.cry-rd-root .rm-m-card{
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: var(--r-ctrl);
  padding: 11px 13px;
  text-align: left;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  transition: border-color 120ms var(--ease-out), transform 90ms ease-out;
}

.cry-rd-root .rm-m-card:hover{
  border-color: var(--primary);
}

.cry-rd-root .rm-m-card:active{
  transform: scale(0.985);
}

.cry-rd-root .rm-m-name{
  font-size: var(--t-body);
  font-weight: 500;
  color: var(--foreground);
  display: block;
}

.cry-rd-root .rm-m-sub{
  font-size: var(--t-sm);
  color: var(--muted-foreground);
  display: block;
  margin-top: 2px;
}

.cry-rd-root .rm-m-right{
  text-align: right;
  flex-shrink: 0;
}

.cry-rd-root .rm-m-date{
  font-size: var(--t-body);
  font-weight: 600;
  color: var(--primary);
  display: block;
}

.cry-rd-root .rm-m-card.is-overdue .rm-m-date{
  color: var(--destructive);
}

.cry-rd-root .rm-m-delta{
  font-size: var(--t-sm);
  color: var(--muted-foreground);
}


.cry-rd-root .ipd-board-wrap{
  position: relative;
  width: 100%;
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
}

.cry-rd-root .ipd-board-wrap.is-l3{
  cursor: grab;
}

.cry-rd-root .ipd-board-wrap.is-panning{
  cursor: grabbing;
  user-select: none;
}

.cry-rd-root .ipd-matrix{
  display: grid;
  width: 100%;
  min-width: 960px;
  grid-template-columns: 96px repeat(var(--st-cnt, 6), minmax(0, 1fr));
}

.cry-rd-root .ipd-matrix.is-l3.is-pdp{
  min-width: 1240px;
  grid-template-columns: 92px minmax(154px, 0.74fr) minmax(154px, 0.74fr) minmax(208px, 1.05fr) minmax(204px, 1.02fr) minmax(218px, 1.1fr) minmax(204px, 1.02fr);
}

.cry-rd-root .ipd-matrix.is-l3.is-dyn{
  min-width: calc(92px + var(--st-cnt, 3) * 230px);
  grid-template-columns: 92px repeat(var(--st-cnt, 3), minmax(230px, 1fr));
}

.cry-rd-root .ipd-m-corner{
  padding: 11px 10px 11px 22px;
  background: var(--muted);
  border-bottom: 1px solid var(--border);
  border-right: 1px solid var(--border);
  position: sticky;
  left: 0;
  z-index: 9;
}

.cry-rd-root .ipd-m-sthead{
  padding: 11px 11px;
  background: var(--muted);
  border-bottom: 1px solid var(--border);
  border-right: 1px solid var(--border);
  display: flex;
  align-items: center;
  min-width: 0;
}

.cry-rd-root .ipd-m-sthead.is-last-col{
  border-right: 0;
}

.cry-rd-root .ipd-m-sthead[data-state='current']{
  border-bottom: 2px solid var(--primary);
  background: var(--card);
}

.cry-rd-root .ipd-stage-top{
  display: flex;
  align-items: center;
  gap: 7px;
  width: 100%;
  min-width: 0;
}

.cry-rd-root .ipd-marker{
  width: 22px;
  height: 22px;
  border-radius: 50%;
  flex-shrink: 0;
  display: grid;
  place-items: center;
  font-size: 11.5px;
  font-weight: 600;
  border: 1.5px solid var(--border);
  background: var(--card);
  color: var(--muted-foreground);
}

.cry-rd-root .ipd-m-sthead[data-state='complete'] .ipd-marker{
  background: color-mix(in srgb, var(--chart-2) 12%, var(--card));
  border-color: transparent;
  color: color-mix(in srgb, var(--chart-2) 60%, var(--foreground));
}

.cry-rd-root .ipd-m-sthead[data-state='current'] .ipd-marker{
  background: var(--primary);
  border-color: var(--primary);
  color: var(--primary-foreground);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--ring) 20%, transparent);
}

.cry-rd-root .ipd-stage-name{
  font-size: var(--t-body);
  font-weight: 600;
  letter-spacing: -0.01em;
  color: var(--foreground);
  line-height: 1.25;
  white-space: nowrap;
  flex-shrink: 0;
}

.cry-rd-root .ipd-m-sthead[data-state='complete'] .ipd-stage-name{
  color: var(--foreground);
  font-weight: 500;
}

.cry-rd-root .ipd-m-sthead[data-state='current'] .ipd-stage-name{
  color: var(--primary);
  font-weight: 700;
}

.cry-rd-root .ipd-m-sthead[data-state='pending'] .ipd-stage-name{
  color: var(--muted-foreground);
  font-weight: 500;
}

.cry-rd-root .ipd-stage-line{
  flex: 1;
  min-width: 8px;
  height: 1px;
  margin-left: 2px;
  background: var(--border);
  display: block;
}

.cry-rd-root .ipd-m-sthead[data-state='complete'] .ipd-stage-line{
  background: color-mix(in srgb, var(--chart-2) 60%, var(--foreground));
  opacity: 0.25;
}


.cry-rd-root .ipd-m-lane.is-review{
  background: var(--card);
  border-bottom: 1px solid var(--border);
}

.cry-rd-root .ipd-m-cell.is-review{
  padding: 7px 9px;
  border-bottom: 1px solid var(--border);
  flex-direction: column;
  align-items: stretch;
  justify-content: flex-start;
  gap: 5px;
  background: var(--card);
}

.cry-rd-root .ipd-matrix.is-l3 .ipd-m-cell.is-review{
  padding: 7px;
  gap: 5px;
}

.cry-rd-root .ipd-gate-btn{
  width: 100%;
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 6px;
  padding: 5px 9px;
  border-radius: var(--r-ctrl);
  border: 1px solid transparent;
  background: var(--background);
  color: var(--muted-foreground);
  font: inherit;
  font-size: 12px;
  line-height: 1.3;
  text-align: left;
  cursor: pointer;
  transition: border-color 140ms var(--ease-out), background-color 140ms var(--ease-out),
    box-shadow 140ms var(--ease-out), transform 90ms ease-out;
}

.cry-rd-root .ipd-gate-btn:hover{
  border-color: var(--primary);
  background: var(--card);
  color: var(--foreground);
}

.cry-rd-root .ipd-gate-btn:active{
  transform: scale(0.985);
}

.cry-rd-root .ipd-gate-name{
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
}

.cry-rd-root .ipd-gate-meta{
  flex-shrink: 0;
  white-space: nowrap;
  font-size: 11px;
  letter-spacing: 0.01em;
  color: var(--muted-foreground);
}

.cry-rd-root .ipd-gate-btn.is-future{
  background: transparent;
  border-color: var(--border);
}

.cry-rd-root .ipd-gate-btn.is-future .ipd-gate-name{
  font-weight: 400;
  color: var(--muted-foreground);
}

.cry-rd-root .ipd-gate-btn.is-danger{
  background: var(--card);
  border-color: var(--border);
  box-shadow: var(--shadow-card);
  color: var(--foreground);
}

.cry-rd-root .ipd-gate-btn.is-danger .ipd-gate-name{
  font-weight: 600;
  color: var(--foreground);
}

.cry-rd-root .ipd-gate-btn.is-danger .ipd-gate-meta{
  color: var(--destructive);
  font-weight: 600;
}

.cry-rd-root .ipd-gate-btn.is-doing{
  background: var(--card);
  border-color: var(--border);
  box-shadow: var(--shadow-card);
  color: var(--foreground);
}

.cry-rd-root .ipd-gate-btn.is-doing .ipd-gate-name{
  font-weight: 600;
  color: var(--foreground);
}

.cry-rd-root .ipd-gate-btn.is-doing .ipd-gate-meta{
  color: var(--primary);
  font-weight: 600;
}

.cry-rd-root .ipd-gate-btn.is-selected{
  border-color: var(--primary);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--ring) 20%, transparent);
}

.cry-rd-root .ipd-m-lane{
  padding: 12px 10px 12px 22px;
  border-right: 1px solid var(--border);
  border-bottom: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
  position: sticky;
  left: 0;
  z-index: 8;
  background: var(--card);
}

.cry-rd-root .ipd-m-lane.is-last{
  border-bottom: 0;
}

.cry-rd-root .ipd-m-lane-name{
  font-size: 13px;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: var(--foreground);
  white-space: nowrap;
}

.cry-rd-root .ipd-m-cell{
  padding: 7px 9px;
  border-right: 1px solid var(--border);
  border-bottom: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.cry-rd-root .ipd-matrix.is-l3 .ipd-m-cell:not(.is-review){
  padding: 8px 7px;
  gap: 7px;
}

.cry-rd-root .ipd-m-cell.is-last-col{
  border-right: 0;
}

.cry-rd-root .ipd-m-cell.is-last-row{
  border-bottom: 0;
}

.cry-rd-root .ipd-l2-card{
  width: 100%;
  padding: 6px 9px;
  border-radius: var(--r-ctrl);
  border: 1px solid transparent;
  background: var(--background);
  color: var(--foreground);
  text-align: left;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 4px;
  position: relative;
  z-index: 2;
  transition: border-color 140ms var(--ease-out), background-color 140ms var(--ease-out),
    box-shadow 140ms var(--ease-out), opacity 160ms var(--ease-out), transform 90ms ease-out;
}

.cry-rd-root .ipd-matrix.is-l3 .ipd-l2-card{
  padding: 8px 9px;
  gap: 4px;
}

.cry-rd-root .ipd-l2-card:hover{
  border-color: var(--primary);
  background: var(--card);
  z-index: 5;
}

.cry-rd-root .ipd-l2-card:active{
  transform: scale(0.985);
}

.cry-rd-root .ipd-l2-card.is-done .ipd-l2-name{
  color: var(--muted-foreground);
  font-weight: 400;
}

.cry-rd-root .ipd-matrix.is-l3 .ipd-l2-card.is-done .ipd-l2-name{
  color: var(--foreground);
  font-weight: 500;
}

.cry-rd-root .ipd-l2-card.is-active{
  background: var(--card);
  border-color: var(--border);
  box-shadow: var(--shadow-card);
}

.cry-rd-root .ipd-l2-card.is-active .ipd-l2-name{
  font-weight: 600;
}

.cry-rd-root .ipd-l2-card.is-future{
  background: transparent;
  border-color: var(--border);
}

.cry-rd-root .ipd-l2-card.is-future .ipd-l2-name{
  color: var(--muted-foreground);
  font-weight: 400;
}

.cry-rd-root .ipd-l2-card.is-selected{
  border-color: var(--primary);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--ring) 20%, transparent);
  z-index: 6;
}

.cry-rd-root .ipd-l2-card.is-rel{
  border-color: var(--border);
  background: var(--card);
}

.cry-rd-root .ipd-l2-card.is-dim{
  opacity: 0.35;
}

.cry-rd-root .cs-rel-chips{
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
}

.cry-rd-root .cs-rel-chip{
  border: 1px solid var(--border);
  background: var(--card);
  color: var(--foreground);
  border-radius: var(--r-ctrl);
  padding: 3px 8px;
  font: inherit;
  font-size: var(--t-sm);
  cursor: pointer;
  transition: border-color 120ms var(--ease-out), color 120ms var(--ease-out), transform 90ms ease-out;
}

.cry-rd-root .cs-rel-chip:hover{
  border-color: var(--primary);
  color: var(--primary);
}

.cry-rd-root .cs-rel-chip:active{
  transform: scale(0.97);
}

.cry-rd-root .ipd-l2-head{
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 6px;
  width: 100%;
}

.cry-rd-root .ipd-l2-name{
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1.32;
  letter-spacing: -0.004em;
  color: var(--foreground);
  min-width: 0;
}

.cry-rd-root .ipd-matrix.is-l3 .ipd-l2-name{
  font-size: 12.5px;
  font-weight: 600;
}

.cry-rd-root .ipd-l2-tag{
  flex-shrink: 0;
  white-space: nowrap;
  font-size: 11px;
  letter-spacing: 0.004em;
  color: var(--muted-foreground);
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.cry-rd-root .ipd-l2-tag.is-live{
  color: var(--primary);
  font-weight: 600;
}

.cry-rd-root .ipd-l2-tag.is-warn{
  color: color-mix(in srgb, var(--chart-5) 60%, var(--foreground));
}

.cry-rd-root .ipd-l2-tag.is-ok{
  color: color-mix(in srgb, var(--chart-2) 60%, var(--foreground));
}

.cry-rd-root .ipd-l2-foot{
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11.5px;
  letter-spacing: 0.008em;
  color: var(--muted-foreground);
}

.cry-rd-root .ipd-l2-status{
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.cry-rd-root .ipd-l2-status.is-live{
  color: var(--primary);
  font-weight: 500;
}

.cry-rd-root .ipd-l2-cnt{
  white-space: nowrap;
  flex-shrink: 0;
}

.cry-rd-root .ipd-l2-bar{
  height: 2.5px;
  width: 100%;
  border-radius: 2px;
  background: var(--muted);
  overflow: hidden;
  margin-top: 2px;
}

.cry-rd-root .ipd-l2-bar i{
  display: block;
  height: 100%;
  background: var(--primary);
}

.cry-rd-root .ipd-l3-list{
  margin-top: 3px;
  padding-top: 5px;
  border-top: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.cry-rd-root .ipd-l3-row{
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 6px;
  padding: 3px 5px;
  margin: 0 -5px;
  border-radius: var(--r-ctrl);
  font-size: 11.5px;
  line-height: 1.38;
  color: var(--foreground);
  transition: background-color 110ms var(--ease-out);
}

.cry-rd-root .ipd-l3-row:hover{
  background: var(--accent);
}

.cry-rd-root .ipd-l3-row.is-dim-row{
  opacity: 0.26;
}

.cry-rd-root .ipd-l3-name{
  min-width: 0;
  flex: 1;
  color: var(--foreground);
}

.cry-rd-root .ipd-l3-row.is-doing .ipd-l3-name{
  color: var(--foreground);
  font-weight: 500;
}

.cry-rd-root .ipd-l3-row.is-done .ipd-l3-name{
  color: var(--muted-foreground);
}

.cry-rd-root .ipd-l3-tag{
  flex-shrink: 0;
  white-space: nowrap;
  font-size: 11px;
  letter-spacing: 0.004em;
  color: var(--muted-foreground);
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.cry-rd-root .ipd-l3-tag.is-doing{
  color: var(--primary);
  font-weight: 600;
}

.cry-rd-root .ipd-l3-tag.is-danger{
  color: var(--destructive);
  font-weight: 600;
}

.cry-rd-root .ipd-l3-tag.is-warn{
  color: color-mix(in srgb, var(--chart-5) 60%, var(--foreground));
}

.cry-rd-root .ipd-l3-tag.is-ok{
  color: color-mix(in srgb, var(--chart-2) 60%, var(--foreground));
}

.cry-rd-root .cs-node-row.is-focus{
  background: var(--accent);
  margin: 0 -10px;
  padding: 12px 10px;
  border-radius: var(--r-ctrl);
}

.cry-rd-root .list-filter-bar{
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 22px;
  border-bottom: 1px solid var(--border);
  flex-wrap: wrap;
}


.cry-rd-root .cs-table-wrap{
  width: 100%;
  overflow-x: auto;
}

.cry-rd-root .cs-table{
  width: 100%;
  border-collapse: collapse;
  text-align: left;
  font-size: var(--t-body);
}

.cry-rd-root .cs-table thead{
  background: var(--muted);
}

.cry-rd-root .cs-table th{
  padding: 10px 18px;
  font-size: var(--t-sm);
  letter-spacing: 0.008em;
  font-weight: 500;
  color: var(--muted-foreground);
  border-bottom: 1px solid var(--border);
  white-space: nowrap;
}

.cry-rd-root .cs-table td{
  padding: 11px 18px;
  border-bottom: 1px solid var(--border);
  vertical-align: middle;
}

.cry-rd-root .cs-table th:first-child, .cry-rd-root .cs-table td:first-child{
  padding-left: 22px;
}

.cry-rd-root .cs-table th:last-child, .cry-rd-root .cs-table td:last-child{
  padding-right: 22px;
}

.cry-rd-root .cs-table tbody tr:last-child td{
  border-bottom: 0;
}

.cry-rd-root .cs-table tbody tr.is-click{
  cursor: pointer;
  transition: background-color 120ms var(--ease-out);
}

.cry-rd-root .cs-table tbody tr.is-click:hover{
  background: var(--accent);
}

.cry-rd-root .cs-table small{
  display: block;
  font-size: var(--t-sm);
  letter-spacing: 0.008em;
  color: var(--muted-foreground);
  margin-top: 1px;
}

.cry-rd-root .list-group-row td{
  background: var(--background);
  padding: 7px 22px;
  font-size: var(--t-sm);
  font-weight: 600;
  color: var(--muted-foreground);
}

.cry-rd-root .cs-link{
  color: var(--primary);
  text-decoration: none;
  font-size: var(--t-sm);
  font-weight: 500;
  white-space: nowrap;
}

.cry-rd-root .cs-link:hover{
  color: var(--primary);
  text-decoration: underline;
  text-underline-offset: 2px;
}

.cry-rd-root .cs-mini-steps{
  display: inline-grid;
  grid-template-columns: repeat(6, 16px);
  gap: 3px;
}

.cry-rd-root .cs-mini-step{
  height: 4px;
  border-radius: 2px;
  background: var(--border);
}

.cry-rd-root .cs-mini-step.is-done{
  background: var(--muted-foreground);
}

.cry-rd-root .cs-mini-step.is-cur{
  background: var(--primary);
}


.cry-rd-root .cs-sheet{
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  width: 420px;
  max-width: 92vw;
  background: var(--card);
  -webkit-backdrop-filter: blur(28px) saturate(180%);
  backdrop-filter: blur(28px) saturate(180%);
  box-shadow: var(--shadow-card);
  z-index: 40;
  display: flex;
  flex-direction: column;
  transform: translate3d(440px, 0, 0);
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  touch-action: pan-y;
}

.cry-rd-root .cs-sheet.is-visible{
  visibility: visible;
  pointer-events: auto;
}

.cry-rd-root .cs-sheet-grab{
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 16px;
  cursor: ew-resize;
  z-index: 5;
  display: flex;
  align-items: center;
  justify-content: center;
}

.cry-rd-root .cs-sheet-grab::after{
  content: '';
  width: 3.5px;
  height: 36px;
  border-radius: 99px;
  background: var(--border);
  opacity: 0.45;
  transition: opacity 140ms var(--ease-out), transform 140ms var(--ease-out);
}

.cry-rd-root .cs-sheet-grab:hover::after{
  opacity: 0.9;
  transform: scaleY(1.15);
}

.cry-rd-root .cs-sheet-head{
  padding: 18px 20px 14px 22px;
  border-bottom: 1px solid var(--border);
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  cursor: grab;
  user-select: none;
}

.cry-rd-root .cs-sheet-head:active{
  cursor: grabbing;
}

.cry-rd-root .cs-sheet-title{
  margin: 0;
  font-size: var(--t-h);
  font-weight: 600;
  letter-spacing: -0.015em;
  color: var(--foreground);
}

.cry-rd-root .cs-sheet-sub{
  font-size: var(--t-sm);
  letter-spacing: 0.008em;
  color: var(--muted-foreground);
  margin-top: 3px;
}

.cry-rd-root .cs-sheet-body{
  padding: 16px 20px 16px 22px;
  overflow-y: auto;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 12px;
  transition: opacity 140ms var(--ease-out);
}

.cry-rd-root .cs-sheet-body.is-swap{
  animation: csFadeSwap 180ms var(--ease-out) both;
}

@keyframes csFadeSwap {
  from {
    opacity: 0.35;
    transform: translateY(3px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.cry-rd-root .cs-alert{
  padding: 10px 12px;
  border-radius: var(--r-ctrl);
  font-size: var(--t-body);
  background: var(--background);
  color: var(--foreground);
}

.cry-rd-root .cs-alert--danger{
  background: color-mix(in srgb, var(--destructive) 10%, var(--card));
  color: var(--destructive);
}

.cry-rd-root .cs-alert--brand{
  background: var(--accent);
  color: var(--foreground);
}

.cry-rd-root .cs-node-row{
  padding: 12px 0;
  border-bottom: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.cry-rd-root .cs-node-row:last-child{
  border-bottom: 0;
}

.cry-rd-root .cs-node-head{
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.cry-rd-root .cs-node-name{
  font-size: var(--t-body);
  font-weight: 600;
  color: var(--foreground);
}

.cry-rd-root .cs-node-meta{
  font-size: var(--t-sm);
  color: var(--muted-foreground);
}

.cry-rd-root .cs-deliv-row{
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: var(--t-sm);
  padding-top: 4px;
}

.cry-rd-root .cs-sheet-foot{
  padding: 14px 20px 14px 22px;
  border-top: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 8px;
  background: var(--background);
}

.cry-rd-root .cs-toast{
  position: fixed;
  bottom: 18px;
  left: 50%;
  transform: translateX(-50%) translateY(10px);
  background: var(--foreground);
  color: var(--card);
  padding: 8px 16px;
  border-radius: var(--r-ctrl);
  font-size: var(--t-body);
  opacity: 0;
  pointer-events: none;
  z-index: 60;
  transition: opacity 150ms var(--ease-out), transform 180ms var(--ease-swift);
}

.cry-rd-root .cs-toast.is-show{
  opacity: 1;
  transform: translateX(-50%) translateY(0);
}


.cry-rd-root .waist-wrap{
  padding: 12px 18px 16px;
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
}

.cry-rd-root .waist-diagram{
  min-width: 960px;
  display: flex;
  flex-direction: column;
}

.cry-rd-root .waist-row{
  display: grid;
  grid-template-columns: 78px minmax(0, 1fr);
  align-items: stretch;
}

.cry-rd-root .waist-lbl{
  padding: 8px 10px 8px 0;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--foreground);
  display: flex;
  align-items: flex-start;
  white-space: nowrap;
}

.cry-rd-root .waist-row.is-waist .waist-lbl{
  color: var(--primary);
}

.cry-rd-root .waist-track{
  display: flex;
  justify-content: center;
  min-width: 0;
}

.cry-rd-root .waist-box{
  width: var(--w-pct, 100%);
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: var(--r-panel);
  padding: 7px 10px;
  min-width: 0;
  transition: border-color 140ms var(--ease-out);
}

.cry-rd-root .waist-row.is-waist .waist-box{
  border-color: var(--primary);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--primary) 14%, transparent);
}

.cry-rd-root .waist-bridge{
  display: grid;
  grid-template-columns: 78px minmax(0, 1fr);
  height: 12px;
}

.cry-rd-root .waist-bridge svg{
  width: 100%;
  height: 12px;
  display: block;
  overflow: visible;
}

.cry-rd-root .waist-bridge line{
  stroke: var(--border);
  stroke-width: 1;
}

.cry-rd-root .waist-groups{
  display: grid;
  gap: 7px 10px;
}

.cry-rd-root .waist-group{
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.cry-rd-root .waist-gtitle{
  font-size: 11px;
  font-weight: 600;
  color: var(--muted-foreground);
  letter-spacing: 0.01em;
  padding-left: 1px;
}

.cry-rd-root .waist-chips{
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.cry-rd-root .waist-chips--center{
  justify-content: center;
}

.cry-rd-root .waist-node{
  padding: 2.5px 7px;
  border-radius: var(--r-ctrl);
  border: 1px solid transparent;
  background: var(--background);
  color: var(--foreground);
  font: inherit;
  font-size: 11.5px;
  line-height: 1.3;
  cursor: pointer;
  text-align: left;
  transition: border-color 130ms var(--ease-out), background-color 130ms var(--ease-out),
    color 130ms var(--ease-out), opacity 150ms var(--ease-out), transform 90ms ease-out;
}

.cry-rd-root .waist-node:hover{
  border-color: var(--primary);
  background: var(--card);
  color: var(--foreground);
}

.cry-rd-root .waist-node:active{
  transform: scale(0.975);
}

.cry-rd-root .waist-node.is-line{
  padding: 6px 18px;
  font-size: 13px;
  font-weight: 600;
  color: var(--foreground);
  background: var(--card);
  border-color: var(--border);
}

.cry-rd-root .waist-node.is-selected{
  border-color: var(--primary);
  background: var(--primary);
  color: var(--primary-foreground);
  font-weight: 600;
}

.cry-rd-root .waist-node.is-rel{
  border-color: var(--primary);
  background: var(--card);
  color: var(--primary);
  font-weight: 500;
}

.cry-rd-root .waist-node.is-dim{
  opacity: 0.24;
}


.cry-rd-root .ptree-table{
  display: flex;
  flex-direction: column;
}

.cry-rd-root .ptree-row{
  display: grid;
  grid-template-columns: 168px minmax(0, 1fr);
  border-bottom: 1px solid var(--border);
}

.cry-rd-root .ptree-row:last-child{
  border-bottom: 0;
}

.cry-rd-root .ptree-fam{
  padding: 14px 14px 14px 22px;
  border-right: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 4px;
  background: var(--card);
}

.cry-rd-root .ptree-fam-name{
  font-size: 13px;
  font-weight: 600;
  color: var(--foreground);
  line-height: 1.35;
}

.cry-rd-root .ptree-fam-meta{
  font-size: 11.5px;
  color: var(--muted-foreground);
  display: flex;
  align-items: center;
  gap: 6px;
}

.cry-rd-root .ptree-body{
  padding: 12px 20px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}

.cry-rd-root .ptree-series{
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.cry-rd-root .ptree-series-head{
  font-size: 12px;
  font-weight: 600;
  color: var(--muted-foreground);
  display: flex;
  align-items: center;
  gap: 6px;
}

.cry-rd-root .ptree-prods{
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.cry-rd-root .ptree-prod{
  padding: 5px 10px;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--border);
  background: var(--background);
  color: var(--foreground);
  font: inherit;
  font-size: 12px;
  line-height: 1.3;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  transition: border-color 130ms var(--ease-out), background-color 130ms var(--ease-out), transform 90ms ease-out;
}

.cry-rd-root .ptree-prod:hover{
  border-color: var(--primary);
  background: var(--card);
}

.cry-rd-root .ptree-prod:active{
  transform: scale(0.98);
}

.cry-rd-root .ptree-prod.is-selected{
  border-color: var(--primary);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--ring) 20%, transparent);
  background: var(--card);
}

.cry-rd-root .ptree-empty{
  padding: 36px 22px;
  text-align: center;
  color: var(--muted-foreground);
  font-size: var(--t-body);
}


.cry-rd-root .ttree-grid{
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  border-bottom: 1px solid var(--border);
}

.cry-rd-root .ttree-col{
  border-right: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.cry-rd-root .ttree-col:last-child{
  border-right: 0;
}

.cry-rd-root .ttree-col-head{
  padding: 11px 14px;
  background: var(--muted);
  border-bottom: 1px solid var(--border);
  font-size: 13px;
  font-weight: 600;
  color: var(--foreground);
}

.cry-rd-root .ttree-col-body{
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.cry-rd-root .ttree-card{
  width: 100%;
  padding: 8px 10px;
  border-radius: var(--r-ctrl);
  border: 1px solid transparent;
  background: var(--background);
  color: var(--foreground);
  font: inherit;
  text-align: left;
  cursor: pointer;
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  transition: border-color 130ms var(--ease-out), background-color 130ms var(--ease-out),
    opacity 150ms var(--ease-out), transform 90ms ease-out;
}

.cry-rd-root .ttree-card:hover{
  border-color: var(--primary);
  background: var(--card);
}

.cry-rd-root .ttree-card:active{
  transform: scale(0.985);
}

.cry-rd-root .ttree-card.is-selected{
  border-color: var(--primary);
  background: var(--card);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--ring) 20%, transparent);
}

.cry-rd-root .ttree-card.is-rel{
  border-color: var(--primary);
  background: var(--card);
}

.cry-rd-root .ttree-card.is-dim{
  opacity: 0.25;
}

.cry-rd-root .ttree-name{
  font-size: 12.5px;
  font-weight: 500;
  color: var(--foreground);
  line-height: 1.35;
}

.cry-rd-root .ttree-st{
  flex-shrink: 0;
  white-space: nowrap;
  font-size: 11px;
  font-weight: 500;
  color: var(--muted-foreground);
}

.cry-rd-root .ttree-st.is-mature{
  color: color-mix(in srgb, var(--chart-2) 60%, var(--foreground));
}

.cry-rd-root .ttree-st.is-iterate{
  color: color-mix(in srgb, var(--chart-5) 60%, var(--foreground));
}

.cry-rd-root .ttree-st.is-unmastered{
  color: var(--destructive);
}

.cry-rd-root .ttree-st.is-planned{
  color: var(--primary);
}

.cry-rd-root .ttree-band{
  display: grid;
  grid-template-columns: 112px minmax(0, 1fr);
  border-bottom: 1px solid var(--border);
}

.cry-rd-root .ttree-band:last-child{
  border-bottom: 0;
}

.cry-rd-root .ttree-band-lbl{
  padding: 13px 12px 13px 22px;
  border-right: 1px solid var(--border);
  font-size: 13px;
  font-weight: 600;
  color: var(--foreground);
  white-space: nowrap;
}

.cry-rd-root .ttree-band-body{
  padding: 11px 16px;
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
  align-items: center;
}

.cry-rd-root .ttree-plat{
  padding: 5px 10px;
  border-radius: var(--r-ctrl);
  border: 1px solid var(--border);
  background: var(--card);
  color: var(--foreground);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  transition: border-color 130ms var(--ease-out), background-color 130ms var(--ease-out),
    opacity 150ms var(--ease-out), transform 90ms ease-out;
}

.cry-rd-root .ttree-plat:hover{
  border-color: var(--primary);
}

.cry-rd-root .ttree-plat:active{
  transform: scale(0.98);
}

.cry-rd-root .ttree-plat.is-selected{
  border-color: var(--primary);
  background: var(--primary);
  color: var(--primary-foreground);
}

.cry-rd-root .ttree-plat.is-rel{
  border-color: var(--primary);
  color: var(--primary);
  font-weight: 500;
}

.cry-rd-root .ttree-plat.is-dim{
  opacity: 0.25;
}


.cry-rd-root .rd-auth-shell{
  min-height: 100vh;
  display: grid;
  place-items: center;
  padding: 24px;
  background: var(--background);
  color: var(--foreground);
}

.cry-rd-root .rd-auth-card{
  width: 100%;
  max-width: 400px;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: var(--r-panel);
  padding: 28px 26px;
  display: flex;
  flex-direction: column;
  gap: 16px;
  box-shadow: var(--shadow-card);
}

.cry-rd-root .rd-auth-brand{
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--primary);
}

.cry-rd-root .rd-auth-title{
  margin: 0;
  font-size: 17px;
  font-weight: 600;
  color: var(--foreground);
  letter-spacing: -0.015em;
}

.cry-rd-root .rd-auth-desc{
  margin: 0;
  font-size: var(--t-body);
  color: var(--muted-foreground);
  line-height: 1.55;
}


@media (max-width: 1180px) {
  .cry-rd-root .cs-app{
    grid-template-columns: 58px minmax(0, 1fr);
  }
  .cry-rd-root .ops-sidebar-head{
    flex-direction: column;
    align-items: center;
    padding-left: 0;
    gap: 8px;
  }
  .cry-rd-root .ops-logo{
    justify-content: center;
  }
  .cry-rd-root .ops-logo-title, .cry-rd-root .ops-nav-btn span{
    display: none;
  }
  .cry-rd-root .ops-nav-btn{
    justify-content: center;
    padding: 0;
  }
  .cry-rd-root .ops-content{
    padding: 14px;
  }
}

@media (max-width: 760px) {
  .cry-rd-root .cs-app{
    grid-template-columns: 1fr;
  }
  .cry-rd-root .ops-sidebar{
    position: fixed;
    top: 0;
    bottom: 0;
    left: 0;
    width: 216px;
    transform: translate3d(-100%, 0, 0);
    transition: transform 240ms var(--ease-snap);
    box-shadow: var(--shadow-card);
  }
  .cry-rd-root .cs-app.is-mobile-nav .ops-sidebar{
    transform: translate3d(0, 0, 0);
  }
  .cry-rd-root .cs-app.is-mobile-nav .ops-sidebar-head{
    flex-direction: row;
    justify-content: space-between;
    padding-left: 6px;
  }
  .cry-rd-root .cs-app.is-mobile-nav .ops-logo{
    justify-content: flex-start;
  }
  .cry-rd-root .cs-app.is-mobile-nav .ops-logo-title, .cry-rd-root .cs-app.is-mobile-nav .ops-nav-btn span{
    display: inline;
  }
  .cry-rd-root .cs-app.is-mobile-nav .ops-nav-btn{
    justify-content: flex-start;
    padding: 0 10px;
  }
  .cry-rd-root .ops-topbar{
    padding: 6px 14px;
  }
  .cry-rd-root .ops-mobile-toggle{
    display: inline-flex;
  }
}


@media (prefers-reduced-motion: reduce) {
  .cry-rd-root, .cry-rd-root *, .cry-rd-root *::before, .cry-rd-root *::after{
    transition-duration: 0.01ms !important;
    animation-duration: 0.01ms !important;
  }
  .cry-rd-root .cs-sheet{
    transition: opacity 160ms ease !important;
    transform: none !important;
  }
}

@media (prefers-reduced-transparency: reduce) {
  .cry-rd-root .ops-topbar{
    background: var(--background);
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
  }
  .cry-rd-root .cs-sheet{
    background: var(--card);
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
  }
}

@media (prefers-contrast: more) {
  .cry-rd-root .cs-app{
    --cs-border-subtle: var(--border);
    --cs-divider: var(--border);
  }
}



.cry-rd-root .plm-root{
  display: flex;
  flex-direction: column;
  min-width: 0;
  width: 100%;
}


.cry-rd-root .plm-bar{
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 22px;
  border-bottom: 1px solid var(--border);
  flex-wrap: wrap;
}

.cry-rd-root .plm-bar-left, .cry-rd-root .plm-bar-right{
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  min-width: 0;
}

.cry-rd-root .plm-meta-line{
  font-size: var(--t-sm, 12px);
  color: var(--muted-foreground);
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.cry-rd-root .plm-meta-line strong{
  color: var(--foreground);
  font-weight: 600;
}

.cry-rd-root .plm-meta-accent{
  color: var(--primary);
  font-weight: 600;
}


.cry-rd-root .plm-tree-cell{
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.cry-rd-root .plm-indent{
  display: inline-block;
  flex-shrink: 0;
}

.cry-rd-root .plm-toggle{
  width: 20px;
  height: 20px;
  border: 0;
  border-radius: var(--radius);
  background: transparent;
  color: var(--muted-foreground);
  cursor: pointer;
  display: inline-grid;
  place-items: center;
  flex-shrink: 0;
  padding: 0;
  transition: background-color 110ms var(--ease-out, ease-out), color 110ms var(--ease-out, ease-out);
}

.cry-rd-root .plm-toggle:hover{
  background: var(--accent);
  color: var(--foreground);
}

.cry-rd-root .plm-toggle svg{
  transition: transform 150ms var(--ease-swift, ease-out);
}

.cry-rd-root .plm-toggle.is-collapsed svg{
  transform: rotate(-90deg);
}

.cry-rd-root .plm-leaf-pad{
  width: 20px;
  flex-shrink: 0;
}

.cry-rd-root .plm-part-name{
  font-weight: 600;
  color: var(--foreground);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cry-rd-root .plm-code{
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  color: var(--muted-foreground);
  white-space: nowrap;
}

.cry-rd-root .plm-rev{
  display: inline-flex;
  align-items: center;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--foreground);
  padding: 1px 6px;
  border-radius: var(--radius);
  background: var(--muted);
  white-space: nowrap;
}

.cry-rd-root .plm-tool{
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border-radius: var(--radius);
  border: 1px solid var(--border);
  background: var(--background);
  font-size: 11.5px;
  color: var(--foreground);
  white-space: nowrap;
}

.cry-rd-root .plm-reuse-tag{
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border-radius: var(--r-pill, 99999px);
  font-size: 11px;
  font-weight: 500;
  white-space: nowrap;
  flex-shrink: 0;
}

.cry-rd-root .plm-reuse-tag--cbb{
  background: var(--accent);
  color: var(--primary);
}

.cry-rd-root .plm-reuse-tag--std{
  background: color-mix(in srgb, var(--chart-2) 12%, var(--card));
  color: color-mix(in srgb, var(--chart-2) 60%, var(--foreground));
}

.cry-rd-root .plm-reuse-tag--custom{
  background: var(--muted);
  color: var(--muted-foreground);
}


.cry-rd-root .plm-diff-pill{
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: var(--r-pill, 99999px);
  font-size: 11.5px;
  font-weight: 600;
  white-space: nowrap;
}

.cry-rd-root .plm-diff-pill--add{
  background: color-mix(in srgb, var(--chart-2) 12%, var(--card));
  color: color-mix(in srgb, var(--chart-2) 60%, var(--foreground));
}

.cry-rd-root .plm-diff-pill--mod{
  background: color-mix(in srgb, var(--chart-5) 12%, var(--card));
  color: color-mix(in srgb, var(--chart-5) 60%, var(--foreground));
}

.cry-rd-root .plm-diff-pill--del{
  background: color-mix(in srgb, var(--destructive) 10%, var(--card));
  color: var(--destructive);
}

.cry-rd-root .plm-diff-note{
  font-size: var(--t-sm, 12px);
  color: var(--muted-foreground);
  margin-left: 6px;
}

.cry-rd-root .plm-row-selected{
  background: var(--accent);
}

.cry-rd-root .plm-qty{
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.cry-rd-root .plm-muted{
  color: var(--muted-foreground);
  font-size: var(--t-sm, 12px);
}


.cry-rd-root .plm-ecn-list{
  display: flex;
  flex-direction: column;
}

.cry-rd-root .plm-ecn-card{
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 15px 22px;
  border-bottom: 1px solid var(--border);
  background: transparent;
  text-align: left;
  width: 100%;
  border-left: 0;
  border-right: 0;
  border-top: 0;
  font: inherit;
  color: inherit;
  cursor: pointer;
  transition: background-color 120ms var(--ease-out, ease-out);
}

.cry-rd-root .plm-ecn-card:last-child{
  border-bottom: 0;
}

.cry-rd-root .plm-ecn-card:hover{
  background: var(--accent);
}

.cry-rd-root .plm-ecn-card.is-selected{
  background: var(--accent);
}

.cry-rd-root .plm-ecn-top{
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.cry-rd-root .plm-ecn-title-wrap{
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  flex: 1;
}

.cry-rd-root .plm-ecn-head-row{
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.cry-rd-root .plm-ecn-title{
  font-size: 14px;
  font-weight: 600;
  color: var(--foreground);
  letter-spacing: -0.01em;
}

.cry-rd-root .plm-ecn-meta{
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  font-size: var(--t-sm, 12px);
  color: var(--muted-foreground);
}

.cry-rd-root .plm-ecn-right{
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}


.cry-rd-root .plm-steps{
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
}

.cry-rd-root .plm-step{
  padding: 5px 8px;
  border-radius: var(--radius);
  border: 1px solid var(--border);
  background: var(--background);
  font-size: 11.5px;
  color: var(--muted-foreground);
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.cry-rd-root .plm-step.is-done{
  color: color-mix(in srgb, var(--chart-2) 60%, var(--foreground));
  border-color: transparent;
  background: color-mix(in srgb, var(--chart-2) 12%, var(--card));
  font-weight: 500;
}

.cry-rd-root .plm-step.is-doing{
  color: var(--primary);
  border-color: var(--primary);
  background: var(--card);
  font-weight: 600;
}

.cry-rd-root .plm-step.is-rejected{
  color: var(--destructive);
  border-color: transparent;
  background: color-mix(in srgb, var(--destructive) 10%, var(--card));
  font-weight: 500;
}


.cry-rd-root .plm-cad-kind{
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: var(--radius);
  font-size: 11px;
  font-weight: 500;
  white-space: nowrap;
}

.cry-rd-root .plm-cad-kind--native{
  background: var(--accent);
  color: var(--primary);
}

.cry-rd-root .plm-cad-kind--neutral{
  background: var(--muted);
  color: var(--muted-foreground);
}

.cry-rd-root .plm-file-cell{
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.cry-rd-root .plm-file-name{
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--foreground);
  word-break: break-all;
}

.cry-rd-root .plm-file-sub{
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  color: var(--muted-foreground);
}

.cry-rd-root .plm-btn-sm{
  height: 27px;
  padding: 0 10px;
  font-size: var(--t-sm, 12px);
}


.cry-rd-root .plm-sap-section-head{
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 22px;
  border-bottom: 1px solid var(--border);
  background: var(--muted);
  flex-wrap: wrap;
}

.cry-rd-root .plm-sap-section-title{
  font-size: 13.5px;
  font-weight: 600;
  color: var(--foreground);
}

.cry-rd-root .plm-sap-controls{
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.cry-rd-root .plm-checks-row{
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.cry-rd-root .plm-root [data-plm-table='sap-queue'] td:nth-child(3), .cry-rd-root .plm-root [data-plm-table='sap-queue'] th:nth-child(3){
  white-space: nowrap;
}

.cry-rd-root .plm-check-pill{
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: var(--r-pill, 99999px);
  font-size: 11.5px;
  font-weight: 500;
  white-space: nowrap;
}

.cry-rd-root .plm-check-pill--pass{
  background: color-mix(in srgb, var(--chart-2) 12%, var(--card));
  color: color-mix(in srgb, var(--chart-2) 60%, var(--foreground));
}

.cry-rd-root .plm-check-pill--fail{
  background: color-mix(in srgb, var(--destructive) 10%, var(--card));
  color: var(--destructive);
}

.cry-rd-root .plm-check-pill--warn{
  background: color-mix(in srgb, var(--chart-5) 12%, var(--card));
  color: color-mix(in srgb, var(--chart-5) 60%, var(--foreground));
}

.cry-rd-root .plm-dryrun-banner{
  padding: 12px 22px;
  border-bottom: 1px solid var(--border);
  background: var(--background);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.cry-rd-root .plm-dryrun-top{
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.cry-rd-root .plm-arch-grid{
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  border-bottom: 1px solid var(--border);
}

.cry-rd-root .plm-arch-col{
  padding: 16px 18px;
  border-right: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

.cry-rd-root .plm-arch-col:last-child{
  border-right: 0;
}

.cry-rd-root .plm-arch-col.is-core{
  background: var(--card);
  box-shadow: inset 0 2px 0 var(--primary);
}

.cry-rd-root .plm-arch-head{
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 6px;
}

.cry-rd-root .plm-arch-head strong{
  font-size: 14px;
  font-weight: 600;
  color: var(--foreground);
}

.cry-rd-root .plm-arch-head span{
  font-size: 11.5px;
  color: var(--muted-foreground);
  white-space: nowrap;
}

.cry-rd-root .plm-arch-count{
  font-size: 12px;
  color: var(--muted-foreground);
  padding: 5px 9px;
  border-radius: var(--radius);
  background: var(--background);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.cry-rd-root .plm-arch-count strong{
  color: var(--foreground);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.cry-rd-root .plm-arch-list{
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12.5px;
  color: var(--foreground);
}

.cry-rd-root .plm-arch-list li{
  padding-left: 10px;
  position: relative;
}

.cry-rd-root .plm-arch-list li::before{
  content: '';
  position: absolute;
  left: 0;
  top: 8px;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: var(--border);
}

.cry-rd-root .plm-arch-col.is-core .plm-arch-list li::before{
  background: var(--primary);
}

.cry-rd-root .plm-cad-strip{
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.cry-rd-root .plm-cad-card{
  padding: 14px 20px;
  border-right: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.cry-rd-root .plm-cad-card:last-child{
  border-right: 0;
}

.cry-rd-root .plm-cad-card strong{
  font-size: 13px;
  color: var(--foreground);
}

.cry-rd-root .plm-cad-card p{
  margin: 0;
  font-size: 12.5px;
  color: var(--muted-foreground);
  line-height: 1.5;
}


.cry-rd-root .plm-preview-box{
  position: relative;
  width: 100%;
  height: 158px;
  border-radius: var(--radius);
  border: 1px solid var(--border);
  background: var(--background);
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
}

.cry-rd-root .plm-preview-svg{
  width: 100%;
  height: 100%;
  display: block;
}

.cry-rd-root .plm-preview-cap{
  position: absolute;
  left: 10px;
  bottom: 7px;
  right: 10px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11px;
  color: var(--muted-foreground);
  pointer-events: none;
}


.cry-rd-root .plm-detail-file{
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 0;
  border-bottom: 1px solid var(--border);
}

.cry-rd-root .plm-detail-file:last-child{
  border-bottom: 0;
}

.cry-rd-root .plm-detail-file-meta{
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.cry-rd-root .plm-detail-change{
  padding: 7px 10px;
  border-radius: var(--radius);
  background: var(--background);
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.cry-rd-root .plm-detail-change-head{
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
}

.cry-rd-root .plm-detail-actions{
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.cry-rd-root .plm-detail-actions .cs-btn{
  flex: 1;
}

.cry-rd-root .plm-impact-list{
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.cry-rd-root .plm-impact-list li{
  font-size: var(--t-sm, 12px);
  color: var(--foreground);
  padding-left: 10px;
  position: relative;
}

.cry-rd-root .plm-impact-list li::before{
  content: '';
  position: absolute;
  left: 0;
  top: 7px;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: var(--muted-foreground);
}

.cry-rd-root .plm-history-list{
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.cry-rd-root .plm-history-item{
  font-size: var(--t-sm, 12px);
  color: var(--muted-foreground);
  display: flex;
  align-items: baseline;
  gap: 6px;
}


.cry-rd-root .plm-form{
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.cry-rd-root .plm-field{
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.cry-rd-root .plm-field label{
  font-size: var(--t-sm, 12px);
  font-weight: 500;
  color: var(--foreground);
}

.cry-rd-root .plm-input, .cry-rd-root .plm-textarea{
  width: 100%;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--card);
  color: var(--foreground);
  font: inherit;
  font-size: var(--t-body, 13.5px);
  padding: 7px 10px;
  outline: none;
  transition: border-color 120ms var(--ease-out, ease-out);
}

.cry-rd-root .plm-input:focus, .cry-rd-root .plm-textarea:focus{
  border-color: var(--primary);
}

.cry-rd-root .plm-textarea{
  resize: vertical;
  min-height: 68px;
}


.cry-rd-root .plm-crosslink{
  padding: 11px 12px;
  border-radius: var(--radius);
  border: 1px solid var(--border);
  background: var(--background);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.cry-rd-root .plm-crosslink-head{
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.cry-rd-root .plm-crosslink-title{
  font-size: 12.5px;
  font-weight: 600;
  color: var(--foreground);
}

.cry-rd-root .plm-crosslink-sub{
  font-size: var(--t-sm, 12px);
  color: var(--muted-foreground);
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.cry-rd-root .plm-crosslink-foot{
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 2px;
}

.cry-rd-root .plm-crosslink-btn{
  border: 0;
  background: transparent;
  padding: 0;
  color: var(--primary);
  font: inherit;
  font-size: var(--t-sm, 12px);
  font-weight: 500;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.cry-rd-root .plm-crosslink-btn:hover{
  color: var(--primary);
  text-decoration: underline;
  text-underline-offset: 2px;
}


.cry-rd-root .plm-empty{
  padding: 32px 22px;
  text-align: center;
  font-size: var(--t-body, 13.5px);
  color: var(--muted-foreground);
}

.cry-rd-root .plm-error-bar{
  margin: 12px 22px;
  padding: 10px 12px;
  border-radius: var(--radius);
  background: color-mix(in srgb, var(--destructive) 10%, var(--card));
  color: var(--destructive);
  font-size: var(--t-sm, 12px);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}


@media (max-width: 1040px) {
  .cry-rd-root .plm-arch-grid{
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .cry-rd-root .plm-arch-col:nth-child(2){
    border-right: 0;
  }
  .cry-rd-root .plm-arch-col:nth-child(1), .cry-rd-root .plm-arch-col:nth-child(2){
    border-bottom: 1px solid var(--border);
  }
}

@media (max-width: 760px) {
  .cry-rd-root .plm-bar, .cry-rd-root .plm-sap-section-head, .cry-rd-root .plm-dryrun-banner, .cry-rd-root .plm-ecn-card{
    padding-left: 14px;
    padding-right: 14px;
  }
  .cry-rd-root .plm-arch-grid, .cry-rd-root .plm-cad-strip{
    grid-template-columns: 1fr;
  }
  .cry-rd-root .plm-arch-col, .cry-rd-root .plm-cad-card{
    border-right: 0;
    border-bottom: 1px solid var(--border);
  }
  .cry-rd-root .plm-arch-col:last-child, .cry-rd-root .plm-cad-card:last-child{
    border-bottom: 0;
  }
  .cry-rd-root .plm-steps{
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (prefers-reduced-motion: reduce) {
  .cry-rd-root .plm-toggle svg, .cry-rd-root .plm-ecn-card, .cry-rd-root .plm-input, .cry-rd-root .plm-textarea{
    transition-duration: 0.01ms !important;
  }
}


.cry-rd-root{
  margin: 0;
  padding: 0;
  background: var(--background);
  color: var(--foreground);
  font-family: 'PingFang SC', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Microsoft YaHei', sans-serif;
  font-size: 13.5px;
  line-height: 1.5;
  font-optical-sizing: auto;
  -webkit-font-smoothing: antialiased;
  min-height: 100%;
  width: 100%;
  box-sizing: border-box;
}
.cry-rd-root.cry-rd-embedded .cs-app{
  min-height: 680px;
  border-radius: 8px;
  overflow: hidden;
  border: 1px solid var(--border);
}
.cry-rd-root.cry-rd-block .cry-rd-block-shell{
  grid-template-columns: minmax(0, 1fr);
  min-height: 460px;
}
.cry-rd-root .ops-sidebar{
  display: flex;
  flex-direction: column;
}
.cry-rd-root .ops-nav{
  flex: 1 1 auto;
}
.cry-rd-root .ops-sidebar-foot{
  margin-top: auto;
  padding: 10px 8px 12px;
  border-top: 1px solid var(--border);
}
.cry-rd-root .ops-nb-admin-link{
  text-decoration: none;
  color: var(--muted-foreground);
  font-size: 12.5px;
}
.cry-rd-root .ops-nb-admin-link:hover{
  color: var(--primary);
  background: var(--accent);
}
.cry-rd-root .cs-app[data-collapsed='true'] .ops-nb-admin-link span{
  display: none;
}
`;
