// @vitest-environment jsdom
import * as React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  SystemBlueprintView,
  computeBlueprintStats,
  computeModuleGateStats,
  evaluateLeafGateStatus,
  type BlueprintWorkbenchSpec,
} from '../src'

function createSampleSpec(): BlueprintWorkbenchSpec {
  return {
    id: 'sample-wb',
    name: '示例业务工作台蓝图',
    short: '示例台',
    description: '用于验证共享系统蓝图组件与诚实验收校验引擎的合成测试清单。',
    benchmarks: [
      {
        id: 'trad-alpha',
        name: 'Alpha Enterprise Suite',
        short: 'Alpha',
        tier: 'traditional',
        domain: '传统工程主数据',
        absorb: '严谨变更审批与版本追溯',
        trim: '裁剪多级冗余弹窗与重型配置',
      },
      {
        id: 'cloud-nova',
        name: 'Nova Cloud Workspace',
        short: 'Nova',
        tier: 'cloud_native',
        domain: '云原生协作列表',
        absorb: '秒级筛选、无大纲号树表与侧抽屉',
        trim: '裁剪外部社区公开广场',
      },
      {
        id: 'cloud-pulse',
        name: 'Pulse Modern Ops',
        short: 'Pulse',
        tier: 'cloud_native',
        domain: '云原生实证视图',
        absorb: '结构化验收清单与轻量截图预览',
        trim: '裁剪重型自定义脚本编辑器',
      },
    ],
    media: {
      'shot-nova-1': {
        key: 'shot-nova-1',
        systemId: 'cloud-nova',
        systemName: 'Nova Cloud Workspace',
        caption: 'Nova 树表与侧抽屉联动实景',
        src: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="160" height="100"/>',
      },
    },
    relations: [
      { id: 'rel-core', name: '核心主数据', desc: '统一主对象目录', links: ['rel-flow'] },
      { id: 'rel-flow', name: '协同审批流', desc: '受控变更与评审', links: ['rel-core'] },
      { id: 'rel-analytics', name: '指标洞察', desc: '只读统计汇总', links: [] },
    ],
    dataBoundaries: [
      {
        object: '标准对象目录',
        source: '示例工作台',
        consumers: '协同审批台、分析工作台',
        mode: '单源正本 · 跨台只读引用',
      },
    ],
    trimmed: [
      '严禁新增裸原生 select 下拉框，统一复用组件库选择器。',
      '不自建独立账号体系，全站统一单点登录与实时鉴权。',
    ],
    domains: [
      {
        code: 'DOM-A',
        name: '核心业务域',
        note: '主数据与协同主流程',
        modules: [
          {
            code: 'MOD-1',
            name: '主对象台账',
            note: '统一对象检索与生命周期管理',
            visualMode: 'table',
            tabBudget: 3,
            benchmark: {
              systems: ['trad-alpha'],
              cloudNative: ['cloud-nova', 'cloud-pulse'],
              advice: '以列表与侧抽屉承接高频检索与详情核验。',
              pros: '高频过滤响应快，层级结构清晰。',
              cons: '去除多层嵌套弹窗。',
              media: ['shot-nova-1'],
            },
            l3s: [
              {
                code: 'GRP-1',
                name: '检索与详情',
                l4s: [
                  {
                    code: 'LEAF-1',
                    name: '多维筛选列表',
                    desc: '支持关键词与状态联合筛选',
                    status: 'prod',
                    wave: '第一阶段',
                    contract: {
                      verified: true,
                      evidenceMeta: {
                        verifiedAt: '2026-12-20',
                        viewport: '1440x900 2x',
                        personas: '管理员 / 普通成员',
                        result: '主路径与权限隔离全部通过',
                      },
                      behaviors: [
                        { text: '输入关键词后列表即时过滤并展示匹配计数', passed: true },
                        { text: '无权限成员仅见授权范围记录', passed: true },
                      ],
                      entries: ['左侧导航 -> 主对象台账', '全局搜索直达条目'],
                      steps: [
                        { step: '1. 登录常规成员账号', detail: '打开主对象台账并验证列表渲染' },
                        { step: '2. 组合筛选并刷新', detail: '验证结果一致且无控制台报错' },
                      ],
                      gotchas: ['切账号后必须清空本地筛选缓存防止跨号串看'],
                    },
                  },
                  {
                    code: 'LEAF-2',
                    name: '批量状态流转',
                    desc: '支持勾选多条记录执行受控流转',
                    status: 'prod',
                    wave: '第一阶段',
                  },
                ],
              },
            ],
          },
          {
            code: 'MOD-2',
            name: '变更评审台',
            note: '跨部门变更会签与归档',
            visualMode: 'kanban',
            tabBudget: 5,
            benchmark: {
              systems: ['trad-alpha'],
              cloudNative: [],
            },
            l3s: [
              {
                code: 'GRP-2',
                name: '评审执行',
                l4s: [
                  {
                    code: 'LEAF-3',
                    name: '会签意见汇总',
                    desc: '聚合各角色审批意见并保留时间戳',
                    status: 'wip',
                    wave: '第二阶段',
                    contract: {
                      verified: false,
                      evidenceMeta: {
                        verifiedAt: '待验证',
                        viewport: '1440x900',
                        personas: '评审员',
                        result: '尚缺实拍证据',
                      },
                      behaviors: [{ text: '展示全部评审意见列表', passed: false }],
                      entries: ['评审待办 -> 详情抽屉'],
                      steps: [{ step: '1. 提交评审意见', detail: '刷新后确认落库' }],
                      gotchas: ['并发提交需防覆盖'],
                    },
                  },
                  {
                    code: 'LEAF-4',
                    name: '归档快照导出',
                    desc: '导出只读归档包',
                    status: 'plan',
                    wave: '第三阶段',
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  }
}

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

describe('blueprint honest verification engine', () => {
  it('downgrades prod leaves without verified contract to needs_evidence and promotes verified contracts', () => {
    expect(evaluateLeafGateStatus({ status: 'prod' })).toBe('needs_evidence')
    expect(
      evaluateLeafGateStatus({
        status: 'prod',
        contract: {
          verified: false,
          evidenceMeta: { verifiedAt: '', viewport: '', personas: '', result: '' },
          behaviors: [],
          entries: [],
          steps: [],
          gotchas: [],
        },
      }),
    ).toBe('needs_evidence')

    expect(
      evaluateLeafGateStatus({
        status: 'prod',
        contract: {
          verified: true,
          evidenceMeta: { verifiedAt: '2026-12-20', viewport: '1440x900', personas: '成员', result: 'PASS' },
          behaviors: [{ text: '可见', passed: true }],
          entries: ['菜单'],
          steps: [{ step: '步骤一', detail: '验证' }],
          gotchas: ['防回归'],
        },
      }),
    ).toBe('verified')

    expect(evaluateLeafGateStatus({ status: 'beta' })).toBe('beta')
    expect(evaluateLeafGateStatus({ status: 'wip' })).toBe('wip')
    expect(evaluateLeafGateStatus({ status: 'plan' })).toBe('plan')
  })

  it('aggregates bottom-up stats accurately for modules and full workbench specs', () => {
    const spec = createSampleSpec()
    const mod1 = spec.domains[0]!.modules[0]!
    const mod1Stats = computeModuleGateStats(mod1)
    expect(mod1Stats.total).toBe(2)
    expect(mod1Stats.verified).toBe(1)
    expect(mod1Stats.needsEvidence).toBe(1)
    expect(mod1Stats.contracted).toBe(1)

    const stats = computeBlueprintStats(spec)
    expect(stats.domainCount).toBe(1)
    expect(stats.moduleCount).toBe(2)
    expect(stats.leafCount).toBe(4)
    expect(stats.verifiedCount).toBe(1)
    expect(stats.needsEvidenceCount).toBe(1)
    expect(stats.counts.wip).toBe(1)
    expect(stats.counts.plan).toBe(1)
    expect(stats.contractedCount).toBe(2)
    expect(stats.tabCompliantModules).toBe(1)
    expect(stats.benchmarkCoveredModules).toBe(1)
    expect(stats.traditionalBenchmarkCount).toBe(1)
    expect(stats.cloudNativeBenchmarkCount).toBe(2)
    expect(stats.mediaCount).toBe(1)
  })
})

describe('SystemBlueprintView', () => {
  it('renders exactly 2 text-only top tabs, KPI cards, interactive relation topology, architecture, and redlines', async () => {
    const user = userEvent.setup()
    const spec = createSampleSpec()
    render(<SystemBlueprintView spec={spec} />)

    const tablist = screen.getByRole('tablist', { name: '系统蓝图视图切换' })
    const tabs = within(tablist).getAllByRole('tab')
    expect(tabs.map(t => t.textContent)).toEqual(['业务全景', '功能地图'])
    for (const tab of tabs) {
      expect(tab.querySelector('svg')).toBeNull()
    }

    expect(screen.getByText('已闭环（含实证）')).toBeTruthy()
    expect(screen.getByText('已建四段契约')).toBeTruthy()
    expect(screen.getByText('三代标杆覆盖')).toBeTruthy()
    expect(screen.getByText('视图与页签合规')).toBeTruthy()
    expect(screen.getByText('四层单一底座系统架构')).toBeTruthy()
    expect(screen.getByText('明确裁剪与永久红线')).toBeTruthy()

    const coreRel = screen.getByRole('button', { name: /核心主数据/ })
    const flowRel = screen.getByRole('button', { name: /协同审批流/ })
    const analyticsRel = screen.getByRole('button', { name: /指标洞察/ })

    await user.click(coreRel)
    expect(coreRel.getAttribute('data-state')).toBe('focus')
    expect(flowRel.getAttribute('data-state')).toBe('linked')
    expect(analyticsRel.getAttribute('data-state')).toBe('dim')

    await user.click(coreRel)
    expect(coreRel.getAttribute('data-state')).toBe('idle')
    expect(analyticsRel.getAttribute('data-state')).toBe('idle')
  })

  it('renders feature map tree without outline-number column and without bare native select', async () => {
    const user = userEvent.setup()
    const spec = createSampleSpec()
    render(<SystemBlueprintView spec={spec} />)

    await user.click(screen.getByRole('tab', { name: '功能地图' }))

    const grid = screen.getByRole('treegrid', { name: '功能地图结构树表' })
    const headers = within(grid).getAllByRole('columnheader').map(h => h.textContent)
    expect(headers).toEqual(['功能地图结构', '视图形态 / 契约', '页签', '验收状态', '三代标杆实证'])
    expect(headers.join(' ')).not.toContain('大纲号')

    expect(document.querySelector('select')).toBeNull()
    expect(screen.getByRole('combobox', { name: '业务域' })).toBeTruthy()
    expect(screen.getByRole('combobox', { name: '验收状态' })).toBeTruthy()
    expect(screen.getByRole('combobox', { name: '标杆系统' })).toBeTruthy()
  })

  it('opens 4-section verification contract drawer on L4 click, switches to benchmark evidence lightbox and sibling leaves', async () => {
    const user = userEvent.setup()
    const spec = createSampleSpec()
    render(<SystemBlueprintView spec={spec} defaultTab="map" />)

    await user.click(screen.getByText('多维筛选列表'))

    const drawer = screen.getByRole('complementary', { name: '验收契约与实证抽屉' })
    expect(within(drawer).getByText('原子功能')).toBeTruthy()
    expect(within(drawer).getByText('核心业务域 / 主对象台账 / 检索与详情')).toBeTruthy()
    expect(within(drawer).getByRole('tab', { name: '验收契约与实证' }).getAttribute('aria-selected')).toBe('true')
    expect(within(drawer).getByText(/一、可观测行为子项/)).toBeTruthy()
    expect(within(drawer).getByText(/二、全部用户入口/)).toBeTruthy()
    expect(within(drawer).getByText(/三、前置条件与可执行验收步骤/)).toBeTruthy()
    expect(within(drawer).getByText(/四、已知陷阱与防回归红线/)).toBeTruthy()
    expect(within(drawer).getByText('输入关键词后列表即时过滤并展示匹配计数')).toBeTruthy()

    await user.click(within(drawer).getByRole('tab', { name: '三代标杆实证' }))
    expect(within(drawer).getByRole('heading', { name: 'Nova Cloud Workspace' })).toBeTruthy()
    await user.click(within(drawer).getByRole('button', { name: /Nova 树表与侧抽屉联动实景/ }))

    const dialog = screen.getByRole('dialog', { name: 'Nova 树表与侧抽屉联动实景' })
    expect(dialog).toBeTruthy()
    await user.click(within(dialog).getByRole('button', { name: '关闭预览' }))
    expect(screen.queryByRole('dialog')).toBeNull()

    await user.click(within(drawer).getByRole('tab', { name: /同模块功能/ }))
    await user.click(within(drawer).getByRole('button', { name: /批量状态流转/ }))

    expect(within(drawer).getByRole('heading', { name: '批量状态流转' })).toBeTruthy()
    expect(within(drawer).getByText('待补验收契约与真实实证（暂禁标已闭环）')).toBeTruthy()
  })

  it('supports collapse-to-L2, expand-all, keyword search, gate status filter, and benchmark library drawer', async () => {
    const user = userEvent.setup()
    const spec = createSampleSpec()
    render(<SystemBlueprintView spec={spec} defaultTab="map" />)

    expect(screen.getByText('多维筛选列表')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: '收至二级' }))
    expect(screen.queryByText('多维筛选列表')).toBeNull()
    expect(screen.getByText('主对象台账')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: '展开全部' }))
    expect(screen.getByText('多维筛选列表')).toBeTruthy()

    const searchInput = screen.getByRole('textbox', { name: '搜索功能地图' })
    fireEvent.change(searchInput, { target: { value: '归档快照' } })
    expect(screen.getByText('归档快照导出')).toBeTruthy()
    expect(screen.queryByText('多维筛选列表')).toBeNull()

    fireEvent.change(searchInput, { target: { value: '' } })
    await user.click(screen.getByRole('combobox', { name: '验收状态' }))
    await user.click(screen.getByRole('option', { name: '待补实证' }))
    expect(screen.getByText('批量状态流转')).toBeTruthy()
    expect(screen.queryByText('多维筛选列表')).toBeNull()

    await user.click(screen.getByRole('button', { name: /标杆实证全库/ }))
    const benchDrawer = screen.getByRole('complementary', { name: '标杆实证全库' })
    expect(within(benchDrawer).getByText('Alpha Enterprise Suite')).toBeTruthy()
    await user.click(within(benchDrawer).getByRole('tab', { name: /实景截图库/ }))
    expect(document.querySelector('select')).toBeNull()
    expect(within(benchDrawer).getByRole('combobox', { name: '筛选标杆系统' })).toBeTruthy()
  })
})
