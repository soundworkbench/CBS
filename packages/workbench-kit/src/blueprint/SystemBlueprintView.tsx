import * as React from 'react'
import { AlertCircle, Check, ChevronRight, Image as ImageIcon, Search, X } from 'lucide-react'
import { Button, Select, type ChoiceOption } from '../controls'
import { cn } from '../utils'
import {
  BLUEPRINT_GATE_LABELS,
  BLUEPRINT_TAB_BUDGET_LIMIT,
  BLUEPRINT_VISUAL_LABELS,
  DEFAULT_BLUEPRINT_ARCHITECTURE_LAYERS,
  computeBlueprintStats,
  computeModuleGateStats,
  evaluateLeafGateStatus,
  isCloudNativeBenchmark,
  isTraditionalBenchmark,
} from './gate'
import type {
  BlueprintBenchmarkSystem,
  BlueprintDomain,
  BlueprintGateStatus,
  BlueprintGroup,
  BlueprintLeaf,
  BlueprintMediaItem,
  BlueprintModule,
  BlueprintWorkbenchSpec,
} from './types'

export type BlueprintChapter = 'overview' | 'map'

export interface SystemBlueprintViewProps {
  spec: BlueprintWorkbenchSpec
  defaultTab?: BlueprintChapter
  /** Hide the built-in title/description block when hosted under an external PageHeader. */
  hideHeader?: boolean
  /** Expand all tree levels by default so L4 atomic leaves are directly inspectable. */
  defaultExpandAll?: boolean
  className?: string
}

type DrawerState =
  | { mode: 'leaf'; domainCode: string; modCode: string; groupCode: string; leafCode: string; tab: 'contract' | 'evidence' | 'siblings' }
  | { mode: 'module'; domainCode: string; modCode: string; tab: 'evidence' | 'siblings' }
  | { mode: 'benchlib'; tab: 'systems' | 'gallery' }
  | null

interface TreeRowItem {
  kind: 'l1' | 'l2' | 'l3' | 'l4'
  key: string
  title: string
  desc: string
  level: number
  ancContinues: boolean[]
  isLast: boolean
  hasChildren: boolean
  isOpen: boolean
  domainCode: string
  modCode?: string
  groupCode?: string
  leafCode?: string
  visualLabel?: string
  hasContract?: boolean
  budgetText?: string
  statusTone?: BlueprintGateStatus
  statusLabel?: string
  bmLabel?: string
  selected?: boolean
}

function buildAllExpandedKeys(spec: BlueprintWorkbenchSpec): Set<string> {
  const keys = new Set<string>()
  for (const d of spec.domains) {
    keys.add('d:' + d.code)
    for (const m of d.modules) {
      keys.add('m:' + m.code)
      for (const g of m.l3s) {
        keys.add('g:' + g.code)
      }
    }
  }
  return keys
}

function buildDomainOnlyExpandedKeys(spec: BlueprintWorkbenchSpec): Set<string> {
  return new Set(spec.domains.map(d => 'd:' + d.code))
}

function resolveMediaSrc(item: BlueprintMediaItem): string {
  return item.src ?? item.dataUri ?? ''
}

function resolveBenchmarkLookup(benchmarks: readonly BlueprintBenchmarkSystem[]): Map<string, BlueprintBenchmarkSystem> {
  const map = new Map<string, BlueprintBenchmarkSystem>()
  for (const b of benchmarks) {
    map.set(b.id, b)
    map.set(b.short, b)
    map.set(b.name, b)
  }
  return map
}

function TreeGuides({
  level,
  ancContinues,
  isLast,
  hasChildren,
  isExpanded,
  activeDepths,
}: {
  level: number
  ancContinues: boolean[]
  isLast: boolean
  hasChildren: boolean
  isExpanded: boolean
  activeDepths: ReadonlySet<number>
}) {
  const baseLeft = 14
  const indentStep = 22
  const chevronCenter = 10
  const segments: React.ReactNode[] = []

  for (let d = 0; d < level - 1; d++) {
    if (ancContinues[d]) {
      const x = baseLeft + d * indentStep + chevronCenter
      segments.push(
        <span
          key={`anc-${d}`}
          className={cn('sw-bp-gv', activeDepths.has(d) && 'sw-bp-guide-active')}
          style={{ left: x }}
        />,
      )
    }
  }

  if (level > 0) {
    const d = level - 1
    const x = baseLeft + d * indentStep + chevronCenter
    const tickW = hasChildren ? indentStep - chevronCenter - 2 : indentStep - chevronCenter + 6
    const active = activeDepths.has(d)
    if (isLast) {
      segments.push(
        <span
          key="elbow"
          className={cn('sw-bp-gelbow', active && 'sw-bp-guide-active')}
          style={{ left: x, width: tickW }}
        />,
      )
    } else {
      segments.push(
        <span
          key="branch-v"
          className={cn('sw-bp-gv', active && 'sw-bp-guide-active')}
          style={{ left: x }}
        />,
      )
      segments.push(
        <span
          key="branch-h"
          className={cn('sw-bp-gh', active && 'sw-bp-guide-active')}
          style={{ left: x, width: tickW }}
        />,
      )
    }
  }

  if (hasChildren && isExpanded) {
    const x = baseLeft + level * indentStep + chevronCenter
    segments.push(
      <span
        key="stem"
        className={cn('sw-bp-gv sw-bp-stem-down', activeDepths.has(level) && 'sw-bp-guide-active')}
        style={{ left: x }}
      />,
    )
  }

  return (
    <div className="sw-bp-guides" aria-hidden="true">
      {segments}
    </div>
  )
}

