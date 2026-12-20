import type {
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

const QMS_FEATURE_NODES: BlueprintFeatureNode[] = [
  {
    id: 'qms-domain-overview',
    title: '质量总览',
    summary: '面向管理层与质量团队的全局健康脉冲、良率柏拉图、可离线复核裁决凭证与客诉客退闭环。',
    children: [
      {
        id: 'qms-mod-dashboard',
        title: '质量总览',
        summary: '聚合核心质量指标、IQC/IPQC/OQC 良率趋势、Top 缺陷柏拉图与裁决凭证验签中心。',
        viewForm: 'KPI 统计卡 + 柏拉图双栏 + 凭证抽屉',
        tabs: ['总览脉冲', '良率分析', '裁决凭证'],
        children: [
          {
            id: 'qms-leaf-dashboard-pulse',
            title: '总览指标与待办脉冲',
            summary: '实时汇总 NCR/CAPA/SCAR/培训待办脉冲与异常告警，点击直达对应处理页。',
            viewForm: '统计卡网格 + 告警脉冲列表',
            tabs: ['总览脉冲', '待办告警'],
            status: 'verified',
            contract: {
              observableBehaviors: [
                '展示真实数据库聚合的未闭环 NCR、CAPA、SCAR 及超期预警数量，零模拟假数据。',
                '点击告警或脉冲条目可在单页内直接跳转对应业务台账。',
              ],
              userEntrypoints: ['/qms', '/qms/dashboard', '外壳左侧导航「质量总览 -> 质量总览」'],
              preconditionsAndSteps: [
                '使用具备质量工作台访问角色的账号登录，进入 /qms/dashboard。',
                '核对统计卡片与后端数据库真实记录一致，点击告警卡片确认跳转至目标模块。',
              ],
              knownPitfallsAndRedlines: [
                '严禁在空库时回退为前端写死的演示数字；无权限角色必须返回 403 拒绝页。',
              ],
            },
            evidences: verifiedEvidences(
              'dashboard-pulse',
              'plugins/qms/tests/client-pages.test.tsx',
              'verification/qms/2026-12-20/dashboard-2x.png',
            ),
            benchmarks: benchmarksFor('dashboard-pulse'),
          },
          {
            id: 'qms-leaf-dashboard-pareto',
            title: '良率趋势与缺陷柏拉图',
            summary: '按来料/过程/出货阶段及五条产线实时计算批次合格率、抽检良率与 Top 缺陷柏拉图。',
            viewForm: '分阶段良率条 + 缺陷柏拉图卡片',
            tabs: ['良率分析', '产线对比'],
            status: 'verified',
            contract: {
              observableBehaviors: [
                '样本批次少于 5 批时显式标注「经验参考或估算」可信度徽标，拒绝误导性结论。',
                '按缺陷数量降序渲染柏拉图并展示累计占比与各产线合格率。',
              ],
              userEntrypoints: ['/qms/dashboard「良率分析」页签'],
              preconditionsAndSteps: [
                '登记至少 1 批含不良明细的检验记录后，切换至质量总览「良率分析」页签。',
                '核对 IQC/IPQC/OQC 合格率与柏拉图累计占比计算准确，明暗主题下对比度清晰。',
              ],
              knownPitfallsAndRedlines: [
                '不得将分析面板打入首包；必须通过异步分片懒加载以守住首包 <= 360 KB 红线。',
              ],
            },
            evidences: verifiedEvidences(
              'dashboard-pareto',
              'plugins/qms/tests/server-inspection-pglite.test.ts',
              'verification/qms/2026-12-20/analytics-2x.png',
            ),
            benchmarks: benchmarksFor('dashboard-pareto'),
          },
          {
            id: 'qms-leaf-decision-proofs',
            title: '可离线复核裁决凭证',
            summary: '集中检索检验放行与关键质量裁决的不可变 SHA-256 凭证，支持服务端与浏览器离线 WebCrypto 复算验签及 JSON 导出。',
            viewForm: '凭证台账 + 验签详情抽屉',
            tabs: ['裁决凭证', '离线验签'],
            status: 'verified',
            contract: {
              observableBehaviors: [
                '凭证记录包含规范化 JSON 输入快照、规则版本、核验明细与 SHA-256 摘要，数据库层禁止修改与删除。',
                '支持点击「复算验签」与「离线验签复算」，篡改任意字段立即判定不通过。',
              ],
              userEntrypoints: ['/qms/dashboard「裁决凭证」页签', '检验检测放行详情抽屉'],
              preconditionsAndSteps: [
                '打开任一已签发裁决凭证抽屉，点击「复算验签」和「离线验签复算」验证摘要一致。',
                '导出 .json 凭证文件，核对文件内字段与页面摘要一致。',
              ],
              knownPitfallsAndRedlines: [
                '严禁允许 UPDATE/DELETE 凭证记录；必须与业务状态变更处于同一数据库事务内提交。',
              ],
            },
            evidences: verifiedEvidences(
              'decision-proofs',
              'plugins/qms/tests/server-inspection-pglite.test.ts',
              'verification/qms/2026-12-20/proofs-2x.png',
            ),
            benchmarks: benchmarksFor('decision-proofs'),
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
            id: 'qms-leaf-rma-loop',
            title: '客诉客退台账与拆检闭环',
            summary: '按受理、拆检、归因、复核关闭推进 RMA，支持从拆检结果直接联动生成 NCR/CAPA。',
            viewForm: '状态看板 + 拆检详情抽屉',
            tabs: ['客诉台账', '拆检看板', '关联闭环'],
            status: 'verified',
            contract: {
              observableBehaviors: [
                '支持新建客诉客退单、切换看板与台账视图，并记录拆检结论与责任归属。',
                '从客诉抽屉可一键关联或创建下游 NCR，形成售后到制程的追溯闭环。',
              ],
              userEntrypoints: ['/qms/rma', '外壳左侧导航「质量总览 -> 客诉客退」'],
              preconditionsAndSteps: [
                '使用质量工程师或管理员账号进入 /qms/rma，新建客诉单并推进至拆检阶段。',
                '在抽屉中补充拆检记录并触发关联 NCR，刷新页面确认状态与审计日志持久化。',
              ],
              knownPitfallsAndRedlines: [
                '严禁在公开视图或检索接口中暴露客户个人敏感联系方式；所有写操作需校验数据库实时角色。',
              ],
            },
            evidences: verifiedEvidences(
              'rma-loop',
              'plugins/qms/tests/server-rma-pglite.test.ts',
              'verification/qms/2026-12-20/rma-2x.png',
            ),
            benchmarks: benchmarksFor('rma-loop'),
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
            id: 'qms-leaf-coq-planned',
            title: '不良成本核算与趋势分析',
            summary: '按产线与异常来源归集报废、返工与客退损失成本，形成月度质量成本报表。',
            viewForm: '成本汇总表 + 趋势分布卡',
            tabs: ['成本台账', '损失分布'],
            status: 'planned',
          },
        ],
      },
    ],
  },
  {
    id: 'qms-domain-issues',
    title: '问题闭环',
    summary: '打通来料/过程/出货检验、不合格品 MRB 防爆硬锁与 8D/CAPA-ECN 生效门控的核心质量主链。',
    children: [
      {
        id: 'qms-mod-inspections',
        title: '检验检测',
        summary: '管理 IQC/IPQC/OQC 检验单、SIP 检验规范模板与首批试产追踪，放行同时签发不可变裁决凭证。',
        viewForm: '分阶段台账 + SIP 模板与首批抽屉',
        tabs: ['检验台账', 'SIP模板', '首批追踪'],
        children: [
          {
            id: 'qms-leaf-inspections-release',
            title: 'IQC/IPQC/OQC 检验放行与凭证',
            summary: '依据检验规范登记抽检实测项并执行合格/不合格/让步放行，自动生成 SHA-256 裁决凭证。',
            viewForm: '分阶段检验台账 + 实测抽屉',
            tabs: ['检验台账', '放行凭证'],
            status: 'verified',
            contract: {
              observableBehaviors: [
                '支持按 IQC/IPQC/OQC 筛选检验记录，录入实测项并判定检验结论。',
                '放行提交后在单事务内生成不可变裁决凭证与审计日志，不合格项可直接转 NCR。',
              ],
              userEntrypoints: ['/qms/inspections', '外壳左侧导航「问题闭环 -> 检验检测」'],
              preconditionsAndSteps: [
                '使用检验写权限角色进入 /qms/inspections，创建检验单并录入关键检测项实测值。',
                '提交检验结论后打开关联裁决凭证，点击复算验签确认通过。',
              ],
              knownPitfallsAndRedlines: [
                '放行与凭证落库必须原子提交；只读角色与未授权成员禁止调用写接口。',
              ],
            },
            evidences: verifiedEvidences(
              'inspections-release',
              'plugins/qms/tests/server-inspection-pglite.test.ts',
              'verification/qms/2026-12-20/inspections-2x.png',
            ),
            benchmarks: benchmarksFor('inspections-release'),
          },
          {
            id: 'qms-leaf-inspections-sip',
            title: 'SIP 检验规范与首批追踪',
            summary: '维护分料号/工序的 SIP 检验模板，并对新料号或变更后的首批生产实施专项追踪验证。',
            viewForm: 'SIP 规范列表 + 首批追踪抽屉',
            tabs: ['SIP模板', '首批追踪'],
            status: 'verified',
            contract: {
              observableBehaviors: [
                '支持创建、版本维护 SIP 检验模板并在检验单创建时自动带出检测项目。',
                '首批追踪台账记录首件及连续批次验证状态，异常批次触发警示标记。',
              ],
              userEntrypoints: ['/qms/inspections「SIP 模板」与「首批追踪」页签'],
              preconditionsAndSteps: [
                '在 /qms/inspections 切换至 SIP 模板页签新建规范，再切换至首批追踪登记验证批次。',
                '核对新建检验单可正确引用已发布 SIP 模板检测项。',
              ],
              knownPitfallsAndRedlines: [
                '模板修订不得覆盖历史检验单已固化的检测项快照，确保历史追溯不失真。',
              ],
            },
            evidences: verifiedEvidences(
              'inspections-sip',
              'plugins/qms/tests/client-inspections.test.tsx',
              'verification/qms/2026-12-20/inspections-sip-2x.png',
            ),
            benchmarks: benchmarksFor('inspections-sip'),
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
            id: 'qms-leaf-ncr-containment',
            title: '不合格品登记与围堵处置',
            summary: '关联 PLM 物料信息登记不良数量与围堵动作，支持乐观锁并发更新与受控作废。',
            viewForm: '高密度台账 + 侧滑详情抽屉',
            tabs: ['不合格单', '处置追踪'],
            status: 'verified',
            contract: {
              observableBehaviors: [
                '支持按物料号查询 PLM 只读主数据并自动回填品名规格，登记不良数与围堵措施。',
                '并发修改通过乐观锁校验防止覆盖；作废需填写理由并仅限质量经理/管理员执行。',
              ],
              userEntrypoints: ['/qms/ncr', '外壳左侧导航「问题闭环 -> 不合格品」'],
              preconditionsAndSteps: [
                '进入 /qms/ncr 新建 NCR 记录，补充围堵信息并保存。',
                '验证列表、侧滑抽屉与完整详情视图数据一致，审计日志完整记录变更前后快照。',
              ],
              knownPitfallsAndRedlines: [
                '严禁硬删除 NCR 记录；所有状态流转必须附带审计写入并校验数据库最新角色。',
              ],
            },
            evidences: verifiedEvidences(
              'ncr-containment',
              'plugins/qms/tests/server-phase2a-pglite.test.ts',
              'verification/qms/2026-12-20/ncr-2x.png',
            ),
            benchmarks: benchmarksFor('ncr-containment'),
          },
          {
            id: 'qms-leaf-ncr-mrb-ex',
            title: 'MRB 评审与防爆特采硬锁',
            summary: '对涉及防爆关键件的特采放行实施服务端硬锁：仅限质量管理员审批且强制职责分离。',
            viewForm: 'MRB 评审抽屉 + 审批留痕卡片',
            tabs: ['MRB评审', '防爆门控'],
            status: 'verified',
            contract: {
              observableBehaviors: [
                '防爆件申请特采（让步接收）时，非 qms_admin 角色与原发起人自批均在服务端强制拦截返回 403。',
                '通过审批后记录评审意见、处置结论与不可变审计日志，支持一键升级 CAPA。',
              ],
              userEntrypoints: ['/qms/ncr 详情抽屉「提交 MRB 评审」'],
              preconditionsAndSteps: [
                '创建防爆标记为真的 NCR，分别以普通质量工程师、发起人本人及独立质量管理员尝试特采审批。',
                '验证前两者被服务端硬锁拒绝，独立管理员审批通过并落库审计。',
              ],
              knownPitfallsAndRedlines: [
                '防爆特采硬锁与职责分离必须在服务端事务中强制执行，禁止仅靠前端隐藏按钮替代。',
              ],
            },
            evidences: verifiedEvidences(
              'ncr-mrb-ex',
              'plugins/qms/tests/server-phase2a-pglite.test.ts',
              'verification/qms/2026-12-20/ncr-mrb-2x.png',
            ),
            benchmarks: benchmarksFor('ncr-mrb-ex'),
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
            id: 'qms-leaf-capa-8d',
            title: '8D 根因分析与纠正预防',
            summary: '支持从 NCR 升级或独立发起 CAPA，分阶段推进 D1-D8 围堵、根因、纠正预防与有效性验证。',
            viewForm: '8D 进度条 + 分段表单抽屉',
            tabs: ['8D总览', '根因措施'],
            status: 'verified',
            contract: {
              observableBehaviors: [
                '顶部清晰展示 D1-D8 阶段状态（未开始/进行中/已完成），实时反映当前推进环节。',
                '各阶段保存均经过服务端角色与乐观锁校验，完整留存措施责任人与验证结论。',
              ],
              userEntrypoints: ['/qms/capa', 'NCR 详情抽屉「升级为 CAPA」'],
              preconditionsAndSteps: [
                '从已有 NCR 升级创建 CAPA，依次补充根因分析与纠正预防措施并推进阶段。',
                '核对 8D 进度条在明暗双主题下激活态与已完成态清晰可辨。',
              ],
              knownPitfallsAndRedlines: [
                '未完成根因与验证字段前禁止跳过阶段直接关闭 CAPA。',
              ],
            },
            evidences: verifiedEvidences(
              'capa-8d',
              'plugins/qms/tests/server-phase2a-pglite.test.ts',
              'verification/qms/2026-12-20/capa-2x.png',
            ),
            benchmarks: benchmarksFor('capa-8d'),
          },
          {
            id: 'qms-leaf-capa-ecn-gate',
            title: 'CAPA 联动 ECN 生效门控',
            summary: '需要设计或工艺变更的 CAPA 支持一键发起 PLM ECR，在关联 ECN 未正式生效前禁止关闭。',
            viewForm: 'ECN 门控状态卡 + 跨台联动操作条',
            tabs: ['ECN门控', '跨台追踪'],
            status: 'verified',
            contract: {
              observableBehaviors: [
                '标记「需发起变更」的 CAPA 在关联 ECN 状态非生效时，点击关闭被服务端门控阻断并提示原因。',
                '支持通过 PLM 桥接契约发起 ECR 并实时回显关联变更编号与生效状态。',
              ],
              userEntrypoints: ['/qms/capa 详情工作区「发起 PLM ECR」与「关闭 CAPA」'],
              preconditionsAndSteps: [
                '创建需关联 ECN 的 CAPA，验证 ECN 未生效时关闭返回业务门控错误。',
                '模拟或等待关联 ECN 生效后再次执行关闭，验证顺利结案并写入审计。',
              ],
              knownPitfallsAndRedlines: [
                'PLM 桥接不可用时必须 Fail-Closed 阻断关闭，严禁跳过 ECN 门控放行结案。',
              ],
            },
            evidences: verifiedEvidences(
              'capa-ecn-gate',
              'plugins/qms/tests/server-plm-bridge-pglite.test.ts',
              'verification/qms/2026-12-20/capa-ecn-2x.png',
            ),
            benchmarks: benchmarksFor('capa-ecn-gate'),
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
            id: 'qms-leaf-calibration-planned',
            title: '检具台账与周期校准预警',
            summary: '追踪计量器具检定有效期、校准证书留档与检验使用前状态核验。',
            viewForm: '器具台账表 + 到期预警条',
            tabs: ['检具台账', '校准计划'],
            status: 'planned',
          },
        ],
      },
    ],
  },
  {
    id: 'qms-domain-supplier',
    title: '供应质量',
    summary: '构建供应商异常整改 SCAR、季度绩效 A-D 分级与优选冻结双签审批的闭环治理体系。',
    children: [
      {
        id: 'qms-mod-scar',
        title: '供应改善',
        summary: '覆盖来料异常触发 SCAR、供应商整改回复审核与连续合格批次验证关闭。',
        viewForm: 'SCAR 整改台账 + 批次验证抽屉',
        tabs: ['整改台账', '回复审核', '连续验证'],
        children: [
          {
            id: 'qms-leaf-scar-reply',
            title: 'SCAR 发起与供应商回复审核',
            summary: '支持从 NCR 关联或独立发起 SCAR，下发后登记供应商根因与纠正回复并由 SQE 审核。',
            viewForm: '整改台账 + 回复审核抽屉',
            tabs: ['整改台账', '回复审核'],
            status: 'verified',
            contract: {
              observableBehaviors: [
                '支持新建、下发 SCAR，记录供应商提交的围堵与根因措施并执行审核通过或退回重写。',
                '所有状态迁移与撤单操作严格受 SQE/质量经理/管理员角色约束并写入审计。',
              ],
              userEntrypoints: ['/qms/scar', '外壳左侧导航「供应质量 -> 供应改善」'],
              preconditionsAndSteps: [
                '以 SQE 角色进入 /qms/scar，新建并下发 SCAR，录入供应商回复后执行审核。',
                '核对状态标签、编号格式与详情抽屉时间线完整准确。',
              ],
              knownPitfallsAndRedlines: [
                '未下发状态的 SCAR 禁止直接录入供应商回复；禁止跳过审核直接进入结案。',
              ],
            },
            evidences: verifiedEvidences(
              'scar-reply',
              'plugins/qms/tests/server-scar-pglite.test.ts',
              'verification/qms/2026-12-20/scar-2x.png',
            ),
            benchmarks: benchmarksFor('scar-reply'),
          },
          {
            id: 'qms-leaf-scar-lots',
            title: 'SCAR 连续合格批次验证关闭',
            summary: '要求供应商在整改后连续通过设定数量的来料合格批次，达标后方可关闭 SCAR。',
            viewForm: '连续批次计数卡 + 验证抽屉',
            tabs: ['连续验证', '结案留痕'],
            status: 'verified',
            contract: {
              observableBehaviors: [
                '每次登记合格批次自动累加连续合格计数；任一批次不合格立即清零计数并阻断关闭。',
                '连续合格批次达到目标阈值后允许执行关闭并落库审计。',
              ],
              userEntrypoints: ['/qms/scar 详情抽屉「登记验证批次」与「关闭 SCAR」'],
              preconditionsAndSteps: [
                '对已审核通过的 SCAR 录入不合格验证批次，验证连续计数归零且关闭被拒。',
                '连续录入达标数量的合格批次后执行关闭，确认结案成功。',
              ],
              knownPitfallsAndRedlines: [
                '严禁绕过连续合格批次阈值强制关闭 SCAR；计数清零逻辑须在服务端事务内执行。',
              ],
            },
            evidences: verifiedEvidences(
              'scar-lots',
              'plugins/qms/tests/server-scar-pglite.test.ts',
              'verification/qms/2026-12-20/scar-lots-2x.png',
            ),
            benchmarks: benchmarksFor('scar-lots'),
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
            id: 'qms-leaf-supplier-scorecard',
            title: '供应商 A-D 绩效评分与预警',
            summary: '综合来料批合格率、SCAR 闭环时效与重复不良自动计算 A-D 评级，标记低分预警供应商。',
            viewForm: '评分卡台账 + 指标明细抽屉',
            tabs: ['绩效评分', '风险预警'],
            status: 'verified',
            contract: {
              observableBehaviors: [
                '支持按季度查看各供应商综合得分、A-D 分级与扣分明细，数据源自真实检验与 SCAR 记录。',
                'C/D 级或连续异常供应商高亮呈现风险预警标签，支持一键发起冻结申请。',
              ],
              userEntrypoints: ['/qms/supplier-quality', '外壳左侧导航「供应质量 -> 供应绩效」'],
              preconditionsAndSteps: [
                '进入 /qms/supplier-quality 查看绩效列表与顶部汇总统计卡，点击任一供应商展开明细抽屉。',
                '核对分项指标计算准确且在暗色模式下无低对比度区域。',
              ],
              knownPitfallsAndRedlines: [
                '评分统计不得包含已作废记录；严禁暴露供应商个人联系人手机号或邮箱。',
              ],
            },
            evidences: verifiedEvidences(
              'supplier-scorecard',
              'plugins/qms/tests/server-supplier-quality-pglite.test.ts',
              'verification/qms/2026-12-20/supplier-quality-2x.png',
            ),
            benchmarks: benchmarksFor('supplier-scorecard'),
          },
          {
            id: 'qms-leaf-supplier-freeze',
            title: '优选供应商冻结双签审批',
            summary: '冻结高风险优选供应商需经申请与质量管理员独立审批双签，审批通过后受控同步风险标记。',
            viewForm: '冻结申请列表 + 双签审批抽屉',
            tabs: ['冻结审批', '风险同步'],
            status: 'verified',
            contract: {
              observableBehaviors: [
                '普通质量或 SQE 可提交冻结申请，仅限质量管理员执行终审裁决且禁止申请人自批。',
                '终审裁决留存不可变审计日志，拒绝通过个人 MCP 直接执行冻结审批或 PLM 写回。',
              ],
              userEntrypoints: ['/qms/supplier-quality「冻结审批」页签与抽屉'],
              preconditionsAndSteps: [
                '提交一条供应商冻结申请，先以申请人账号尝试审批验证被拒，再以独立管理员账号审批通过。',
                '核对状态变为已批准且审计台账记录完整。',
              ],
              knownPitfallsAndRedlines: [
                '优选冻结审批与 PLM 供应风险写回属于永久禁区，严禁开放至 MCP 工具或匿名接口。',
              ],
            },
            evidences: verifiedEvidences(
              'supplier-freeze',
              'plugins/qms/tests/server-supplier-quality-pglite.test.ts',
              'verification/qms/2026-12-20/supplier-freeze-2x.png',
            ),
            benchmarks: benchmarksFor('supplier-freeze'),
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
            id: 'qms-leaf-supplier-audit-planned',
            title: '准入审核与现场稽核闭环',
            summary: '标准化新供应商导入评审清单与年度二方审核整改闭环。',
            viewForm: '评审清单 + 整改追踪表',
            tabs: ['准入审核', '稽核追踪'],
            status: 'planned',
          },
        ],
      },
    ],
  },
  {
    id: 'qms-domain-compliance',
    title: '体系合规',
    summary: '实现受控体系文件全生命周期、PLM 图档培训签收、内外审核迎审包与统一只读 MCP 能力治理。',
    children: [
      {
        id: 'qms-mod-documents',
        title: '体系文件',
        summary: '受控质量手册、程序文件与作业指导书文库，新版生效自动作废旧版并触发定期复审提醒。',
        viewForm: '受控文库列表 + 版本发布抽屉',
        tabs: ['受控文库', '复审提醒', '版本历史'],
        children: [
          {
            id: 'qms-leaf-documents-controlled',
            title: '受控体系文件发布与旧版作废',
            summary: '同编码新版受控文件生效时在单事务内自动作废在用旧版，并监控到期复审清单。',
            viewForm: '文库台账 + 生效发布抽屉',
            tabs: ['受控文库', '复审提醒', '版本历史'],
            status: 'verified',
            contract: {
              observableBehaviors: [
                '支持新建草稿、提交生效与作废受控文件；同编码新版本生效时自动将旧有效版置为已作废。',
                '到期复审页签实时筛出临近或超出复审周期的在用文件，受加密文件提供受控降级卡片提示。',
              ],
              userEntrypoints: ['/qms/documents', '外壳左侧导航「体系合规 -> 体系文件」'],
              preconditionsAndSteps: [
                '以文控或管理员账号发布 V1.0 受控文件后，再发布同编码 V2.0 并生效。',
                '验证 V1.0 自动变为已作废且同一编码仅存在唯一有效版本。',
              ],
              knownPitfallsAndRedlines: [
                '同一受控文件编码严禁同时存在两个有效版本；文件签批与作废永久禁止开放至 MCP。',
              ],
            },
            evidences: verifiedEvidences(
              'documents-controlled',
              'plugins/qms/tests/server-compliance-pglite.test.ts',
              'verification/qms/2026-12-20/documents-2x.png',
            ),
            benchmarks: benchmarksFor('documents-controlled'),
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
            id: 'qms-leaf-training-signoff',
            title: '体系宣贯与 PLM 图档培训签收',
            summary: '自动监听 PLM 图档发布并支持手工补拉，记录员工本人签收时间、覆盖率矩阵与合规留痕。',
            viewForm: '任务台账 + 签收确认抽屉',
            tabs: ['签收任务', '覆盖矩阵', '图档订阅'],
            status: 'verified',
            contract: {
              observableBehaviors: [
                '支持发布体系培训、维护订阅角色、补拉 PLM 图档发布并按角色批量生成签收任务。',
                '普通成员仅可签收本人待办任务，不可代签他人或查看越权管理按钮。',
              ],
              userEntrypoints: ['/qms/training', '外壳左侧导航「体系合规 -> 培训签收」'],
              preconditionsAndSteps: [
                '以文控账号发布宣贯任务或触发「补拉 PLM 图档发布」，切换至普通成员账号完成本人签收。',
                '核对覆盖矩阵完成率更新且审计日志记录签收动作。',
              ],
              knownPitfallsAndRedlines: [
                '严格禁止代签他人任务；PLM 事件监听失败时须安全降级并允许文控从页面补拉。',
              ],
            },
            evidences: verifiedEvidences(
              'training-signoff',
              'plugins/qms/tests/server-training-pglite.test.ts',
              'verification/qms/2026-12-20/training-2x.png',
            ),
            benchmarks: benchmarksFor('training-signoff'),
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
            id: 'qms-leaf-audits-pack',
            title: '内外审核计划、不符合项与迎审包',
            summary: '登记审核计划与不符合项闭环，按白名单编码组装只读迎审证据包供审核员核查。',
            viewForm: '审核台账 + 迎审白名单抽屉',
            tabs: ['审核计划', '不符合项', '迎审包'],
            status: 'verified',
            contract: {
              observableBehaviors: [
                '支持创建内审/外审计划、登记不符合项并关联整改验证，按白名单限制迎审包可见证据范围。',
                '迎审白名单上限 200 条且单条长度 <= 80 字符，超限输入在服务端被拒绝。',
              ],
              userEntrypoints: ['/qms/audits', '外壳左侧导航「体系合规 -> 内外审核」'],
              preconditionsAndSteps: [
                '创建审核计划与不符合项，在抽屉中开启只读迎审包并配置白名单编码。',
                '以审核员角色查看迎审包，核对仅展示白名单内的受控证据。',
              ],
              knownPitfallsAndRedlines: [
                '迎审白名单修改严禁开放至 MCP 或只读角色；外审只读包不得泄露非白名单数据。',
              ],
            },
            evidences: verifiedEvidences(
              'audits-pack',
              'plugins/qms/tests/server-compliance-pglite.test.ts',
              'verification/qms/2026-12-20/audits-2x.png',
            ),
            benchmarks: benchmarksFor('audits-pack'),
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
            id: 'qms-leaf-mcp-17-read',
            title: '17 项质量只读 MCP 工具与禁区锁',
            summary: '向授权角色暴露 17 项纯只读质量检索与验签工具，零写别名、零越权透传，停用自动注销。',
            viewForm: 'MCP 工具声明清单 + 实时权限校验',
            tabs: ['能力清单', '权限守卫'],
            status: 'verified',
            contract: {
              observableBehaviors: [
                '插件加载时向 serverMcpRegistry 注册 17 项 tier=read 工具，覆盖 11 个质量域且无旧版别名。',
                '非授权角色（如仅 member 或未知角色）查询列表为空且直接调用抛出 FORBIDDEN；停用后立即注销。',
              ],
              userEntrypoints: ['全司统一 MCP 网关（/api/mcp）', '外壳个人 API Key 能力发现'],
              preconditionsAndSteps: [
                '加载插件后分别以 6 类授权角色与非授权角色调用 listToolsForActor 与 resolveTool。',
                '验证授权角色可见全部 17 项只读工具，非授权角色返回 denied，afterDisable 后全部注销。',
              ],
              knownPitfallsAndRedlines: [
                '硬删除、防爆特采放行、权限配置、原件下载、对外报告签发、优选冻结审批裁决、PLM 供应风险写回、文件签批作废、迎审白名单修改永久禁止开放 MCP。',
              ],
            },
            evidences: verifiedEvidences(
              'mcp-17-read',
              'plugins/qms/tests/server-host.test.ts',
              'verification/qms/2026-12-20/mcp-gateway-2x.png',
            ),
            benchmarks: benchmarksFor('mcp-17-read'),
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
            id: 'qms-leaf-mgmt-review-planned',
            title: '管理评审纪要与质量案例沉淀',
            summary: '结构化记录管理评审决议追踪与跨产品线质量经验教训知识库。',
            viewForm: '纪要列表 + 案例详情页',
            tabs: ['评审纪要', '案例沉淀'],
            status: 'planned',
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
  updatedAt: '2026-12-20',
  subtitle:
    '北极星目标：以可离线复核裁决凭证、防爆合规硬锁与 PLM 跨台闭环为核心，打造端到端质量治理工作台。波次 1+2 全部 11 项核心模块与 17 项统一只读 MCP 工具已上线并通过实证验收；波次 3（质量成本实绩、供应商准入稽核、计量校准、管理评审与案例库）诚实标为规划中。',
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
