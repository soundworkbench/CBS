export const styles = `
.rd-preview{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box;
  background:color-mix(in srgb,var(--muted) 88%,var(--foreground) 8%);backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px);font-size:13px;color:var(--foreground)}
.rd-pv-shell{width:100%;height:100%;max-width:1480px;display:flex;flex-direction:column;border-radius:12px;border:1px solid var(--border);
  background:var(--card);box-shadow:0 16px 48px rgb(0 0 0 / 14%);overflow:hidden}
.rd-pv-header{height:48px;flex:0 0 48px;padding:0 12px;border-bottom:1px solid var(--border);background:var(--card);
  display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);align-items:center;gap:10px}
.rd-pv-h-left{display:flex;align-items:center;gap:8px;min-width:0}
.rd-pv-h-center{display:flex;align-items:center;justify-content:center;gap:6px;min-width:0}
.rd-pv-h-right{display:flex;align-items:center;justify-content:flex-end;gap:8px;min-width:0}
.rd-pv-ghost{height:28px;padding:0 8px;border:0;border-radius:6px;background:transparent;color:var(--muted-foreground);font:inherit;font-size:12.5px;
  font-weight:500;display:inline-flex;align-items:center;gap:4px;cursor:pointer;white-space:nowrap;flex-shrink:0}
.rd-pv-ghost:hover{background:var(--muted);color:var(--foreground)}
.rd-pv-fname{font-size:13.5px;font-weight:600;color:var(--foreground);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.rd-pv-ver{font-size:11px;font-weight:500;padding:1px 7px;border-radius:999px;background:var(--muted);color:var(--muted-foreground);white-space:nowrap;flex-shrink:0}
.rd-pv-vsep{width:1px;height:16px;background:var(--border);flex-shrink:0}
.rd-pv-close{width:28px;height:28px;padding:0;border:0;border-radius:6px;background:transparent;color:var(--muted-foreground);
  display:inline-flex;align-items:center;justify-content:center;cursor:pointer;font-size:17px;line-height:1;flex-shrink:0}
.rd-pv-close:hover{background:var(--muted);color:var(--foreground)}
.rd-pv-tools{display:flex;align-items:center;gap:6px;flex-wrap:nowrap}
.rd-pv-tool-btn,.rd-pv-icon-btn{height:28px;padding:0 9px;border:1px solid var(--border);border-radius:6px;background:var(--card);color:var(--foreground);
  font:inherit;font-size:12px;cursor:pointer;white-space:nowrap;display:inline-flex;align-items:center;justify-content:center}
.rd-pv-tool-btn:hover,.rd-pv-icon-btn:hover{background:var(--muted)}
.rd-pv-zoom-grp{display:inline-flex;align-items:center;gap:2px}
.rd-pv-icon-btn{width:26px;padding:0}
.rd-pv-zoom-val{min-width:40px;text-align:center;font-size:12px;font-variant-numeric:tabular-nums;color:var(--muted-foreground)}
.rd-pv-seg{display:inline-flex;align-items:center;padding:2px;border-radius:8px;background:var(--muted);gap:2px}
.rd-pv-seg button{height:26px;padding:0 10px;border:0;border-radius:6px;background:transparent;color:var(--muted-foreground);font:inherit;font-size:12px;font-weight:500;cursor:pointer;white-space:nowrap}
.rd-pv-seg button.is-active{background:var(--card);color:var(--foreground);box-shadow:0 1px 2px rgb(0 0 0 / 8%)}
.rd-pv-main{flex:1;display:flex;min-height:0;overflow:hidden}
.rd-pv-tree{width:264px;flex:0 0 264px;border-right:1px solid var(--border);background:var(--card);overflow-y:auto;padding:12px;
  display:flex;flex-direction:column;gap:14px;overflow-wrap:anywhere}
.rd-pv-sec-head{display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:11.5px;font-weight:600;color:var(--muted-foreground);margin-bottom:6px}
.rd-pv-link-btn{border:0;background:transparent;color:var(--primary);font:inherit;font-size:11.5px;font-weight:500;padding:0;cursor:pointer}
.rd-pv-link-btn:disabled{opacity:.4;cursor:default}
.rd-pv-views{display:flex;flex-direction:column;gap:2px}
.rd-pv-view-btn{width:100%;text-align:left;padding:7px 9px;border:0;border-radius:6px;background:transparent;color:var(--foreground);
  font:inherit;font-size:12.5px;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:6px}
.rd-pv-view-btn:hover{background:var(--muted)}
.rd-pv-view-btn.is-active{background:var(--accent,var(--muted));color:var(--primary);font-weight:600}
.rd-pv-view-muted{padding:6px 9px;font-size:12px;color:var(--muted-foreground);display:flex;align-items:center;justify-content:space-between;gap:6px}
.rd-pv-layers{display:flex;flex-direction:column}
.rd-pv-layer-list{display:flex;flex-direction:column;gap:4px}
.rd-pv-layer-row{position:relative;display:flex;align-items:center;gap:8px;padding:5px 6px;border-radius:6px;cursor:pointer;user-select:none}
.rd-pv-layer-row:hover{background:var(--muted)}
.rd-pv-layer-row.is-off .rd-pv-layer-name{color:var(--muted-foreground)}
.rd-pv-dot{width:9px;height:9px;border-radius:999px;flex-shrink:0}
.rd-pv-dot.is-light{box-shadow:inset 0 0 0 1px var(--border)}
.rd-pv-layer-name{flex:1;min-width:0;font-size:12.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rd-pv-switch-input{position:absolute;opacity:0;width:1px;height:1px;margin:0;pointer-events:none}
.rd-pv-switch-track{position:relative;width:30px;height:16px;border-radius:999px;background:var(--border);transition:background-color .15s;flex-shrink:0}
.rd-pv-switch-track::after{content:"";position:absolute;top:2px;left:2px;width:12px;height:12px;border-radius:999px;background:var(--card);box-shadow:0 1px 2px rgb(0 0 0 / 18%);transition:transform .15s}
.rd-pv-switch-input:checked+.rd-pv-switch-track{background:var(--primary)}
.rd-pv-switch-input:checked+.rd-pv-switch-track::after{transform:translateX(14px)}
.rd-pv-switch-input:focus-visible+.rd-pv-switch-track{outline:2px solid var(--primary);outline-offset:2px}
.rd-pv-raw-layers{border-top:1px solid var(--border);padding-top:10px}
.rd-pv-raw-layers summary{cursor:pointer;font-size:12px;font-weight:600;color:var(--muted-foreground);padding:4px 2px;user-select:none}
.rd-pv-raw-list{display:flex;flex-direction:column;gap:4px;margin-top:6px;max-height:220px;overflow-y:auto}
.rd-pv-raw-item{font-size:11.5px;color:var(--muted-foreground);padding:3px 6px;border-radius:4px;display:flex;justify-content:space-between;gap:6px;background:var(--muted)}
.rd-pv-tree details:not(.rd-pv-raw-layers){padding-left:8px}
.rd-pv-tree details:not(.rd-pv-raw-layers)>summary{cursor:pointer;padding:4px 0;font-size:12px;color:var(--muted-foreground)}
.rd-pv-tree .rd-pv-tree-btn{display:block;width:100%;text-align:left;padding:6px 8px;border:0;border-radius:6px;background:transparent;color:var(--foreground);font:inherit;font-size:12.5px;cursor:pointer;margin-bottom:2px}
.rd-pv-tree .rd-pv-tree-btn:hover{background:var(--muted)}
.rd-pv-tree .rd-pv-tree-lbl{display:block;padding:4px 8px;font-size:12px;color:var(--muted-foreground)}
.rd-pv-content{flex:1;min-width:0;display:flex;flex-direction:column;gap:10px;padding:12px;overflow:auto;background:var(--background,var(--card))}
.rd-pv-content.is-flush{padding:0;gap:0}
.rd-pv-stage{position:relative;flex:1;min-height:180px;overflow:hidden;cursor:grab;touch-action:none;border-radius:8px;border:1px solid var(--border);overscroll-behavior:contain;background:var(--muted)}
.rd-pv-stage:active{cursor:grabbing}
.rd-pv-stage>div{position:absolute;inset:0;pointer-events:none}
.rd-pv-stage img,.rd-preview .plm-vault-preview-img,.rd-preview .plm-vault-preview-pdf{display:block;width:100%;height:100%;object-fit:contain;border:0}
.rd-preview .plm-vault-preview-frame{flex:1;min-height:0;height:100%;max-height:none}
.rd-pv-dsn-wrap{display:flex;flex-direction:column;gap:12px;max-width:960px;width:100%;margin:0 auto;padding:8px 4px}
.rd-pv-card{border:1px solid var(--border);border-radius:10px;background:var(--card);padding:16px 18px;display:flex;flex-direction:column;gap:8px}
.rd-pv-card-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.rd-pv-card p,.rd-pv-card small{margin:0;color:var(--muted-foreground);line-height:1.6}
.rd-pv-card-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:4px}
.rd-pv-btn-pri{height:30px;padding:0 12px;border:0;border-radius:6px;background:var(--primary);color:var(--primary-foreground,#fff);font:inherit;font-size:12.5px;font-weight:500;cursor:pointer}
.rd-pv-rendered-slot{border:1px dashed var(--border);border-radius:10px;background:var(--card);padding:12px;display:flex;flex-direction:column;gap:8px}
.rd-pv-rendered-slot img{max-height:360px;width:100%;object-fit:contain;border-radius:6px;background:var(--muted)}
.rd-pv-search{width:100%;box-sizing:border-box;height:34px;padding:0 10px;border:1px solid var(--border);border-radius:7px;background:var(--card);color:var(--foreground);font:inherit}
.rd-pv-result{display:flex;flex-direction:column;gap:8px;overflow:auto;overflow-wrap:anywhere}
.rd-pv-result article{padding:12px 14px;border:1px solid var(--border);border-radius:8px;background:var(--card);line-height:1.7}
.rd-pv-center-box{flex:1;display:flex;align-items:center;justify-content:center;padding:24px}
.rd-pv-encrypt-card{max-width:480px;width:100%;border:1px solid var(--border);border-radius:12px;background:var(--card);padding:24px;display:flex;flex-direction:column;gap:10px}
.rd-pv-encrypt-card strong{font-size:15px}
.rd-pv-encrypt-card p{margin:0;color:var(--muted-foreground);line-height:1.65;font-size:13px}
@media(max-width:720px){.rd-preview{padding:6px}.rd-pv-header{grid-template-columns:minmax(0,1fr) auto}.rd-pv-h-center{display:none}.rd-pv-main{flex-direction:column}.rd-pv-tree{width:auto;flex:0 0 auto;max-height:28vh;border-right:0;border-bottom:1px solid var(--border)}}
`;