export function SystemBlueprintView({
  spec,
  defaultTab = 'overview',
  hideHeader = false,
  defaultExpandAll = true,
  className,
}: SystemBlueprintViewProps) {
  const [chapter, setChapter] = React.useState<BlueprintChapter>(defaultTab)
  const [focusedRelId, setFocusedRelId] = React.useState<string | null>(null)
  const [query, setQuery] = React.useState('')
  const [domainFilter, setDomainFilter] = React.useState('ALL')
  const [gateFilter, setGateFilter] = React.useState('ALL')
  const [benchmarkFilter, setBenchmarkFilter] = React.useState('ALL')
  const [gallerySystemFilter, setGallerySystemFilter] = React.useState('ALL')
  const [expanded, setExpanded] = React.useState<Set<string>>(() =>
    defaultExpandAll ? buildAllExpandedKeys(spec) : buildDomainOnlyExpandedKeys(spec),
  )
  const [drawer, setDrawer] = React.useState<DrawerState>(null)
  const [lightbox, setLightbox] = React.useState<BlueprintMediaItem | null>(null)

  React.useEffect(() => {
    setExpanded(defaultExpandAll ? buildAllExpandedKeys(spec) : buildDomainOnlyExpandedKeys(spec))
    setDrawer(null)
    setFocusedRelId(null)
  }, [spec, defaultExpandAll])

  React.useEffect(() => {
    if (!lightbox) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setLightbox(null)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [lightbox])

  const stats = React.useMemo(() => computeBlueprintStats(spec), [spec])
  const benchmarkLookup = React.useMemo(() => resolveBenchmarkLookup(spec.benchmarks), [spec.benchmarks])
  const architectureLayers = spec.architectureLayers ?? DEFAULT_BLUEPRINT_ARCHITECTURE_LAYERS

  const domainOptions = React.useMemo<ChoiceOption<string>[]>(
    () => [{ value: 'ALL', label: '全部业务域' }, ...spec.domains.map(d => ({ value: d.code, label: d.name }))],
    [spec.domains],
  )

  const gateOptions = React.useMemo<ChoiceOption<string>[]>(
    () => [
      { value: 'ALL', label: '全部验收状态' },
      ...(Object.entries(BLUEPRINT_GATE_LABELS) as [BlueprintGateStatus, string][]).map(([value, label]) => ({
        value,
        label,
      })),
    ],
    [],
  )

  const benchmarkOptions = React.useMemo<ChoiceOption<string>[]>(
    () => [
      {
        value: 'ALL',
        label: `全部标杆（${stats.traditionalBenchmarkCount} 传统 + ${stats.cloudNativeBenchmarkCount} 云原生）`,
      },
      ...spec.benchmarks.map(b => ({
        value: b.id,
        label: `${b.short}（${isTraditionalBenchmark(b.tier) ? '传统龙头' : '云原生标杆'}）`,
      })),
    ],
    [spec.benchmarks, stats.traditionalBenchmarkCount, stats.cloudNativeBenchmarkCount],
  )

  const galleryOptions = React.useMemo<ChoiceOption<string>[]>(
    () => [
      { value: 'ALL', label: `全部已入库实景图（${stats.mediaCount} 张）` },
      ...spec.benchmarks.map(b => ({ value: b.id, label: b.name })),
    ],
    [spec.benchmarks, stats.mediaCount],
  )

  const toggleExpanded = React.useCallback((key: string) => {
    setExpanded(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }, [])

  const { rows, matchedModules, matchedLeaves } = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    const isFiltering = Boolean(q || gateFilter !== 'ALL' || benchmarkFilter !== 'ALL')
    const builtRows: TreeRowItem[] = []
    let l2Count = 0
    let l4Count = 0

    const visibleDomains: BlueprintDomain[] = spec.domains
      .filter(d => domainFilter === 'ALL' || d.code === domainFilter)
      .map(d => {
        const mods: BlueprintModule[] = []
        for (const m of d.modules) {
          const bm = m.benchmark
          const sysList = bm
            ? Array.from(new Set([...(bm.allSystems ?? []), ...bm.systems, ...bm.cloudNative]))
            : []
          if (benchmarkFilter !== 'ALL') {
            const targetBench = benchmarkLookup.get(benchmarkFilter)
            const matchesBenchmark =
              sysList.includes(benchmarkFilter) ||
              (targetBench != null && (sysList.includes(targetBench.short) || sysList.includes(targetBench.name)))
            if (!matchesBenchmark) continue
          }

          const visualLabel = BLUEPRINT_VISUAL_LABELS[m.visualMode] ?? m.visualMode ?? '标准列表'
          const modHaystack = `${d.name} ${m.name} ${m.note ?? ''} ${visualLabel} ${sysList.join(' ')} ${bm?.benchName ?? ''}`.toLowerCase()

          const groups: BlueprintGroup[] = []
          for (const g of m.l3s) {
            const leaves = g.l4s.filter(leaf => {
              const gateStatus = evaluateLeafGateStatus(leaf)
              if (gateFilter !== 'ALL' && gateStatus !== gateFilter) return false
              if (q && !modHaystack.includes(q) && !`${g.name} ${leaf.name} ${leaf.desc}`.toLowerCase().includes(q)) {
                return false
              }
              return true
            })
            if (leaves.length > 0) {
              groups.push({ ...g, l4s: leaves })
            }
          }
          if (groups.length > 0) {
            l2Count += 1
            l4Count += groups.reduce((acc, g) => acc + g.l4s.length, 0)
            mods.push({ ...m, l3s: groups })
          }
        }
        return { ...d, modules: mods }
      })
      .filter(d => d.modules.length > 0)

    const selectedModCode = drawer?.mode === 'module' ? drawer.modCode : null
    const selectedLeafCode = drawer?.mode === 'leaf' ? drawer.leafCode : null

    visibleDomains.forEach((d, dIdx) => {
      const dKey = 'd:' + d.code
      const dOpen = isFiltering || expanded.has(dKey)
      const dIsLast = dIdx === visibleDomains.length - 1
      builtRows.push({
        kind: 'l1',
        key: dKey,
        title: d.name,
        desc: d.note ?? '',
        level: 0,
        ancContinues: [],
        isLast: dIsLast,
        hasChildren: true,
        isOpen: dOpen,
        domainCode: d.code,
        statusTone: 'plan',
        statusLabel: `${d.modules.length} 模块`,
      })
      if (!dOpen) return

      d.modules.forEach((m, mIdx) => {
        const mKey = 'm:' + m.code
        const mOpen = isFiltering || expanded.has(mKey)
        const mIsLast = mIdx === d.modules.length - 1
        const modStats = computeModuleGateStats(m)
        const bm = m.benchmark
        const mediaCount = bm?.media?.length ?? 0
        const tradRef = bm?.systems[0] ? (benchmarkLookup.get(bm.systems[0])?.short ?? bm.systems[0]) : ''
        const cnRef = bm?.cloudNative[0] ? (benchmarkLookup.get(bm.cloudNative[0])?.short ?? bm.cloudNative[0]) : ''
        const bmLabel = [tradRef, cnRef].filter(Boolean).join(' × ') + (mediaCount > 0 ? ` · ${mediaCount}图` : '')

        const modTone: BlueprintGateStatus =
          modStats.total > 0 && modStats.verified === modStats.total
            ? 'verified'
            : modStats.verified > 0
              ? 'wip'
              : 'needs_evidence'

        builtRows.push({
          kind: 'l2',
          key: mKey,
          title: m.name,
          desc: m.note ?? '',
          level: 1,
          ancContinues: [!dIsLast],
          isLast: mIsLast,
          hasChildren: true,
          isOpen: mOpen,
          domainCode: d.code,
          modCode: m.code,
          visualLabel: BLUEPRINT_VISUAL_LABELS[m.visualMode] ?? m.visualMode ?? '标准列表',
          budgetText: `≤ ${m.tabBudget ?? BLUEPRINT_TAB_BUDGET_LIMIT}`,
          statusTone: modTone,
          statusLabel: `${modStats.verified}/${modStats.total} 实证`,
          bmLabel: bmLabel || '查看标杆',
          selected: selectedModCode === m.code,
        })
        if (!mOpen) return

        m.l3s.forEach((g, gIdx) => {
          const gKey = 'g:' + g.code
          const gOpen = isFiltering || expanded.has(gKey)
          const gIsLast = gIdx === m.l3s.length - 1
          builtRows.push({
            kind: 'l3',
            key: gKey,
            title: g.name,
            desc: `${g.l4s.length} 项原子功能`,
            level: 2,
            ancContinues: [!dIsLast, !mIsLast],
            isLast: gIsLast,
            hasChildren: true,
            isOpen: gOpen,
            domainCode: d.code,
            modCode: m.code,
            groupCode: g.code,
          })
          if (!gOpen) return

          g.l4s.forEach((leaf, lIdx) => {
            const lIsLast = lIdx === g.l4s.length - 1
            const gateStatus = evaluateLeafGateStatus(leaf)
            builtRows.push({
              kind: 'l4',
              key: 'f:' + leaf.code,
              title: leaf.name,
              desc: leaf.desc,
              level: 3,
              ancContinues: [!dIsLast, !mIsLast, !gIsLast],
              isLast: lIsLast,
              hasChildren: false,
              isOpen: false,
              domainCode: d.code,
              modCode: m.code,
              groupCode: g.code,
              leafCode: leaf.code,
              hasContract: Boolean(leaf.contract),
              statusTone: gateStatus,
              statusLabel: BLUEPRINT_GATE_LABELS[gateStatus],
              bmLabel: leaf.wave ?? '',
              selected: selectedLeafCode === leaf.code,
            })
          })
        })
      })
    })

    return { rows: builtRows, matchedModules: l2Count, matchedLeaves: l4Count }
  }, [spec.domains, query, domainFilter, gateFilter, benchmarkFilter, expanded, drawer, benchmarkLookup])

  const findModuleContext = React.useCallback(
    (modCode: string): { domain: BlueprintDomain; mod: BlueprintModule } | null => {
      for (const domain of spec.domains) {
        const mod = domain.modules.find(item => item.code === modCode)
        if (mod) return { domain, mod }
      }
      return null
    },
    [spec.domains],
  )

  const findLeafContext = React.useCallback(
    (leafCode: string): { domain: BlueprintDomain; mod: BlueprintModule; group: BlueprintGroup; leaf: BlueprintLeaf } | null => {
      for (const domain of spec.domains) {
        for (const mod of domain.modules) {
          for (const group of mod.l3s) {
            const leaf = group.l4s.find(item => item.code === leafCode)
            if (leaf) return { domain, mod, group, leaf }
          }
        }
      }
      return null
    },
    [spec.domains],
  )

  const handleSwitchChapter = (next: BlueprintChapter) => {
    setChapter(next)
    if (next !== 'map') {
      setDrawer(null)
    }
  }

  const renderBenchmarkEvidencePanel = (mod: BlueprintModule) => {
    const modStats = computeModuleGateStats(mod)
    const bm = mod.benchmark
    const shots = (bm?.media ?? [])
      .map(key => spec.media?.[key])
      .filter((item): item is BlueprintMediaItem => Boolean(item))
    const cnBenchmarks = (bm?.cloudNative ?? [])
      .map(id => benchmarkLookup.get(id))
      .filter((item): item is BlueprintBenchmarkSystem => Boolean(item))

    return (
      <>
        <div className="sw-bp-meta-strip">
          <div className="sw-bp-meta-box">
            <span>默认视图形态</span>
            <strong>{BLUEPRINT_VISUAL_LABELS[mod.visualMode] ?? mod.visualMode ?? '标准列表'}</strong>
          </div>
          <div className="sw-bp-meta-box">
            <span>页签上限与实证闭环</span>
            <strong className="sw-bp-num">
              ≤ {mod.tabBudget ?? BLUEPRINT_TAB_BUDGET_LIMIT} 页签 · {modStats.verified}/{modStats.total} 实证
            </strong>
          </div>
        </div>

        <div className="sw-bp-bm-block" data-highlight="true">
          <div className="sw-bp-bm-top">
            <h4>落地与超越方案</h4>
            <span className="sw-bp-pill" data-tone="brand">1 传统 + 2 云原生</span>
          </div>
          <div className="sw-bp-bm-kv">{bm?.advice ?? mod.note ?? '遵循三代标杆融合方案与单一底座数据契约。'}</div>
          {bm?.pros && (
            <div className="sw-bp-bm-kv">
              <strong>精准吸收：</strong>
              {bm.pros}
            </div>
          )}
          {bm?.cons && (
            <div className="sw-bp-bm-kv">
              <strong>痛点与裁剪：</strong>
              {bm.cons}
            </div>
          )}
        </div>

        {cnBenchmarks.length > 0 && (
          <>
            <div className="sw-bp-section-label">对应云原生标杆</div>
            {cnBenchmarks.map(item => (
              <div key={item.id} className="sw-bp-bm-block">
                <div className="sw-bp-bm-top">
                  <h4>{item.name}</h4>
                  <span className="sw-bp-pill" data-tone="brand">云原生标杆</span>
                </div>
                <div className="sw-bp-bm-kv">
                  <strong>吸收体验：</strong>
                  {item.absorb}
                </div>
                <div className="sw-bp-bm-kv">
                  <strong>适配裁剪：</strong>
                  {item.trim}
                </div>
              </div>
            ))}
          </>
        )}

        <div className="sw-bp-section-label">标杆实景界面截图（{shots.length} 张，点击放大）</div>
        {shots.length > 0 ? (
          <div className="sw-bp-shot-grid">
            {shots.map(shot => (
              <button
                key={shot.key}
                type="button"
                className="sw-bp-shot-card"
                onClick={() => setLightbox(shot)}
              >
                <img
                  className="sw-bp-shot-thumb"
                  src={resolveMediaSrc(shot)}
                  alt={shot.caption}
                  loading="lazy"
                />
                <div className="sw-bp-shot-cap">
                  <span className="sw-bp-shot-sys">{shot.systemName}</span>
                  {shot.caption}
                </div>
              </button>
            ))}
          </div>
        ) : (
          <div className="sw-bp-empty-box">
            <p>本模块实景截图待按实证流程补采入库。</p>
          </div>
        )}
      </>
    )
  }

  const renderLeafContractPanel = (leaf: BlueprintLeaf) => {
    const gateStatus = evaluateLeafGateStatus(leaf)
    const contract = leaf.contract

    if (!contract) {
      return (
        <>
          <div className="sw-bp-gate-banner" data-tone="needs_evidence">
            <div className="sw-bp-gate-banner-top">
              <strong>
                {gateStatus === 'needs_evidence'
                  ? '待补验收契约与真实实证（暂禁标已闭环）'
                  : `当前阶段：${BLUEPRINT_GATE_LABELS[gateStatus]}`}
              </strong>
              <span className="sw-bp-pill" data-tone={gateStatus}>
                {BLUEPRINT_GATE_LABELS[gateStatus]}
              </span>
            </div>
            <div className="sw-bp-gate-meta">
              <div>功能说明：{leaf.desc}</div>
              <div>
                诚实验收规则：仅存在页面不算完成。必须补齐以下四段可执行验收契约，并在真实桌面浏览器完成多类脱敏账号核验留存证据后，方可晋升为「已闭环」。
              </div>
            </div>
          </div>

          <div className="sw-bp-spec-block">
            <div className="sw-bp-spec-head">
              <h4>一、可观测行为子项</h4>
              <span>待补齐</span>
            </div>
            <div className="sw-bp-gate-meta">
              需列出用户可见的完整行为清单（成功路径、权限拦截、空态与报错恢复），不写代码实现细节。
            </div>
          </div>

          <div className="sw-bp-spec-block">
            <div className="sw-bp-spec-head">
              <h4>二、全部用户入口</h4>
              <span>待补齐</span>
            </div>
            <div className="sw-bp-gate-meta">
              需穷举左侧菜单、地址栏深链、跨工作台穿透与全局搜索入口，避免测试只覆盖单一路径。
            </div>
          </div>

          <div className="sw-bp-spec-block">
            <div className="sw-bp-spec-head">
              <h4>三、前置条件与可执行验收步骤</h4>
              <span>待补齐</span>
            </div>
            <div className="sw-bp-gate-meta">
              需写明测试账号画像、可执行点击与刷新步骤、预期结果及真实桌面浏览器实证要求。
            </div>
          </div>

          <div className="sw-bp-spec-block">
            <div className="sw-bp-spec-head">
              <h4>四、已知陷阱与防回归红线</h4>
              <span>待补齐</span>
            </div>
            <div className="sw-bp-gate-meta">
              需记录本功能最易复发的边界问题（跨账号缓存残留、权限越界、深色失真、窄屏挤压等）。
            </div>
          </div>
        </>
      )
    }

    const passedCount = contract.behaviors.filter(b => b.passed).length
    const isVerified = gateStatus === 'verified'

    return (
      <>
        <div className="sw-bp-gate-banner" data-tone={isVerified ? 'verified' : 'needs_evidence'}>
          <div className="sw-bp-gate-banner-top">
            <strong>{isVerified ? '实证核验通过 · 已附真实桌面证据' : '契约已建 · 尚缺实证暂不标已闭环'}</strong>
            <span className="sw-bp-pill" data-tone={gateStatus}>
              {BLUEPRINT_GATE_LABELS[gateStatus]}
            </span>
          </div>
          <div className="sw-bp-gate-meta">
            <div>
              <strong>核验记录：</strong>
              {contract.evidenceMeta.result}
            </div>
            <div>
              <strong>环境画像：</strong>
              {contract.evidenceMeta.viewport} · {contract.evidenceMeta.personas}
            </div>
            <div>
              <strong>最近验证：</strong>
              {contract.evidenceMeta.verifiedAt}
            </div>
          </div>
        </div>

        <div className="sw-bp-spec-block">
          <div className="sw-bp-spec-head">
            <h4>一、可观测行为子项（行为即验收标准）</h4>
            <span className="sw-bp-num">
              {passedCount}/{contract.behaviors.length} 已验
            </span>
          </div>
          <div className="sw-bp-behavior-list">
            {contract.behaviors.map((behavior, idx) => (
              <div key={idx} className="sw-bp-behavior-item">
                <span className="sw-bp-chk" data-passed={behavior.passed} aria-hidden="true">
                  {behavior.passed ? <Check size={12} /> : <AlertCircle size={12} />}
                </span>
                <span>{behavior.text}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="sw-bp-spec-block">
          <div className="sw-bp-spec-head">
            <h4>二、全部用户入口（缺一漏测）</h4>
            <span className="sw-bp-num">{contract.entries.length} 条入口</span>
          </div>
          <ul className="sw-bp-entry-list">
            {contract.entries.map((entry, idx) => (
              <li key={idx}>{entry}</li>
            ))}
          </ul>
        </div>

        <div className="sw-bp-spec-block">
          <div className="sw-bp-spec-head">
            <h4>三、前置条件与可执行验收步骤</h4>
            <span className="sw-bp-num">{contract.steps.length} 步</span>
          </div>
          <div className="sw-bp-step-list">
            {contract.steps.map((step, idx) => (
              <div key={idx} className="sw-bp-step-item">
                <strong>{step.step}</strong>
                <p>{step.detail}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="sw-bp-spec-block">
          <div className="sw-bp-spec-head">
            <h4>四、已知陷阱与防回归红线</h4>
            <span className="sw-bp-num">{contract.gotchas.length} 项</span>
          </div>
          <div className="sw-bp-gotcha-list">
            {contract.gotchas.map((gotcha, idx) => (
              <div key={idx} className="sw-bp-gotcha-item">
                {gotcha}
              </div>
            ))}
          </div>
        </div>
      </>
    )
  }

  const renderModuleSiblingsPanel = (domain: BlueprintDomain, mod: BlueprintModule, activeLeafCode: string | null) => (
    <>
      {mod.l3s.map(group => (
        <div key={group.code} className="sw-bp-sibling-group">
          <div className="sw-bp-section-label">{group.name}</div>
          {group.l4s.map(leaf => {
            const gateStatus = evaluateLeafGateStatus(leaf)
            const isActive = activeLeafCode === leaf.code
            return (
              <button
                key={leaf.code}
                type="button"
                className="sw-bp-sibling-item"
                data-active={isActive}
                onClick={() =>
                  setDrawer({
                    mode: 'leaf',
                    domainCode: domain.code,
                    modCode: mod.code,
                    groupCode: group.code,
                    leafCode: leaf.code,
                    tab: 'contract',
                  })
                }
              >
                <div>
                  <div className="sw-bp-sibling-title">
                    <span>{leaf.name}</span>
                    {leaf.contract && <span className="sw-bp-contract-tag">已建契约</span>}
                  </div>
                  <p className="sw-bp-sibling-desc">{leaf.desc}</p>
                </div>
                <span className="sw-bp-pill" data-tone={gateStatus}>
                  {BLUEPRINT_GATE_LABELS[gateStatus]}
                </span>
              </button>
            )
          })}
        </div>
      ))}
    </>
  )

  const renderDrawer = () => {
    if (!drawer) return null

    if (drawer.mode === 'benchlib') {
      const tradList = spec.benchmarks.filter(b => isTraditionalBenchmark(b.tier))
      const cloudList = spec.benchmarks.filter(b => isCloudNativeBenchmark(b.tier))
      const allImages = Object.values(spec.media ?? {}).filter(
        img => gallerySystemFilter === 'ALL' || img.systemId === gallerySystemFilter,
      )

      return (
        <aside className="sw-bp-drawer" aria-label="标杆实证全库">
          <div className="sw-bp-drawer-head">
            <div className="sw-bp-drawer-head-main">
              <div className="sw-bp-drawer-title-row">
                <span className="sw-bp-pill" data-tone="brand">
                  标杆全库
                </span>
                <h3 className="sw-bp-drawer-title">{`${spec.short ?? spec.name}标杆实证全库`}</h3>
              </div>
              <div className="sw-bp-drawer-crumb">1 个传统行业龙头 + 2 个最新云原生标杆组合</div>
            </div>
            <Button variant="ghost" size="icon-sm" aria-label="关闭抽屉" onClick={() => setDrawer(null)}>
              <X size={16} aria-hidden="true" />
            </Button>
          </div>

          <div className="sw-bp-drawer-tabs" role="tablist" aria-label="标杆实证全库页签">
            <button
              type="button"
              role="tab"
              aria-selected={drawer.tab === 'systems'}
              className="sw-bp-dtab"
              onClick={() => setDrawer({ mode: 'benchlib', tab: 'systems' })}
            >
              三代标杆体系
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={drawer.tab === 'gallery'}
              className="sw-bp-dtab"
              onClick={() => setDrawer({ mode: 'benchlib', tab: 'gallery' })}
            >
              {`实景截图库（${stats.mediaCount}）`}
            </button>
          </div>

          <div className="sw-bp-drawer-body">
            {drawer.tab === 'systems' ? (
              <>
                <div className="sw-bp-section-label">{`最新云原生标杆（共 ${cloudList.length} 家）`}</div>
                {cloudList.map(item => (
                  <div key={item.id} className="sw-bp-bm-block" data-highlight="true">
                    <div className="sw-bp-bm-top">
                      <h4>{item.name}</h4>
                      <span className="sw-bp-pill" data-tone="brand">云原生标杆</span>
                    </div>
                    <div className="sw-bp-bm-kv">
                      <strong>定位：</strong>
                      {item.domain}
                    </div>
                    <div className="sw-bp-bm-kv">
                      <strong>精准吸收：</strong>
                      {item.absorb}
                    </div>
                    <div className="sw-bp-bm-kv">
                      <strong>明确裁剪：</strong>
                      {item.trim}
                    </div>
                  </div>
                ))}

                <div className="sw-bp-section-label">{`传统行业龙头（共 ${tradList.length} 家）`}</div>
                {tradList.map(item => (
                  <div key={item.id} className="sw-bp-bm-block">
                    <div className="sw-bp-bm-top">
                      <h4>{item.name}</h4>
                      <span className="sw-bp-pill" data-tone="plan">传统龙头</span>
                    </div>
                    <div className="sw-bp-bm-kv">
                      <strong>定位：</strong>
                      {item.domain}
                    </div>
                    <div className="sw-bp-bm-kv">
                      <strong>精准吸收：</strong>
                      {item.absorb}
                    </div>
                    <div className="sw-bp-bm-kv">
                      <strong>明确裁剪：</strong>
                      {item.trim}
                    </div>
                  </div>
                ))}
              </>
            ) : (
              <>
                <Select
                  label="筛选标杆系统"
                  value={gallerySystemFilter}
                  onValueChange={setGallerySystemFilter}
                  options={galleryOptions}
                />
                {allImages.length > 0 ? (
                  <div className="sw-bp-shot-grid">
                    {allImages.map(shot => (
                      <button
                        key={shot.key}
                        type="button"
                        className="sw-bp-shot-card"
                        onClick={() => setLightbox(shot)}
                      >
                        <img
                          className="sw-bp-shot-thumb"
                          src={resolveMediaSrc(shot)}
                          alt={shot.caption}
                          loading="lazy"
                        />
                        <div className="sw-bp-shot-cap">
                          <span className="sw-bp-shot-sys">{shot.systemName}</span>
                          {shot.caption}
                        </div>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="sw-bp-empty-box">
                    <p>该标杆实景图待补采入库。</p>
                  </div>
                )}
              </>
            )}
          </div>
        </aside>
      )
    }

    if (drawer.mode === 'leaf') {
      const ctx = findLeafContext(drawer.leafCode)
      if (!ctx) return null
      const { domain, mod, group, leaf } = ctx
      const modStats = computeModuleGateStats(mod)

      return (
        <aside className="sw-bp-drawer" aria-label="验收契约与实证抽屉">
          <div className="sw-bp-drawer-head">
            <div className="sw-bp-drawer-head-main">
              <div className="sw-bp-drawer-title-row">
                <span className="sw-bp-pill" data-tone="brand">
                  原子功能
                </span>
                <h3 className="sw-bp-drawer-title">{leaf.name}</h3>
              </div>
              <div className="sw-bp-drawer-crumb">{`${domain.name} / ${mod.name} / ${group.name}`}</div>
            </div>
            <Button variant="ghost" size="icon-sm" aria-label="关闭抽屉" onClick={() => setDrawer(null)}>
              <X size={16} aria-hidden="true" />
            </Button>
          </div>

          <div className="sw-bp-drawer-tabs" role="tablist" aria-label="原子功能详情页签">
            <button
              type="button"
              role="tab"
              aria-selected={drawer.tab === 'contract'}
              className="sw-bp-dtab"
              onClick={() => setDrawer({ ...drawer, tab: 'contract' })}
            >
              验收契约与实证
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={drawer.tab === 'evidence'}
              className="sw-bp-dtab"
              onClick={() => setDrawer({ ...drawer, tab: 'evidence' })}
            >
              三代标杆实证
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={drawer.tab === 'siblings'}
              className="sw-bp-dtab"
              onClick={() => setDrawer({ ...drawer, tab: 'siblings' })}
            >
              {`同模块功能（${modStats.total}）`}
            </button>
          </div>

          <div className="sw-bp-drawer-body">
            {drawer.tab === 'contract' && renderLeafContractPanel(leaf)}
            {drawer.tab === 'evidence' && renderBenchmarkEvidencePanel(mod)}
            {drawer.tab === 'siblings' && renderModuleSiblingsPanel(domain, mod, leaf.code)}
          </div>
        </aside>
      )
    }

    const ctx = findModuleContext(drawer.modCode)
    if (!ctx) return null
    const { domain, mod } = ctx
    const modStats = computeModuleGateStats(mod)

    return (
      <aside className="sw-bp-drawer" aria-label="二级模块实证抽屉">
        <div className="sw-bp-drawer-head">
          <div className="sw-bp-drawer-head-main">
            <div className="sw-bp-drawer-title-row">
              <span className="sw-bp-pill" data-tone="brand">
                二级模块
              </span>
              <h3 className="sw-bp-drawer-title">{mod.name}</h3>
            </div>
            <div className="sw-bp-drawer-crumb">
              {`${domain.name} · ${BLUEPRINT_VISUAL_LABELS[mod.visualMode] ?? mod.visualMode ?? '标准列表'}`}
            </div>
          </div>
          <Button variant="ghost" size="icon-sm" aria-label="关闭抽屉" onClick={() => setDrawer(null)}>
            <X size={16} aria-hidden="true" />
          </Button>
        </div>

        <div className="sw-bp-drawer-tabs" role="tablist" aria-label="二级模块详情页签">
          <button
            type="button"
            role="tab"
            aria-selected={drawer.tab === 'evidence'}
            className="sw-bp-dtab"
            onClick={() => setDrawer({ ...drawer, tab: 'evidence' })}
          >
            三代标杆实证
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={drawer.tab === 'siblings'}
            className="sw-bp-dtab"
            onClick={() => setDrawer({ ...drawer, tab: 'siblings' })}
          >
            {`下属原子功能（${modStats.total}）`}
          </button>
        </div>

        <div className="sw-bp-drawer-body">
          {drawer.tab === 'evidence' && renderBenchmarkEvidencePanel(mod)}
          {drawer.tab === 'siblings' && renderModuleSiblingsPanel(domain, mod, null)}
        </div>
      </aside>
    )
  }

  const totalLeavesDenom = Math.max(1, stats.leafCount)
  const pctVerified = Math.round((stats.counts.verified / totalLeavesDenom) * 100)
  const pctNeed = Math.round((stats.counts.needs_evidence / totalLeavesDenom) * 100)
  const pctBeta = Math.round((stats.counts.beta / totalLeavesDenom) * 100)
  const pctWip = Math.round((stats.counts.wip / totalLeavesDenom) * 100)
  const pctPlan = Math.max(0, 100 - pctVerified - pctNeed - pctBeta - pctWip)

  const activeRelation = focusedRelId
    ? spec.relations?.find(rel => rel.id === focusedRelId) ?? null
    : null

  return (
    <div className={cn('sw-bp-root', className)} data-slot="system-blueprint">
      <div className="sw-bp-header">
        {!hideHeader && (
          <div>
            <h1 className="sw-bp-header-title">{spec.name}</h1>
            {spec.description && <p className="sw-bp-header-desc">{spec.description}</p>}
          </div>
        )}

        <div className="sw-bp-tabs-bar" role="tablist" aria-label="系统蓝图视图切换">
          <button
            type="button"
            role="tab"
            aria-selected={chapter === 'overview'}
            className="sw-bp-tab-btn"
            onClick={() => handleSwitchChapter('overview')}
          >
            业务全景
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={chapter === 'map'}
            className="sw-bp-tab-btn"
            onClick={() => handleSwitchChapter('map')}
          >
            功能地图
          </button>
        </div>
      </div>

      <div className="sw-bp-workspace" data-drawer-open={Boolean(drawer && chapter === 'map')}>
        <div className="sw-bp-main">
          {chapter === 'overview' ? (
            <>
              <div className="sw-bp-kpi-grid">
                <div className="sw-bp-kpi-card">
                  <div className="sw-bp-kpi-head">
                    <span>已闭环（含实证）</span>
                    <span className="sw-bp-pill" data-tone="verified">实证校验</span>
                  </div>
                  <div className="sw-bp-kpi-val sw-bp-num">
                    {stats.verifiedCount}{' '}
                    <span className="sw-bp-kpi-denom">/ {stats.leafCount}</span>
                  </div>
                  <div className="sw-bp-kpi-sub">
                    {`待补实证 ${stats.needsEvidenceCount} 项 · 无实证绝不标已闭环`}
                  </div>
                </div>

                <div className="sw-bp-kpi-card">
                  <div className="sw-bp-kpi-head">
                    <span>已建四段契约</span>
                    <span className="sw-bp-pill" data-tone="needs_evidence">逐步补齐</span>
                  </div>
                  <div className="sw-bp-kpi-val sw-bp-num">
                    {stats.contractedCount}{' '}
                    <span className="sw-bp-kpi-denom">/ {stats.leafCount}</span>
                  </div>
                  <div className="sw-bp-kpi-sub">含行为清单、全入口、验证步骤与防回归陷阱</div>
                </div>

                <div className="sw-bp-kpi-card">
                  <div className="sw-bp-kpi-head">
                    <span>三代标杆覆盖</span>
                    <span className="sw-bp-pill" data-tone="brand">1 传统 + 2 云原生</span>
                  </div>
                  <div className="sw-bp-kpi-val sw-bp-num">
                    {stats.traditionalBenchmarkCount} + {stats.cloudNativeBenchmarkCount}
                  </div>
                  <div className="sw-bp-kpi-sub">
                    {`${stats.benchmarkCoveredModules}/${stats.moduleCount} 模块已对标 · ${stats.mediaCount} 张实景图`}
                  </div>
                </div>

                <div className="sw-bp-kpi-card">
                  <div className="sw-bp-kpi-head">
                    <span>视图与页签合规</span>
                    <span className="sw-bp-pill" data-tone="wip">{`≤${stats.tabBudgetLimit} 页签`}</span>
                  </div>
                  <div className="sw-bp-kpi-val sw-bp-num">
                    {stats.tabCompliantModules}{' '}
                    <span className="sw-bp-kpi-denom">/ {stats.moduleCount}</span>
                  </div>
                  <div className="sw-bp-kpi-sub">全部模块已登记视图形态与页签硬上限</div>
                </div>
              </div>

              <section className="sw-bp-card" aria-label="诚实验收分布">
                <div className="sw-bp-card-head">
                  <h2>{`诚实验收分布（由 ${stats.leafCount} 条原子功能点实时聚合）`}</h2>
                  <span className="sw-bp-card-meta sw-bp-num">
                    {`已闭环 ${stats.counts.verified} · 待补实证 ${stats.counts.needs_evidence} · 初级可用 ${stats.counts.beta} · 开发中 ${stats.counts.wip} · 规划中 ${stats.counts.plan}`}
                  </span>
                </div>
                <div className="sw-bp-progress" role="img" aria-label="诚实验收分布进度条">
                  {stats.counts.verified > 0 && (
                    <span
                      className="sw-bp-progress-seg"
                      data-tone="verified"
                      style={{ width: `${Math.max(pctVerified, 2)}%` }}
                    />
                  )}
                  {stats.counts.needs_evidence > 0 && (
                    <span
                      className="sw-bp-progress-seg"
                      data-tone="needs_evidence"
                      style={{ width: `${Math.max(pctNeed, 2)}%` }}
                    />
                  )}
                  {stats.counts.beta > 0 && (
                    <span
                      className="sw-bp-progress-seg"
                      data-tone="beta"
                      style={{ width: `${Math.max(pctBeta, 2)}%` }}
                    />
                  )}
                  {stats.counts.wip > 0 && (
                    <span
                      className="sw-bp-progress-seg"
                      data-tone="wip"
                      style={{ width: `${Math.max(pctWip, 2)}%` }}
                    />
                  )}
                  {stats.counts.plan > 0 && (
                    <span
                      className="sw-bp-progress-seg"
                      data-tone="plan"
                      style={{ width: `${Math.max(pctPlan, 2)}%` }}
                    />
                  )}
                </div>
              </section>

              {spec.relations && spec.relations.length > 0 && (
                <section className="sw-bp-card" aria-label="业务域关联拓扑">
                  <div className="sw-bp-card-head">
                    <h2>业务域关联拓扑（点击任意业务域高亮直接上下游）</h2>
                    <span className="sw-bp-card-meta">
                      {focusedRelId ? '已高亮直接上下游，再次点击还原' : '默认零背景连线'}
                    </span>
                  </div>
                  <div className="sw-bp-rel-grid">
                    {spec.relations.map(rel => {
                      let relState: 'idle' | 'focus' | 'linked' | 'dim' = 'idle'
                      if (focusedRelId) {
                        if (rel.id === focusedRelId) relState = 'focus'
                        else if (activeRelation?.links.includes(rel.id)) relState = 'linked'
                        else relState = 'dim'
                      }
                      return (
                        <button
                          key={rel.id}
                          type="button"
                          className="sw-bp-rel-node"
                          data-state={relState}
                          aria-pressed={relState === 'focus'}
                          onClick={() => setFocusedRelId(prev => (prev === rel.id ? null : rel.id))}
                        >
                          <div className="sw-bp-rel-title">
                            <span>{rel.name}</span>
                            <span className="sw-bp-pill" data-tone={relState === 'focus' ? 'brand' : 'plan'}>
                              {`${rel.links.length} 关联`}
                            </span>
                          </div>
                          <div className="sw-bp-rel-desc">{rel.desc}</div>
                        </button>
                      )
                    })}
                  </div>
                </section>
              )}

              <section className="sw-bp-card" aria-label="四层单一底座系统架构">
                <div className="sw-bp-card-head">
                  <h2>四层单一底座系统架构</h2>
                  <span className="sw-bp-card-meta">壳层、视觉原语、数据底座统一，业务插件独立演进</span>
                </div>
                <div className="sw-bp-layer-stack">
                  {architectureLayers.map(layer => (
                    <div
                      key={layer.name}
                      className="sw-bp-layer-row"
                      data-highlight={layer.highlight ? 'true' : 'false'}
                    >
                      <div className="sw-bp-layer-label">
                        <strong>{layer.name}</strong>
                        <span>{layer.sub}</span>
                      </div>
                      <div className="sw-bp-layer-chips">
                        {layer.chips.map(chip => (
                          <span key={chip} className="sw-bp-layer-chip">
                            {chip}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              {spec.dataBoundaries && spec.dataBoundaries.length > 0 && (
                <section className="sw-bp-card" aria-label="跨工作台单源正本与数据流边界">
                  <div className="sw-bp-card-head">
                    <h2>跨工作台单源正本与数据流边界</h2>
                    <span className="sw-bp-card-meta">杜绝双源维护与手工拷贝，所有关联直连同一底座</span>
                  </div>
                  <div className="sw-bp-boundary-list" role="table" aria-label="单源正本边界表">
                    <div className="sw-bp-boundary-row sw-bp-boundary-head" role="row">
                      <span role="columnheader">核心对象</span>
                      <span role="columnheader">唯一写入正本</span>
                      <span role="columnheader">下游消费工作台</span>
                      <span role="columnheader">协作与隔离契约</span>
                    </div>
                    {spec.dataBoundaries.map(item => (
                      <div key={item.object} className="sw-bp-boundary-row" role="row">
                        <strong role="cell">{item.object}</strong>
                        <span role="cell">
                          <span className="sw-bp-pill" data-tone="brand">{item.source}</span>
                        </span>
                        <span role="cell">{item.consumers}</span>
                        <span role="cell" className="sw-bp-muted-cell">{item.mode}</span>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {spec.trimmed && spec.trimmed.length > 0 && (
                <section className="sw-bp-card" aria-label="明确裁剪与永久红线">
                  <div className="sw-bp-card-head">
                    <h2>明确裁剪与永久红线</h2>
                    <span className="sw-bp-card-meta sw-bp-num">
                      {`共 ${spec.trimmed.length} 条硬边界 · 锁死范围防重型膨胀`}
                    </span>
                  </div>
                  <div className="sw-bp-trimmed-list">
                    {spec.trimmed.map((item, idx) => (
                      <div key={idx} className="sw-bp-trimmed-item">
                        <span className="sw-bp-trimmed-idx sw-bp-num">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <span>{item}</span>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </>
          ) : (
            <div className="sw-bp-data-card">
              <div className="sw-bp-toolbar">
                <div className="sw-bp-search-wrap">
                  <Search size={14} className="sw-bp-search-icon" aria-hidden="true" />
                  <input
                    type="text"
                    className="sw-bp-search-input"
                    aria-label="搜索功能地图"
                    placeholder="搜索模块、原子功能或标杆…"
                    value={query}
                    onChange={event => setQuery(event.target.value)}
                  />
                </div>

                <Select
                  label="业务域"
                  value={domainFilter}
                  onValueChange={setDomainFilter}
                  options={domainOptions}
                />
                <Select
                  label="验收状态"
                  value={gateFilter}
                  onValueChange={setGateFilter}
                  options={gateOptions}
                />
                <Select
                  label="标杆系统"
                  value={benchmarkFilter}
                  onValueChange={setBenchmarkFilter}
                  options={benchmarkOptions}
                />

                <div className="sw-bp-toolbar-actions">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setExpanded(buildDomainOnlyExpandedKeys(spec))}
                  >
                    收至二级
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setExpanded(buildAllExpandedKeys(spec))}
                  >
                    展开全部
                  </Button>
                  <Button
                    variant={drawer?.mode === 'benchlib' ? 'secondary' : 'outline'}
                    size="sm"
                    onClick={() =>
                      setDrawer(prev =>
                        prev?.mode === 'benchlib' ? null : { mode: 'benchlib', tab: 'systems' },
                      )
                    }
                  >
                    <ImageIcon size={14} aria-hidden="true" />
                    <span>{`标杆实证全库（${stats.traditionalBenchmarkCount + stats.cloudNativeBenchmarkCount}）`}</span>
                  </Button>
                </div>
              </div>

              {rows.length === 0 ? (
                <div className="sw-bp-empty-box">
                  <h3>暂无匹配的功能点或标杆</h3>
                  <p>请调整筛选条件或清空搜索词。</p>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setQuery('')
                      setDomainFilter('ALL')
                      setGateFilter('ALL')
                      setBenchmarkFilter('ALL')
                    }}
                  >
                    清空全部筛选
                  </Button>
                </div>
              ) : (
                <>
                  <div className="sw-bp-tree-wrap">
                    <div className="sw-bp-tree-grid" role="treegrid" aria-label="功能地图结构树表">
                      <div className="sw-bp-tree-row sw-bp-tree-header" role="row">
                        <div className="sw-bp-tree-cell sw-bp-tree-main-cell" role="columnheader">
                          功能地图结构
                        </div>
                        <div className="sw-bp-tree-cell" role="columnheader">
                          视图形态 / 契约
                        </div>
                        <div className="sw-bp-tree-cell sw-bp-col-hide-drawer" data-align="center" role="columnheader">
                          页签
                        </div>
                        <div className="sw-bp-tree-cell" data-align="center" role="columnheader">
                          验收状态
                        </div>
                        <div className="sw-bp-tree-cell sw-bp-col-hide-drawer" role="columnheader">
                          三代标杆实证
                        </div>
                      </div>

                      {rows.map(row => {
                        const padLeft = 14 + row.level * 22
                        const activeDepths = new Set<number>()
                        if (row.selected) {
                          for (let i = 0; i < row.level; i++) activeDepths.add(i)
                        }

                        const handleRowClick = () => {
                          if (row.kind === 'l1' || row.kind === 'l3') {
                            toggleExpanded(row.key)
                          } else if (row.kind === 'l2' && row.modCode) {
                            setDrawer({
                              mode: 'module',
                              domainCode: row.domainCode,
                              modCode: row.modCode,
                              tab: 'evidence',
                            })
                          } else if (row.kind === 'l4' && row.modCode && row.groupCode && row.leafCode) {
                            setDrawer({
                              mode: 'leaf',
                              domainCode: row.domainCode,
                              modCode: row.modCode,
                              groupCode: row.groupCode,
                              leafCode: row.leafCode,
                              tab: 'contract',
                            })
                          }
                        }

                        return (
                          <div
                            key={row.key}
                            role="row"
                            aria-level={row.level + 1}
                            aria-expanded={row.hasChildren ? row.isOpen : undefined}
                            data-row-kind={row.kind}
                            data-row-key={row.key}
                            data-selected={row.selected ? 'true' : 'false'}
                            className="sw-bp-tree-row"
                            onClick={handleRowClick}
                          >
                            <div className="sw-bp-tree-cell sw-bp-tree-main-cell" role="gridcell">
                              <TreeGuides
                                level={row.level}
                                ancContinues={row.ancContinues}
                                isLast={row.isLast}
                                hasChildren={row.hasChildren}
                                isExpanded={row.isOpen}
                                activeDepths={activeDepths}
                              />
                              <div className="sw-bp-tree-content" style={{ paddingLeft: padLeft }}>
                                {row.hasChildren ? (
                                  <button
                                    type="button"
                                    className="sw-bp-chevron-btn"
                                    aria-label={row.isOpen ? `收起 ${row.title}` : `展开 ${row.title}`}
                                    onClick={event => {
                                      event.stopPropagation()
                                      toggleExpanded(row.key)
                                    }}
                                  >
                                    <ChevronRight
                                      size={14}
                                      className="sw-bp-chevron-icon"
                                      data-open={row.isOpen ? 'true' : 'false'}
                                      aria-hidden="true"
                                    />
                                  </button>
                                ) : (
                                  <span className="sw-bp-leaf-spacer" aria-hidden="true" />
                                )}
                                <span className="sw-bp-node-title">{row.title}</span>
                                {row.desc && <span className="sw-bp-node-desc">{row.desc}</span>}
                              </div>
                            </div>

                            <div className="sw-bp-tree-cell" role="gridcell">
                              {row.kind === 'l2' && row.visualLabel && (
                                <span className="sw-bp-pill" data-tone="brand">
                                  {row.visualLabel}
                                </span>
                              )}
                              {row.kind === 'l4' && row.hasContract && (
                                <span className="sw-bp-contract-tag">已建验收契约</span>
                              )}
                            </div>

                            <div
                              className="sw-bp-tree-cell sw-bp-col-hide-drawer sw-bp-num sw-bp-budget-cell"
                              data-align="center"
                              role="gridcell"
                            >
                              {row.budgetText ?? ''}
                            </div>

                            <div className="sw-bp-tree-cell" data-align="center" role="gridcell">
                              {row.statusTone && row.statusLabel && (
                                <span className="sw-bp-pill sw-bp-num" data-tone={row.statusTone}>
                                  {row.statusLabel}
                                </span>
                              )}
                            </div>

                            <div className="sw-bp-tree-cell sw-bp-col-hide-drawer" role="gridcell">
                              {row.kind === 'l2' && row.modCode ? (
                                <button
                                  type="button"
                                  className="sw-bp-bm-btn"
                                  onClick={event => {
                                    event.stopPropagation()
                                    setDrawer({
                                      mode: 'module',
                                      domainCode: row.domainCode,
                                      modCode: row.modCode!,
                                      tab: 'evidence',
                                    })
                                  }}
                                >
                                  {row.bmLabel}
                                </button>
                              ) : (
                                <span className="sw-bp-muted-cell">{row.bmLabel ?? ''}</span>
                              )}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>

                  <div className="sw-bp-tree-footer">
                    <span className="sw-bp-num">
                      {`显示 ${matchedModules} 个二级模块 · ${matchedLeaves} 条原子功能点（已附实证闭环 ${stats.verifiedCount} 项）`}
                    </span>
                    <span>点击任意原子功能点，在右侧抽屉直看四段验收契约、实证状态与标杆截图</span>
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {chapter === 'map' && renderDrawer()}
      </div>

      {lightbox && (
        <div
          className="sw-bp-lightbox-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={lightbox.caption}
          onClick={event => {
            if (event.target === event.currentTarget) setLightbox(null)
          }}
        >
          <div className="sw-bp-lightbox">
            <div className="sw-bp-lightbox-head">
              <div>
                <h3>{lightbox.systemName}</h3>
                <p>{lightbox.caption}</p>
              </div>
              <Button variant="ghost" size="icon-sm" aria-label="关闭预览" onClick={() => setLightbox(null)}>
                <X size={16} aria-hidden="true" />
              </Button>
            </div>
            <div className="sw-bp-lightbox-body">
              <img
                className="sw-bp-lightbox-img"
                src={resolveMediaSrc(lightbox)}
                alt={lightbox.caption}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
