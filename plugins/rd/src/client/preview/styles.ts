export const styles = `
.rd-preview{position:fixed;inset:4vh 4vw;display:flex;flex-direction:column;gap:12px;padding:16px;box-sizing:border-box;
  border-radius:12px;color:var(--foreground);background:var(--card);box-shadow:0 12px 48px rgb(0 0 0 / 20%);font-size:14px}
.rd-preview,.rd-preview button,.rd-preview input,.rd-pv-stage,.rd-pv-tree,.rd-pv-result article{border:1px solid var(--border)}
.rd-preview button,.rd-preview input{color:inherit;background:var(--card);border-radius:6px;font:inherit;padding:6px 10px;overflow-wrap:anywhere}
.rd-preview button{cursor:pointer}
.rd-preview button:hover,.rd-preview button[aria-pressed=true]{background:var(--muted)}
.rd-preview header,.rd-pv-tools,.rd-pv-layers{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.rd-preview header{flex-wrap:nowrap}
.rd-preview header strong{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rd-pv-layers{max-height:84px;overflow:auto}
.rd-pv-layers label{display:flex;gap:4px;align-items:center;overflow-wrap:anywhere}
.rd-pv-main{flex:1;display:flex;gap:12px;min-height:0}
.rd-pv-tree{width:min(26vw,300px);border-radius:8px;overflow:auto;padding:8px;overflow-wrap:anywhere}
.rd-pv-tree details{padding-left:10px}
.rd-pv-tree summary{cursor:pointer;padding:6px 0}
.rd-pv-tree button,.rd-pv-tree span{display:block;width:100%;text-align:left;margin-bottom:4px}
.rd-pv-tree span,.rd-preview small{color:var(--muted-foreground)}
.rd-pv-content{flex:1;min-width:0;display:flex;flex-direction:column;gap:10px;overflow:auto}
.rd-pv-stage{position:relative;flex:1;min-height:150px;overflow:hidden;cursor:grab;touch-action:none;border-radius:8px;overscroll-behavior:contain;background:var(--muted)}
.rd-pv-stage:active{cursor:grabbing}
.rd-pv-stage>div{position:absolute;inset:0;pointer-events:none}
.rd-pv-stage img,.rd-preview .plm-vault-preview-img,.rd-preview .plm-vault-preview-pdf{display:block;width:100%;height:100%;object-fit:contain;border:0}
.rd-preview .plm-vault-preview-frame{flex:1;min-height:0;height:100%;max-height:none}
.rd-pv-result{overflow:auto;overflow-wrap:anywhere}
.rd-pv-result article{padding:12px;border-radius:8px;margin-bottom:8px;line-height:1.8}
@media(max-width:680px){.rd-preview{inset:1vh 1vw;padding:10px}.rd-pv-main{flex-direction:column}.rd-pv-tree{width:auto;max-height:22vh}}
`;
