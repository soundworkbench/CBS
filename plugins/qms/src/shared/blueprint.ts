import type {
  BlueprintAcceptanceContract,
  BlueprintBenchmarkEvidence,
  BlueprintFeatureNode,
  BlueprintVerificationEvidence,
} from '@soundworkbench/workbench-kit/blueprint';
import type { RegisteredBlueprint } from '../../../workbench-shell/src/shared/server-registry';

const BENCHMARK_QMS_SUITE: readonly BlueprintBenchmarkEvidence[] = [
  {
    id: 'bench-gen1-mastercontrol',
    era: 'gen1',
    product: 'MasterControl / Arena QMS',
    summary: '传统制造质量套件以静态表单与重型审批流为主，跨研发变更与检验凭证协同成本高。',
  },
  {
    id: 'bench-gen2-greenlight',
    era: 'gen2',
    product: 'Greenlight Guru / Qualio',
    summary: '第二代云端质量体系强调可追溯链路与受控文档闭环，但仍偏重合规记录而弱化实时检验与防篡改验签。',
  },
  {
    id: 'bench-gen3-linear',
    era: 'gen3',
    product: 'Linear',
    summary: '高密度工作台列表 + 侧滑抽屉 + 快捷键闭环，降低质量工程师高频流转与筛选摩擦。',
  },
  {
    id: 'bench-gen3-qualio-cloud',
    era: 'gen3',
    product: 'Qualio / Greenlight Guru Cloud',
    summary: '云原生多角色实时协同、结构化审核迎审包与跨系统只读契约集成。',
  },
];

function benchmarksFor(prefix: string): BlueprintBenchmarkEvidence[] {
  return BENCHMARK_QMS_SUITE.map((item) => ({
    ...item,
    id: `${prefix}-${item.id}`,
  }));
}

function verifiedEvidences(prefix: string, testRef: string, captureRef: string): BlueprintVerificationEvidence[] {
  return [
    {
      id: `${prefix}-ev-pglite`,
      title: '2026-12-20 单测与 PGlite 事务校验通过',
      kind: 'unit',
      summary: '服务端实时查库鉴权、不可变审计触发器与核心业务状态机全量通过。',
      verifiedAt: '2026-12-20',
      artifactRef: testRef,
    },
    {
      id: `${prefix}-ev-desktop-2x`,
      title: '2026-12-20 真桌面 2× 实拍目视验收通过',
      kind: 'screenshot',
      summary: '覆盖多角色存量账号、明暗双主题、列表与详情抽屉实拍核验，无串号与破版。',
      verifiedAt: '2026-12-20',
      artifactRef: captureRef,
    },
  ];
}

function verifiedLeaf(
  prefix: string,
  spec: {
    title: string;
    summary: string;
    viewForm: string;
    tabs: string[];
    contract: BlueprintAcceptanceContract;
    testRef: string;
    captureRef: string;
  },
): BlueprintFeatureNode {
  return {
    id: `qms-leaf-${prefix}`,
    title: spec.title,
    summary: spec.summary,
    viewForm: spec.viewForm,
    tabs: spec.tabs,
    status: 'verified',
    contract: spec.contract,
    evidences: verifiedEvidences(prefix, spec.testRef, spec.captureRef),
    benchmarks: benchmarksFor(prefix),
  };
}

function plannedLeaf(
  prefix: string,
  spec: {
    title: string;
    summary: string;
    viewForm: string;
    tabs: string[];
    contract: BlueprintAcceptanceContract;
  },
): BlueprintFeatureNode {
  return {
    id: `qms-leaf-${prefix}`,
    title: spec.title,
    summary: spec.summary,
    viewForm: spec.viewForm,
    tabs: spec.tabs,
    status: 'planned',
    contract: spec.contract,
    benchmarks: benchmarksFor(prefix),
  };
}

