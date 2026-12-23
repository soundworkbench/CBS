export type QmsBlueprintHtmlProvider = () => Promise<string> | string;

let customBlueprintProvider: QmsBlueprintHtmlProvider | null = null;

/**
 * Private assembler / organization override injection point mirroring `plugins/plm`.
 * Public repository ships only the neutral open-source QMS blueprint HTML.
 */
export function setQmsBlueprintProvider(provider: QmsBlueprintHtmlProvider | null): void {
  customBlueprintProvider = provider;
}

export function buildDefaultQmsBlueprintHtml(): string {
  return [
    '<!doctype html>',
    '<html lang="zh-CN">',
    '<head>',
    '  <meta charset="utf-8" />',
    '  <meta name="viewport" content="width=device-width, initial-scale=1" />',
    '  <title>质量工作台系统蓝图</title>',
    '  <style>',
    '    :root { color-scheme: light dark; }',
    '    body { font-family: system-ui, -apple-system, sans-serif; margin: 0; padding: 24px; line-height: 1.6; background: Canvas; color: CanvasText; }',
    '    main { max-width: 960px; margin: 0 auto; display: grid; gap: 20px; }',
    '    header { border-bottom: 1px solid color-mix(in srgb, CanvasText 15%, transparent); padding-bottom: 12px; }',
    '    h1 { margin: 0 0 6px; font-size: 22px; }',
    '    h2 { margin: 0 0 8px; font-size: 16px; }',
    '    p { margin: 0; opacity: 0.85; }',
    '    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 14px; }',
    '    section.card { border: 1px solid color-mix(in srgb, CanvasText 14%, transparent); border-radius: 10px; padding: 16px; }',
    '    ul { margin: 8px 0 0; padding-left: 18px; }',
    '  </style>',
    '</head>',
    '<body>',
    '  <main>',
    '    <header>',
    '      <h1>质量工作台系统蓝图（开源中性版）</h1>',
    '      <p>覆盖质量总览、不合格品、纠正预防、供应改善与培训签收的端到端质量闭环架构。</p>',
    '    </header>',
    '    <div class="grid">',
    '      <section class="card">',
    '        <h2>质量总览</h2>',
    '        <p>聚合质量健康指标、待办提醒与跨模块闭环进度。</p>',
    '      </section>',
    '      <section class="card">',
    '        <h2>问题闭环</h2>',
    '        <ul>',
    '          <li>不合格品（NCR）：异常登记、围堵评审与处置闭环</li>',
    '          <li>纠正预防（CAPA）：根因分析、措施验证与防再发</li>',
    '        </ul>',
    '      </section>',
    '      <section class="card">',
    '        <h2>供应质量</h2>',
    '        <p>供应改善（SCAR）：供应商来料与制程异常整改追踪。</p>',
    '      </section>',
    '      <section class="card">',
    '        <h2>体系合规</h2>',
    '        <p>培训签收：受控体系文件宣贯、考核与签收留痕。</p>',
    '      </section>',
    '    </div>',
    '    <section class="card">',
    '      <h2>安全与治理基线</h2>',
    '      <ul>',
    '        <li>服务端实时查库鉴权（Fail-Closed），匿名请求严格拒绝</li>',
    '        <li>审计台账仅追加写入，禁止修改与删除</li>',
    '        <li>前后端严格公私隔离，不含组织专有信息与个人敏感信息</li>',
    '      </ul>',
    '    </section>',
    '  </main>',
    '</body>',
    '</html>',
  ].join('\n');
}

export async function resolveQmsBlueprintHtml(): Promise<string> {
  if (customBlueprintProvider) {
    const provided = await customBlueprintProvider();
    if (typeof provided === 'string' && provided.trim().length > 0) {
      return provided;
    }
  }
  return buildDefaultQmsBlueprintHtml();
}
