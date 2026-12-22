// @vitest-environment jsdom
import * as React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  BlueprintImage,
  SystemBlueprintView,
  evaluateLeafGateStatus,
  filterBlueprintTree,
  formatBenchmarkSourceLabel,
  formatEvidenceTierLabel,
  formatLevelBadge,
  formatVerificationStatusLabel,
  inferEvidenceTier,
  isAuthenticatedBlueprintApiUrl,
  isSafeBlueprintImageUrl,
  isSafeExternalHttpsUrl,
  summarizeBlueprintMetrics,
  type BlueprintArchitectureSpec,
  type BlueprintFeatureNode,
  type BlueprintStateMachineSpec,
  type BlueprintWorkbenchSpec,
} from '../src/blueprint'
import { layoutArchitecture } from '../src/blueprint/architecture-layout'
import { fitHeadline, fitNames, fitText, textWidth } from '../src/blueprint/diagram-geometry'
import { toHexColor } from '../src/blueprint/export-svg'
import { layoutStateFlow } from '../src/blueprint/state-layout'

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  HTMLElement.prototype.scrollIntoView = vi.fn()
  HTMLElement.prototype.hasPointerCapture = () => false
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function buildSampleSpec(id = 'spec-alpha', title = '核心业务台系统蓝图'): BlueprintWorkbenchSpec {
  return {
    id,
    title,
    subtitle: '用于验证共享系统蓝图三页签契约的合成样例',
    updatedAt: '2026-12-20',
    domainNodes: [
      { id: 'dom-intake', title: '需求受理域', subtitle: '统一登记与初审' },
      { id: 'dom-exec', title: '执行交付域', subtitle: '计划排程与里程碑推进' },
      { id: 'dom-review', title: '质量复核域', subtitle: '验收核验与归档闭环' },
    ],
    domainRelations: [
      { from: 'dom-intake', to: 'dom-exec', label: '立项基线移交' },
      { from: 'dom-exec', to: 'dom-review', label: '交付物提审' },
    ],
    nodes: [
      {
        id: 'dom-intake',
        title: '需求受理域',
        summary: '统一登记外部与内部需求',
        children: [
          {
            id: 'mod-triage',
            title: '需求分诊模块',
            summary: '分级分类与去重',
            children: [
              {
                id: 'feat-closed',
                title: '需求建档与分派',
                summary: '校验必填字段并写入审计日志',
                viewForm: '列表 + 右侧抽屉',
                tabs: ['全部需求', '待分派'],
                status: 'done',
                contract: {
                  observableBehaviors: ['提交后列表立即出现新记录并附带审计流水'],
                  userEntrypoints: ['顶部主按钮「新建需求」', '快捷键 Cmd+K 命令面板'],
                  preconditionsAndSteps: ['以常规成员登录，填写标题与优先级后点击提交'],
                  knownPitfallsAndRedlines: ['严禁跳过乐观锁校验，严禁前端伪造提交人'],
                },
                evidences: [
                  {
                    id: 'ev-1',
                    title: '真实浏览器验收截图',
                    kind: 'screenshot',
                    summary: '常规成员建档并分派闭环实拍',
                    verifiedAt: '2026-12-19',
                    imageUrl: 'data:image/png;base64,iVBORw0KGgo=',
                  },
                ],
                benchmarks: [
                  {
                    id: 'bm-1',
                    era: 'gen3',
                    product: 'Linear',
                    summary: '键盘优先快速建单与即时分派',
                    caption: 'Triage 视图实证',
                    imageUrl: 'data:image/png;base64,iVBORw0KGgo=',
                  },
                  {
                    id: 'bm-2',
                    era: 'gen3',
                    product: 'Plane',
                    summary: '轻量级分诊队列与批量接收',
                  },
                ],
              },
              {
                id: 'feat-downgraded',
                title: '重复需求智能合并',
                summary: '检测相似标题并提示关联',
                viewForm: '树表 + 对比抽屉',
                tabs: ['相似候选'],
                status: 'done',
                contract: {
                  observableBehaviors: ['命中相似标题时展示候选合并清单'],
                  userEntrypoints: ['需求详情页「查找相似」按钮'],
                  preconditionsAndSteps: ['存在两条相似标题需求时触发比对'],
                  knownPitfallsAndRedlines: ['严禁自动覆盖主记录描述'],
                },
                evidences: [],
                benchmarks: [
                  {
                    id: 'bm-3',
                    era: 'gen3',
                    product: 'Linear',
                    summary: 'Duplicate 标记与自动归档',
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        id: 'dom-review',
        title: '质量复核域',
        summary: '验收核验与归档',
        children: [
          {
            id: 'mod-gate',
            title: '核验验收模块',
            children: [
              {
                id: 'feat-partial-contract',
                title: '签核放行确认',
                viewForm: '审批抽屉',
                tabs: ['待签核'],
                status: 'verified',
                contract: {
                  observableBehaviors: ['审批人点击放行后写入不可变签核记录'],
                  userEntrypoints: ['待办列表行操作'],
                  preconditionsAndSteps: [],
                  knownPitfallsAndRedlines: ['严禁提交人自审自批'],
                },
                evidences: [
                  { id: 'ev-2', title: '单测报告', kind: 'unit' },
                ],
              },
            ],
          },
        ],
      },
    ],
    architecture: {
      layers: [
        {
          id: 'layer-shell',
          name: '壳层',
          responsibility: '宿主导航、会话与权限路由编排',
          components: ['workbench-shell', '路由守卫'],
          boundaryNote: '不承载业务写模型',
        },
        {
          id: 'layer-kit',
          name: '视觉原语层',
          responsibility: '跨台共享的无状态组件与语义令牌',
          components: ['workbench-kit', '子路径 blueprint'],
          boundaryNote: '严禁污染主包体积',
        },
        {
          id: 'layer-domain',
          name: '业务台层',
          responsibility: '垂直领域交互与命名动作调用',
          components: ['业务插件客户端', '领域编排'],
        },
        {
          id: 'layer-data',
          name: '数据与安全底座',
          responsibility: '集合约束、乐观锁与同事务审计',
          components: ['ACL 策略引擎', '统一审计表'],
        },
      ],
      stateMachines: [
        {
          id: 'sm-req',
          objectName: '业务单据',
          description: '核心受控单据全生命周期',
          states: ['草稿', '待审', '已批准', '已归档'],
          transitions: [
            { from: '草稿', to: '待审', trigger: '提交审核', guard: '必填契约校验通过' },
            { from: '待审', to: '已批准', trigger: '审批通过', guard: '审批人不得与提交人为同一人' },
          ],
          invariants: ['已归档单据禁止原地修改正文', '每次状态跃迁必在同事务写入审计条目'],
        },
      ],
      dataBoundaries: [
        {
          id: 'db-1',
          objectName: '立项主档',
          singleSourceOfTruth: '计划业务台',
          readonlyConsumers: ['质量复核台', '总览分析台'],
          contract: '下游仅通过只读聚合视图消费，严禁跨台直接写回',
        },
      ],
      permissionMatrix: {
        rows: [
          {
            role: '常规成员',
            objectName: '业务单据',
            read: '所属空间',
            write: '本人草稿',
            approve: '禁止',
            export: '脱敏摘要',
            personalApi: '仅本人待办',
          },
          {
            role: '复核审批人',
            objectName: '业务单据',
            read: '授权业务域',
            write: '审批意见',
            approve: '允许（非本人提交）',
            export: '允许（留痕）',
            personalApi: '仅本人待审',
          },
        ],
        securityGuards: [
          '公开仓严禁出现组织私有标识与生产凭据',
          '所有写操作必须走命名动作并校验宿主成员身份',
        ],
      },
      qualityBaselines: [
        {
          id: 'qb-1',
          dimension: '客户端包体预算',
          targetOrRule: 'workbench-shell 主包增量必须为 0 字节',
          fallbackOrRollback: '蓝图模块强制走独立子路径按需加载，超限立即阻断合入',
        },
      ],
      adrs: [
        {
          id: 'adr-1',
          topic: '蓝图组件采用独立子路径导出',
          decision: '通过 ./blueprint 与 ./blueprint.css 独立导出，不进入主入口与 patterns.css',
          rejectedAlternatives: '否决顶层重导出方案：会向未引用蓝图的壳层主包注入冗余体积并触发 bundle-budget 失败',
        },
      ],
      trimmed: [
        '永久不在公开蓝图中展示具体数据库字段清单与类图',
        '永久不内置服务器内网运维拓扑与凭据配置',
      ],
    },
  }
}

describe('SystemBlueprintView & Gate Logic', () => {
  it('enforces evidence and 4-section contract downgrade gate strictly', () => {
    const spec = buildSampleSpec()
    const closedNode = spec.nodes[0]!.children![0]!.children![0]!
    const noEvidenceNode = spec.nodes[0]!.children![0]!.children![1]!
    const partialContractNode = spec.nodes[1]!.children![0]!.children![0]!

    const closedGate = evaluateLeafGateStatus(closedNode)
    expect(closedGate.effectiveStatus).toBe('closed')
    expect(closedGate.downgraded).toBe(false)
    expect(closedGate.benchmarkMet).toBe(true)
    expect(closedGate.gen3BenchmarkCount).toBe(2)

    const noEvGate = evaluateLeafGateStatus(noEvidenceNode)
    expect(noEvGate.effectiveStatus).toBe('needs_evidence')
    expect(noEvGate.downgraded).toBe(true)
    expect(noEvGate.hasCompleteContract).toBe(true)
    expect(noEvGate.hasEvidence).toBe(false)
    expect(noEvGate.benchmarkMet).toBe(false)

    const partialGate = evaluateLeafGateStatus(partialContractNode)
    expect(partialGate.effectiveStatus).toBe('needs_evidence')
    expect(partialGate.downgraded).toBe(true)
    expect(partialGate.missingContractSections).toEqual(['前置条件与验收步骤'])

    const summary = summarizeBlueprintMetrics(spec.nodes)
    expect(summary.totalLeaves).toBe(3)
    expect(summary.closedWithEvidence).toBe(1)
    expect(summary.needsEvidence).toBe(2)
    expect(summary.downgradedCount).toBe(2)
    expect(summary.completeContractCount).toBe(2)
    expect(summary.benchmarkFullyMetCount).toBe(1)
    expect(summary.benchmarkCoveredCount).toBe(2)
  })

  it('renders 3 plain-text tabs with zero icons/badges and interactive domain topology', async () => {
    const user = userEvent.setup()
    render(<SystemBlueprintView spec={buildSampleSpec()} />)

    const tablist = screen.getByRole('tablist', { name: '系统蓝图视图' })
    const tabs = within(tablist).getAllByRole('tab')
    expect(tabs.map(t => t.textContent)).toEqual(['业务全景', '功能地图', '系统架构'])
    for (const tab of tabs) {
      expect(tab.querySelector('svg')).toBeNull()
      expect(tab.children.length).toBe(0)
    }

    // KPI cards & consistent benchmark standard
    expect(screen.getByText('已完成并有验证材料')).toBeTruthy()
    expect(screen.getByText('验收说明完整')).toBeTruthy()
    expect(screen.getByText('参考标杆达标')).toBeTruthy()
    expect(screen.getByText('界面形式符合规范')).toBeTruthy()
    expect(screen.getByText(/至少参考 2 个云原生产品（已有标杆 2 \/ 3）/)).toBeTruthy()
    expect(screen.getByText('标记完成但未达标 2 项')).toBeTruthy()

    // Topology default: zero selection & no detail panel
    expect(document.querySelector('[data-bp-topology-detail="true"]')).toBeNull()
    const execNode = screen.getByRole('button', { name: /执行交付域/ })
    await user.click(execNode)

    expect(execNode.getAttribute('data-relation')).toBe('selected')
    expect(screen.getByRole('button', { name: /需求受理域/ }).getAttribute('data-relation')).toBe('upstream')
    expect(screen.getByRole('button', { name: /质量复核域/ }).getAttribute('data-relation')).toBe('downstream')
    expect(document.querySelector('[data-bp-topology-detail="true"]')).not.toBeNull()

    // Clicking again restores default unselected state
    await user.click(execNode)
    expect(execNode.getAttribute('data-relation')).toBe('idle')
    expect(document.querySelector('[data-bp-topology-detail="true"]')).toBeNull()
  })

  it('renders Feature Map without outline-number column, keeps every column stable on drawer open, and displays 4-section contract', async () => {
    const user = userEvent.setup()
    render(<SystemBlueprintView spec={buildSampleSpec()} defaultTab="map" />)

    // Verify zero native <select> elements
    expect(document.querySelector('select')).toBeNull()

    // Verify 5 exact columns and NO 大纲号 column
    const headers = screen.getAllByRole('columnheader').map(h => h.textContent)
    expect(headers).toEqual(['功能', '界面形式 / 验收说明', '页签', '验收状态', '参考标杆'])
    expect(headers).not.toContain('大纲号')

    // Collapse to level 2 hides atomic leaves; Expand all restores them
    await user.click(screen.getByRole('button', { name: '收至二级' }))
    expect(screen.queryByText('需求建档与分派')).toBeNull()
    expect(screen.getByText('需求分诊模块')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: '展开全部' }))
    expect(screen.getByText('需求建档与分派')).toBeTruthy()

    // Click downgraded feature -> opens the overlay drawer with amber banner; the table never reflows
    await user.click(screen.getByText('重复需求智能合并'))
    expect(screen.getAllByRole('columnheader').map(h => h.textContent)).toEqual(headers)

    const drawer = screen.getByLabelText('功能详情抽屉')
    expect(within(drawer).getByText('功能', { selector: '.sw-bp-level-badge' })).toBeTruthy()
    expect(within(drawer).getByText('需求受理域 / 需求分诊模块')).toBeTruthy()
    expect(drawer.querySelector('[data-bp-gate-status="needs_evidence"]')).not.toBeNull()
    expect(within(drawer).getByText('可见的结果')).toBeTruthy()
    expect(within(drawer).getByText('使用入口')).toBeTruthy()
    expect(within(drawer).getByText('前置条件与验收步骤')).toBeTruthy()
    expect(within(drawer).getByText('已知问题与注意事项')).toBeTruthy()

    // Switch to sibling closed feature via 同模块功能 tab
    await user.click(within(drawer).getByRole('tab', { name: '同模块功能' }))
    await user.click(within(drawer).getByRole('button', { name: /需求建档与分派/ }))
    expect(drawer.querySelector('[data-bp-gate-status="closed"]')).not.toBeNull()

    // Switch to 参考标杆 tab & open Lightbox
    await user.click(within(drawer).getByRole('tab', { name: '参考标杆' }))
    await user.click(within(drawer).getByRole('button', { name: /放大查看 Linear 标杆截图/ }))
    expect(screen.getByRole('dialog', { name: '图片预览：Linear' })).toBeTruthy()
  })

  it('switches to Architecture tab and renders all 6 declarative engineering blocks', async () => {
    const user = userEvent.setup()
    render(<SystemBlueprintView spec={buildSampleSpec()} />)

    await user.click(screen.getByRole('tab', { name: '系统架构' }))
    const panel = document.querySelector('[data-bp-panel="architecture"]')!
    expect(panel).not.toBeNull()

    expect(panel.querySelector('[data-bp-arch-block="layers"]')).not.toBeNull()
    expect(panel.querySelector('[data-bp-arch-block="stateMachines"]')).not.toBeNull()
    expect(panel.querySelector('[data-bp-arch-block="dataBoundaries"]')).not.toBeNull()
    expect(panel.querySelector('[data-bp-arch-block="permissionMatrix"]')).not.toBeNull()
    expect(panel.querySelector('[data-bp-arch-block="qualityBaselines"]')).not.toBeNull()
    expect(panel.querySelector('[data-bp-arch-block="adrs"]')).not.toBeNull()

    expect(screen.getByText('系统分层')).toBeTruthy()
    expect(screen.getByText('核心对象与状态流转')).toBeTruthy()
    expect(screen.getByText('数据归属与流向')).toBeTruthy()
    expect(screen.getByText('角色权限与数据隔离')).toBeTruthy()
    expect(screen.getByText('质量要求与应急方案')).toBeTruthy()
    expect(screen.getByText('关键决策与不做的事')).toBeTruthy()
    expect(screen.getByText('已归档单据禁止原地修改正文')).toBeTruthy()
    expect(screen.getByText('永久不在公开蓝图中展示具体数据库字段清单与类图')).toBeTruthy()
  })

  it('resets drawer, search filter and lightbox state automatically when spec changes', async () => {
    const user = userEvent.setup()
    const specA = buildSampleSpec('spec-a', '工作台 A 蓝图')
    const specB = buildSampleSpec('spec-b', '工作台 B 蓝图')

    const { rerender } = render(<SystemBlueprintView spec={specA} defaultTab="map" />)

    // Type search query, open drawer, open lightbox
    const searchInput = screen.getByRole('searchbox', { name: '搜索功能地图' }) as HTMLInputElement
    await user.type(searchInput, '建档')
    expect(searchInput.value).toBe('建档')

    await user.click(screen.getByText('需求建档与分派'))
    const drawer = screen.getByLabelText('功能详情抽屉')
    await user.click(within(drawer).getByRole('tab', { name: '参考标杆' }))
    await user.click(within(drawer).getByRole('button', { name: /放大查看 Linear 标杆截图/ }))
    expect(screen.getByRole('dialog')).toBeTruthy()

    // Switch spec prop -> drawer, search filter, and lightbox must all reset cleanly
    rerender(<SystemBlueprintView spec={specB} defaultTab="map" />)
    expect(screen.queryByLabelText('功能详情抽屉')).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect((screen.getByRole('searchbox', { name: '搜索功能地图' }) as HTMLInputElement).value).toBe('')
    expect(screen.getByText('工作台 B 蓝图')).toBeTruthy()
  })

  it('formats 4-level hierarchy badges and supports collapse to level 2 / level 3 / expand all', async () => {
    expect(formatLevelBadge(0, false)).toBe('业务域')
    expect(formatLevelBadge(1, false)).toBe('模块')
    expect(formatLevelBadge(2, false)).toBe('功能组')
    expect(formatLevelBadge(2, true)).toBe('功能')
    expect(formatLevelBadge(3, true)).toBe('功能')
    expect(formatLevelBadge(3, false)).toBe('子功能组')

    const user = userEvent.setup()
    const fourLevelSpec: BlueprintWorkbenchSpec = {
      id: 'spec-4level',
      title: '四级蓝图测试',
      gatePolicy: 'pstack-v2',
      nodes: [
        {
          id: 'd1',
          title: '研发交付域',
          children: [
            {
              id: 'm1',
              title: '需求管理模块',
              children: [
                {
                  id: 'f1',
                  title: '需求建档功能域',
                  children: [
                    {
                      id: 'a1',
                      title: '表单校验并写入审计',
                      viewForm: '右侧抽屉',
                      tabs: ['详情'],
                      status: 'done',
                      contract: {
                        observableBehaviors: ['提交后列表更新'],
                        userEntrypoints: ['新建按钮'],
                        preconditionsAndSteps: ['填写标题提交'],
                        knownPitfallsAndRedlines: ['不可跳过乐观锁'],
                      },
                      evidences: [{ id: 'e-1', title: '实机截图', kind: 'screenshot' }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    }

    render(<SystemBlueprintView spec={fourLevelSpec} defaultTab="map" />)

    // All 4 levels visible initially
    expect(screen.getByText('研发交付域')).toBeTruthy()
    expect(screen.getByText('需求管理模块')).toBeTruthy()
    expect(screen.getByText('需求建档功能域')).toBeTruthy()
    expect(screen.getByText('表单校验并写入审计')).toBeTruthy()
    expect(screen.getByText('功能组')).toBeTruthy()

    // Collapse to level 3: shows depth 0, 1, 2; hides depth 3 atomic leaf
    await user.click(screen.getByRole('button', { name: '收至三级' }))
    expect(screen.getByText('需求建档功能域')).toBeTruthy()
    expect(screen.queryByText('表单校验并写入审计')).toBeNull()

    // Collapse to level 2: shows depth 0, 1; hides depth 2 and 3
    await user.click(screen.getByRole('button', { name: '收至二级' }))
    expect(screen.getByText('需求管理模块')).toBeTruthy()
    expect(screen.queryByText('需求建档功能域')).toBeNull()
    expect(screen.queryByText('表单校验并写入审计')).toBeNull()

    // Expand all restores depth 2 and 3
    await user.click(screen.getByRole('button', { name: '展开全部' }))
    expect(screen.getByText('需求建档功能域')).toBeTruthy()
    expect(screen.getByText('表单校验并写入审计')).toBeTruthy()
  })

  it('evaluates L0-L3 evidence tiers, unit_only non-green rule, strictPstackGate and isStale downgrade', () => {
    const completeContract = {
      observableBehaviors: ['行为可观测'],
      userEntrypoints: ['主入口'],
      preconditionsAndSteps: ['执行步骤'],
      knownPitfallsAndRedlines: ['防回归红线'],
    }

    const l0Node: BlueprintFeatureNode = {
      id: 'n-l0',
      title: '无实证节点',
      status: 'done',
      contract: completeContract,
      evidences: [],
    }
    const l1ImplicitNode: BlueprintFeatureNode = {
      id: 'n-l1-implicit',
      title: '仅单测推导节点',
      status: 'done',
      contract: completeContract,
      evidences: [{ id: 'u1', title: 'vitest 单测', kind: 'unit' }],
    }
    const l1ExplicitNode: BlueprintFeatureNode = {
      id: 'n-l1-explicit',
      title: '显式 L1 节点',
      status: 'done',
      evidenceTier: 'L1',
      contract: completeContract,
      evidences: [{ id: 'u2', title: 'vitest 单测', kind: 'unit' }],
    }
    const l2Node: BlueprintFeatureNode = {
      id: 'n-l2',
      title: '真机实驱节点',
      status: 'done',
      contract: completeContract,
      evidences: [{ id: 'e2e-1', title: '真机 Playwright', kind: 'real_driver' }],
    }
    const l3Node: BlueprintFeatureNode = {
      id: 'n-l3',
      title: '形式化不变式节点',
      status: 'verified',
      contract: completeContract,
      evidences: [{ id: 'inv-1', title: '不变量与变异测试', kind: 'invariant' }],
    }
    const staleNode: BlueprintFeatureNode = {
      id: 'n-stale',
      title: '源码漂移节点',
      status: 'done',
      verifiedCommit: 'ab956168',
      coveredPaths: ['packages/workbench-kit/src/blueprint/gate.ts'],
      isStale: true,
      contract: completeContract,
      evidences: [{ id: 's-1', title: '旧版真机截图', kind: 'screenshot' }],
    }

    expect(inferEvidenceTier(l0Node)).toBe('L0')
    expect(inferEvidenceTier(l1ImplicitNode)).toBe('L1')
    expect(inferEvidenceTier(l1ExplicitNode)).toBe('L1')
    expect(inferEvidenceTier(l2Node)).toBe('L2')
    expect(inferEvidenceTier(l3Node)).toBe('L3')

    // L0 downgrades
    const l0Gate = evaluateLeafGateStatus(l0Node)
    expect(l0Gate.evidenceTier).toBe('L0')
    expect(l0Gate.effectiveStatus).toBe('needs_evidence')
    expect(l0Gate.verificationStatus).toBe('needs_evidence')
    expect(l0Gate.downgraded).toBe(true)

    // L1 implicit: legacy keeps effectiveStatus='closed' for RD compatibility, but verificationStatus is ALWAYS 'unit_only'
    const l1LegacyGate = evaluateLeafGateStatus(l1ImplicitNode)
    expect(l1LegacyGate.evidenceTier).toBe('L1')
    expect(l1LegacyGate.verificationStatus).toBe('unit_only')
    expect(l1LegacyGate.effectiveStatus).toBe('closed')
    expect(l1LegacyGate.downgraded).toBe(false)

    // L1 implicit under strictPstackGate=true downgrades effectiveStatus to needs_evidence
    const l1StrictGate = evaluateLeafGateStatus(l1ImplicitNode, { strictPstackGate: true })
    expect(l1StrictGate.verificationStatus).toBe('unit_only')
    expect(l1StrictGate.effectiveStatus).toBe('needs_evidence')
    expect(l1StrictGate.downgraded).toBe(true)

    // L1 explicit always downgrades effectiveStatus even without strictPstackGate
    const l1ExplicitGate = evaluateLeafGateStatus(l1ExplicitNode)
    expect(l1ExplicitGate.verificationStatus).toBe('unit_only')
    expect(l1ExplicitGate.effectiveStatus).toBe('needs_evidence')
    expect(l1ExplicitGate.downgraded).toBe(true)

    // L2 -> closed, L3 -> invariant_proven
    const l2Gate = evaluateLeafGateStatus(l2Node)
    expect(l2Gate.verificationStatus).toBe('closed')
    expect(l2Gate.effectiveStatus).toBe('closed')

    const l3Gate = evaluateLeafGateStatus(l3Node)
    expect(l3Gate.verificationStatus).toBe('invariant_proven')
    expect(l3Gate.effectiveStatus).toBe('closed')

    // Stale -> verificationStatus='stale' and forcibly downgrades done/verified
    const staleGate = evaluateLeafGateStatus(staleNode)
    expect(staleGate.isStale).toBe(true)
    expect(staleGate.verificationStatus).toBe('stale')
    expect(staleGate.effectiveStatus).toBe('needs_evidence')
    expect(staleGate.downgraded).toBe(true)

    // Labels
    expect(formatVerificationStatusLabel('invariant_proven')).toBe('已验证')
    expect(formatVerificationStatusLabel('unit_only')).toBe('待实际验证')
    expect(formatVerificationStatusLabel('stale')).toBe('需重新验证')
    expect(formatEvidenceTierLabel('L0')).toBe('暂无验证材料')
    expect(formatEvidenceTierLabel('L3')).toBe('关键规则严格验证')

    // Metrics summary with strictPstackGate
    const nodes = [l0Node, l1ImplicitNode, l1ExplicitNode, l2Node, l3Node, staleNode]
    const strictSummary = summarizeBlueprintMetrics(nodes, { strictPstackGate: true })
    expect(strictSummary.totalLeaves).toBe(6)
    expect(strictSummary.l0Count).toBe(1)
    expect(strictSummary.l1UnitOnlyCount).toBe(2)
    expect(strictSummary.l2RealDriverCount).toBe(2)
    expect(strictSummary.l3InvariantCount).toBe(1)
    expect(strictSummary.staleCount).toBe(1)
    expect(strictSummary.closedWithEvidence).toBe(2)
    expect(strictSummary.needsEvidence).toBe(4)

    // Filter by unit_only and stale
    expect(filterBlueprintTree(nodes, '', 'unit_only').map(n => n.id)).toEqual([
      'n-l1-implicit',
      'n-l1-explicit',
    ])
    expect(filterBlueprintTree(nodes, '', 'stale').map(n => n.id)).toEqual(['n-stale'])
  })

  it('renders pstack-v2 badges (non-green unit_only, stale) and drawer entryCoverage / personaMatrix / verifiedCommit', async () => {
    const user = userEvent.setup()
    const completeContract = {
      observableBehaviors: ['创建后立即入库并回显'],
      userEntrypoints: ['页面主按钮', '右侧抽屉'],
      preconditionsAndSteps: ['以管理员登录后执行写入并二读校验'],
      knownPitfallsAndRedlines: ['严禁未授权成员越权写入'],
    }

    const pstackSpec: BlueprintWorkbenchSpec = {
      id: 'spec-pstack-v2',
      title: 'pstack-v2 四级实证蓝图',
      gatePolicy: 'pstack-v2',
      nodes: [
        {
          id: 'dom-1',
          title: '核心域',
          children: [
            {
              id: 'mod-1',
              title: '权限与写入模块',
              children: [
                {
                  id: 'feat-unit-only',
                  title: '单测覆盖未实拍功能',
                  viewForm: '列表',
                  tabs: ['全部'],
                  status: 'done',
                  contract: completeContract,
                  evidences: [{ id: 'ev-u', title: '单测通过', kind: 'unit' }],
                },
                {
                  id: 'feat-stale-rich',
                  title: '权限变更与审计写入',
                  viewForm: '列表 + 抽屉',
                  tabs: ['权限'],
                  status: 'done',
                  evidenceTier: 'L2',
                  verifiedCommit: 'ab956168',
                  coveredPaths: [
                    'packages/workbench-kit/src/blueprint/gate.ts',
                    'packages/workbench-kit/src/blueprint/FeatureMapTab.tsx',
                  ],
                  isStale: true,
                  entryCoverage: {
                    page: '/blueprint 功能地图页',
                    drawer: '右侧详情抽屉契约页签',
                    detail: '权限策略详情视图',
                    mcp: 'blueprint_query_node',
                    sync: '离线增量同步校验',
                  },
                  personaMatrix: [
                    {
                      persona: 'admin',
                      expected: '允许配置权限并写入审计',
                      actual: '200 OK 且审计表新增一条记录',
                      passed: true,
                    },
                    {
                      persona: 'member',
                      expected: '仅允许只读查看，写操作返回 403',
                      actual: '返回 403 FORBIDDEN',
                      passed: true,
                    },
                    {
                      persona: 'anonymous_or_denied',
                      expected: '重定向至登录或拒绝访问',
                      actual: '返回 401 UNAUTHORIZED',
                      passed: true,
                    },
                  ],
                  contract: completeContract,
                  evidences: [{ id: 'ev-s', title: '2× 实拍截图', kind: 'screenshot' }],
                },
              ],
            },
          ],
        },
      ],
    }

    render(<SystemBlueprintView spec={pstackSpec} defaultTab="map" />)

    // Verify unit_only badge is amber (data-tone="unit"), NEVER green (data-tone="closed")
    const unitBadge = screen.getByText('待实际验证')
    expect(unitBadge.getAttribute('data-tone')).toBe('unit')
    expect(unitBadge.getAttribute('data-tone')).not.toBe('closed')

    // Verify stale badge is red-orange (data-tone="stale")
    const staleBadge = screen.getByText('需重新验证')
    expect(staleBadge.getAttribute('data-tone')).toBe('stale')

    // Open drawer for stale rich feature -> verify verifiedCommit, coveredPaths, stale alert, entryCoverage, personaMatrix
    await user.click(screen.getByText('权限变更与审计写入'))
    const drawer = screen.getByLabelText('功能详情抽屉')

    expect(drawer.querySelector('[data-bp-stale-alert="true"]')).not.toBeNull()
    expect(within(drawer).getByText('代码已改动')).toBeTruthy()
    expect(within(drawer).getByText('ab956168')).toBeTruthy()
    expect(within(drawer).getByText('packages/workbench-kit/src/blueprint/gate.ts')).toBeTruthy()
    expect(within(drawer).getByText('实际操作验证')).toBeTruthy()

    const entrySection = drawer.querySelector('[data-bp-entry-coverage="true"]') as HTMLElement
    expect(entrySection).not.toBeNull()
    expect(within(entrySection).getByText('/blueprint 功能地图页')).toBeTruthy()
    expect(within(entrySection).getByText('blueprint_query_node')).toBeTruthy()
    expect(within(entrySection).getByText('离线增量同步校验')).toBeTruthy()

    const personaSection = drawer.querySelector('[data-bp-persona-matrix="true"]') as HTMLElement
    expect(personaSection).not.toBeNull()
    expect(within(personaSection).getByText('管理员')).toBeTruthy()
    expect(within(personaSection).getByText('常规成员')).toBeTruthy()
    expect(within(personaSection).getByText('未登录或无权限')).toBeTruthy()
    expect(within(personaSection).getByText('200 OK 且审计表新增一条记录')).toBeTruthy()
  })

  it('omits grid-like vertical guide lines, renders compact leaf dots, and resets drawer body scroll on node or tab change', async () => {
    const user = userEvent.setup()
    const { container } = render(<SystemBlueprintView spec={buildSampleSpec()} defaultTab="map" />)

    // No vertical guide lines or legacy wide leaf spacers
    expect(container.querySelectorAll('.sw-bp-guide-line').length).toBe(0)
    expect(container.querySelectorAll('.sw-bp-guides').length).toBe(0)
    expect(container.querySelectorAll('.sw-bp-leaf-spacer').length).toBe(0)

    // Leaf rows render compact .sw-bp-leaf-dot; branch rows render .sw-bp-tree-toggle
    const leafRows = container.querySelectorAll('.sw-bp-tree-row[data-leaf="true"]')
    expect(leafRows.length).toBe(3)
    for (const row of Array.from(leafRows)) {
      expect(row.querySelector('.sw-bp-leaf-dot')).not.toBeNull()
      expect(row.querySelector('.sw-bp-tree-toggle')).toBeNull()
    }
    const branchRows = container.querySelectorAll('.sw-bp-tree-row[data-leaf="false"]')
    expect(branchRows.length).toBeGreaterThan(0)
    for (const row of Array.from(branchRows)) {
      expect(row.querySelector('.sw-bp-tree-toggle')).not.toBeNull()
      expect(row.querySelector('.sw-bp-leaf-dot')).toBeNull()
    }

    // Open drawer, simulate scroll down, then switch drawer tab -> scrollTop resets to 0
    await user.click(screen.getByText('需求建档与分派'))
    const drawer = screen.getByLabelText('功能详情抽屉')
    const drawerBody = drawer.querySelector('.sw-bp-drawer-body') as HTMLDivElement
    expect(drawerBody).not.toBeNull()

    drawerBody.scrollTop = 240
    expect(drawerBody.scrollTop).toBe(240)

    await user.click(within(drawer).getByRole('tab', { name: '参考标杆' }))
    expect(drawerBody.scrollTop).toBe(0)

    // Scroll down again, then switch to another node -> scrollTop resets to 0
    drawerBody.scrollTop = 180
    expect(drawerBody.scrollTop).toBe(180)

    await user.click(screen.getByText('重复需求智能合并'))
    expect(drawerBody.scrollTop).toBe(0)
  })

  it('evaluates benchmark screenshot metrics, URL safety, requireBenchmarkScreenshot option, and backward compatibility', () => {
    expect(isSafeBlueprintImageUrl('/assets/bench/frame-01.png')).toBe(true)
    expect(isSafeBlueprintImageUrl('https://cdn.example.org/frames/01.webp')).toBe(true)
    expect(isSafeBlueprintImageUrl('data:image/png;base64,iVBORw0KGgo=')).toBe(true)
    expect(isSafeBlueprintImageUrl('javascript:alert(1)')).toBe(false)
    expect(isSafeBlueprintImageUrl('   ')).toBe(false)
    expect(isSafeBlueprintImageUrl('')).toBe(false)
    expect(isSafeBlueprintImageUrl('//evil.example.org/x.png')).toBe(false)
    expect(isSafeBlueprintImageUrl('http://insecure.example.org/x.png')).toBe(false)

    expect(isSafeExternalHttpsUrl('https://video.example.org/watch?v=demo&t=222')).toBe(true)
    expect(isSafeExternalHttpsUrl('javascript:alert(1)')).toBe(false)
    expect(isSafeExternalHttpsUrl('http://video.example.org/watch?v=demo')).toBe(false)

    expect(formatBenchmarkSourceLabel('video_frame')).toBe('官方视频抽帧')
    expect(formatBenchmarkSourceLabel('live_capture')).toBe('真实界面截图')
    expect(formatBenchmarkSourceLabel('official_doc')).toBe('官方文档')

    const partialVisualNode: BlueprintFeatureNode = {
      id: 'feat-bench-partial',
      title: '部分截图标杆节点',
      benchmarks: [
        {
          id: 'bm-v1',
          era: 'gen3',
          product: 'CloudBench A',
          summary: '支持快捷命令分诊',
          sourceType: 'video_frame',
          timestamp: '03:42',
          imageUrl: '/assets/benchmarks/cloud-a-0342.png',
          videoUrl: 'https://video.example.org/watch?v=a&t=222',
        },
        {
          id: 'bm-v2',
          era: 'gen3',
          product: 'CloudBench B',
          summary: '仅文字描述或非法截图链接',
          imageUrl: 'javascript:alert(1)',
        },
      ],
    }

    const fullVisualNode: BlueprintFeatureNode = {
      id: 'feat-bench-full',
      title: '完整截图标杆节点',
      benchmarks: [
        {
          id: 'bm-f1',
          era: 'gen3',
          product: 'CloudBench C',
          summary: '视频抽帧实证 1',
          sourceType: 'video_frame',
          timestamp: '01:15',
          imageUrl: 'https://cdn.example.org/bench/c-0115.png',
        },
        {
          id: 'bm-f2',
          era: 'gen3',
          product: 'CloudBench D',
          summary: '真实界面截图实证 2',
          sourceType: 'live_capture',
          imageUrl: 'data:image/png;base64,iVBORw0KGgo=',
        },
      ],
    }

    // Default behavior remains 100% backward compatible (gen3BenchmarkCount >= 2 => benchmarkMet=true)
    const defaultPartial = evaluateLeafGateStatus(partialVisualNode)
    expect(defaultPartial.benchmarkCount).toBe(2)
    expect(defaultPartial.gen3BenchmarkCount).toBe(2)
    expect(defaultPartial.benchmarkScreenshotCount).toBe(1)
    expect(defaultPartial.gen3BenchmarkWithScreenshotCount).toBe(1)
    expect(defaultPartial.benchmarkVisualMet).toBe(false)
    expect(defaultPartial.benchmarkMet).toBe(true)

    // Strict requireBenchmarkScreenshot=true downgrades benchmarkMet when screenshots < target
    const strictPartial = evaluateLeafGateStatus(partialVisualNode, { requireBenchmarkScreenshot: true })
    expect(strictPartial.benchmarkVisualMet).toBe(false)
    expect(strictPartial.benchmarkMet).toBe(false)

    // Full visual node passes both default and strict modes
    const strictFull = evaluateLeafGateStatus(fullVisualNode, { requireBenchmarkScreenshot: true })
    expect(strictFull.benchmarkScreenshotCount).toBe(2)
    expect(strictFull.gen3BenchmarkWithScreenshotCount).toBe(2)
    expect(strictFull.benchmarkVisualMet).toBe(true)
    expect(strictFull.benchmarkMet).toBe(true)

    const summary = summarizeBlueprintMetrics([partialVisualNode, fullVisualNode])
    expect(summary.benchmarkCoveredCount).toBe(2)
    expect(summary.benchmarkFullyMetCount).toBe(2)
    expect(summary.benchmarkScreenshotCoveredCount).toBe(2)
    expect(summary.benchmarkVisualMetCount).toBe(1)

    const strictSummary = summarizeBlueprintMetrics([partialVisualNode, fullVisualNode], {
      requireBenchmarkScreenshot: true,
    })
    expect(strictSummary.benchmarkFullyMetCount).toBe(1)
    expect(strictSummary.benchmarkVisualMetCount).toBe(1)
  })

  it('renders benchmark video frame thumbnails, timestamps, safe external links, lightbox footer, missing-screenshot notice, and overview screenshot KPI', async () => {
    const user = userEvent.setup()
    const visualSpec: BlueprintWorkbenchSpec = {
      id: 'spec-bench-visual',
      title: '标杆视觉实证蓝图',
      nodes: [
        {
          id: 'dom-v',
          title: '标杆业务域',
          children: [
            {
              id: 'feat-visual-partial',
              title: '分诊队列视图',
              viewForm: '列表 + 抽屉',
              tabs: ['待分诊'],
              status: 'in_progress',
              benchmarks: [
                {
                  id: 'bm-safe-video',
                  era: 'gen3',
                  product: 'CloudBench Video',
                  summary: '官方演示视频抽帧展示快捷键分诊流',
                  caption: '分诊队列批量接收状态',
                  sourceType: 'video_frame',
                  timestamp: '03:42',
                  capturedAt: '2026-12-20',
                  imageUrl: 'data:image/png;base64,iVBORw0KGgo=',
                  videoUrl: 'https://video.example.org/watch?v=bench01&t=222',
                },
                {
                  id: 'bm-unsafe-and-missing',
                  era: 'gen3',
                  product: 'CloudBench NoShot',
                  summary: '缺少有效截图且包含不安全外链',
                  imageUrl: 'javascript:alert(1)',
                  videoUrl: 'javascript:alert(2)',
                  referenceUrl: 'http://insecure.example.org/doc',
                },
              ],
            },
            {
              id: 'feat-visual-complete',
              title: '里程碑甘特视图',
              viewForm: '甘特图',
              tabs: ['排程'],
              status: 'in_progress',
              benchmarks: [
                {
                  id: 'bm-ok-1',
                  era: 'gen3',
                  product: 'CloudBench Gantt A',
                  summary: '官方视频抽帧 1',
                  sourceType: 'video_frame',
                  timestamp: '01:08',
                  imageUrl: '/assets/bench/gantt-a.png',
                  videoUrl: 'https://video.example.org/watch?v=ganttA&t=68',
                },
                {
                  id: 'bm-ok-2',
                  era: 'gen3',
                  product: 'CloudBench Gantt B',
                  summary: '官方文档截图 2',
                  sourceType: 'official_doc',
                  imageUrl: 'https://cdn.example.org/bench/gantt-b.png',
                  referenceUrl: 'https://docs.example.org/gantt',
                },
              ],
            },
          ],
        },
      ],
    }

    render(<SystemBlueprintView spec={visualSpec} defaultTab="overview" />)

    // Overview KPI subtitle includes screenshot coverage count
    expect(screen.getByText(/有截图 2 \/ 2/)).toBeTruthy()

    // Switch to Feature Map and inspect partial screenshot feature
    await user.click(screen.getByRole('tab', { name: '功能地图' }))
    await user.click(screen.getByText('分诊队列视图'))
    const drawer = screen.getByLabelText('功能详情抽屉')
    await user.click(within(drawer).getByRole('tab', { name: '参考标杆' }))

    // Top summary bar honestly displays screenshot progress & missing screenshot badge
    const summaryBar = drawer.querySelector('[data-bp-bench-summary="true"]') as HTMLElement
    expect(summaryBar).not.toBeNull()
    expect(summaryBar.textContent).toContain('云原生产品 2/2 · 截图 1/2')
    expect(within(summaryBar).getByText('缺少截图')).toBeTruthy()

    // Safe video card shows source+timestamp badge, safe external link, and thumbnail
    const safeCard = drawer.querySelector('[data-bp-bench-card="bm-safe-video"]') as HTMLElement
    expect(safeCard).not.toBeNull()
    expect(within(safeCard).getByText('官方视频抽帧 · 03:42')).toBeTruthy()
    const cardLink = within(safeCard).getByRole('link', { name: '原视频 ↗' }) as HTMLAnchorElement
    expect(cardLink.href).toBe('https://video.example.org/watch?v=bench01&t=222')
    expect(cardLink.target).toBe('_blank')
    expect(cardLink.rel).toContain('noopener')
    expect(cardLink.rel).toContain('noreferrer')

    // Unsafe card blocks javascript: imageUrl & videoUrl and displays honest missing-screenshot notice
    const unsafeCard = drawer.querySelector('[data-bp-bench-card="bm-unsafe-and-missing"]') as HTMLElement
    expect(unsafeCard).not.toBeNull()
    expect(unsafeCard.querySelector('img')).toBeNull()
    expect(unsafeCard.querySelector('a')).toBeNull()
    expect(within(unsafeCard).getByText('暂无截图')).toBeTruthy()

    // Clicking thumbnail opens lightbox with source/timestamp and safe 原视频 ↗ link
    await user.click(within(safeCard).getByRole('button', { name: /放大查看 CloudBench Video 标杆截图/ }))
    const dialog = screen.getByRole('dialog', { name: '图片预览：CloudBench Video' })
    expect(within(dialog).getByText('官方视频抽帧 · 03:42')).toBeTruthy()
    const lightboxLink = within(dialog).getByRole('link', { name: '原视频 ↗' }) as HTMLAnchorElement
    expect(lightboxLink.href).toBe('https://video.example.org/watch?v=bench01&t=222')
    expect(lightboxLink.target).toBe('_blank')
    expect(lightboxLink.rel).toContain('noopener')
    await user.click(within(dialog).getByRole('button', { name: '关闭预览' }))

    // Image load error falls back gracefully in card
    const thumbImg = safeCard.querySelector('img') as HTMLImageElement
    fireEvent.error(thumbImg)
    expect(within(safeCard).getByText(/截图加载失败/)).toBeTruthy()

    // Switch to complete visual feature -> summary shows 已达标 (no 缺少截图)
    await user.click(screen.getByText('里程碑甘特视图'))
    await user.click(within(drawer).getByRole('tab', { name: '参考标杆' }))
    const completeSummary = drawer.querySelector('[data-bp-bench-summary="true"]') as HTMLElement
    expect(completeSummary.textContent).toContain('云原生产品 2/2 · 截图 2/2')
    expect(within(completeSummary).getByText('已达标')).toBeTruthy()
    expect(within(completeSummary).queryByText('缺少截图')).toBeNull()
  })

  it('fetches same-origin /api/ blueprint assets with auth headers, renders thumbnail & lightbox via blob URL, revokes on close/unmount, and keeps external https:// native', async () => {
    const user = userEvent.setup()
    const apiAssetUrl = '/api/workbenchShell:blueprintAsset?workbench=sample&file=demo.webp'
    const externalUrl = 'https://example.com/bench/external-demo.webp'

    expect(isAuthenticatedBlueprintApiUrl(apiAssetUrl)).toBe(true)
    expect(isAuthenticatedBlueprintApiUrl('/api/../secret.png')).toBe(false)
    expect(isAuthenticatedBlueprintApiUrl('/api//evil.example.com/x.png')).toBe(false)
    expect(isAuthenticatedBlueprintApiUrl('/api/workbenchShell:blueprintAsset\nX-Inject: 1')).toBe(false)
    expect(isAuthenticatedBlueprintApiUrl(externalUrl)).toBe(false)

    localStorage.setItem('NOCOBASE_TOKEN', 'synthetic-bearer-token')
    localStorage.setItem('NOCOBASE_ROLE', 'workbench_member')

    let blobSeq = 0
    const origCreateObjectURL = URL.createObjectURL
    const origRevokeObjectURL = URL.revokeObjectURL
    const createObjectURLSpy = vi.fn(() => {
      blobSeq += 1
      return `blob:https://example.com/bp-asset-${blobSeq}`
    })
    const revokeObjectURLSpy = vi.fn()
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: createObjectURLSpy,
    })
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: revokeObjectURLSpy,
    })

    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => ({
      ok: true,
      status: 200,
      blob: async () => new Blob([new Uint8Array([82, 73, 70, 70])], { type: 'image/webp' }),
    }))
    vi.stubGlobal('fetch', fetchMock)

    const authSpec: BlueprintWorkbenchSpec = {
      id: 'spec-auth-img',
      title: '受控鉴权截图蓝图',
      nodes: [
        {
          id: 'dom-auth',
          title: '核心业务域',
          children: [
            {
              id: 'feat-auth-img',
              title: '受控标杆截图查看',
              viewForm: '列表 + 抽屉',
              tabs: ['概览'],
              status: 'done',
              contract: {
                observableBehaviors: ['鉴权拉取同源标杆截图并支持灯箱放大'],
                userEntrypoints: ['功能地图右侧抽屉'],
                preconditionsAndSteps: ['登录态打开标杆实证页签并点击缩略图'],
                knownPitfallsAndRedlines: ['严禁在 URL 查询串中拼接 token'],
              },
              evidences: [
                {
                  id: 'ev-auth-1',
                  title: '同源受控实证图',
                  kind: 'screenshot',
                  imageUrl: apiAssetUrl,
                },
              ],
              benchmarks: [
                {
                  id: 'bm-auth-api',
                  era: 'gen3',
                  product: 'CloudBench Auth',
                  summary: '同源受控 API 标杆截图',
                  imageUrl: apiAssetUrl,
                },
                {
                  id: 'bm-external-https',
                  era: 'gen3',
                  product: 'CloudBench External',
                  summary: '外部 HTTPS 公开截图',
                  imageUrl: externalUrl,
                },
              ],
            },
          ],
        },
      ],
    }

    try {
      const { unmount } = render(<SystemBlueprintView spec={authSpec} defaultTab="map" />)

      await user.click(screen.getByText('受控标杆截图查看'))
      const drawer = screen.getByLabelText('功能详情抽屉')

      // Evidence thumbnail under contract tab fetches /api/ with auth headers
      await waitFor(() => {
        const evImg = drawer.querySelector('img[alt="同源受控实证图"]') as HTMLImageElement | null
        expect(evImg).not.toBeNull()
        expect(evImg?.getAttribute('src')).toBe('blob:https://example.com/bp-asset-1')
      })

      // Switch to benchmarks tab -> unmounts contract tab (revoking blob-1), fetches benchmark /api/ (blob-2), external https stays native
      await user.click(within(drawer).getByRole('tab', { name: '参考标杆' }))

      await waitFor(() => {
        expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:https://example.com/bp-asset-1')
      })

      const authCard = drawer.querySelector('[data-bp-bench-card="bm-auth-api"]') as HTMLElement
      await waitFor(() => {
        const thumbImg = authCard.querySelector('img[alt="CloudBench Auth"]') as HTMLImageElement | null
        expect(thumbImg).not.toBeNull()
        expect(thumbImg?.getAttribute('src')).toBe('blob:https://example.com/bp-asset-2')
      })

      // External https://example.com/... renders native <img src> without triggering fetch
      const externalCard = drawer.querySelector('[data-bp-bench-card="bm-external-https"]') as HTMLElement
      const externalImg = externalCard.querySelector('img[alt="CloudBench External"]') as HTMLImageElement | null
      expect(externalImg).not.toBeNull()
      expect(externalImg?.getAttribute('src')).toBe(externalUrl)
      expect(fetchMock).toHaveBeenCalledTimes(2)

      // Verify fetch arguments: same-origin, Bearer token, X-Role, and URL never contains token
      for (const [reqUrl, reqInit] of fetchMock.mock.calls) {
        expect(reqUrl).toBe(apiAssetUrl)
        expect(String(reqUrl)).not.toContain('synthetic-bearer-token')
        expect(reqInit?.method).toBe('GET')
        expect(reqInit?.credentials).toBe('same-origin')
        expect(reqInit?.signal).toBeInstanceOf(AbortSignal)
        const headers = reqInit?.headers as Record<string, string>
        expect(headers.Authorization).toBe('Bearer synthetic-bearer-token')
        expect(headers['X-Role']).toBe('workbench_member')
      }

      // Open Lightbox -> fetches /api/ for full-size image (blob-3)
      await user.click(within(authCard).getByRole('button', { name: /放大查看 CloudBench Auth 标杆截图/ }))
      const dialog = screen.getByRole('dialog', { name: '图片预览：CloudBench Auth' })
      await waitFor(() => {
        const fullImg = dialog.querySelector('img[alt="CloudBench Auth"]') as HTMLImageElement | null
        expect(fullImg).not.toBeNull()
        expect(fullImg?.getAttribute('src')).toBe('blob:https://example.com/bp-asset-3')
      })
      expect(createObjectURLSpy).toHaveBeenCalledTimes(3)

      // Close Lightbox -> revokes lightbox blob URL immediately
      await user.click(within(dialog).getByRole('button', { name: '关闭预览' }))
      await waitFor(() => {
        expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:https://example.com/bp-asset-3')
      })

      // Unmount view -> revokes remaining thumbnail blob URL
      unmount()
      expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:https://example.com/bp-asset-2')
    } finally {
      localStorage.removeItem('NOCOBASE_TOKEN')
      localStorage.removeItem('NOCOBASE_ROLE')
      Object.defineProperty(URL, 'createObjectURL', {
        configurable: true,
        writable: true,
        value: origCreateObjectURL,
      })
      Object.defineProperty(URL, 'revokeObjectURL', {
        configurable: true,
        writable: true,
        value: origRevokeObjectURL,
      })
    }
  })

  it('falls back gracefully to error notice when authenticated /api/ image returns 401 or 404', async () => {
    const user = userEvent.setup()
    const api401Url = '/api/workbenchShell:blueprintAsset?workbench=sample&file=unauthorized.webp'
    const api404Url = '/api/workbenchShell:blueprintAsset?workbench=sample&file=missing.webp'

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      const status = url.includes('unauthorized') ? 401 : 404
      return {
        ok: false,
        status,
        blob: async () => new Blob([], { type: 'application/json' }),
      }
    })
    vi.stubGlobal('fetch', fetchMock)

    const errorSpec: BlueprintWorkbenchSpec = {
      id: 'spec-auth-errors',
      title: '受控截图异常降级蓝图',
      nodes: [
        {
          id: 'dom-err',
          title: '异常降级域',
          children: [
            {
              id: 'feat-err-img',
              title: '鉴权失败与资源缺失',
              viewForm: '列表 + 抽屉',
              tabs: ['概览'],
              status: 'in_progress',
              evidences: [
                {
                  id: 'ev-404',
                  title: '缺失实证图',
                  kind: 'screenshot',
                  imageUrl: api404Url,
                },
              ],
              benchmarks: [
                {
                  id: 'bm-401',
                  era: 'gen3',
                  product: 'CloudBench 401',
                  summary: '401 未鉴权降级测试',
                  imageUrl: api401Url,
                },
                {
                  id: 'bm-404',
                  era: 'gen3',
                  product: 'CloudBench 404',
                  summary: '404 资源不存在降级测试',
                  imageUrl: api404Url,
                },
              ],
            },
          ],
        },
      ],
    }

    render(<SystemBlueprintView spec={errorSpec} defaultTab="map" />)

    await user.click(screen.getByText('鉴权失败与资源缺失'))
    const drawer = screen.getByLabelText('功能详情抽屉')

    // Evidence 404 falls back cleanly
    await waitFor(() => {
      expect(within(drawer).getByText(/截图加载失败/)).toBeTruthy()
    })

    // Benchmark 401 and 404 both fall back cleanly
    await user.click(within(drawer).getByRole('tab', { name: '参考标杆' }))
    const card401 = drawer.querySelector('[data-bp-bench-card="bm-401"]') as HTMLElement
    const card404 = drawer.querySelector('[data-bp-bench-card="bm-404"]') as HTMLElement

    await waitFor(() => {
      expect(within(card401).getByText(/截图加载失败/)).toBeTruthy()
      expect(within(card404).getByText(/截图加载失败/)).toBeTruthy()
    })

    // Direct BlueprintImage component with external https:// does not invoke fetch
    const callsBeforeExternal = fetchMock.mock.calls.length
    render(
      <BlueprintImage
        src="https://example.com/bench/direct.png"
        alt="Direct External"
        className="sw-bp-thumb-img"
      />,
    )
    const directImg = screen.getByAltText('Direct External') as HTMLImageElement
    expect(directImg.getAttribute('src')).toBe('https://example.com/bench/direct.png')
    expect(fetchMock.mock.calls.length).toBe(callsBeforeExternal)
  })

  describe('overlay drawer and container summary', () => {
    const completeContract = {
      observableBehaviors: ['提交后列表立即更新'],
      userEntrypoints: ['顶部主按钮'],
      preconditionsAndSteps: ['填写标题后提交'],
      knownPitfallsAndRedlines: ['不可跳过乐观锁'],
    }
    const shot = 'data:image/png;base64,iVBORw0KGgo='

    function buildFourLevelSpec(): BlueprintWorkbenchSpec {
      return {
        id: 'spec-container',
        title: '四级聚合蓝图',
        nodes: [
          {
            id: 'd1',
            title: '订单域',
            children: [
              {
                id: 'm1',
                title: '订单模块',
                children: [
                  {
                    id: 's1',
                    title: '订单录入场景',
                    summary: '录入到提交的完整链路',
                    children: [
                      {
                        id: 'a-closed',
                        title: '必填校验',
                        status: 'done',
                        contract: completeContract,
                        evidences: [{ id: 'e1', title: '校验实拍', kind: 'screenshot', imageUrl: shot }],
                        benchmarks: [
                          { id: 'b1', era: 'gen3', product: 'CloudBench A', summary: '即时校验' },
                          { id: 'b2', era: 'gen3', product: 'CloudBench B', summary: '行内提示' },
                        ],
                      },
                      { id: 'a-progress', title: '草稿保存', status: 'in_progress', contract: completeContract },
                      { id: 'a-planned', title: '批量导入', status: 'planned' },
                      { id: 'a-needs', title: '重复检测', status: 'done' },
                    ],
                  },
                  { id: 's2', title: '订单变更场景', children: [{ id: 'a-change', title: '改期申请', status: 'planned' }] },
                ],
              },
            ],
          },
        ],
      }
    }

    const getDrawer = () => document.querySelector<HTMLElement>('[data-bp-drawer="true"]')
    const getRow = (title: string) =>
      within(screen.getByRole('treegrid')).getByText(title).closest<HTMLElement>('[role="row"]')!
    const stat = (key: string) => getDrawer()!.querySelector(`[data-bp-stat="${key}"] dd`)?.textContent
    const segment = (key: string) =>
      getDrawer()!.querySelector(`[data-bp-segment="${key}"] .sw-bp-legend-count`)?.textContent

    it('summarizes descendants for a level-3 container instead of reporting an empty contract, then drills into a leaf', async () => {
      const user = userEvent.setup()
      render(<SystemBlueprintView spec={buildFourLevelSpec()} defaultTab="map" />)

      await user.click(getRow('订单录入场景'))
      const drawer = getDrawer()!
      expect(drawer).not.toBeNull()
      expect(within(drawer).getByText('功能组')).toBeTruthy()

      expect(stat('total')).toBe('4')
      expect(stat('closed')).toBe('1/4 · 25%')
      expect(stat('contract')).toBe('2/4 · 50%')
      expect(stat('benchmark')).toBe('1/4 · 25%')
      expect(segment('closed')).toBe('1')
      expect(segment('in_progress')).toBe('1')
      expect(segment('planned')).toBe('1')
      expect(segment('needs_evidence')).toBe('1')

      // None of the leaf-only messaging leaks into a container.
      expect(drawer.querySelector('[data-bp-gate-status]')).toBeNull()
      expect(drawer.textContent).not.toMatch(/未填写|还缺少|暂无验证材料/)

      const list = drawer.querySelector<HTMLElement>('[data-bp-container-children="true"]')!
      expect(within(list).getAllByRole('button')).toHaveLength(4)
      await user.click(within(list).getByRole('button', { name: /必填校验/ }))
      expect(getDrawer()!.querySelector('[data-bp-gate-status="closed"]')).not.toBeNull()
      expect(getDrawer()!.querySelector('[data-bp-container-summary]')).toBeNull()
      expect(within(getDrawer()!).getByText('已知问题与注意事项')).toBeTruthy()

      // The path leads back to the parent container.
      await user.click(within(getDrawer()!).getByRole('button', { name: '订单域 / 订单模块 / 订单录入场景' }))
      expect(stat('total')).toBe('4')
    })

    it('aggregates all leaves for level-1 containers and reports benchmark coverage without a false gap', async () => {
      const user = userEvent.setup()
      render(<SystemBlueprintView spec={buildFourLevelSpec()} defaultTab="map" />)

      await user.click(getRow('订单域'))
      expect(stat('total')).toBe('5')
      await user.click(getDrawer()!.querySelector<HTMLElement>('[data-bp-node-link="m1"]')!)
      expect(getDrawer()!.querySelector('[data-bp-node-link="s1"]')!.textContent).toBe('订单录入场景已完成 1/4')

      await user.click(within(getDrawer()!).getByRole('tab', { name: '参考标杆' }))
      const panel = getDrawer()!.querySelector<HTMLElement>('[data-bp-drawer-panel="benchmarks"]')!
      expect(panel.textContent).toContain('5 项功能中，1 项已有标杆，1 项达标')
      expect(panel.textContent).not.toMatch(/缺少截图|暂无参考标杆/)
    })

    const stubNarrow = () => vi.stubGlobal('matchMedia', (media: string) => ({
      media, matches: media === '(max-width: 960px)', addEventListener() {}, removeEventListener() {},
    }))

    it.each(['wide', 'narrow'])('closes a %s drawer and returns focus to the row', async width => {
      if (width === 'narrow') stubNarrow()
      const user = userEvent.setup()
      render(<SystemBlueprintView spec={buildFourLevelSpec()} defaultTab="map" />)
      const row = getRow('订单录入场景')

      const closers = [
        () => user.click(screen.getByRole('button', { name: '关闭详情抽屉' })),
        () => user.keyboard('{Escape}'),
      ]
      if (width === 'narrow') closers.push(() => user.click(document.querySelector('[data-bp-drawer-backdrop="true"]')!))
      for (const close of closers) {
        await user.click(row)
        expect(getDrawer()!.contains(document.activeElement)).toBe(true)
        await close()
        expect(getDrawer()).toBeNull()
        expect(document.querySelector('[data-bp-drawer-backdrop]')).toBeNull()
        await waitFor(() => expect(document.activeElement).toBe(row))
      }

      // Enter on the restored row reopens it.
      await user.keyboard('{Enter}')
      expect(getDrawer()).not.toBeNull()
    })

    it('opens the next record from a narrow drawer that is still closing', async () => {
      stubNarrow()
      vi.stubGlobal('CSS', { escape: (name: string) => name })
      // jsdom stamps events with the wall clock. Browsers use performance.now() for both.
      const clock = vi.spyOn(performance, 'now').mockImplementation(() => Date.now() + 1)
      // Radix keeps a closing layer mounted when its animation name changes.
      const read = window.getComputedStyle.bind(window)
      const styles = vi.spyOn(window, 'getComputedStyle').mockImplementation((node, pseudo) => new Proxy(read(node, pseudo), {
        get(computed, key) {
          if (key === 'animationName') return `drawer-${(node as HTMLElement).dataset.state}`
          const value = Reflect.get(computed, key, computed)
          return typeof value === 'function' ? value.bind(computed) : value
        },
      }))
      try {
        const user = userEvent.setup()
        render(<SystemBlueprintView spec={buildFourLevelSpec()} defaultTab="map" />)
        // The closing modal still hides the table from role queries.
        const next = getRow('草稿保存')
        await user.click(getRow('必填校验'))
        const drawer = getDrawer()!
        await user.keyboard('{Escape}')
        expect(drawer.isConnected).toBe(true)
        expect(drawer.dataset.state).toBe('closed')
        await user.click(next)
        await act(() => new Promise(done => setTimeout(done, 20)))
        expect(drawer.dataset.state).toBe('open')
        expect(drawer.querySelector('h3')!.textContent).toBe('草稿保存')
      } finally {
        styles.mockRestore()
        clock.mockRestore()
      }
    })

    it('is a labelled modal with a focus loop only on narrow screens', async () => {
      stubNarrow()
      const user = userEvent.setup()
      render(<SystemBlueprintView spec={buildFourLevelSpec()} defaultTab="map" />)
      await user.click(getRow('必填校验'))
      const drawer = screen.getByRole('dialog', { name: '功能详情抽屉' })
      expect(drawer.getAttribute('aria-modal')).toBe('true')
      for (let presses = 0; presses < 12; presses++) {
        await user.tab()
        expect(drawer.contains(document.activeElement)).toBe(true)
      }
    })

    it('stays beside a usable table on wide screens, swapping records and keeping the tab', async () => {
      const user = userEvent.setup()
      render(<SystemBlueprintView spec={buildFourLevelSpec()} defaultTab="map" />)
      const title = () => within(getDrawer()!).getByRole('heading', { level: 3 }).textContent
      await user.click(getRow('必填校验'))
      const drawer = screen.getByRole('complementary', { name: '功能详情抽屉' })
      expect(document.querySelector('[data-bp-drawer-backdrop]')).toBeNull()
      await user.click(within(drawer).getByRole('tab', { name: '参考标杆' }))

      // Another row replaces the record in the same drawer, and focus stays in the table.
      await user.click(getRow('草稿保存'))
      expect(getDrawer()).toBe(drawer)
      expect(title()).toBe('草稿保存')
      expect(within(drawer).getByRole('tab', { name: '参考标杆' }).getAttribute('aria-selected')).toBe('true')
      expect(document.activeElement).toBe(getRow('草稿保存'))
      await user.keyboard('{ArrowDown}')
      expect(title()).toBe('批量导入')
      expect(document.activeElement).toBe(getRow('批量导入'))

      // Enter goes to the drawer. Tab can leave it again.
      await user.keyboard('{Enter}')
      expect(document.activeElement).toBe(drawer)
      let left = false
      for (let presses = 0; presses < 12 && !left; presses++) {
        await user.tab()
        left = !drawer.contains(document.activeElement)
      }
      expect(left).toBe(true)

      // Closing does not pull focus away from another control.
      const search = screen.getByRole('searchbox')
      await user.click(search)
      await user.keyboard('{Escape}')
      expect(getDrawer()).toBeNull()
      expect(document.activeElement).toBe(search)
    })

    it('gives Escape to the lightbox first and keeps the drawer open', async () => {
      const user = userEvent.setup()
      render(<SystemBlueprintView spec={buildFourLevelSpec()} defaultTab="map" />)

      await user.click(getRow('必填校验'))
      await user.click(within(getDrawer()!).getByRole('button', { name: '校验实拍' }))
      const preview = screen.getByRole('dialog', { name: '图片预览：校验实拍' })
      expect(preview.getAttribute('aria-modal')).toBe('true')
      expect(document.activeElement).toBe(within(preview).getByRole('button', { name: '关闭预览' }))
      expect(getDrawer()!.closest('[aria-hidden="true"]')).not.toBeNull()
      await user.tab()
      await user.tab({ shift: true })
      await user.tab({ shift: true })
      expect(preview.contains(document.activeElement)).toBe(true)

      // Arrow keys belong to the preview while it is open.
      await user.keyboard('{ArrowDown}')
      expect(getDrawer()!.querySelector('h3')!.textContent).toBe('必填校验')

      // Back to the thumbnail, then to the row.
      await user.keyboard('{Escape}')
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(getDrawer()).not.toBeNull()
      await waitFor(() => expect(document.activeElement)
        .toBe(within(getDrawer()!).getByRole('button', { name: '校验实拍' })))

      await user.keyboard('{Escape}')
      expect(getDrawer()).toBeNull()
      await waitFor(() => expect(document.activeElement).toBe(getRow('必填校验')))
    })

    it('steps through visible rows with the arrow keys and stops at both ends', async () => {
      const user = userEvent.setup()
      render(<SystemBlueprintView spec={buildFourLevelSpec()} defaultTab="map" />)
      const title = () => within(getDrawer()!).getByRole('heading', { level: 3 }).textContent

      await user.click(getRow('订单模块'))
      await user.keyboard('{ArrowDown}')
      expect(title()).toBe('订单录入场景')
      await user.keyboard('{ArrowDown}')
      expect(title()).toBe('必填校验')
      expect(getRow('必填校验').getAttribute('data-selected')).toBe('true')
      await user.keyboard('{ArrowUp}{ArrowUp}{ArrowUp}{ArrowUp}')
      expect(title()).toBe('订单域')
      expect(screen.getByRole('button', { name: '上一项' }).getAttribute('aria-disabled')).toBe('true')

      await user.click(screen.getByRole('button', { name: '下一项' }))
      expect(title()).toBe('订单模块')
      await user.keyboard('{Escape}')
      expect(document.activeElement).toBe(getRow('订单模块'))
    })

    it('keeps the visible ancestor highlighted when a collapsed child is opened from the summary', async () => {
      const user = userEvent.setup()
      render(<SystemBlueprintView spec={buildFourLevelSpec()} defaultTab="map" />)

      await user.click(screen.getByRole('button', { name: '收至三级' }))
      const rowCount = screen.getAllByRole('row').length
      await user.click(getRow('订单录入场景'))
      await user.click(getDrawer()!.querySelector<HTMLElement>('[data-bp-node-link="a-closed"]')!)
      expect(screen.getAllByRole('row')).toHaveLength(rowCount)
      expect(getRow('订单录入场景').getAttribute('data-selected')).toBe('true')

      await user.keyboard('{ArrowDown}')
      expect(within(getDrawer()!).getByRole('heading', { level: 3 }).textContent).toBe('草稿保存')
      await user.keyboard('{Escape}')
      expect(document.activeElement).toBe(getRow('订单录入场景'))
    })

    it('reaches every row with the arrow keys and collapses from the keyboard', async () => {
      const user = userEvent.setup()
      render(<SystemBlueprintView spec={buildFourLevelSpec()} defaultTab="map" />)
      const rows = () => within(screen.getByRole('treegrid')).getAllByRole('row').slice(1)
      const focused = () => document.activeElement!.querySelector('.sw-bp-node-title')?.textContent
      const count = rows().length
      rows()[0]!.focus()
      for (let index = 1; index < count; index++) {
        await user.keyboard('{ArrowDown}')
        expect(document.activeElement).toBe(rows()[index])
      }
      await user.keyboard('{ArrowDown}')
      expect(focused()).toBe('改期申请')
      expect(rows().filter(row => row.tabIndex === 0)).toEqual([document.activeElement])
      await user.keyboard('{Home}')
      expect(focused()).toBe('订单域')
      await user.keyboard('{End}')
      expect(focused()).toBe('改期申请')

      // Left goes to the parent, then collapses it. Right reverses both.
      await user.keyboard('{ArrowLeft}')
      expect(focused()).toBe('订单变更场景')
      await user.keyboard('{ArrowLeft}')
      expect(getRow('订单变更场景').getAttribute('aria-expanded')).toBe('false')
      expect(rows()).toHaveLength(count - 1)
      await user.keyboard('{ArrowRight}')
      expect(rows()).toHaveLength(count)
      await user.keyboard('{ArrowRight}')
      expect(focused()).toBe('改期申请')
      expect(getDrawer()).toBeNull()

      // The arrow buttons are for the pointer, and hand focus to their row.
      const toggle = screen.getByRole('button', { name: '收起 订单录入场景' })
      expect(toggle.tabIndex).toBe(-1)
      await user.click(toggle)
      expect(focused()).toBe('订单录入场景')
    })

    it('moves focus with the selection in both tab lists', async () => {
      const user = userEvent.setup()
      render(<SystemBlueprintView spec={buildFourLevelSpec()} />)
      const top = within(screen.getByRole('tablist', { name: '系统蓝图视图' }))
      await user.click(top.getByRole('tab', { name: '业务全景' }))
      await user.keyboard('{ArrowRight}')
      expect(document.activeElement).toBe(top.getByRole('tab', { name: '功能地图', selected: true }))
      await user.click(getRow('必填校验'))
      const tabs = within(within(getDrawer()!).getByRole('tablist'))
      await user.click(tabs.getByRole('tab', { name: '验收说明' }))
      await user.keyboard('{End}')
      expect(document.activeElement).toBe(tabs.getByRole('tab', { name: '同模块功能', selected: true }))
      await user.keyboard('{ArrowRight}')
      expect(document.activeElement).toBe(tabs.getByRole('tab', { name: '验收说明', selected: true }))
      const panel = within(getDrawer()!).getByRole('tabpanel', { name: '验收说明' })
      expect(document.activeElement!.getAttribute('aria-controls')).toBe(panel.id)
    })

    it('collapses filtered rows for the current filter only', async () => {
      const user = userEvent.setup()
      render(<SystemBlueprintView spec={buildFourLevelSpec()} defaultTab="map" />)
      const grid = within(screen.getByRole('treegrid'))
      await user.click(screen.getByRole('button', { name: '收起 订单变更场景' }))
      expect(grid.queryByText('改期申请')).toBeNull()

      // Matches show even inside a branch the user had collapsed.
      const search = screen.getByRole('searchbox')
      await user.type(search, '改期')
      expect(grid.getByText('改期申请')).toBeTruthy()
      await user.click(screen.getByRole('button', { name: '收起 订单变更场景' }))
      expect(getRow('订单变更场景').getAttribute('aria-expanded')).toBe('false')
      expect(grid.queryByText('改期申请')).toBeNull()

      await user.clear(search)
      expect(grid.queryByText('改期申请')).toBeNull()
      expect(grid.getByText('必填校验')).toBeTruthy()
      expect(getRow('订单模块').getAttribute('aria-expanded')).toBe('true')
    })

    it('offers to clear a filter without matches and returns to the search box', async () => {
      const user = userEvent.setup()
      render(<SystemBlueprintView spec={buildFourLevelSpec()} defaultTab="map" />)
      await user.type(screen.getByRole('searchbox'), '不存在的功能')
      expect(screen.getByRole('status').textContent).toBe('没有符合条件的功能。')
      await user.click(screen.getByRole('button', { name: '清除筛选' }))
      expect(screen.getByRole<HTMLInputElement>('searchbox').value).toBe('')
      expect(document.activeElement).toBe(screen.getByRole('searchbox'))
      expect(getRow('必填校验')).toBeTruthy()
    })

    it('keeps the filter and drawer when the same blueprint refreshes, dropping only missing nodes', async () => {
      const user = userEvent.setup()
      const { rerender } = render(<SystemBlueprintView spec={buildFourLevelSpec()} defaultTab="map" />)
      await user.type(screen.getByRole('searchbox'), '校验')
      await user.click(getRow('必填校验'))
      const refreshed = buildFourLevelSpec()
      const scene = refreshed.nodes[0]!.children![0]!.children![0]!
      scene.children![0]!.summary = '刷新后的摘要'
      rerender(<SystemBlueprintView spec={refreshed} defaultTab="map" />)
      expect(screen.getByRole<HTMLInputElement>('searchbox').value).toBe('校验')
      expect(within(getDrawer()!).getByText('刷新后的摘要')).toBeTruthy()

      const trimmed = buildFourLevelSpec()
      trimmed.nodes[0]!.children![0]!.children![0]!.children!.shift()
      rerender(<SystemBlueprintView spec={trimmed} defaultTab="map" />)
      expect(getDrawer()).toBeNull()
      rerender(<SystemBlueprintView spec={buildFourLevelSpec()} defaultTab="map" />)
      expect(getDrawer()).toBeNull()
      expect(screen.getByRole<HTMLInputElement>('searchbox').value).toBe('校验')
    })

    it('uses plain wording', async () => {
      const user = userEvent.setup()
      const { container } = render(<SystemBlueprintView spec={buildFourLevelSpec()} />)
      const jargon = /实证|契约|漂移|降级|不变式|原子|L[0-3]\b|[一二三四]、/
      expect(container.textContent).not.toMatch(jargon)
      await user.click(screen.getByRole('tab', { name: '系统架构' }))
      expect(container.textContent).not.toMatch(jargon)
      await user.click(screen.getByRole('tab', { name: '功能地图' }))
      for (const title of ['重复检测', '订单域']) {
        await user.click(getRow(title))
        for (const tab of within(within(getDrawer()!).getByRole('tablist')).getAllByRole('tab')) {
          await user.click(tab)
          expect(container.textContent).not.toMatch(jargon)
        }
      }
    })

    it('leaves the table markup untouched when the drawer opens', async () => {
      const user = userEvent.setup()
      render(<SystemBlueprintView spec={buildSampleSpec()} defaultTab="map" />)
      const grid = screen.getByRole('treegrid')
      const cells = () => within(grid).getAllByRole('row').map(row => row.textContent)
      const before = cells()

      await user.click(getRow('需求建档与分派'))
      expect(cells()).toEqual(before)
      expect(within(grid).getAllByRole('columnheader')).toHaveLength(5)
      expect(grid.contains(getDrawer())).toBe(false)
      expect(within(getRow('需求建档与分派')).getByText('校验必填字段并写入审计日志')).toBeTruthy()

      await user.keyboard('{Escape}')
      expect(cells()).toEqual(before)
    })
  })
})

type Box = { x: number; y: number; w: number; h: number }
const inside = (inner: Box, outer: Box) =>
  inner.x >= outer.x - 0.01 && inner.y >= outer.y - 0.01 &&
  inner.x + inner.w <= outer.x + outer.w + 0.01 && inner.y + inner.h <= outer.y + outer.h + 0.01
const apart = (a: Box, b: Box) =>
  a.x + a.w <= b.x + 0.01 || b.x + b.w <= a.x + 0.01 || a.y + a.h <= b.y + 0.01 || b.y + b.h <= a.y + 0.01

const MODULE_NAMES = [
  '看板', 'createRestGuardMiddleware', '内网源码构建 Runner 容器', 'viewerV1 cache isolation',
  '审计', '联合索引（<= 55 字节）', 'DOC_RELEASED 监听与补拉', '一个长到需要折行才能完整显示的模块名称',
]

function buildArchitecture(layers: number, modules: number, boundaries: number, guards: number): BlueprintArchitectureSpec {
  return {
    layers: Array.from({ length: layers }, (_, index) => ({
      id: `layer-${index}`,
      name: index === layers - 1 ? '数据存储' : ['统一入口', 'Fail-Closed 服务与权限守卫层', '领域服务'][index % 3]!,
      responsibility: `职责说明 ${index}`,
      components: MODULE_NAMES.slice(0, modules),
    })),
    dataBoundaries: Array.from({ length: boundaries }, (_, index) => ({
      id: `record-${index}`, objectName: `记录 ${index}`, singleSourceOfTruth: '主数据集合（含历史版本与归档）',
      readonlyConsumers: ['检索', '分析平台', '共享外壳的统一搜索与待办聚合'], contract: `约定 ${index}`,
    })),
    permissionMatrix: { rows: [], securityGuards: Array.from({ length: guards }, (_, index) => `护栏 ${index}：每次读写都核验当前成员的有效授权，拒绝时清空响应`) },
  }
}

describe('architecture diagram layout', () => {
  const shapes = [[1, 0, 0, 0], [2, 2, 0, 0], [2, 8, 8, 8], [4, 3, 2, 4], [5, 4, 2, 4], [6, 8, 8, 8], [4, 5, 0, 4], [3, 3, 4, 0]] as const

  it.each([285, 520, 700, 860, 1138, 1520])('keeps every block apart and inside the drawing at %i pixels', width => {
    for (const [layers, modules, boundaries, guards] of shapes) {
      const layout = layoutArchitecture(buildArchitecture(layers, modules, boundaries, guards), width)!
      const page = { x: 0, y: 0, w: layout.width, h: layout.height }
      const panels = [layout.guards?.box, layout.data?.box].filter(box => box !== undefined)
      const blocks = [...layout.layers.map(layer => layer.box), ...panels]
      blocks.forEach((box, index) => {
        expect(inside(box, page)).toBe(true)
        for (const other of blocks.slice(index + 1)) expect(apart(box, other)).toBe(true)
      })
      const groups = [
        ...layout.layers.map(layer => ({ box: layer.box, items: layer.modules.map(module => module.box) })),
        ...[layout.guards, layout.data].filter(panel => panel !== null).map(panel => ({ box: panel.box, items: panel.items.map(item => item.box) })),
      ]
      for (const { box, items } of groups) {
        items.forEach((item, index) => {
          expect(inside(item, box)).toBe(true)
          for (const other of items.slice(index + 1)) expect(apart(item, other)).toBe(true)
        })
      }
      expect(layout.layers.flatMap(layer => layer.modules)).toHaveLength(layers * modules)
      expect(layout.data?.items ?? []).toHaveLength(boundaries)
      expect(layout.guards?.items ?? []).toHaveLength(guards)
      expect(layout.flows).toHaveLength(layers - 1)
    }
  })

  it('fits each module name into its own block, and shows names in full where they can be', () => {
    for (const width of [860, 1138, 1520]) {
      const layout = layoutArchitecture(buildArchitecture(4, 8, 2, 4), width)!
      for (const module of layout.layers.flatMap(layer => layer.modules)) {
        expect(module.label.shortened).toBe(false)
        expect(module.label.lines.join('').replace(/\s/g, '')).toBe(module.name.replace(/\s/g, ''))
        for (const line of module.label.lines) expect(textWidth(line, 13)).toBeLessThanOrEqual(module.box.w - 20)
      }
    }
  })

  it('gives the stack about seven tenths of the width and moves the panels below it on a narrow screen', () => {
    const wide = layoutArchitecture(buildArchitecture(4, 3, 2, 4), 1138)!
    expect(wide.rail).toBe('right')
    expect(wide.layers[0]!.box.w / wide.width).toBeGreaterThan(0.66)
    expect(wide.layers[0]!.box.w / wide.width).toBeLessThan(0.74)
    expect(wide.height).toBe(Math.max(...wide.layers.map(layer => layer.box.y + layer.box.h)))

    const narrow = layoutArchitecture(buildArchitecture(4, 3, 2, 4), 390)!
    expect(narrow.rail).toBe('below')
    expect(narrow.guards!.box.y).toBeGreaterThan(narrow.layers[3]!.box.y)

    const alone = layoutArchitecture(buildArchitecture(4, 3, 0, 0), 1138)!
    expect(alone.rail).toBe('none')
    expect(alone.layers[0]!.box.w).toBe(alone.width)
  })

  it('has nothing to draw without layers', () => {
    expect(layoutArchitecture(undefined, 1000)).toBeNull()
    expect(layoutArchitecture({ layers: [] }, 1000)).toBeNull()
  })
})

describe('text fitting', () => {
  it('breaks code names at their humps and keeps closing punctuation with its word', () => {
    expect(fitText('createWorkbenchActions', 120, 13, 2).lines).toEqual(['createWorkbench', 'Actions'])
    for (const line of fitText('校验、职责分离检查与单事务审计落库。', 90, 13, 4).lines) expect(line).not.toMatch(/^[，。、）]/)
  })

  it('marks what it had to cut', () => {
    const cut = fitText('这是一段在两行之内无论如何也放不下的说明文字', 60, 13, 2)
    expect(cut.shortened).toBe(true)
    expect(cut.lines).toHaveLength(2)
    expect(cut.lines[1]).toMatch(/…$/)
    expect(fitHeadline('实时查库守卫：每次敏感读写均实时核验数据库授权，角色撤销立即失效。', 120, 13, 2).lines.join('')).toBe('实时查库守卫')
    expect(fitNames(['检索', '分析平台', '共享外壳的统一搜索'], 120, 12).lines).toEqual(['检索 等 3 处'])
  })
})

describe('state flow layout', () => {
  const states = (count: number) => Array.from({ length: count }, (_, index) => `状态${index}`)
  const machine = (count: number, pairs: [number, number][]): BlueprintStateMachineSpec => ({
    id: 'machine', objectName: '单据', states: states(count), invariants: [],
    transitions: pairs.map(([from, to]) => ({ from: `状态${from}`, to: `状态${to}`, trigger: '触发', guard: '条件' })),
  })
  const samples = [
    machine(4, [[0, 1], [1, 2], [2, 3]]),
    machine(7, [[0, 1], [0, 2], [2, 0], [0, 3], [0, 4], [0, 5], [0, 6], [3, 0], [4, 0], [1, 0]]),
    machine(7, [0, 1, 2, 3, 4, 5].flatMap((stage): [number, number][] => [[stage, 6], [6, stage]])),
    machine(12, [[0, 1], [2, 0], [3, 9], [9, 3], [7, 8], [8, 1], [11, 0], [4, 11]]),
    machine(3, []),
  ]

  it.each([240, 480, 760, 1106])('routes every transition around the states at %i pixels', width => {
    for (const sample of samples) {
      const layout = layoutStateFlow(sample, width)!
      layout.states.forEach((state, index) => {
        expect(inside(state.box, { x: 0, y: 0, w: layout.width, h: layout.height })).toBe(true)
        for (const other of layout.states.slice(index + 1)) expect(apart(state.box, other.box)).toBe(true)
      })
      expect(layout.edges.filter(edge => edge.transition !== null)).toHaveLength(sample.transitions.length)
      for (const edge of layout.edges) {
        edge.points.slice(1).forEach((point, index) => {
          const previous = edge.points[index]!
          expect(previous.x === point.x || previous.y === point.y).toBe(true)
          const line = { x: Math.min(previous.x, point.x), y: Math.min(previous.y, point.y), w: Math.abs(previous.x - point.x), h: Math.abs(previous.y - point.y) }
          expect(inside(line, { x: 0, y: 0, w: layout.width, h: layout.height })).toBe(true)
          for (const { box } of layout.states) expect(apart(line, box)).toBe(true)
        })
      }
    }
  })

  it('draws the listed order only where no transition is declared, and never out of a final state', () => {
    const listed = (sample: BlueprintStateMachineSpec) =>
      layoutStateFlow(sample, 1106)!.edges.filter(edge => edge.transition === null).map(edge => [edge.from, edge.to])
    expect(listed(machine(3, []))).toEqual([[0, 1], [1, 2]])
    // 0 → 2 and 2 → 3 are declared, and 1 is only listed between them.
    expect(listed(machine(5, [[0, 2], [2, 3], [0, 4]]))).toEqual([[0, 1], [1, 2]])
    // Two outcomes with an undeclared third between them: the first outcome does not lead on.
    expect(listed(machine(4, [[0, 1], [0, 3]]))).toEqual([])
  })
})

describe('architecture diagram on the page', () => {
  const open = (spec: BlueprintWorkbenchSpec = buildSampleSpec()) => {
    const view = render(<SystemBlueprintView spec={spec} defaultTab="architecture" />)
    const diagram = document.querySelector<HTMLElement>('[data-bp-arch-diagram="true"]')!
    return { ...view, diagram, detail: () => diagram.querySelector('[data-bp-arch-detail]')! }
  }

  it('leads the tab with a vector drawing of every layer, module, record and guard', () => {
    const { diagram } = open()
    expect(document.querySelector('[data-bp-panel="architecture"]')!.firstElementChild).toBe(diagram)
    const svg = within(diagram).getByRole('group', { name: '核心业务台系统蓝图架构图' })
    expect(svg.tagName).toBe('svg')
    expect(svg.getAttribute('viewBox')).toMatch(/^-1 -1 \d+ [\d.]+$/)
    expect(svg.querySelector('foreignObject')).toBeNull()
    expect(within(diagram).getByRole('img', { name: '从上到下依次为壳层、视觉原语层、业务台层、数据与安全底座' })).toBeTruthy()
    expect(svg.querySelectorAll('[data-bp-arch-layer]')).toHaveLength(4)
    expect(svg.querySelectorAll('[data-bp-arch-module]')).toHaveLength(8)
    expect(svg.querySelectorAll('[data-bp-arch-flow]')).toHaveLength(3)
    expect(svg.querySelectorAll('[data-bp-arch-data]')).toHaveLength(1)
    expect(svg.querySelectorAll('[data-bp-arch-guard]')).toHaveLength(2)
  })

  it('explains a layer, a module and a record on click, and goes back on a second click', async () => {
    const user = userEvent.setup()
    const { diagram, detail } = open()
    expect(detail().getAttribute('data-bp-arch-detail')).toBe('idle')

    const layer = within(diagram).getByRole('button', { name: 'L1 壳层' })
    await user.click(layer)
    expect(layer.getAttribute('aria-pressed')).toBe('true')
    expect(detail().textContent).toContain('宿主导航、会话与权限路由编排')
    expect(detail().textContent).toContain('边界：不承载业务写模型')
    expect(diagram.querySelector('[data-bp-arch-flow="1-2"]')!.getAttribute('data-state')).toBe('active')
    expect(diagram.querySelector('[data-bp-arch-flow="3-4"]')!.getAttribute('data-state')).toBe('dimmed')

    await user.click(within(diagram).getByRole('button', { name: 'ACL 策略引擎' }))
    expect(detail().textContent).toContain('所属分层：数据与安全底座')
    expect(layer.getAttribute('aria-pressed')).toBe('false')

    const record = within(diagram).getByRole('button', { name: '立项主档' })
    await user.click(record)
    expect(detail().textContent).toContain('只读使用：质量复核台、总览分析台')
    expect(detail().textContent).toContain('下游仅通过只读聚合视图消费')
    expect(diagram.querySelector('[data-bp-arch-data-link]')!.getAttribute('data-state')).toBe('active')
    await user.click(record)
    expect(detail().getAttribute('data-bp-arch-detail')).toBe('idle')
    expect(diagram.querySelector('[data-state]')).toBeNull()
  })

  it('works from the keyboard', async () => {
    const user = userEvent.setup()
    const { diagram, detail } = open()
    within(diagram).getByRole('button', { name: '导出 SVG' }).focus()
    await user.tab()
    expect(document.activeElement).toBe(within(diagram).getByRole('button', { name: 'L1 壳层' }))
    await user.keyboard('{Enter}')
    expect(detail().getAttribute('data-bp-arch-detail')).toBe('selected')
    await user.keyboard('{Escape}')
    expect(detail().getAttribute('data-bp-arch-detail')).toBe('idle')
    await user.tab()
    await user.keyboard(' ')
    expect(detail().textContent).toContain('workbench-shell')
  })

  it('opens the shared lightbox, where Escape first clears the choice and then closes', async () => {
    const user = userEvent.setup()
    const { diagram } = open()
    const expand = within(diagram).getByRole('button', { name: '放大全屏' })
    await user.click(expand)
    const dialog = screen.getByRole('dialog', { name: '架构图预览：核心业务台系统蓝图' })
    expect(dialog.getAttribute('data-bp-lightbox')).toBe('true')
    await user.click(within(dialog).getByRole('button', { name: 'L2 视觉原语层' }))
    expect(dialog.querySelector('[data-bp-arch-detail="selected"]')).not.toBeNull()
    await user.keyboard('{Escape}')
    expect(dialog.querySelector('[data-bp-arch-detail="idle"]')).not.toBeNull()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(document.activeElement).toBe(expand)
  })

  it('closes the enlarged diagram when another blueprint arrives', async () => {
    const user = userEvent.setup()
    const { diagram, rerender } = open()
    await user.click(within(diagram).getByRole('button', { name: '放大全屏' }))
    rerender(<SystemBlueprintView spec={buildSampleSpec('spec-beta')} defaultTab="architecture" />)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('downloads a self-contained drawing without the current selection', async () => {
    const user = userEvent.setup()
    const { diagram } = open()
    let file: Blob | undefined
    let name = ''
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (blob: Blob) => { file = blob; return 'blob:diagram' }, revokeObjectURL: () => {} }))
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { name = this.download })
    await user.click(within(diagram).getByRole('button', { name: 'L1 壳层' }))
    await user.click(within(diagram).getByRole('button', { name: '导出 SVG' }))

    expect(name).toBe('核心业务台系统蓝图-架构图.svg')
    const text = await new Promise<string>(resolve => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.readAsText(file!)
    })
    const svg = new DOMParser().parseFromString(text, 'image/svg+xml')
    expect(svg.querySelector('parsererror')).toBeNull()
    expect(svg.documentElement.getAttribute('role')).toBe('img')
    expect(svg.querySelector('title')!.textContent).toBe('核心业务台系统蓝图 架构图')
    expect(text).toContain('workbench-kit')
    expect(text).not.toMatch(/var\(|color-mix|class=|tabindex|data-|aria-pressed/)
    // The page keeps its selection and gets no leftovers.
    expect(diagram.querySelector('[data-bp-arch-detail="selected"]')).not.toBeNull()
    expect(document.querySelectorAll('svg.sw-bp-dg[data-bp-arch-diagram-svg]')).toHaveLength(1)
  })

  it('turns every computed colour notation into hex', () => {
    expect(toHexColor('rgb(15, 98, 254)')).toEqual({ hex: '#0f62fe', alpha: 1 })
    expect(toHexColor('rgba(255, 255, 255, 0.08)')).toEqual({ hex: '#ffffff', alpha: 0.08 })
    expect(toHexColor('color(srgb 1 0.5 0 / 0.5)')).toEqual({ hex: '#ff8000', alpha: 0.5 })
    expect(toHexColor('none')).toBeNull()
  })

  it('shows a calm empty state without layers and keeps all six blocks', () => {
    const spec = buildSampleSpec()
    const { diagram, container } = open({ ...spec, architecture: { ...spec.architecture, layers: [] } })
    expect(diagram.querySelector('[data-bp-arch-diagram-empty]')).not.toBeNull()
    expect(diagram.querySelector('svg.sw-bp-dg')).toBeNull()
    expect(within(diagram).queryByRole('button')).toBeNull()
    expect(container.querySelectorAll('[data-bp-arch-block]')).toHaveLength(6)
    cleanup()
    expect(open({ ...spec, architecture: undefined }).container.querySelectorAll('[data-bp-arch-block]')).toHaveLength(6)
  })

  it('draws states with their transitions and narrows the rules to the chosen state', async () => {
    const user = userEvent.setup()
    const { container } = open()
    const card = container.querySelector<HTMLElement>('.sw-bp-sm-card')!
    const rules = () => [...card.querySelectorAll('.sw-bp-transition-path')].map(item => item.textContent)
    expect(within(card).getByRole('group', { name: '业务单据 状态流转图' }).tagName).toBe('svg')
    expect([...card.querySelectorAll('[data-bp-state-edge]')].map(edge => edge.getAttribute('data-bp-state-edge')))
      .toEqual(['草稿>待审', '待审>已批准', '已批准>已归档'])
    expect(card.querySelector('[data-bp-state-edge="已批准>已归档"]')!.hasAttribute('data-listed')).toBe(true)
    expect(card.querySelector('[data-bp-state-edge="草稿>待审"] title')!.textContent).toContain('触发：提交审核，条件：必填契约校验通过')
    expect(rules()).toEqual(['草稿 → 待审', '待审 → 已批准'])

    await user.click(within(card).getByRole('button', { name: '草稿' }))
    expect(rules()).toEqual(['草稿 → 待审'])
    await user.click(within(card).getByRole('button', { name: '已归档' }))
    expect(within(card).getByText('这个状态还没有登记变化条件。')).toBeTruthy()
    await user.keyboard('{Escape}')
    expect(rules()).toHaveLength(2)
  })
})