const QMS_FEATURE_NODES: BlueprintFeatureNode[] = [
  {
    id: 'qms-domain-overview',
    title: '质量总览',
    summary: '面向管理层与质量团队的全局健康脉冲、良率柏拉图、可离线复核裁决凭证、客诉客退闭环与质量成本规划。',
    children: [
      {
        id: 'qms-mod-dashboard',
        title: '质量总览',
        summary: '聚合核心质量指标、IQC/IPQC/OQC 良率趋势、Top 缺陷柏拉图与裁决凭证验签中心。',
        viewForm: 'KPI 统计卡 + 柏拉图双栏 + 凭证抽屉',
        tabs: ['总览脉冲', '良率分析', '裁决凭证'],
        children: [
          {
            id: 'qms-scene-dashboard-pulse',
            title: '总览指标与待办脉冲',
            summary: '实时汇总 NCR/CAPA/SCAR/培训待办脉冲与异常告警，点击直达对应处理页并守住角色权限。',
            viewForm: '统计卡网格 + 告警脉冲列表',
            tabs: ['总览脉冲', '待办告警'],
            children: [
              verifiedLeaf('dashboard-kpi-cards', {
                title: '待办KPI脉冲卡',
                summary: '实时查询 PostgreSQL 聚合未闭环 NCR、CAPA、SCAR 及超期培训待办指标，零模拟假数据。',
                viewForm: '四栏 KPI 统计卡网格',
                tabs: ['总览脉冲', '待办汇总'],
                contract: {
                  observableBehaviors: [
                    '展示真实数据库聚合的未闭环 NCR、CAPA、SCAR 及超期预警数量，空库时如实展示 0。',
                    '明暗双主题下数字层级、趋势语义色与卡片边框对比度清晰。',
                  ],
                  userEntrypoints: ['/qms', '/qms/dashboard', '外壳左侧导航「质量总览 -> 质量总览」'],
                  preconditionsAndSteps: [
                    '使用具备质量工作台访问角色的账号登录，进入 /qms/dashboard。',
                    '核对顶部 KPI 脉冲卡数值与数据库真实未闭环记录一致，切换明暗主题无破版。',
                  ],
                  knownPitfallsAndRedlines: [
                    '严禁在空库或接口异常时回退为前端写死的演示数字。',
                  ],
                },
                testRef: 'plugins/qms/tests/client-pages.test.tsx',
                captureRef: 'verification/qms/2026-12-20/dashboard-2x.png',
              }),
              verifiedLeaf('dashboard-alert-jump', {
                title: '告警直达跳转',
                summary: '将超期异常、待审 MRB 与高风险预警聚合为可点击脉冲条目，单页内直达目标台账。',
                viewForm: '告警脉冲列表 + 路由直达条',
                tabs: ['待办告警', '快捷直达'],
                contract: {
                  observableBehaviors: [
                    '点击任意告警或待办脉冲条目可在单页内直接跳转对应业务台账（NCR/CAPA/SCAR/培训）。',
                    '告警列表按严重度与超期状态清晰分组，支持手动刷新同步最新状态。',
                  ],
                  userEntrypoints: ['/qms/dashboard「总览脉冲」告警列表'],
                  preconditionsAndSteps: [
                    '在 /qms/dashboard 查看告警脉冲列表，点击任一待办或超期告警条目。',
                    '确认页面无刷新闪烁直接跳转至对应模块台账，返回总览状态保持正常。',
                  ],
                  knownPitfallsAndRedlines: [
                    '严禁硬编码外部域名或失效路由；跳转目标必须受工作台路由守卫保护。',
                  ],
                },
                testRef: 'plugins/qms/tests/client-pages.test.tsx',
                captureRef: 'verification/qms/2026-12-20/dashboard-2x.png',
              }),
              verifiedLeaf('dashboard-role-gate', {
                title: '角色访问守卫',
                summary: '进入质量总览与后端汇总接口前实时查库校验角色授权，无权限账号 Fail-Closed 拦截。',
                viewForm: '实时鉴权守卫 + 403 拒绝页',
                tabs: ['总览脉冲', '权限守卫'],
                contract: {
                  observableBehaviors: [
                    '无质量工作台访问权限的普通成员或匿名用户请求总览接口一律返回 401/403，前端渲染明确拒绝页。',
                    '角色被撤销后刷新总览立即失效，不复用前端本地缓存角色头。',
                  ],
                  userEntrypoints: ['/qms', '/qms/dashboard', 'qmsWorkbench:access'],
                  preconditionsAndSteps: [
                    '分别使用仅 member 角色账号与具备 qms_qe/admin 角色账号访问 /qms/dashboard。',
                    '验证无权限账号看到 403 拒绝页且不泄露任何质量指标，授权账号正常加载。',
                  ],
                  knownPitfallsAndRedlines: [
                    '严禁信任前端伪造 x-role 头；存量无默认角色管理员须经恢复中间件安全匹配真实授权。',
                  ],
                },
                testRef: 'plugins/qms/tests/client-pages.test.tsx',
                captureRef: 'verification/qms/2026-12-20/dashboard-2x.png',
              }),
            ],
          },
          {
            id: 'qms-scene-dashboard-pareto',
            title: '良率趋势与缺陷柏拉图',
            summary: '按来料/过程/出货阶段及产线实时计算批次合格率、抽检良率、Top 缺陷柏拉图与样本可信度提示。',
            viewForm: '分阶段良率条 + 缺陷柏拉图卡片',
            tabs: ['良率分析', '产线对比'],
            children: [
              verifiedLeaf('pareto-stage-yield', {
                title: '分阶段抽检良率',
                summary: '按 IQC、IPQC、OQC 三个检验阶段实时聚合批次合格率与抽检件数良率。',
                viewForm: '分阶段良率条形卡',
                tabs: ['良率分析', '分阶段'],
                contract: {
                  observableBehaviors: [
                    '按来料（IQC）、过程（IPQC）、出货（OQC）分别计算并展示批次合格率与抽检良率。',
                    '分析面板通过异步分片懒加载，不阻塞首包渲染。',
                  ],
                  userEntrypoints: ['/qms/dashboard「良率分析」页签'],
                  preconditionsAndSteps: [
                    '登记含合格与不良记录的 IQC/IPQC/OQC 检验单后，切换至「良率分析」页签。',
                    '核对各阶段良率百分比与数据库真实检验批次数计算一致。',
                  ],
                  knownPitfallsAndRedlines: [
                    '不得将分析面板打入首包；必须通过异步分片懒加载以守住首包 <= 360 KB 红线。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-inspection-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/analytics-2x.png',
              }),
              verifiedLeaf('pareto-line-compare', {
                title: '缺陷柏拉图与产线对比',
                summary: '按不良数量降序渲染 Top 缺陷柏拉图及累计占比，并对比各产线批次合格率。',
                viewForm: '缺陷柏拉图 + 产线对比双栏',
                tabs: ['良率分析', '产线对比'],
                contract: {
                  observableBehaviors: [
                    '按缺陷数量降序排列展示柱状分布与累计占比曲线，直观定位 80/20 关键缺陷。',
                    '支持按五条产线对比检验合格率与异常数量，明暗主题下柱色与刻度清晰可辨。',
                  ],
                  userEntrypoints: ['/qms/dashboard「良率分析」页签'],
                  preconditionsAndSteps: [
                    '在检验单中录入多类缺陷代码与不同产线后进入「良率分析」。',
                    '核对 Top 缺陷排序、累计占比及各产线合格率与后端统计一致。',
                  ],
                  knownPitfallsAndRedlines: [
                    '严禁将已作废或草稿态检验记录计入正式良率与缺陷柏拉图统计。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-inspection-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/analytics-2x.png',
              }),
              verifiedLeaf('pareto-sample-badge', {
                title: '样本不足估算徽标',
                summary: '当统计周期内检验样本批次少于 5 批时自动呈现低样本可信度徽标，避免误导管理决策。',
                viewForm: '可信度告警徽标 + 样本计数提示',
                tabs: ['良率分析', '可信度'],
                contract: {
                  observableBehaviors: [
                    '样本批次少于 5 批时显式标注「经验参考或估算」可信度徽标及当前样本量。',
                    '样本量达到或超过 5 批时自动切换为正常统计态，无冗余提示遮挡图表。',
                  ],
                  userEntrypoints: ['/qms/dashboard「良率分析」页签顶部'],
                  preconditionsAndSteps: [
                    '在仅存在 1-4 批检验记录的环境中打开「良率分析」，验证估算徽标显式出现。',
                    '补齐至 5 批及以上检验记录并刷新，验证徽标状态随之收敛。',
                  ],
                  knownPitfallsAndRedlines: [
                    '禁止对低样本量数据隐瞒样本基数或伪造平滑趋势曲线。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-inspection-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/analytics-2x.png',
              }),
            ],
          },
          {
            id: 'qms-scene-decision-proofs',
            title: '可离线复核裁决凭证',
            summary: '集中检索检验放行与关键质量裁决的不可变 SHA-256 凭证，支持离线复算验签与审计溯源。',
            viewForm: '凭证台账 + 验签详情抽屉',
            tabs: ['裁决凭证', '离线验签'],
            children: [
              verifiedLeaf('proofs-ledger', {
                title: '不可变凭证台账',
                summary: '检索并展示所有检验放行与关键裁决签发的不可变凭证列表，数据库触发器硬阻止篡改。',
                viewForm: '高密度凭证台账 + 筛选条',
                tabs: ['裁决凭证', '凭证台账'],
                contract: {
                  observableBehaviors: [
                    '按时间倒序展示凭证编号、关联业务对象、规则版本、裁决结论与 SHA-256 摘要前缀。',
                    '数据库层通过不可变触发器硬阻止对凭证表的 UPDATE 与 DELETE 操作。',
                  ],
                  userEntrypoints: ['/qms/dashboard「裁决凭证」页签'],
                  preconditionsAndSteps: [
                    '完成一次检验放行后进入 /qms/dashboard「裁决凭证」页签，检索刚签发的凭证记录。',
                    '验证单测中尝试更新或删除凭证记录均被数据库触发器拒绝。',
                  ],
                  knownPitfallsAndRedlines: [
                    '严禁允许 UPDATE/DELETE 凭证记录；凭证生成必须与业务放行处于同一数据库事务。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-inspection-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/proofs-2x.png',
              }),
              verifiedLeaf('proofs-offline-verify', {
                title: '离线摘要复算验签',
                summary: '支持服务端实时复算与浏览器端 WebCrypto 离线独立复算 SHA-256 摘要，并导出 JSON 凭证包。',
                viewForm: '双端验签结果条 + JSON 导出按钮',
                tabs: ['裁决凭证', '离线验签'],
                contract: {
                  observableBehaviors: [
                    '支持点击「复算验签」与「离线验签复算」，比对规范化输入快照计算的 SHA-256 与落库摘要是否一致。',
                    '支持导出标准 .json 凭证文件，篡改任意快照字段后复算立即判定不通过。',
                  ],
                  userEntrypoints: ['/qms/dashboard「裁决凭证」抽屉', '检验放行详情抽屉'],
                  preconditionsAndSteps: [
                    '打开任一已签发裁决凭证抽屉，分别点击「复算验签」和「离线验签复算」验证通过。',
                    '点击导出 JSON 凭证文件，核对文件内规范化快照与摘要字段完整一致。',
                  ],
                  knownPitfallsAndRedlines: [
                    '离线复算必须严格复用规范化 JSON 序列化算法，严禁跳过摘要比对直接返回通过。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-inspection-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/proofs-2x.png',
              }),
              verifiedLeaf('proofs-audit-drawer', {
                title: '凭证抽屉审计溯源',
                summary: '在凭证侧滑抽屉中完整呈现输入快照、核验规则版本、签发人与操作时间线，便于合规溯源。',
                viewForm: '侧滑详情抽屉 + 快照核验面板',
                tabs: ['裁决凭证', '审计溯源'],
                contract: {
                  observableBehaviors: [
                    '抽屉完整展示裁决输入快照、逐项判定明细、签发人标识、签发时间与关联单据入口。',
                    '摘要字符串与 JSON 快照支持等宽字体清晰折行展示，不撑破抽屉横向布局。',
                  ],
                  userEntrypoints: ['/qms/dashboard「裁决凭证」行点击', '检验单关联凭证入口'],
                  preconditionsAndSteps: [
                    '在凭证台账点击任一记录打开详情抽屉，核对输入快照与关联检验单实测值一致。',
                    '在明暗双主题与窄视口下检查抽屉滚动与等宽摘要展示无截断溢出。',
                  ],
                  knownPitfallsAndRedlines: [
                    '凭证快照不得包含敏感个人隐私字段或密钥；抽屉只读展示，禁止提供任何编辑入口。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-inspection-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/proofs-2x.png',
              }),
            ],
          },
        ],
      },
      {
        id: 'qms-mod-rma',
        title: '客诉客退',
        summary: '覆盖客户投诉登记、退货拆检看板、故障归因、现场证据留存与一键转不合格品/CAPA。',
        viewForm: '台账 / 看板双视图 + 拆检抽屉',
        tabs: ['客诉台账', '拆检看板', '关联闭环'],
        children: [
          {
            id: 'qms-scene-rma-loop',
            title: '客诉客退台账与拆检闭环',
            summary: '按受理、拆检、归因、复核关闭推进 RMA，支持多模态证据留存及脱敏对外报告与 PLM 联动。',
            viewForm: '状态看板 + 拆检详情抽屉',
            tabs: ['客诉台账', '拆检看板', '关联闭环'],
            children: [
              verifiedLeaf('rma-intake-teardown', {
                title: 'RMA登记与拆检台账',
                summary: '支持客诉客退建单、台账/看板双视图切换及拆检结论、故障归因与状态机推进。',
                viewForm: '台账 / 看板双视图 + 拆检抽屉',
                tabs: ['客诉台账', '拆检看板'],
                contract: {
                  observableBehaviors: [
                    '支持新建客诉客退单、切换看板与台账视图，并按受理->拆检->归因->关闭有序推进。',
                    '每次状态变更与拆检记录均受实时角色鉴权、乐观锁校验并同事务落库审计日志。',
                  ],
                  userEntrypoints: ['/qms/rma', '外壳左侧导航「质量总览 -> 客诉客退」'],
                  preconditionsAndSteps: [
                    '使用质量工程师或管理员账号进入 /qms/rma，新建客诉单并推进至拆检阶段。',
                    '在抽屉中保存拆检结论并刷新页面，验证台账与看板状态一致且审计日志完整。',
                  ],
                  knownPitfallsAndRedlines: [
                    '严禁在公开视图或检索接口中暴露客户个人敏感联系方式；禁止跳过实时角色检查写入。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-rma-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/rma-2x.png',
              }),
              verifiedLeaf('rma-media-evidence', {
                title: '多模态证据预览上传',
                summary: '通过外壳统一附件服务留存退货外观照片、拆检图档与故障证明，支持缩略图安全预览。',
                viewForm: '附件上传区 + 证据预览画廊',
                tabs: ['拆检看板', '现场证据'],
                contract: {
                  observableBehaviors: [
                    '支持在 RMA 抽屉上传并预览拆检图片与检验附件，受加密保护文件提供受控降级提示。',
                    '附件读写严格校验当前会话角色与域归属策略，拒绝跨单越权访问。',
                  ],
                  userEntrypoints: ['/qms/rma 详情抽屉「现场证据」区块'],
                  preconditionsAndSteps: [
                    '打开任一 RMA 抽屉上传测试图片附件，验证缩略图与原图预览正常渲染。',
                    '使用无权限角色尝试访问该附件接口，确认服务端返回 403 拦截。',
                  ],
                  knownPitfallsAndRedlines: [
                    '严禁将原件下载开放至 MCP；严禁绕过外壳附件策略直接拼接公开静态路径。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-rma-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/rma-2x.png',
              }),
              verifiedLeaf('rma-report-plm', {
                title: '脱敏对外报告与PLM联动',
                summary: '基于拆检结论生成脱敏对外回复摘要，并支持一键转下游 NCR/CAPA 与联动 PLM 物料缺陷。',
                viewForm: '脱敏报告预览 + 跨台联动操作条',
                tabs: ['关联闭环', '对外报告'],
                contract: {
                  observableBehaviors: [
                    '支持从客诉抽屉一键生成关联 NCR/CAPA，并通过 PLM 只读契约核对物料与缺陷关联。',
                    '对外报告签发自动剥离内部成本与个人隐私信息，且仅限授权质量角色操作。',
                  ],
                  userEntrypoints: ['/qms/rma 详情抽屉「关联闭环」与「对外报告」'],
                  preconditionsAndSteps: [
                    '在已拆检的 RMA 抽屉点击一键转 NCR，验证下游 NCR 编号回显且关联可跳转。',
                    '预览并核对对外报告脱敏字段完整，确认 MCP 无法调用对外报告签发动作。',
                  ],
                  knownPitfallsAndRedlines: [
                    '对外报告签发属于永久 MCP 禁区；报告内容严禁泄露内部员工手机号、邮箱或未脱敏客户信息。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-rma-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/rma-2x.png',
              }),
            ],
          },
        ],
      },
      {
        id: 'qms-mod-coq',
        title: '质量成本实绩',
        summary: '波次 3 规划：汇总预防、鉴定与内外部失败质量成本，辅助管理层核算改善投入产出比。',
        viewForm: '月度成本台账 + 分布结构图',
        tabs: ['成本台账', '损失分布'],
        children: [
          {
            id: 'qms-scene-coq',
            title: '不良成本核算与趋势分析',
            summary: '按预防、鉴定、内部失败与外部失败四类归集质量成本，按产线与周期分析 COQ 结构趋势。',
            viewForm: '成本汇总表 + 趋势分布卡',
            tabs: ['成本台账', '损失分布'],
            children: [
              plannedLeaf('coq-prevention-appraisal', {
                title: '预防与鉴定成本归集',
                summary: '波次 3 规划：按月度归集体系审核、培训宣贯、来料/过程检验及计量校准等预防与鉴定投入。',
                viewForm: '月度归集台账 + 科目明细抽屉',
                tabs: ['成本台账', '预防鉴定'],
                contract: {
                  observableBehaviors: [
                    '支持按会计期间、产线与成本科目录入或导入预防成本与鉴定成本实绩。',
                    '自动汇总预防/鉴定成本小计并关联对应质量活动来源（检验、培训、审核），保留审计留痕。',
                  ],
                  userEntrypoints: ['/qms/coq（规划）', '外壳左侧导航「质量总览 -> 质量成本实绩」'],
                  preconditionsAndSteps: [
                    '以质量经理或管理员角色进入质量成本台账，选择目标月份录入预防与鉴定成本条目。',
                    '核对科目小计与月度总成本实时重算准确，只读角色仅可查看不可修改。',
                  ],
                  knownPitfallsAndRedlines: [
                    '不替代 ERP 财务总账核算，仅作质量管理维度实绩统计；严禁在无审计留痕下覆盖已锁期月报。',
                  ],
                },
              }),
              plannedLeaf('coq-failure-cost', {
                title: '内部与外部失败成本核算',
                summary: '波次 3 规划：联动 NCR 报废返工与 RMA 客退索赔单据，自动归集内部与外部失败损失。',
                viewForm: '失败损失台账 + 关联单据抽屉',
                tabs: ['成本台账', '失败损失'],
                contract: {
                  observableBehaviors: [
                    '支持从已结案 NCR（报废/返工/分选）与 RMA（退货/换货/索赔）关联归集内外部失败成本。',
                    '按不良原因与责任方（内部制程/供应商/设计）拆分损失金额，防重复计提。',
                  ],
                  userEntrypoints: ['/qms/coq「失败损失」页签（规划）', 'NCR / RMA 成本归集入口'],
                  preconditionsAndSteps: [
                    '选择已处置 NCR 与已归因 RMA 记录触发失败成本核算，核对金额与关联单据编号一致。',
                    '验证已作废 NCR/RMA 自动排除在失败成本之外，重复归集被幂等拦截。',
                  ],
                  knownPitfallsAndRedlines: [
                    '严禁重复计入同一 NCR/RMA 损失；对外披露或无权限角色禁止查看敏感单价明细。',
                  ],
                },
              }),
              plannedLeaf('coq-line-trend', {
                title: '产线COQ趋势与占比分析',
                summary: '波次 3 规划：按产线与季度展示四类质量成本占比结构、环比趋势与改善 ROI 视图。',
                viewForm: '堆叠趋势图 + 产线占比看板',
                tabs: ['损失分布', '趋势对比'],
                contract: {
                  observableBehaviors: [
                    '按产线与月度渲染预防/鉴定/内失败/外失败四类成本堆叠趋势与占比结构。',
                    '样本月份不足或未锁期数据时显式标注口径提示，支持异步懒加载不冲击首包预算。',
                  ],
                  userEntrypoints: ['/qms/coq「损失分布」页签（规划）'],
                  preconditionsAndSteps: [
                    '录入不少于 3 个月的各产线质量成本实绩后切换至「损失分布」页签。',
                    '核对四类占比之和恒为 100% 且支持按产线筛选联动刷新。',
                  ],
                  knownPitfallsAndRedlines: [
                    '严禁在空数据时展示虚构演示图表；图表组件必须异步拆包以守住首包 <= 360 KB 红线。',
                  ],
                },
              }),
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'qms-domain-issues',
    title: '问题闭环',
    summary: '打通来料/过程/出货检验、不合格品 MRB 防爆硬锁、8D/CAPA-ECN 生效门控与计量校准规划。',
    children: [
      {
        id: 'qms-mod-inspections',
        title: '检验检测',
        summary: '管理 IQC/IPQC/OQC 检验单、SIP 检验规范模板与首批试产追踪，放行同时签发不可变裁决凭证。',
        viewForm: '分阶段台账 + SIP 模板与首批抽屉',
        tabs: ['检验台账', 'SIP模板', '首批追踪'],
        children: [
          {
            id: 'qms-scene-inspections-release',
            title: 'IQC/IPQC/OQC 检验放行与凭证',
            summary: '依据检验规范登记抽检实测项并执行公差机判、防爆锁同步及放行不可变裁决凭证签发。',
            viewForm: '分阶段检验台账 + 实测抽屉',
            tabs: ['检验台账', '放行凭证'],
            children: [
              verifiedLeaf('inspections-tolerance-judge', {
                title: 'IQC-IPQC-OQC登记与公差机判',
                summary: '按来料/过程/出货阶段创建检验单，录入抽检实测值并依上下公差自动机判合格与否。',
                viewForm: '分阶段检验台账 + 实测录入抽屉',
                tabs: ['检验台账', '实测机判'],
                contract: {
                  observableBehaviors: [
                    '支持按 IQC/IPQC/OQC 筛选检验记录，录入定量实测值后自动对照规格上下限判定 Pass/Fail。',
                    '支持乐观锁并发更新，只读角色无法提交或修改检验实测结果。',
                  ],
                  userEntrypoints: ['/qms/inspections', '外壳左侧导航「问题闭环 -> 检验检测」'],
                  preconditionsAndSteps: [
                    '使用检验写权限角色进入 /qms/inspections，新建检验单并录入超差与合格实测值。',
                    '确认机判结论准确且服务端复核一致，刷新页面数据完整持久化。',
                  ],
                  knownPitfallsAndRedlines: [
                    '服务端必须独立复核实测公差与结论一致性，禁止仅信任前端计算的判定结果。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-inspection-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/inspections-2x.png',
              }),
              verifiedLeaf('inspections-ex-sync', {
                title: '料号防爆锁同步与防串单',
                summary: '通过 PLM 只读桥接实时同步料号防爆关键属性，严防防爆件被误放行或跨料号串单。',
                viewForm: '料号检索回填 + 防爆警示标',
                tabs: ['检验台账', '防爆校验'],
                contract: {
                  observableBehaviors: [
                    '输入或选择料号后自动拉取 PLM 物料规格与防爆关键件标识，防爆料号显式标红警示。',
                    '检验单与关联批次/料号强校验绑定，防止跨料号串单或手工篡改防爆标记降级。',
                  ],
                  userEntrypoints: ['/qms/inspections 新建与编辑检验单抽屉'],
                  preconditionsAndSteps: [
                    '在新建检验单中选择防爆关键件料号，核对防爆标识自动同步且不可被普通工程师清除。',
                    '尝试将不匹配料号的批次关联至当前检验单，验证服务端拒绝串单。',
                  ],
                  knownPitfallsAndRedlines: [
                    '严禁允许前端取消后端同步的防爆关键件标记；PLM 桥接异常时须保守降级并留痕。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-inspection-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/inspections-2x.png',
              }),
              verifiedLeaf('inspections-proof-ncr', {
                title: '放行不可变凭证与转NCR',
                summary: '提交放行结论时在单事务内原子签发 SHA-256 裁决凭证，不合格检验单支持一键转 NCR。',
                viewForm: '放行确认条 + 凭证/NCR 联动卡',
                tabs: ['放行凭证', '异常转单'],
                contract: {
                  observableBehaviors: [
                    '放行提交在同一数据库事务内落库检验结论、不可变 SHA-256 裁决凭证与审计日志。',
                    '判定不合格的检验单支持一键发起关联 NCR 并自动带出料号、批号与不良明细。',
                  ],
                  userEntrypoints: ['/qms/inspections 详情抽屉「提交放行」与「转 NCR」'],
                  preconditionsAndSteps: [
                    '提交一张合格检验单并打开关联裁决凭证点击复算验签确认通过。',
                    '提交一张不合格检验单并点击「转 NCR」，核对下游 NCR 自动生成且数据一致。',
                  ],
                  knownPitfallsAndRedlines: [
                    '放行与凭证落库必须原子提交，严禁出现已放行却无裁决凭证的半状态。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-inspection-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/inspections-2x.png',
              }),
            ],
          },
          {
            id: 'qms-scene-inspections-sip',
            title: 'SIP 检验规范与首批追踪',
            summary: '维护分料号/工序 SIP 检验模板、动态加严放宽建议及新料号/变更后的首批试产连续追踪验证。',
            viewForm: 'SIP 规范列表 + 首批追踪抽屉',
            tabs: ['SIP模板', '首批追踪'],
            children: [
              verifiedLeaf('sip-template-config', {
                title: 'SIP模板与检验项配置',
                summary: '维护按料号与阶段划分的 SIP 标准检验模板与检测项目，建检验单时自动带出并固化快照。',
                viewForm: 'SIP 模板台账 + 检验项配置抽屉',
                tabs: ['SIP模板', '项目配置'],
                contract: {
                  observableBehaviors: [
                    '支持创建与修订 SIP 检验模板，定义必检项、规格上下限与抽样方式。',
                    '新建检验单引用已发布 SIP 模板时自动带出检验项，并在单据内固化快照。',
                  ],
                  userEntrypoints: ['/qms/inspections「SIP 模板」页签'],
                  preconditionsAndSteps: [
                    '切换至「SIP 模板」页签新建模板并添加检验项，再回到检验台账引用该模板建单。',
                    '修订模板后回看历史检验单，确认历史检验项快照未被覆盖篡改。',
                  ],
                  knownPitfallsAndRedlines: [
                    '模板修订严禁覆盖历史检验单已固化的检测项快照，确保历史追溯不失真。',
                  ],
                },
                testRef: 'plugins/qms/tests/client-inspections.test.tsx',
                captureRef: 'verification/qms/2026-12-20/inspections-sip-2x.png',
              }),
              verifiedLeaf('sip-dynamic-sampling', {
                title: '动态加严放宽建议',
                summary: '依据近期连续批次合格/不良表现自动给出正常、加严或放宽抽检建议，辅助检验策略调整。',
                viewForm: '抽检状态徽标 + 转移建议卡',
                tabs: ['SIP模板', '抽检建议'],
                contract: {
                  observableBehaviors: [
                    '根据同料号历史检验结果自动评估并展示正常/加严/放宽抽检建议与触发依据。',
                    '连续出现不合格批时提示切换加严检验，人工确认调整留存操作审计。',
                  ],
                  userEntrypoints: ['/qms/inspections「SIP 模板」与建单抽屉抽检建议区'],
                  preconditionsAndSteps: [
                    '对同一料号连续录入不合格检验批后查看 SIP 抽检建议，验证提示加严检验。',
                    '核对建议口径与最近实际检验批次数一致，不凭空捏造状态。',
                  ],
                  knownPitfallsAndRedlines: [
                    '防爆关键件严禁被自动建议放宽至免检；转移建议不得绕过人工复核静默降低检验等级。',
                  ],
                },
                testRef: 'plugins/qms/tests/client-inspections.test.tsx',
                captureRef: 'verification/qms/2026-12-20/inspections-sip-2x.png',
              }),
              verifiedLeaf('sip-first-lot-trace', {
                title: '首批试产连续追踪验证',
                summary: '对新导入料号或工程变更后的首批试产建立连续批次追踪台账，异常批次即时预警。',
                viewForm: '首批追踪台账 + 连续验证抽屉',
                tabs: ['首批追踪', '连续验证'],
                contract: {
                  observableBehaviors: [
                    '首批追踪台账记录首件及连续试产批次的验证结论、关联检验单与完成进度。',
                    '任一试产批次不合格时自动标记警示状态并阻断首批验证直接结案。',
                  ],
                  userEntrypoints: ['/qms/inspections「首批追踪」页签'],
                  preconditionsAndSteps: [
                    '在「首批追踪」页签创建首批追踪任务，依次关联试产检验批次并更新验证结论。',
                    '模拟其中一批不合格，核对台账展示警示标记且需完成后续连续合格验证方可关闭。',
                  ],
                  knownPitfallsAndRedlines: [
                    '未达到设定连续合格批数前禁止标记首批试产验证通过。',
                  ],
                },
                testRef: 'plugins/qms/tests/client-inspections.test.tsx',
                captureRef: 'verification/qms/2026-12-20/inspections-sip-2x.png',
              }),
            ],
          },
        ],
      },
      {
        id: 'qms-mod-ncr',
        title: '不合格品',
        summary: '覆盖异常登记、围堵隔离、MRB 评审、防爆件特采双签硬锁与升级 CAPA/SCAR。',
        viewForm: '主台账 + 全屏详情 + MRB 评审抽屉',
        tabs: ['不合格单', 'MRB评审', '处置追踪'],
        children: [
          {
            id: 'qms-scene-ncr-containment',
            title: '不合格品登记与围堵处置',
            summary: '关联 PLM 物料登记隔离批号、执行围堵处置流转并提供多维筛选台账与受控作废。',
            viewForm: '高密度台账 + 侧滑详情抽屉',
            tabs: ['不合格单', '处置追踪'],
            children: [
              verifiedLeaf('ncr-quarantine-lot', {
                title: 'NCR登记与隔离批号',
                summary: '关联 PLM 只读物料主数据快速登记不合格品、不良数量与隔离批号，杜绝手输错码。',
                viewForm: 'NCR 建单抽屉 + 物料回填条',
                tabs: ['不合格单', '隔离登记'],
                contract: {
                  observableBehaviors: [
                    '支持按物料号查询 PLM 只读主数据并自动回填品名规格，登记不良数量、隔离批号与来源阶段。',
                    '建单提交在同一事务内写入 NCR 正本与审计日志，自动生成唯一规范单号。',
                  ],
                  userEntrypoints: ['/qms/ncr', '外壳左侧导航「问题闭环 -> 不合格品」'],
                  preconditionsAndSteps: [
                    '使用质量工程师账号进入 /qms/ncr，新建 NCR 并填入物料号、隔离批号与不良描述。',
                    '提交后刷新列表核对单号、品名规格与审计日志完整落库。',
                  ],
                  knownPitfallsAndRedlines: [
                    '严禁物理硬删除 NCR 记录；必填字段缺失或非法数量必须在服务端校验拦截。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-phase2a-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/ncr-2x.png',
              }),
              verifiedLeaf('ncr-disposition-flow', {
                title: '围堵处置与库存流转',
                summary: '追踪返工、报废、退货、挑选与让步等围堵处置动作及库存流转状态，支持乐观锁与受控作废。',
                viewForm: '详情抽屉 + 处置流转时间线',
                tabs: ['处置追踪', '受控作废'],
                contract: {
                  observableBehaviors: [
                    '支持推进围堵措施、处置结论与验证关闭，并发写入通过乐观锁版本号防覆盖。',
                    '受控作废仅限质量经理/管理员执行且强制填写作废理由，状态不可逆并留痕审计。',
                  ],
                  userEntrypoints: ['/qms/ncr 详情抽屉与全屏详情页'],
                  preconditionsAndSteps: [
                    '打开已建 NCR 补充围堵与处置结论，模拟旧版本号并发提交验证被乐观锁拒绝。',
                    '以质量经理/管理员账号填写理由执行受控作废，验证普通工程师调用作废返回 403。',
                  ],
                  knownPitfallsAndRedlines: [
                    '严禁允许普通成员或未填理由作废 NCR；所有状态流转必须实时校验数据库角色。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-phase2a-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/ncr-2x.png',
              }),
              verifiedLeaf('ncr-filter-ledger', {
                title: '不合格品多维筛选台账',
                summary: '提供按状态、防爆标记、产线、阶段与关键字组合筛选的高密度 NCR 台账与侧滑预览。',
                viewForm: '多维筛选栏 + 高密度台账',
                tabs: ['不合格单', '多维筛选'],
                contract: {
                  observableBehaviors: [
                    '支持按状态、是否防爆、来源阶段与关键词多维组合筛选，列表与详情抽屉数据实时同步。',
                    '防爆关键件记录在列表中以高对比语义徽标突出展示，明暗双主题清晰易读。',
                  ],
                  userEntrypoints: ['/qms/ncr 主列表页'],
                  preconditionsAndSteps: [
                    '在 /qms/ncr 组合选择状态与防爆筛选条件，验证返回记录准确匹配过滤条件。',
                    '点击行项目展开侧滑抽屉并切换至全屏详情，核对展示字段一致且无横向溢出。',
                  ],
                  knownPitfallsAndRedlines: [
                    '筛选与检索接口不得通过原生 REST 暴露，必须经 qmsWorkbench 受控动作鉴权返回。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-phase2a-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/ncr-2x.png',
              }),
            ],
          },
          {
            id: 'qms-scene-ncr-mrb-ex',
            title: 'MRB 评审与防爆特采硬锁',
            summary: '支持 MRB 多角色评审意见留痕、防爆关键件特采双签硬拦截及 MRB 结案联动升级 CAPA。',
            viewForm: 'MRB 评审抽屉 + 审批留痕卡片',
            tabs: ['MRB评审', '防爆门控'],
            children: [
              verifiedLeaf('mrb-multi-role-review', {
                title: 'MRB多角色评审意见',
                summary: '汇聚质量、研发、工艺与供应多角色 MRB 评审意见与处置建议，结构化留存评审记录。',
                viewForm: 'MRB 评审意见抽屉 + 角色时间线',
                tabs: ['MRB评审', '评审意见'],
                contract: {
                  observableBehaviors: [
                    '支持授权角色录入 MRB 评审意见、建议处置方式与附注说明，按时间线完整展示。',
                    '评审记录追加落库并同事务写入不可变审计台账，禁止事后静默篡改。',
                  ],
                  userEntrypoints: ['/qms/ncr 详情抽屉「提交 MRB 评审」'],
                  preconditionsAndSteps: [
                    '进入待评审 NCR 抽屉，以质量工程师或质量经理角色提交 MRB 评审意见。',
                    '刷新抽屉核对评审人、意见内容与时间戳准确持久化。',
                  ],
                  knownPitfallsAndRedlines: [
                    '严禁无权限角色或匿名会话提交 MRB 评审意见。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-phase2a-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/ncr-mrb-2x.png',
              }),
              verifiedLeaf('mrb-ex-hard-lock', {
                title: '防爆关键件特采硬拦截',
                summary: '对防爆关键件让步特采实施服务端双签硬锁：仅限质量管理员审批且严禁原发起人自批。',
                viewForm: '防爆双签门控卡 + 拦截提示条',
                tabs: ['防爆门控', '职责分离'],
                contract: {
                  observableBehaviors: [
                    '防爆件申请特采（让步接收）时，非 qms_admin 角色与原发起人自批均在服务端强制拦截返回 403。',
                    '独立质量管理员审批通过后同事务落库裁决记录与不可变审计日志。',
                  ],
                  userEntrypoints: ['/qms/ncr 详情抽屉「MRB 评审裁决」'],
                  preconditionsAndSteps: [
                    '创建防爆标记为真的 NCR，分别以普通质量工程师、发起人本人及独立质量管理员尝试特采审批。',
                    '验证前两者被服务端硬锁拒绝，独立管理员审批通过并落库审计。',
                  ],
                  knownPitfallsAndRedlines: [
                    '防爆特采硬锁与职责分离必须在服务端事务中强制执行，永久禁止开放至 MCP 工具。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-phase2a-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/ncr-mrb-2x.png',
              }),
              verifiedLeaf('mrb-escalate-capa', {
                title: 'MRB结案联动升级CAPA',
                summary: '对重复或重大不合格项支持从 MRB 评审抽屉一键升级生成 8D/CAPA 并保持双向溯源链接。',
                viewForm: '一键升级操作条 + 关联 CAPA 卡',
                tabs: ['MRB评审', '升级闭环'],
                contract: {
                  observableBehaviors: [
                    '在 MRB 评审或处置阶段点击「升级为 CAPA」自动带出 NCR 编号、料号与问题描述生成 CAPA 单。',
                    '生成后在 NCR 与 CAPA 详情中双向展示关联单号，支持防重复升级校验。',
                  ],
                  userEntrypoints: ['/qms/ncr 详情抽屉「升级为 CAPA」'],
                  preconditionsAndSteps: [
                    '在已评审 NCR 抽屉点击「升级为 CAPA」，验证新 CAPA 创建成功并自动填充来源 NCR。',
                    '返回 NCR 详情确认关联 CAPA 链接可点击直达。',
                  ],
                  knownPitfallsAndRedlines: [
                    '禁止在未鉴权状态下触发升级；已作废 NCR 不允许升级生成有效 CAPA。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-phase2a-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/ncr-mrb-2x.png',
              }),
            ],
          },
        ],
      },
      {
        id: 'qms-mod-capa',
        title: '纠正预防',
        summary: '标准 8D 问题解决流程，内置阶段进度条、根因措施追踪及与 PLM 工程变更 ECN 的闭环门控。',
        viewForm: '8D 阶段进度条 + 详单工作区',
        tabs: ['8D总览', '根因措施', 'ECN门控'],
        children: [
          {
            id: 'qms-scene-capa-8d',
            title: '8D 根因分析与纠正预防',
            summary: '分阶段推进 D1-D4 围堵根因、D5-D6 纠正实施与 D7-D8 防再发关闭，全程乐观锁与审计保护。',
            viewForm: '8D 进度条 + 分段表单抽屉',
            tabs: ['8D总览', '根因措施'],
            children: [
              verifiedLeaf('capa-d1-d4-root-cause', {
                title: 'D1-D4围堵与根因分析',
                summary: '组建跨职能小组（D1）、界定问题（D2）、落实临时围堵（D3）并完成根因分析（D4）。',
                viewForm: '8D 进度条 + D1-D4 分段表单',
                tabs: ['8D总览', '围堵根因'],
                contract: {
                  observableBehaviors: [
                    '顶部 8D 进度条清晰区分未开始/进行中/已完成状态，支持分步保存 D1-D4 团队、围堵与根因内容。',
                    '每次保存均执行服务端角色校验与乐观锁检查，防止多人协同覆盖。',
                  ],
                  userEntrypoints: ['/qms/capa', 'NCR 详情抽屉「升级为 CAPA」'],
                  preconditionsAndSteps: [
                    '进入 /qms/capa 新建或打开 CAPA，依次填写 D1-D4 围堵措施与根因分析并保存。',
                    '核对进度条状态实时推进且明暗主题下可读性良好。',
                  ],
                  knownPitfallsAndRedlines: [
                    '未填写根因分析前禁止直接跳过 D4 推进至结案阶段。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-phase2a-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/capa-2x.png',
              }),
              verifiedLeaf('capa-d5-d6-corrective', {
                title: 'D5-D6纠正措施与实施',
                summary: '制定永久纠正措施（D5）、指派责任人与目标日期并记录实施验证证据（D6）。',
                viewForm: '纠正措施清单 + 验证记录表单',
                tabs: ['根因措施', '纠正验证'],
                contract: {
                  observableBehaviors: [
                    '支持登记永久纠正措施清单、责任角色、计划完成日与 D6 实施有效性验证结论。',
                    '措施更新同事务写入审计日志，支持查看完整变更历史。',
                  ],
                  userEntrypoints: ['/qms/capa 详情工作区「D5-D6 纠正措施」'],
                  preconditionsAndSteps: [
                    '在完成 D4 的 CAPA 中补充 D5 纠正措施与 D6 验证结果并保存。',
                    '刷新页面核对措施条目与验证结论完整保留且阶段状态更新。',
                  ],
                  knownPitfallsAndRedlines: [
                    '未记录 D6 有效性验证结果前禁止将 CAPA 置为已关闭。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-phase2a-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/capa-2x.png',
              }),
              verifiedLeaf('capa-d7-d8-closure', {
                title: 'D7-D8防再发与团队关闭',
                summary: '沉淀预防再发措施（D7）、关联体系文件/SIP 更新并完成团队复核关闭归档（D8）。',
                viewForm: '防再发清单 + 结案复核操作条',
                tabs: ['8D总览', '防再发'],
                contract: {
                  observableBehaviors: [
                    '记录 D7 水平展开与防再发措施后，具备权限角色可执行 D8 团队关闭并锁定终态。',
                    '结案动作检查必填阶段完整性，同事务写入结案时间与不可变审计记录。',
                  ],
                  userEntrypoints: ['/qms/capa 详情工作区「D7-D8 关闭」'],
                  preconditionsAndSteps: [
                    '在无需工程变更的 CAPA 中补全 D7 防再发措施后点击「关闭 CAPA」。',
                    '核对 CAPA 进入 d8_closed 终态且进度条全部点亮。',
                  ],
                  knownPitfallsAndRedlines: [
                    '严禁跳过前置阶段或绕过 ECN 门控直接关闭 CAPA。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-phase2a-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/capa-2x.png',
              }),
            ],
          },
          {
            id: 'qms-scene-capa-ecn-gate',
            title: 'CAPA 联动 ECN 生效门控',
            summary: '支持 CAPA 一键发起 PLM ECR、在关联 ECN 未生效前硬拦截关闭，并在结案后回填 PLM 质量问题。',
            viewForm: 'ECN 门控状态卡 + 跨台联动操作条',
            tabs: ['ECN门控', '跨台追踪'],
            children: [
              verifiedLeaf('capa-trigger-ecr', {
                title: 'CAPA一键发起PLM-ECR',
                summary: '当纠正措施涉及设计或工艺更改时，通过受控 PLM 桥接契约从 CAPA 一键发起 ECR 并回显单号。',
                viewForm: '跨台发起 ECR 表单 + 关联变更卡',
                tabs: ['ECN门控', '发起变更'],
                contract: {
                  observableBehaviors: [
                    '标记需工程变更的 CAPA 支持点击「发起 PLM ECR」，经 hostPlmBridge 受控契约创建 ECR 并回写编号。',
                    '实时展示关联 ECR/ECN 当前生命周期状态，支持重复发起幂等保护。',
                  ],
                  userEntrypoints: ['/qms/capa 详情工作区「发起 PLM ECR」'],
                  preconditionsAndSteps: [
                    '在需变更的 CAPA 中点击「发起 PLM ECR」，验证返回关联 ECR 编号并持久化展示。',
                    '使用无 CAPA 写权限的只读账号尝试发起 ECR，确认返回 403 拒绝。',
                  ],
                  knownPitfallsAndRedlines: [
                    'PLM 跨台写回仅限显式受控 ECR 发起契约，严禁在 QMS 中直接写入 PLM 业务表。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-plm-bridge-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/capa-ecn-2x.png',
              }),
              verifiedLeaf('capa-ecn-block-close', {
                title: 'ECN未生效硬拦截关闭',
                summary: '关联工程变更的 CAPA 在对应 PLM ECN 尚未正式生效或桥接异常时，服务端 Fail-Closed 阻断结案。',
                viewForm: 'ECN 生效门控警示卡',
                tabs: ['ECN门控', '生效拦截'],
                contract: {
                  observableBehaviors: [
                    '关联 ECN 状态非生效时点击关闭 CAPA，服务端直接拦截返回明确门控原因。',
                    '当 PLM 桥接不可用或超时时默认 Fail-Closed 阻断关闭，不放行未确认生效的变更单。',
                  ],
                  userEntrypoints: ['/qms/capa 详情工作区「关闭 CAPA」'],
                  preconditionsAndSteps: [
                    '对关联未生效 ECN 的 CAPA 执行关闭，确认返回门控阻断错误且状态不变。',
                    '模拟关联 ECN 变为已生效状态后再次执行关闭，验证顺利结案并写入审计。',
                  ],
                  knownPitfallsAndRedlines: [
                    'PLM 桥接不可用时必须 Fail-Closed 阻断关闭，严禁降级跳过 ECN 门控放行结案。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-plm-bridge-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/capa-ecn-2x.png',
              }),
              verifiedLeaf('capa-plm-feedback', {
                title: 'CAPA结案回填PLM质量问题',
                summary: 'CAPA 结案后通过受控桥接同步质量闭环状态与措施摘要，供 PLM 研发与变更团队只读溯源。',
                viewForm: '跨台溯源回填状态条',
                tabs: ['跨台追踪', '结案回填'],
                contract: {
                  observableBehaviors: [
                    'CAPA 顺利结案后将关联编号、关闭状态与根因摘要通过受控契约同步供 PLM 质量问题视图追踪。',
                    '桥接同步记录完整留痕，网络或下游降级时不破坏本地已提交结案事务一致性。',
                  ],
                  userEntrypoints: ['/qms/capa 详情工作区「跨台追踪」区块'],
                  preconditionsAndSteps: [
                    '完成关联 PLM 变更的 CAPA 结案，核对回填状态标签与跨台关联单号展示正确。',
                    '验证单测中桥接契约调用参数仅包含授权摘要字段，无越权写入。',
                  ],
                  knownPitfallsAndRedlines: [
                    '严禁通过个人 MCP 触发 PLM 写回；回填内容不得泄露受限内部审批附件。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-plm-bridge-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/capa-ecn-2x.png',
              }),
            ],
          },
        ],
      },
      {
        id: 'qms-mod-calibration',
        title: '计量校准',
        summary: '波次 3 规划：管理检验量具与测试仪器的校准周期、送检证书及超期停用预警。',
        viewForm: '检具台账 + 校准计划日历',
        tabs: ['检具台账', '校准计划'],
        children: [
          {
            id: 'qms-scene-calibration',
            title: '检具台账与周期校准预警',
            summary: '统一管理检验量具唯一编码台账、周期校准到期预警及超期停用硬锁与校准证书归档。',
            viewForm: '器具台账表 + 到期预警条',
            tabs: ['检具台账', '校准计划'],
            children: [
              plannedLeaf('cal-gauge-registry', {
                title: '检具台账与唯一编码管理',
                summary: '波次 3 规划：为卡尺、耐压仪、声学测试仪等计量器具建立唯一编码、量程精度与责任归属台账。',
                viewForm: '检具主台账 + 器具档案抽屉',
                tabs: ['检具台账', '档案管理'],
                contract: {
                  observableBehaviors: [
                    '支持登记计量器具唯一编码、型号规格、量程精度、校准周期、存放工位与责任人。',
                    '唯一编码冲突在服务端拦截，器具状态（在用/送检/停用/报废）变更完整写入审计台账。',
                  ],
                  userEntrypoints: ['/qms/calibration（规划）', '外壳左侧导航「问题闭环 -> 计量校准」'],
                  preconditionsAndSteps: [
                    '以计量管理员或质量管理员账号新建计量器具档案并保存，验证唯一编码校验生效。',
                    '按工位、状态与编码检索检具台账，核对档案抽屉展示完整。',
                  ],
                  knownPitfallsAndRedlines: [
                    '严禁物理删除历史检具档案，报废器具须保留历史检验引用溯源链。',
                  ],
                },
              }),
              plannedLeaf('cal-schedule-alert', {
                title: '周期校准计划与到期预警',
                summary: '波次 3 规划：按检定周期自动推算下次校准日期，临近到期自动推送预警并生成送检计划。',
                viewForm: '校准计划日历 + 到期预警列表',
                tabs: ['校准计划', '到期预警'],
                contract: {
                  observableBehaviors: [
                    '依据上次校准日期与周期自动计算下次到期日，提前 30/15/7 天分级展示临期预警。',
                    '支持按月度生成送检计划清单并回流质量总览待办脉冲。',
                  ],
                  userEntrypoints: ['/qms/calibration「校准计划」页签（规划）'],
                  preconditionsAndSteps: [
                    '录入临近到期与正常有效期的器具记录，核对校准计划页签准确筛出临期预警。',
                    '更新最新校准日期后确认下次到期日自动顺延并消除旧预警。',
                  ],
                  knownPitfallsAndRedlines: [
                    '严禁由前端手工篡改自动推算的到期预警状态，须以最新有效校准证书日期为准。',
                  ],
                },
              }),
              plannedLeaf('cal-overdue-lock', {
                title: '校准超期停用锁定与证书归档',
                summary: '波次 3 规划：器具超期未校准自动进入停用锁定状态，检验单禁止引用，完成复校并归档证书后解锁。',
                viewForm: '超期锁定警示条 + 证书归档抽屉',
                tabs: ['检具台账', '证书归档'],
                contract: {
                  observableBehaviors: [
                    '超过校准有效期的器具自动标记「超期停用」，在 IQC/IPQC/OQC 检验单选用时服务端硬拦截。',
                    '上传新校准证书并经授权复核后解除锁定，证书通过统一附件服务加密留档可溯源。',
                  ],
                  userEntrypoints: ['/qms/calibration 详情抽屉「校准证书」（规划）', '检验单选用检具校验'],
                  preconditionsAndSteps: [
                    '将测试检具置为超期状态，尝试在检验单中引用该检具验证服务端拦截。',
                    '上传有效校准证书并审核通过后确认检具恢复在用态，检验单可正常选用。',
                  ],
                  knownPitfallsAndRedlines: [
                    '严禁跳过校准证书审核直接手工解锁超期检具；超期拦截必须在服务端强制执行。',
                  ],
                },
              }),
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'qms-domain-supplier',
    title: '供应质量',
    summary: '构建供应商异常整改 SCAR、季度绩效 A-D 分级、优选冻结双签审批与供应商准入稽核规划。',
    children: [
      {
        id: 'qms-mod-scar',
        title: '供应改善',
        summary: '覆盖来料异常触发 SCAR、供应商整改回复审核与连续合格批次验证关闭。',
        viewForm: 'SCAR 整改台账 + 批次验证抽屉',
        tabs: ['整改台账', '回复审核', '连续验证'],
        children: [
          {
            id: 'qms-scene-scar-reply',
            title: 'SCAR 发起与供应商回复审核',
            summary: '支持从 NCR 关联或独立发起 SCAR、跟踪超期提醒、审核供应商原因对策并执行退回重改状态流转。',
            viewForm: '整改台账 + 回复审核抽屉',
            tabs: ['整改台账', '回复审核'],
            children: [
              verifiedLeaf('scar-issue-overdue', {
                title: 'SCAR发起与超期提醒',
                summary: '从来料 NCR 一键关联或独立创建并下发 SCAR，自动计算回复截止日并高亮超期提醒。',
                viewForm: 'SCAR 台账 + 超期提醒徽标',
                tabs: ['整改台账', '超期提醒'],
                contract: {
                  observableBehaviors: [
                    '支持新建与下发 SCAR，绑定供应商、问题料号与截止日期，超期未回复条目自动高亮预警。',
                    '仅限 SQE、质量经理与管理员发起和下发，同事务写入审计日志。',
                  ],
                  userEntrypoints: ['/qms/scar', '外壳左侧导航「供应质量 -> 供应改善」'],
                  preconditionsAndSteps: [
                    '以 SQE 账号进入 /qms/scar 新建并下发 SCAR，核对编号格式、截止日与超期标记准确。',
                    '使用只读账号尝试新建或下发 SCAR，验证服务端返回 403 拒绝。',
                  ],
                  knownPitfallsAndRedlines: [
                    '未下发状态的 SCAR 禁止直接录入供应商回复；严禁暴露供应商个人敏感联系方式。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-scar-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/scar-2x.png',
              }),
              verifiedLeaf('scar-reply-audit', {
                title: '供应商原因与对策审核',
                summary: '登记供应商提交的围堵措施、根本原因与永久对策，由 SQE 在抽屉中结构化审核确认。',
                viewForm: '回复详情面板 + SQE 审核抽屉',
                tabs: ['回复审核', '对策审查'],
                contract: {
                  observableBehaviors: [
                    '支持在下发态 SCAR 中录入供应商根因与纠正预防回复，并由 SQE 执行审核通过裁决。',
                    '审核意见、审核人与时间戳完整落库并展示于抽屉时间线。',
                  ],
                  userEntrypoints: ['/qms/scar 详情抽屉「供应商回复与审核」'],
                  preconditionsAndSteps: [
                    '对已下发 SCAR 录入供应商原因与对策回复，由 SQE 执行审核通过。',
                    '刷新抽屉确认状态进入待批次验证阶段且审核留痕完整。',
                  ],
                  knownPitfallsAndRedlines: [
                    '禁止跳过 SQE 回复审核直接进入结案；所有审核动作须经实时查库鉴权。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-scar-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/scar-2x.png',
              }),
              verifiedLeaf('scar-reject-state', {
                title: '退回重改与状态机流转',
                summary: '对根因不清或对策不足的供应商回复执行退回重改，严格约束 SCAR 状态机与受控撤单。',
                viewForm: '退回重改弹窗 + 状态机时间线',
                tabs: ['回复审核', '状态流转'],
                contract: {
                  observableBehaviors: [
                    'SQE 审核驳回时必填退回意见，SCAR 回退至待重新回复态并保留历次驳回历史。',
                    '非法跨态迁移与无权限撤单在服务端状态机硬拦截并返回明确业务错误。',
                  ],
                  userEntrypoints: ['/qms/scar 详情抽屉「退回重改」与「撤单」'],
                  preconditionsAndSteps: [
                    '对已提交回复的 SCAR 点击退回重改并填写理由，验证状态回退且历史意见不丢失。',
                    '重新提交回复并审核通过，核对状态机流转完整连贯。',
                  ],
                  knownPitfallsAndRedlines: [
                    '严禁覆盖或清空历史驳回记录；撤单操作必须受角色约束并记录审计日志。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-scar-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/scar-2x.png',
              }),
            ],
          },
          {
            id: 'qms-scene-scar-lots',
            title: 'SCAR 连续合格批次验证关闭',
            summary: '关联来料验证批次执行连续合格计数校验、未达标自动清零重置及达标后 SCAR 关闭归档。',
            viewForm: '连续批次计数卡 + 验证抽屉',
            tabs: ['连续验证', '结案留痕'],
            children: [
              verifiedLeaf('scar-lot-link', {
                title: '连续合格批次关联校验',
                summary: '在 SCAR 验证阶段登记并关联来料检验批次，合格批次自动累加连续达标进度计数。',
                viewForm: '批次验证进度条 + 关联记录列表',
                tabs: ['连续验证', '批次关联'],
                contract: {
                  observableBehaviors: [
                    '每次登记合格验证批次自动累加连续合格计数，进度卡实时展示「当前连续/目标批数」。',
                    '校验批次号非空及状态合法，防止重复录入同一批次刷计数。',
                  ],
                  userEntrypoints: ['/qms/scar 详情抽屉「登记验证批次」'],
                  preconditionsAndSteps: [
                    '对回复已审核通过的 SCAR 登记合格验证批次，核对连续合格计数递增并落库。',
                    '验证批次明细列表中准确展示批号、结论、录入人与时间。',
                  ],
                  knownPitfallsAndRedlines: [
                    '回复未审核通过的 SCAR 禁止录入验证批次；禁止前端手工篡改连续合格计数值。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-scar-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/scar-lots-2x.png',
              }),
              verifiedLeaf('scar-lot-reset', {
                title: '未达标批次自动重置计数',
                summary: '验证期间任一关联来料批次判定不合格时，服务端事务立即将连续合格计数清零并阻断关闭。',
                viewForm: '重置警示徽标 + 验证流水记录',
                tabs: ['连续验证', '异常重置'],
                contract: {
                  observableBehaviors: [
                    '录入不合格验证批次时，服务端事务立即将连续合格计数归零并保留该次失败记录。',
                    '清零后尝试关闭 SCAR 被服务端门控拒绝，必须重新连续通过目标批数。',
                  ],
                  userEntrypoints: ['/qms/scar 详情抽屉「登记验证批次」'],
                  preconditionsAndSteps: [
                    '在已累计合格批次的 SCAR 中录入 1 批不合格批次，验证连续计数立即归零。',
                    '此时点击「关闭 SCAR」，确认服务端拦截返回未达标错误。',
                  ],
                  knownPitfallsAndRedlines: [
                    '计数清零逻辑必须在服务端数据库事务内执行，严禁仅在前端界面做视觉归零。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-scar-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/scar-lots-2x.png',
              }),
              verifiedLeaf('scar-lot-archive', {
                title: '达标后SCAR关闭归档',
                summary: '连续合格批次达到设定阈值后放行 SCAR 结案关闭，固化验证留痕并归档供供应绩效统计。',
                viewForm: '结案确认条 + 归档留痕卡',
                tabs: ['结案留痕', '归档溯源'],
                contract: {
                  observableBehaviors: [
                    '连续合格批次达到阈值后允许授权角色执行关闭，状态进入已关闭并写入不可变审计。',
                    '结案后的 SCAR 自动计入供应绩效闭环时效统计且不可再随意篡改历史批次记录。',
                  ],
                  userEntrypoints: ['/qms/scar 详情抽屉「关闭 SCAR」'],
                  preconditionsAndSteps: [
                    '连续录入达标数量的合格验证批次后点击「关闭 SCAR」，核对结案成功。',
                    '刷新页面确认 SCAR 状态为已关闭且审计时间线完整。',
                  ],
                  knownPitfallsAndRedlines: [
                    '严禁绕过连续合格批次阈值强制关闭 SCAR。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-scar-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/scar-lots-2x.png',
              }),
            ],
          },
        ],
      },
      {
        id: 'qms-mod-supplier-quality',
        title: '供应绩效',
        summary: '按季度自动核算供应商 A/B/C/D 绩效等级，支持风险预警与优选供应商冻结双签审批。',
        viewForm: '季度评分卡 + 冻结审批抽屉',
        tabs: ['绩效评分', '风险预警', '冻结审批'],
        children: [
          {
            id: 'qms-scene-supplier-scorecard',
            title: '供应商 A-D 绩效评分与预警',
            summary: '自动计算季度 A-D 评级、呈现绩效预警趋势看板并同步 PLM 独立供应商风险视图。',
            viewForm: '评分卡台账 + 指标明细抽屉',
            tabs: ['绩效评分', '风险预警'],
            children: [
              verifiedLeaf('supplier-grade-calc', {
                title: 'A-D季度评分自动计算',
                summary: '综合来料批合格率、SCAR 闭环时效与重复不良记录按季度自动计算供应商得分与 A-D 分级。',
                viewForm: '季度评分台账 + 扣分明细抽屉',
                tabs: ['绩效评分', '扣分明细'],
                contract: {
                  observableBehaviors: [
                    '按季度汇总真实来料检验与 SCAR 数据，自动输出综合得分、A/B/C/D 等级与分项扣分明细。',
                    '已作废检验单或 SCAR 不参与扣分计算，确保评分口径客观可复算。',
                  ],
                  userEntrypoints: ['/qms/supplier-quality', '外壳左侧导航「供应质量 -> 供应绩效」'],
                  preconditionsAndSteps: [
                    '进入 /qms/supplier-quality 选择考核季度，点击任一供应商展开评分明细抽屉。',
                    '核对综合得分与分项指标之和匹配，等级划分准确。',
                  ],
                  knownPitfallsAndRedlines: [
                    '评分统计不得包含已作废记录；严禁暴露供应商个人联系人手机号或邮箱。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-supplier-quality-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/supplier-quality-2x.png',
              }),
              verifiedLeaf('supplier-risk-board', {
                title: '绩效预警与趋势看板',
                summary: '高亮标识 C/D 级及连续下滑的高风险供应商，提供季度趋势对比与一键发起冻结入口。',
                viewForm: '顶部风险汇总卡 + 预警筛选列表',
                tabs: ['风险预警', '趋势看板'],
                contract: {
                  observableBehaviors: [
                    'C/D 级或连续异常供应商自动高亮风险预警标签，顶部统计卡实时呈现各等级分布。',
                    '支持从预警行一键发起优选供应商冻结申请，明暗双主题对比度清晰。',
                  ],
                  userEntrypoints: ['/qms/supplier-quality「风险预警」视图'],
                  preconditionsAndSteps: [
                    '切换至风险预警筛选视图，核对低分预警供应商高亮呈现且数量与顶部统计一致。',
                    '在暗色主题下目视检查预警标签、得分条与文字对比度无低辨识度问题。',
                  ],
                  knownPitfallsAndRedlines: [
                    '严禁使用写死假供应商或模拟评分数据填充看板。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-supplier-quality-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/supplier-quality-2x.png',
              }),
              verifiedLeaf('supplier-plm-risk', {
                title: 'PLM独立供应商风险同步',
                summary: '通过 PLM 桥接契约只读拉取供应商主档与关联料号信息，并受控呈现独立供应风险状态。',
                viewForm: '跨台供应商风险关联卡',
                tabs: ['风险预警', '跨台同步'],
                contract: {
                  observableBehaviors: [
                    '在供应商绩效抽屉展示 PLM 只读主档编码与供应风险标记，避免在 QMS 维护重复主库。',
                    'PLM 风险写回严格受限于终审裁决后的受控服务路径，桥接异常时安全降级提示。',
                  ],
                  userEntrypoints: ['/qms/supplier-quality 详情抽屉「风险同步」区块'],
                  preconditionsAndSteps: [
                    '打开任一供应商绩效抽屉核对 PLM 风险标识与物料覆盖摘要展示准确。',
                    '验证单测中个人 MCP 无法触发任何 PLM 供应风险写回动作。',
                  ],
                  knownPitfallsAndRedlines: [
                    'PLM 供应风险写回属于永久 MCP 禁区，严禁向个人 API Key 或未授权角色开放。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-supplier-quality-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/supplier-quality-2x.png',
              }),
            ],
          },
          {
            id: 'qms-scene-supplier-freeze',
            title: '优选供应商冻结双签审批',
            summary: '涵盖冻结申请与影响范围评估、质量管理员独立双签审批硬门控及解冻复评审计留痕。',
            viewForm: '冻结申请列表 + 双签审批抽屉',
            tabs: ['冻结审批', '风险同步'],
            children: [
              verifiedLeaf('freeze-request-impact', {
                title: '冻结申请与影响范围评估',
                summary: '允许 SQE 或质量工程师针对高风险供应商发起冻结申请，填写异常依据与受影响料号范围。',
                viewForm: '冻结申请表单 + 影响范围列表',
                tabs: ['冻结审批', '影响评估'],
                contract: {
                  observableBehaviors: [
                    '支持填写冻结原因、关联 SCAR/绩效依据与影响范围说明并提交待审冻结申请。',
                    '提交后生成唯一申请记录并同事务写入审计台账，普通只读角色无权发起。',
                  ],
                  userEntrypoints: ['/qms/supplier-quality「冻结审批」页签「发起冻结申请」'],
                  preconditionsAndSteps: [
                    '以 SQE 角色发起一条优选供应商冻结申请并填写影响范围，核对状态为待审批。',
                    '使用只读账号尝试发起申请，确认服务端返回 403 拒绝。',
                  ],
                  knownPitfallsAndRedlines: [
                    '未通过终审裁决前冻结申请不得提前生效或改写供应商优选状态。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-supplier-quality-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/supplier-freeze-2x.png',
              }),
              verifiedLeaf('freeze-dual-sign', {
                title: '双签审批硬门控',
                summary: '优选供应商冻结终审严格执行服务端双签硬锁：仅限质量管理员审批且禁止申请人自批。',
                viewForm: '双签审批抽屉 + 职责分离校验条',
                tabs: ['冻结审批', '双签门控'],
                contract: {
                  observableBehaviors: [
                    '申请人本人或非 qms_admin 角色尝试审批冻结申请时，服务端强制返回 403 拦截。',
                    '独立质量管理员批准或驳回后同事务更新冻结状态并落库不可变审计日志。',
                  ],
                  userEntrypoints: ['/qms/supplier-quality「冻结审批」抽屉「终审裁决」'],
                  preconditionsAndSteps: [
                    '先以申请人账号尝试审批自己提交的冻结单验证被拒，再切换独立质量管理员账号审批通过。',
                    '核对冻结状态变为已批准且审计台账记录申请人与审批人双签信息。',
                  ],
                  knownPitfallsAndRedlines: [
                    '优选冻结审批裁决属于永久 MCP 禁区，严禁通过 MCP 工具或匿名接口执行。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-supplier-quality-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/supplier-freeze-2x.png',
              }),
              verifiedLeaf('freeze-unfreeze-audit', {
                title: '解冻复评与审计留痕',
                summary: '已冻结供应商须在整改复评达标后发起受控解冻审批，全过程冻结/解冻记录不可篡改留痕。',
                viewForm: '解冻复评抽屉 + 审计时间线',
                tabs: ['风险同步', '解冻留痕'],
                contract: {
                  observableBehaviors: [
                    '支持对已冻结供应商记录复评结论并经独立管理员审批解冻，恢复状态留存完整时间线。',
                    '历次冻结、驳回与解冻记录永久保留于审计台账，禁止物理删除或覆写历史。',
                  ],
                  userEntrypoints: ['/qms/supplier-quality「冻结审批」抽屉历史与解冻入口'],
                  preconditionsAndSteps: [
                    '在已批准冻结记录中核对完整双签时间线，执行受控解冻复评并确认审计留痕追加成功。',
                    '验证普通只读成员仅可查阅冻结历史，无法操作解冻按钮。',
                  ],
                  knownPitfallsAndRedlines: [
                    '严禁未经独立管理员复核直接将已冻结供应商恢复为正常优选态。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-supplier-quality-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/supplier-freeze-2x.png',
              }),
            ],
          },
        ],
      },
      {
        id: 'qms-mod-supplier-audit',
        title: '供应商准入稽核',
        summary: '波次 3 规划：覆盖新供应商准入评审、年度现场稽核计划与问题整改追踪。',
        viewForm: '准入台账 + 稽核打分抽屉',
        tabs: ['准入审核', '稽核追踪'],
        children: [
          {
            id: 'qms-scene-supplier-audit',
            title: '准入审核与现场稽核闭环',
            summary: '标准化新供应商导入准入评估、二方现场稽核整改闭环以及稽核结论联动合格名录 AVL。',
            viewForm: '评审清单 + 整改追踪表',
            tabs: ['准入审核', '稽核追踪'],
            children: [
              plannedLeaf('sup-audit-onboarding', {
                title: '新供应商准入评估表',
                summary: '波次 3 规划：建立新供应商资质文件审查、质量体系成熟度与过程能力打分准入评估表。',
                viewForm: '准入申请台账 + 评估打分抽屉',
                tabs: ['准入审核', '资质评估'],
                contract: {
                  observableBehaviors: [
                    '支持按标准权重模板对新供应商体系资质、生产设备与检验能力逐项打分并自动汇总总分。',
                    '准入评估记录同事务写入审计日志，缺失必审资质附件时阻断提交终审。',
                  ],
                  userEntrypoints: ['/qms/supplier-audit（规划）', '外壳左侧导航「供应质量 -> 供应商准入稽核」'],
                  preconditionsAndSteps: [
                    '以 SQE 角色发起新供应商准入评估表，录入分项得分并上传体系证书附件。',
                    '核对总分计算与准入建议等级一致，只读角色仅可查阅不可编辑。',
                  ],
                  knownPitfallsAndRedlines: [
                    '严禁在缺少必要资质证明时跳过准入评审直接纳入合格名录；严禁泄露供应商个人隐私联系方式。',
                  ],
                },
              }),
              plannedLeaf('sup-audit-onsite', {
                title: '现场稽核检查与问题整改',
                summary: '波次 3 规划：制定年度与专项二方现场稽核计划，按检查表记录不符合项并追踪整改验证关闭。',
                viewForm: '稽核检查表 + 整改闭环抽屉',
                tabs: ['稽核追踪', '问题整改'],
                contract: {
                  observableBehaviors: [
                    '支持创建现场稽核任务、加载条款检查表打分，并将发现项转为带期限的整改单追踪关闭。',
                    '重大不符合项未关闭前阻断现场稽核结论标记为「完全通过」。',
                  ],
                  userEntrypoints: ['/qms/supplier-audit「稽核追踪」页签（规划）'],
                  preconditionsAndSteps: [
                    '新建现场稽核计划并登记 1 条重大不符合项，验证未闭环前无法直接通过稽核结论。',
                    '补充整改证据并验证关闭后，确认稽核任务可正常结案归档。',
                  ],
                  knownPitfallsAndRedlines: [
                    '重大不符合项关闭必须留存验证证据与复核人签名，严禁一键批量伪造关闭。',
                  ],
                },
              }),
              plannedLeaf('sup-audit-avl-sync', {
                title: '稽核结论联动合格名录AVL',
                summary: '波次 3 规划：准入与年度稽核结论经双签审批后受控同步合格供应商名录（AVL）有效状态。',
                viewForm: 'AVL 状态同步卡 + 审批留痕条',
                tabs: ['准入审核', '名录联动'],
                contract: {
                  observableBehaviors: [
                    '准入通过或年度复审结论经质量管理员审批后更新 AVL 合格状态与下次复审有效期。',
                    '稽核不通过或整改超期未闭环时触发冻结预警并留存全链路追溯记录。',
                  ],
                  userEntrypoints: ['/qms/supplier-audit 详情抽屉「AVL 联动」（规划）'],
                  preconditionsAndSteps: [
                    '完成新供应商准入评估与现场稽核后提交终审，由独立管理员批准纳入 AVL。',
                    '核对 AVL 状态与有效期同步更新，未审批前不对外生效。',
                  ],
                  knownPitfallsAndRedlines: [
                    'AVL 名录变更必须满足职责分离且永久禁止开放至个人 MCP 写接口。',
                  ],
                },
              }),
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'qms-domain-compliance',
    title: '体系合规',
    summary: '实现受控体系文件全生命周期、PLM 图档培训签收、内外审核迎审包、统一只读 MCP 治理与管理评审规划。',
    children: [
      {
        id: 'qms-mod-documents',
        title: '体系文件',
        summary: '受控质量手册、程序文件与作业指导书文库，新版生效自动作废旧版并触发定期复审提醒。',
        viewForm: '受控文库列表 + 版本发布抽屉',
        tabs: ['受控文库', '复审提醒', '版本历史'],
        children: [
          {
            id: 'qms-scene-documents-controlled',
            title: '受控体系文件发布与旧版作废',
            summary: '覆盖受控文件编制审批发布、同编码旧版单事务自动作废防误用及版本历史只读查阅。',
            viewForm: '文库台账 + 生效发布抽屉',
            tabs: ['受控文库', '复审提醒', '版本历史'],
            children: [
              verifiedLeaf('doc-author-release', {
                title: '文件编制审批发布',
                summary: '支持文控与管理员编制受控质量手册、程序文件与作业指导书草稿并执行受控生效发布。',
                viewForm: '受控文库台账 + 发布抽屉',
                tabs: ['受控文库', '审批发布'],
                contract: {
                  observableBehaviors: [
                    '支持新建受控文件草稿、填写文件编码/版本号/复审周期并执行生效发布，同事务写入审计日志。',
                    '仅限体系文控（qms_doc_ctrl）与质量管理员执行发布，普通只读角色被服务端拒绝。',
                  ],
                  userEntrypoints: ['/qms/documents', '外壳左侧导航「体系合规 -> 体系文件」'],
                  preconditionsAndSteps: [
                    '以文控或管理员账号进入 /qms/documents 新建 V1.0 草稿并提交发布生效。',
                    '使用普通只读账号尝试发布或作废文件，确认服务端返回 403 拦截。',
                  ],
                  knownPitfallsAndRedlines: [
                    '文件签批与作废永久禁止开放至 MCP；所有发布操作必须实时校验数据库角色。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-compliance-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/documents-2x.png',
              }),
              verifiedLeaf('doc-auto-obsolete', {
                title: '旧版自动作废与防误用拦截',
                summary: '同编码新版本受控文件生效时在单事务内自动作废在用旧版，并筛出到期复审清单防误用。',
                viewForm: '版本切换提示 + 复审提醒列表',
                tabs: ['受控文库', '复审提醒'],
                contract: {
                  observableBehaviors: [
                    '同编码新版本生效时，单事务内自动将旧 effective 版本置为 obsolete，保证唯一有效版本。',
                    '到期复审页签实时筛出临近或超出复审周期的在用文件，提醒及时复审更新。',
                  ],
                  userEntrypoints: ['/qms/documents「受控文库」与「复审提醒」页签'],
                  preconditionsAndSteps: [
                    '发布同编码 V1.0 后再发布 V2.0 并生效，验证 V1.0 自动变为已作废且仅 V2.0 有效。',
                    '切换至「复审提醒」页签核对临期/超期文件准确列出。',
                  ],
                  knownPitfallsAndRedlines: [
                    '同一受控文件编码严禁同时存在两个有效版本，作废切换必须与新版生效原子提交。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-compliance-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/documents-2x.png',
              }),
              verifiedLeaf('doc-version-read', {
                title: '版本历史与只读查阅',
                summary: '完整保留历次发布与作废版本历史供授权成员只读查阅，受加密文件提供受控降级卡片提示。',
                viewForm: '版本历史时间线 + 只读查阅抽屉',
                tabs: ['版本历史', '只读查阅'],
                contract: {
                  observableBehaviors: [
                    '详情抽屉完整呈现同编码全部历史版本、生效日期、作废状态与发布留痕。',
                    '对受加密保护附件清晰渲染受控降级提示卡片，避免泄露未授权原件或渲染崩溃。',
                  ],
                  userEntrypoints: ['/qms/documents 详情抽屉「版本历史」'],
                  preconditionsAndSteps: [
                    '以只读成员账号打开受控文件详情，核对可查看当前有效版与版本历史且无编辑发布按钮。',
                    '检查受加密文件卡片在明暗主题下均正常展示降级说明。',
                  ],
                  knownPitfallsAndRedlines: [
                    '禁止删除任何历史作废版本；严禁将原件下载能力暴露给未授权账号或 MCP。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-compliance-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/documents-2x.png',
              }),
            ],
          },
        ],
      },
      {
        id: 'qms-mod-training',
        title: '培训签收',
        summary: '承接体系文件发布与 PLM 图档发布事件，自动派发签收任务、统计覆盖矩阵并支持证据导出。',
        viewForm: '签收矩阵 + PLM 图档补拉抽屉',
        tabs: ['签收任务', '覆盖矩阵', '图档订阅'],
        children: [
          {
            id: 'qms-scene-training-signoff',
            title: '体系宣贯与 PLM 图档培训签收',
            summary: '支持体系文件宣贯派发、PLM 图档发布自动触发与手工补拉，以及个人本人签收与逾期统计。',
            viewForm: '任务台账 + 签收确认抽屉',
            tabs: ['签收任务', '覆盖矩阵', '图档订阅'],
            children: [
              verifiedLeaf('training-doc-dispatch', {
                title: '体系文件宣贯派发',
                summary: '围绕受控体系文件发布宣贯培训任务，按目标角色批量派发至相关岗位成员。',
                viewForm: '宣贯派发抽屉 + 任务台账',
                tabs: ['签收任务', '宣贯派发'],
                contract: {
                  observableBehaviors: [
                    '文控与质量经理可选择受控文件与目标角色批量生成签收任务，自动避免重复派发。',
                    '派发操作同事务写入审计日志，普通成员仅可见本人相关签收任务。',
                  ],
                  userEntrypoints: ['/qms/training', '外壳左侧导航「体系合规 -> 培训签收」'],
                  preconditionsAndSteps: [
                    '以文控账号进入 /qms/training 发布体系宣贯任务，核对目标角色成员收到待签任务。',
                    '使用普通成员账号登录核对仅展示本人待办且隐藏管理派发按钮。',
                  ],
                  knownPitfallsAndRedlines: [
                    '严禁普通成员越权批量派发或修改他人培训任务。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-training-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/training-2x.png',
              }),
              verifiedLeaf('training-plm-trigger', {
                title: 'PLM图档发布自动触发培训',
                summary: '监听 PLM DOC_RELEASED 事件自动触发图档宣贯签收，并提供文控手工补拉与订阅角色配置。',
                viewForm: '图档订阅配置 + 补拉操作抽屉',
                tabs: ['图档订阅', '事件补拉'],
                contract: {
                  observableBehaviors: [
                    '维护 PLM 图档发布订阅角色，收到图档发布事件或点击「补拉 PLM 图档发布」时自动生成签收任务。',
                    'PLM 事件桥接不可用时安全降级提示，不阻塞培训页正常签收与查询。',
                  ],
                  userEntrypoints: ['/qms/training「图档订阅」页签与「补拉 PLM 图档发布」'],
                  preconditionsAndSteps: [
                    '在「图档订阅」配置目标角色后触发「补拉 PLM 图档发布」，核对新增图档签收任务幂等生成。',
                    '重复点击补拉验证不会为同一图档版本重复创建多余签收任务。',
                  ],
                  knownPitfallsAndRedlines: [
                    'PLM 事件监听失败时必须安全降级并允许文控手工补拉，严禁丢失图档签收闭环。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-training-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/training-2x.png',
              }),
              verifiedLeaf('training-signoff-stats', {
                title: '个人签收记录与逾期统计',
                summary: '强制员工本人签收确认并留存时间戳，实时计算岗位覆盖率矩阵、逾期统计与合规证据导出。',
                viewForm: '覆盖矩阵 + 个人签收确认条',
                tabs: ['覆盖矩阵', '逾期统计'],
                contract: {
                  observableBehaviors: [
                    '员工本人点击签收后记录真实用户 ID 与签收时间，尝试代签他人任务在服务端被 403 拒绝。',
                    '覆盖矩阵实时汇总已完成、待签收与逾期人数，支持授权角色导出签收合规证据。',
                  ],
                  userEntrypoints: ['/qms/training「签收任务」与「覆盖矩阵」页签'],
                  preconditionsAndSteps: [
                    '切换至普通成员账号完成本人待办签收，再尝试以其他账号代签验证服务端拦截。',
                    '切换回文控账号查看覆盖矩阵完成率更新并核对审计留痕完整。',
                  ],
                  knownPitfallsAndRedlines: [
                    '严格禁止任何角色代签他人培训任务；签收记录不可修改或删除。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-training-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/training-2x.png',
              }),
            ],
          },
        ],
      },
      {
        id: 'qms-mod-audits',
        title: '内外审核',
        summary: '管理内审与二/三方外审计划、不符合项整改追踪以及按白名单脱敏生成的只读迎审资料包。',
        viewForm: '审核计划台账 + 只读迎审包',
        tabs: ['审核计划', '不符合项', '迎审包'],
        children: [
          {
            id: 'qms-scene-audits-pack',
            title: '内外审核计划、不符合项与迎审包',
            summary: '全流程覆盖内审/外审计划与检查表执行、不符合项整改闭环及白名单只读迎审包导出。',
            viewForm: '审核台账 + 迎审白名单抽屉',
            tabs: ['审核计划', '不符合项', '迎审包'],
            children: [
              verifiedLeaf('audit-plan-checklist', {
                title: '审核计划与检查表执行',
                summary: '制定内审及二/三方外审计划，明确审核条款范围、日程安排并记录检查表执行状态。',
                viewForm: '审核计划台账 + 检查表抽屉',
                tabs: ['审核计划', '检查执行'],
                contract: {
                  observableBehaviors: [
                    '支持创建与维护内审/外审计划，登记审核标准、范围与执行进度并同事务记录审计。',
                    '仅限体系文控、质量经理与管理员维护计划，外审审核员保持只读视角。',
                  ],
                  userEntrypoints: ['/qms/audits', '外壳左侧导航「体系合规 -> 内外审核」'],
                  preconditionsAndSteps: [
                    '以文控或质量管理员账号进入 /qms/audits 新建审核计划并补充检查范围。',
                    '刷新台账核对计划状态、条款范围与时间线完整持久。',
                  ],
                  knownPitfallsAndRedlines: [
                    '严禁外审只读角色编辑或删除审核计划。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-compliance-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/audits-2x.png',
              }),
              verifiedLeaf('audit-nc-closure', {
                title: '不符合项整改闭环',
                summary: '登记审核发现的严重/一般不符合项及观察项，跟踪原因分析、整改证据与验证关闭。',
                viewForm: '不符合项台账 + 整改验证抽屉',
                tabs: ['不符合项', '整改闭环'],
                contract: {
                  observableBehaviors: [
                    '支持在审核计划下登记不符合项、分级严重度、指定整改期限并推进验证关闭。',
                    '整改关闭需填写验证结论并落库审计，支持关联下游 CAPA 溯源。',
                  ],
                  userEntrypoints: ['/qms/audits「不符合项」页签'],
                  preconditionsAndSteps: [
                    '在目标审核计划下新建一条不符合项，补充整改措施后执行验证关闭。',
                    '核对不符合项关闭计数实时回流审核计划进度。',
                  ],
                  knownPitfallsAndRedlines: [
                    '禁止无验证结论直接关闭严重不符合项；严禁物理删除审核发现记录。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-compliance-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/audits-2x.png',
              }),
              verifiedLeaf('audit-whitelist-pack', {
                title: '白名单只读迎审包导出',
                summary: '按受控白名单编码组装脱敏只读迎审证据包，严格限制外审审核员仅可查阅白名单内记录。',
                viewForm: '迎审白名单抽屉 + 只读证据包',
                tabs: ['迎审包', '白名单'],
                contract: {
                  observableBehaviors: [
                    '支持配置迎审白名单编码（上限 200 条且单条 <= 80 字符），超限输入在服务端直接拒绝。',
                    '审核员查看或导出迎审包时严格过滤仅展示白名单内的受控证据，杜绝越界泄露。',
                  ],
                  userEntrypoints: ['/qms/audits「迎审包」页签与白名单配置抽屉'],
                  preconditionsAndSteps: [
                    '以管理员配置审核白名单编码并尝试提交超限列表验证服务端拦截。',
                    '切换至审核员角色查看迎审包，核对非白名单受控证据完全不可见。',
                  ],
                  knownPitfallsAndRedlines: [
                    '迎审白名单修改永久禁止开放至 MCP 或只读角色；外审只读包严禁泄露非白名单数据。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-compliance-pglite.test.ts',
                captureRef: 'verification/qms/2026-12-20/audits-2x.png',
              }),
            ],
          },
        ],
      },
      {
        id: 'qms-mod-mcp',
        title: '统一只读 MCP 能力',
        summary: '通过全司统一 MCP 聚合网关注册 17 项质量只读工具，覆盖 11 个业务域并显式锁死 9 项写禁区。',
        viewForm: '统一聚合网关只读工具集',
        tabs: ['能力清单', '权限守卫'],
        children: [
          {
            id: 'qms-scene-mcp-17-read',
            title: '17 项质量只读 MCP 工具与禁区锁',
            summary: '统一注册 17 项纯只读质量工具、静态校验 11 域覆盖清单并硬锁 9 项永久写禁区与零越权。',
            viewForm: 'MCP 工具声明清单 + 实时权限校验',
            tabs: ['能力清单', '权限守卫'],
            children: [
              verifiedLeaf('mcp-17-registry', {
                title: '17项qms只读工具注册',
                summary: '插件加载时向全司统一 serverMcpRegistry 注册 17 项 tier=read 工具，停用时自动注销。',
                viewForm: '统一网关工具列表 + 生命周期钩子',
                tabs: ['能力清单', '工具注册'],
                contract: {
                  observableBehaviors: [
                    '插件 load 后注册恰好 17 项 qms_ 前缀只读工具（tier=read、legacyAliases=[]），重复加载幂等不叠加。',
                    '插件 afterDisable 后立即从统一网关注销全部 17 项工具，resolveTool 返回 not_found。',
                  ],
                  userEntrypoints: ['全司统一 MCP 网关（/api/mcp）', '外壳个人 API Key 能力发现'],
                  preconditionsAndSteps: [
                    '加载 QMS 插件并以授权角色调用 listToolsForActor 验证返回 17 项只读工具。',
                    '执行 afterDisable 后再次查询，确认全部工具已干净注销。',
                  ],
                  knownPitfallsAndRedlines: [
                    '严禁为 QMS 单独暴露独立 MCP HTTP 端点或新增未声明的旧版别名。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-host.test.ts',
                captureRef: 'verification/qms/2026-12-20/mcp-gateway-2x.png',
              }),
              verifiedLeaf('mcp-domain-manifest', {
                title: '域覆盖清单静态校验',
                summary: '通过 QMS_MCP_DOMAIN_COVERAGE_MANIFEST 显式声明 11 个业务域与 17 项工具映射，单测防漏防漂移。',
                viewForm: '域覆盖清单声明 + 单测校验',
                tabs: ['能力清单', '域覆盖'],
                contract: {
                  observableBehaviors: [
                    '清单精确覆盖 dashboard、ncr、capa、scar、training、inspections、rma、decision_proofs、supplier_quality、documents、audits 共 11 域。',
                    '单测强制比对实际注册工具集与静态清单完全一致，新增或遗漏工具即刻阻断。',
                  ],
                  userEntrypoints: ['QMS_MCP_DOMAIN_COVERAGE_MANIFEST', 'plugins/qms/tests/server-host.test.ts'],
                  preconditionsAndSteps: [
                    '运行 server-host.test.ts 校验 11 域工具映射与 9 项永久禁区清单完全匹配。',
                    '核对所有注册工具命名空间均以 qms_ 开头且无跨插件冲突。',
                  ],
                  knownPitfallsAndRedlines: [
                    '禁止未经评审静默删减覆盖域或更改既有工具名称破坏调用方契约。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-host.test.ts',
                captureRef: 'verification/qms/2026-12-20/mcp-gateway-2x.png',
              }),
              verifiedLeaf('mcp-write-ban', {
                title: '写禁区硬锁与零越权',
                summary: '显式封锁 9 项永久写禁区，非授权角色发现列表为空且直接调用工具抛出 FORBIDDEN。',
                viewForm: '角色鉴权守卫 + 9 项禁区声明',
                tabs: ['权限守卫', '写禁区'],
                contract: {
                  observableBehaviors: [
                    '仅允许 6 类授权角色（root/admin/qms_admin/qms_engineer/qms_viewer/qms_auditor）访问只读工具。',
                    '未授权角色查询列表为空且绕过发现直接执行抛出 FORBIDDEN；9 项永久禁区零写工具暴露。',
                  ],
                  userEntrypoints: ['serverMcpRegistry.resolveTool', '统一 MCP 网关鉴权层'],
                  preconditionsAndSteps: [
                    '分别以 member、未知角色与无角色调用 listToolsForActor 及 resolveTool 验证全部返回空/denied。',
                    '持缓存工具句柄以未授权 actor 直接 execute，确认抛出 FORBIDDEN 异常。',
                  ],
                  knownPitfallsAndRedlines: [
                    '硬删除、防爆特采放行、权限配置、原件下载、对外报告签发、优选冻结审批裁决、PLM 供应风险写回、文件签批作废、迎审白名单修改永久禁止开放 MCP。',
                  ],
                },
                testRef: 'plugins/qms/tests/server-host.test.ts',
                captureRef: 'verification/qms/2026-12-20/mcp-gateway-2x.png',
              }),
            ],
          },
        ],
      },
      {
        id: 'qms-mod-mgmt-review',
        title: '管理评审与案例库',
        summary: '波次 3 规划：沉淀年度管理评审输入输出纪要与典型失效分析案例库，支持研发与质量复盘复用。',
        viewForm: '评审纪要台账 + 案例检索库',
        tabs: ['评审纪要', '案例沉淀'],
        children: [
          {
            id: 'qms-scene-mgmt-review',
            title: '管理评审纪要与质量案例沉淀',
            summary: '涵盖年度管理评审输入汇总与纪要、决议行动项闭环跟踪以及典型 8D 质量案例沉淀检索。',
            viewForm: '纪要列表 + 案例详情页',
            tabs: ['评审纪要', '案例沉淀'],
            children: [
              plannedLeaf('mgmt-review-minutes', {
                title: '管理评审输入汇总与纪要',
                summary: '波次 3 规划：一键汇总年度良率、审核、客诉与供应绩效作为管理评审输入并归档正式纪要。',
                viewForm: '评审输入汇总卡 + 纪要台账',
                tabs: ['评审纪要', '输入汇总'],
                contract: {
                  observableBehaviors: [
                    '支持按评审周期汇总质量总览、内外审核、RMA 与供应绩效关键指标快照作为评审输入。',
                    '结构化归档管理评审会议纪要、参会角色与体系适宜性结论，发布后不可篡改。',
                  ],
                  userEntrypoints: ['/qms/mgmt-review（规划）', '外壳左侧导航「体系合规 -> 管理评审与案例库」'],
                  preconditionsAndSteps: [
                    '以质量经理或管理员角色创建年度管理评审记录，生成评审输入快照并填写纪要结论。',
                    '核对快照数据与对应周期真实统计一致，归档后仅允许只读查阅。',
                  ],
                  knownPitfallsAndRedlines: [
                    '已归档管理评审纪要严禁覆盖修改或硬删除；评审输入不得伪造虚构指标。',
                  ],
                },
              }),
              plannedLeaf('mgmt-review-actions', {
                title: '决议行动项跟踪闭环',
                summary: '波次 3 规划：将管理评审决议拆解为带责任人与截止日期的行动项，跟踪落实与逾期预警。',
                viewForm: '行动项跟踪表 + 闭环验证抽屉',
                tabs: ['评审纪要', '行动跟踪'],
                contract: {
                  observableBehaviors: [
                    '支持从管理评审纪要拆解多项改进决议、指定责任部门与截止日并跟踪完成证据。',
                    '超期未闭环行动项自动标红并汇总至质量总览待办脉冲，验证关闭写入审计日志。',
                  ],
                  userEntrypoints: ['/qms/mgmt-review 详情抽屉「决议行动项」（规划）'],
                  preconditionsAndSteps: [
                    '在管理评审纪要中新增 2 条决议行动项，分别验证正常关闭与超期预警显示。',
                    '确认非责任人或只读成员无法越权关闭行动项。',
                  ],
                  knownPitfallsAndRedlines: [
                    '严禁在未上传或未填写落实验证说明时直接标记决议行动项已完成。',
                  ],
                },
              }),
              plannedLeaf('mgmt-review-cases', {
                title: '典型8D质量案例沉淀检索',
                summary: '波次 3 规划：从高价值已结案 8D/CAPA 与 RMA 中脱敏提炼典型失效案例，支持跨产品线检索复用。',
                viewForm: '案例卡片库 + 多维标签检索',
                tabs: ['案例沉淀', '经验检索'],
                contract: {
                  observableBehaviors: [
                    '支持从已关闭 CAPA/RMA 一键脱敏沉淀为质量案例，打标失效模式、产线与防再发要点。',
                    '支持按关键词、缺陷类别与产线全文检索案例库，并可接入统一只读检索复用。',
                  ],
                  userEntrypoints: ['/qms/mgmt-review「案例沉淀」页签（规划）'],
                  preconditionsAndSteps: [
                    '从已结案 8D CAPA 触发沉淀典型案例，核对客户与个人敏感信息已自动脱敏。',
                    '使用失效模式关键词检索案例库，确认精准命中且详情阅读流畅。',
                  ],
                  knownPitfallsAndRedlines: [
                    '沉淀案例必须剥离客户隐私与敏感商业条款；禁止未审核草稿案例对外展示。',
                  ],
                },
              }),
            ],
          },
        ],
      },
    ],
  },
];

export const QMS_BLUEPRINT_SPEC: RegisteredBlueprint = {
  id: 'qms',
  title: '质量工作台',
  version: 'v2.0',
  updatedAt: '2026-12-22',
  subtitle:
    '北极星目标：以可离线复核裁决凭证、防爆合规硬锁与 PLM 跨台闭环为核心，打造端到端质量治理工作台。功能地图对齐全司 4 级标准（4 域→15 模块→22 场景→66 原子功能）：波次 1+2 全部 18 场景（54 项原子功能）与 17 项统一只读 MCP 工具已上线并通过实证验收；波次 3 4 场景（12 项原子功能：质量成本实绩、计量校准、供应商准入稽核、管理评审与案例库）已补齐四段契约与标杆并诚实标为规划中。',
  domainNodes: [
    {
      id: 'qms-overview',
      title: '质量总览',
      subtitle: '良率柏拉图、待办脉冲、可离线复核裁决凭证与客诉客退 RMA',
      category: '质量总览',
    },
    {
      id: 'qms-issues',
      title: '问题闭环',
      subtitle: 'IQC/IPQC/OQC 检验检测、NCR/MRB 防爆硬锁与 8D/CAPA-ECN 门控',
      category: '问题闭环',
    },
    {
      id: 'qms-supplier',
      title: '供应质量',
      subtitle: '供应改善 SCAR 连续合格验证、供应绩效 A-D 评分与优选冻结双签',
      category: '供应质量',
    },
    {
      id: 'qms-compliance',
      title: '体系合规',
      subtitle: '受控体系文件、PLM 图档培训签收、内外审核迎审包与统一只读 MCP',
      category: '体系合规',
    },
  ],
  domainRelations: [
    { from: 'qms-overview', to: 'qms-issues', label: '客诉 RMA 拆检转不合格品与检验复核' },
    { from: 'qms-issues', to: 'qms-supplier', label: '来料 NCR 发起 SCAR 整改与绩效扣分' },
    { from: 'qms-issues', to: 'qms-compliance', label: '8D/CAPA 固化为体系文件修订与培训宣贯' },
    { from: 'qms-supplier', to: 'qms-overview', label: '供应绩效与冻结状态实时回流总览预警' },
    { from: 'qms-compliance', to: 'qms-overview', label: '审核不符合项与签收完成率汇聚健康度' },
  ],
  nodes: QMS_FEATURE_NODES,
  architecture: {
    layers: [
      {
        id: 'layer-shell',
        name: '统一外壳与共享注册表层',
        responsibility: '承接导航注册、全局搜索、待办徽标、共享系统蓝图（/blueprint/qms）与统一 MCP 聚合网关。',
        components: ['serverWorkbenchRegistry', 'serverBlueprintRegistry', 'serverMcpRegistry', 'QMS_SHELL_DOMAIN'],
        boundaryNote: 'QMS 不再自建独立设置项蓝图入口，/qms/overview 仅作兼容平滑重定向至 /blueprint/qms。',
      },
      {
        id: 'layer-client',
        name: '懒加载客户端与语义主题层',
        responsibility: 'React 18 + 作用域样式 .sw-qms-root，按路由与子面板异步拆包并统一复用 workbench-kit 明暗语义 Token。',
        components: ['PluginQmsWorkbenchClient', 'deferPanel', 'DecisionProofBlock', 'DashboardAnalyticsPanel'],
        boundaryNote: '首包严格控制 <= 360 KB，禁止硬编码浅色背景与未授权数据缓存。',
      },
      {
        id: 'layer-service',
        name: 'Fail-Closed 服务与权限守卫层',
        responsibility: '实时查询数据库角色授权、执行职责分离与乐观锁校验，将业务写操作与审计写入合入同一事务。',
        components: ['createQmsActions', 'createQmsRestGuardMiddleware', 'resolveTrustedQmsActor', 'decisionProof'],
        boundaryNote: '匿名请求与非授权角色默认拒绝，不信任前端伪造角色头。',
      },
      {
        id: 'layer-db',
        name: 'PostgreSQL 20 表正本与不可变触发器层',
        responsibility: '承载检验、NCR/MRB、CAPA、SCAR、RMA、供应绩效、受控文件、培训、审核、裁决凭证与审计台账。',
        components: ['20 张 QMS 核心集合表', '3 枚不可变防篡改触发器', '联合索引（<= 55 字节）'],
        boundaryNote: '审计台账与裁决凭证仅追加写入，数据库层阻止任何 UPDATE/DELETE。',
      },
      {
        id: 'layer-plm-bridge',
        name: 'PLM 跨台桥接契约层',
        responsibility: '只读查询 PLM 物料/BOM/图档/ECN/缺陷/供应风险，受控触发 ECR 创建与监听图档发布事件。',
        components: ['hostPlmBridge', 'DOC_RELEASED 监听与补拉', 'CAPA-ECN 生效门控'],
        boundaryNote: '跨台调用默认只读，写回仅限显式受控契约且桥接故障时 Fail-Closed。',
      },
    ],
    stateMachines: [
      {
        id: 'sm-ncr-mrb',
        objectName: '不合格品（NCR / MRB 防爆双签）',
        description: '从异常登记到围堵、MRB 评审、处置结案或受控作废，防爆件特采施加服务端双签硬锁。',
        states: ['open', 'containment', 'mrb_review', 'dispositioned', 'closed', 'voided'],
        transitions: [
          { from: 'open', to: 'mrb_review', trigger: '提交围堵与评审', guard: '具备 NCR 写权限且乐观锁版本匹配' },
          { from: 'mrb_review', to: 'dispositioned', trigger: 'MRB 评审裁决', guard: '防爆件特采仅限 qms_admin 且严禁原发起人自批' },
          { from: 'dispositioned', to: 'closed', trigger: '验证处置关闭', guard: '处置措施已落实并同事务写入审计' },
          { from: 'open', to: 'voided', trigger: '受控作废', guard: '仅限质量经理/管理员且必填作废理由' },
        ],
        invariants: [
          '防爆件特采必须满足角色为 qms_admin 且审批人与发起人不同。',
          '禁止物理删除任何 NCR 及其 MRB 评审记录。',
        ],
      },
      {
        id: 'sm-capa-ecn',
        objectName: '纠正预防（8D / CAPA-ECN 门控）',
        description: '按 D1-D8 推进问题根治，关联工程变更时强制等待 PLM ECN 生效方可结案。',
        states: ['d1_team', 'd2_problem', 'd3_containment', 'd4_root_cause', 'd5_corrective', 'd6_validate', 'd7_prevent', 'd8_closed'],
        transitions: [
          { from: 'd4_root_cause', to: 'd5_corrective', trigger: '制定纠正措施并按需发起 ECR', guard: '根因分析已填写且具备 CAPA 写权限' },
          { from: 'd7_prevent', to: 'd8_closed', trigger: '结案关闭 CAPA', guard: '若需变更则关联 PLM ECN 必须已正式生效，否则服务端阻断' },
        ],
        invariants: [
          '关联 ECN 未生效或 PLM 桥接不可用时，CAPA 关闭必须 Fail-Closed 拦截。',
        ],
      },
      {
        id: 'sm-inspection-proof',
        objectName: '检验放行与离线复核裁决凭证',
        description: '来料/过程/出货检验结论签发时，原子落库不可变 SHA-256 裁决凭证。',
        states: ['draft', 'inspecting', 'passed', 'conditional', 'failed'],
        transitions: [
          { from: 'inspecting', to: 'passed', trigger: '合格放行', guard: '必检项完整且单事务写入 SHA-256 裁决凭证' },
          { from: 'inspecting', to: 'failed', trigger: '不合格判定', guard: '落库裁决凭证并支持一键转 NCR/SCAR' },
        ],
        invariants: [
          '裁决凭证规范摘要哈希由服务端与浏览器端 WebCrypto 双端可独立复算，数据库层不可篡改。',
        ],
      },
      {
        id: 'sm-controlled-doc',
        objectName: '受控体系文件生效与旧版作废',
        description: '保障质量体系文库同一受控编码在任一时刻仅有一个有效版本。',
        states: ['draft', 'in_review', 'effective', 'obsolete'],
        transitions: [
          { from: 'draft', to: 'effective', trigger: '发布生效', guard: '文控/管理员权限；同事务自动将同编码旧有效版置为 obsolete' },
          { from: 'effective', to: 'obsolete', trigger: '手工或替代作废', guard: '保留完整历史版本与审计留痕，禁止删除' },
        ],
        invariants: [
          '同一文件编码最多存在 1 条 effective 记录，生效切换在单事务内完成。',
        ],
      },
    ],
    dataBoundaries: [
      {
        id: 'db-qms-core',
        objectName: 'QMS 20 张核心质量正本表',
        singleSourceOfTruth: 'QMS PostgreSQL 集合（检验、SIP、首批、裁决凭证、NCR/MRB、CAPA、SCAR、RMA、供应绩效、冻结审批、体系文件、培训签收、内外审核与审计台账）',
        readonlyConsumers: ['统一 MCP 只读聚合网关（17 工具）', '外壳全局检索与待办徽标', '共享系统蓝图摘要'],
        contract: '写操作仅允许通过 qmsWorkbench 命名动作在实时查库鉴权与单事务审计守卫下执行，20 张表原生 REST 接口一律 403。',
      },
      {
        id: 'db-plm-bridge',
        objectName: 'PLM 物料 / BOM / 图档 / ECN / 缺陷 / 供应风险',
        singleSourceOfTruth: 'PLM 工作台主数据与变更集合',
        readonlyConsumers: ['QMS NCR/检验物料回填', 'QMS CAPA-ECN 生效门控校验', 'QMS 培训签收图档发布订阅'],
        contract: '默认只读消费 PLM 契约；仅 CAPA 发起 ECR 经受控桥接接口创建，严禁在 QMS 中复制主数据双库或开放 MCP 写回。',
      },
    ],
    permissionMatrix: {
      rows: [
        {
          role: '质量管理员 (qms_admin)',
          objectName: 'QMS 全部业务对象与审计台账',
          read: '全部业务与审计',
          write: '全部业务写与设置',
          approve: '防爆特采 / 冻结双签 / 作废',
          export: '合规证据与凭证 JSON',
          personalApi: '17 项只读 MCP 工具',
        },
        {
          role: '质量经理 (qms_qa_mgr)',
          objectName: 'NCR / CAPA / SCAR / 体系与审计',
          read: '全部业务与审计',
          write: 'NCR / CAPA / SCAR / 培训',
          approve: 'MRB 评审 / NCR 作废',
          export: '培训证据与凭证 JSON',
          personalApi: '经授权按只读域访问',
        },
        {
          role: '质量工程师 (qms_qe / qms_engineer)',
          objectName: '检验 / RMA / NCR / CAPA',
          read: '质量全业务只读',
          write: '检验 / RMA / NCR / CAPA / 发起 ECR',
          approve: 'MRB 常规评审（禁防爆特采）',
          export: '凭证 JSON',
          personalApi: '17 项只读 MCP 工具',
        },
        {
          role: '供应质量工程师 (qms_sqe)',
          objectName: 'SCAR / 供应绩效 / MRB',
          read: '质量全业务只读',
          write: 'SCAR / CAPA / 发起冻结申请',
          approve: 'SCAR 供应商回复审核',
          export: '凭证 JSON',
          personalApi: '受控只读（禁冻结终审）',
        },
        {
          role: '体系文控 (qms_doc_ctrl)',
          objectName: '体系文件 / 培训签收 / 审核',
          read: '体系合规与质量总览',
          write: '受控文件 / 培训发布 / PLM 补拉',
          approve: '文件生效发布',
          export: '培训签收证据',
          personalApi: '受控只读（禁签批作废）',
        },
        {
          role: '只读成员 / 审核员 (qms_viewer / qms_auditor)',
          objectName: '质量台账 / 迎审只读包',
          read: '全业务只读或白名单迎审包',
          write: '仅允许签收本人培训任务',
          approve: '无审批权',
          export: '仅允许导出白名单/凭证',
          personalApi: '17 项只读 MCP 工具',
        },
      ],
      securityGuards: [
        '20 张 QMS 集合表原生 REST 读写接口统一返回 403，所有业务流量收敛至受控命名动作。',
        '3 枚 PostgreSQL 不可变触发器在数据库层硬阻断审计台账与裁决凭证的 UPDATE/DELETE。',
        'Fail-Closed 实时查库守卫：每次敏感读写均实时核验 rolesUsers 数据库授权，角色撤销立即失效。',
        '职责分离与乐观锁：防爆特采与优选供应商冻结强制非本人双签，并发写通过版本号防覆盖。',
      ],
    },
    qualityBaselines: [
      {
        id: 'qb-bundle-budget',
        dimension: '首包体积与按需拆包',
        targetOrRule: '客户端首包 <= 360 KB，所有业务页面与分析/凭证子面板均通过 deferPanel 异步懒加载。',
        fallbackOrRollback: '构建校验与 check:guard 自动拦截超限产物，异常分片提供重试与降级回退。',
      },
      {
        id: 'qb-pg-identifiers',
        dimension: 'PostgreSQL 标识符与索引安全',
        targetOrRule: '全部表名、约束名、联合索引与触发器名严格 <= 55 字节（低于 PG 63 字节截断上限）。',
        fallbackOrRollback: '单测与 PGlite 迁移校验在合入前自动失败阻断，防止静默截断冲突。',
      },
      {
        id: 'qb-zero-503',
        dimension: '双重启零 503 与幂等初始化',
        targetOrRule: 'ensureQmsTables 与触发器安装保持幂等，连续双重启服务无 503 且不丢失既有表数据。',
        fallbackOrRollback: '启动探活失败或表结构不一致时保留旧版本插件回退包并输出结构化告警。',
      },
      {
        id: 'qb-backup-rollback',
        dimension: '独立加密备份与公私边界守卫',
        targetOrRule: '生产数据独立加密备份；公开仓零公司名/真实域名/PII/宿主机路径，由 check:hygiene 强制扫描。',
        fallbackOrRollback: '任一卫生或守卫扫描失败立即阻断发布，允许按发版标签回滚至上一稳定版本。',
      },
    ],
    adrs: [
      {
        id: 'adr-qms-001',
        topic: '可离线复核 SHA-256 裁决凭证',
        decision: '在检验放行与关键质量裁决时将规范化 JSON 快照与 SHA-256 摘要同事务落库，并支持浏览器 WebCrypto 离线独立复算。',
        rejectedAlternatives: '仅存普通状态字段或仅生成不可复算的 PDF 截图（难以防篡改与自动化验签）。',
      },
      {
        id: 'adr-qms-002',
        topic: '全司统一 MCP 聚合网关只读注册',
        decision: '通过 serverMcpRegistry 声明式注册 17 项纯只读工具并显式列出 9 项永久写禁区，统一复用个人 API Key 与角色鉴权。',
        rejectedAlternatives: '为 QMS 单独暴露独立 MCP HTTP 端点或开放写类工具（扩大攻击面且违背防爆与双签治理）。',
      },
      {
        id: 'adr-qms-003',
        topic: '系统蓝图迁入共享注册表并退场独立设置项',
        decision: '通过 serverBlueprintRegistry 注册声明式 QMS_BLUEPRINT_SPEC（统一路由 /blueprint/qms），移除左下角重复设置项并将 /qms/overview 改为轻量平滑重定向。',
        rejectedAlternatives: '继续维护独立 iframe 静态 HTML 蓝图页面（割裂全局治理视图且与外壳系统蓝图入口重名）。',
      },
    ],
    trimmed: [
      '不自建物料、BOM、图档与供应商主数据双库，统一通过 PLM 只读契约消费。',
      '不替代 ERP 财务结算或 MES 产线实时设备采集底层，只聚焦质量闭环与合规治理。',
      '不向匿名用户、普通未授权成员或原生 REST 接口开放业务数据直连，不开放 MCP 写能力。',
    ],
  },
};
