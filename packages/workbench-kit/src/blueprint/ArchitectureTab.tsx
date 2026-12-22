import * as React from 'react'
import { ChevronRight } from 'lucide-react'
import { ArchitectureDiagram } from './ArchitectureDiagram'
import { StateFlowDiagram } from './StateFlowDiagram'
import type { BlueprintArchitectureSpec, BlueprintStateMachineSpec } from './types'

export interface ArchitectureTabProps {
  title: string
  architecture?: BlueprintArchitectureSpec
  onExpandDiagram: () => void
}

export function ArchitectureTab({ title, architecture, onExpandDiagram }: ArchitectureTabProps) {
  const layers = architecture?.layers ?? []
  const stateMachines = architecture?.stateMachines ?? []
  const dataBoundaries = architecture?.dataBoundaries ?? []
  const permissionRows = architecture?.permissionMatrix?.rows ?? []
  const securityGuards = architecture?.permissionMatrix?.securityGuards ?? []
  const qualityBaselines = architecture?.qualityBaselines ?? []
  const adrs = architecture?.adrs ?? []
  const trimmed = architecture?.trimmed ?? []

  return (
    <div className="sw-bp-arch" data-bp-panel="architecture">
      <ArchitectureDiagram title={title} architecture={architecture} onExpand={onExpandDiagram} />

      {/* 1. 系统分层：图已画出结构，文字明细默认收起 */}
      <section className="sw-bp-card" data-bp-arch-block="layers" aria-label="系统分层">
        <details className="sw-bp-fold">
          <summary className="sw-bp-fold-head">
            <ChevronRight size={16} aria-hidden className="sw-bp-fold-icon" />
            <h2 className="sw-bp-card-title">系统分层</h2>
            <span className="sw-bp-muted">每层职责与边界</span>
          </summary>
        {layers.length === 0 ? (
          <div className="sw-bp-empty-note">暂无分层说明。</div>
        ) : (
          <div className="sw-bp-layer-stack">
            {layers.map((layer, idx) => (
              <article key={layer.id} className="sw-bp-layer-card">
                <div className="sw-bp-layer-head">
                  <span className="sw-bp-layer-index">L{idx + 1}</span>
                  <h3 className="sw-bp-layer-name">{layer.name}</h3>
                </div>
                <p className="sw-bp-layer-resp">{layer.responsibility}</p>
                {layer.components.length > 0 && (
                  <div className="sw-bp-chip-list">
                    {layer.components.map(comp => (
                      <span key={comp} className="sw-bp-chip">{comp}</span>
                    ))}
                  </div>
                )}
                {layer.boundaryNote && (
                  <div className="sw-bp-layer-boundary">边界约束：{layer.boundaryNote}</div>
                )}
              </article>
            ))}
          </div>
        )}
        </details>
      </section>

      {/* 2. 核心对象与状态流转 */}
      <section
        className="sw-bp-card"
        data-bp-arch-block="stateMachines"
        aria-label="核心对象与状态流转"
      >
        <div className="sw-bp-card-head">
          <div>
            <h2 className="sw-bp-card-title">核心对象与状态流转</h2>
            <p className="sw-bp-card-desc">
              核心业务对象有哪些状态，怎样变化，哪些规则始终成立。
            </p>
          </div>
        </div>
        {stateMachines.length === 0 ? (
          <div className="sw-bp-empty-note">暂无状态流转说明。</div>
        ) : (
          <div className="sw-bp-sm-grid">
            {stateMachines.map(machine => (
              <StateMachineCard key={machine.id} machine={machine} />
            ))}
          </div>
        )}
      </section>

      {/* 3. 数据归属与流向 */}
      <section
        className="sw-bp-card"
        data-bp-arch-block="dataBoundaries"
        aria-label="数据归属与流向"
      >
        <div className="sw-bp-card-head">
          <div>
            <h2 className="sw-bp-card-title">数据归属与流向</h2>
            <p className="sw-bp-card-desc">
              每类数据在哪里维护，哪些地方只能读取。
            </p>
          </div>
        </div>
        {dataBoundaries.length === 0 ? (
          <div className="sw-bp-empty-note">暂无数据归属说明。</div>
        ) : (
          <div className="sw-bp-grid-table sw-bp-grid-4" role="table" aria-label="数据归属表">
            <div className="sw-bp-grid-row sw-bp-grid-head" role="row">
              <div className="sw-bp-grid-cell" role="columnheader">核心对象</div>
              <div className="sw-bp-grid-cell" role="columnheader">维护位置</div>
              <div className="sw-bp-grid-cell" role="columnheader">只读使用方</div>
              <div className="sw-bp-grid-cell" role="columnheader">协作约定</div>
            </div>
            {dataBoundaries.map(item => (
              <div key={item.id} className="sw-bp-grid-row" role="row">
                <div className="sw-bp-grid-cell sw-bp-cell-strong" role="cell">{item.objectName}</div>
                <div className="sw-bp-grid-cell" role="cell">
                  <span className="sw-bp-chip">{item.singleSourceOfTruth}</span>
                </div>
                <div className="sw-bp-grid-cell" role="cell">
                  {item.readonlyConsumers.length > 0 ? (
                    <div className="sw-bp-chip-list">
                      {item.readonlyConsumers.map(consumer => (
                        <span key={consumer} className="sw-bp-chip">{consumer}</span>
                      ))}
                    </div>
                  ) : (
                    <span className="sw-bp-muted">—</span>
                  )}
                </div>
                <div className="sw-bp-grid-cell" role="cell">{item.contract}</div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 4. 角色权限与数据隔离 */}
      <section
        className="sw-bp-card"
        data-bp-arch-block="permissionMatrix"
        aria-label="角色权限与数据隔离"
      >
        <div className="sw-bp-card-head">
          <div>
            <h2 className="sw-bp-card-title">角色权限与数据隔离</h2>
            <p className="sw-bp-card-desc">
              每个角色对核心对象可以做什么，以及个人数据如何隔离。
            </p>
          </div>
        </div>
        {permissionRows.length === 0 && securityGuards.length === 0 ? (
          <div className="sw-bp-empty-note">暂无权限说明。</div>
        ) : (
          <div className="sw-bp-arch-stack">
            {permissionRows.length > 0 && (
              <div className="sw-bp-grid-table sw-bp-grid-7" role="table" aria-label="角色权限表">
                <div className="sw-bp-grid-row sw-bp-grid-head" role="row">
                  <div className="sw-bp-grid-cell" role="columnheader">角色</div>
                  <div className="sw-bp-grid-cell" role="columnheader">核心对象</div>
                  <div className="sw-bp-grid-cell" role="columnheader">读</div>
                  <div className="sw-bp-grid-cell" role="columnheader">写</div>
                  <div className="sw-bp-grid-cell" role="columnheader">审</div>
                  <div className="sw-bp-grid-cell" role="columnheader">导出</div>
                  <div className="sw-bp-grid-cell" role="columnheader">个人接口</div>
                </div>
                {permissionRows.map((row, idx) => (
                  <div key={`${row.role}-${row.objectName}-${idx}`} className="sw-bp-grid-row" role="row">
                    <div className="sw-bp-grid-cell sw-bp-cell-strong" role="cell">{row.role}</div>
                    <div className="sw-bp-grid-cell" role="cell">{row.objectName}</div>
                    <div className="sw-bp-grid-cell" role="cell">{row.read}</div>
                    <div className="sw-bp-grid-cell" role="cell">{row.write}</div>
                    <div className="sw-bp-grid-cell" role="cell">{row.approve}</div>
                    <div className="sw-bp-grid-cell" role="cell">{row.export}</div>
                    <div className="sw-bp-grid-cell" role="cell">{row.personalApi}</div>
                  </div>
                ))}
              </div>
            )}

            {securityGuards.length > 0 && (
              <div className="sw-bp-guard-box">
                <div className="sw-bp-sub-heading">安全与隔离要求</div>
                <ul className="sw-bp-bullet-list">
                  {securityGuards.map((guard, idx) => (
                    <li key={idx}>{guard}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </section>

      {/* 5. 质量要求与应急方案 */}
      <section
        className="sw-bp-card"
        data-bp-arch-block="qualityBaselines"
        aria-label="质量要求与应急方案"
      >
        <div className="sw-bp-card-head">
          <div>
            <h2 className="sw-bp-card-title">质量要求与应急方案</h2>
            <p className="sw-bp-card-desc">
              性能、可用性和一致性的要求，以及出问题时如何恢复。
            </p>
          </div>
        </div>
        {qualityBaselines.length === 0 ? (
          <div className="sw-bp-empty-note">暂无质量要求。</div>
        ) : (
          <div className="sw-bp-grid-table sw-bp-grid-3" role="table" aria-label="质量要求表">
            <div className="sw-bp-grid-row sw-bp-grid-head" role="row">
              <div className="sw-bp-grid-cell" role="columnheader">维度</div>
              <div className="sw-bp-grid-cell" role="columnheader">要求</div>
              <div className="sw-bp-grid-cell" role="columnheader">应急方案</div>
            </div>
            {qualityBaselines.map(item => (
              <div key={item.id} className="sw-bp-grid-row" role="row">
                <div className="sw-bp-grid-cell sw-bp-cell-strong" role="cell">{item.dimension}</div>
                <div className="sw-bp-grid-cell" role="cell">{item.targetOrRule}</div>
                <div className="sw-bp-grid-cell" role="cell">{item.fallbackOrRollback}</div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 6. 关键决策与不做的事 */}
      <section
        className="sw-bp-card"
        data-bp-arch-block="adrs"
        aria-label="关键决策与不做的事"
      >
        <div className="sw-bp-card-head">
          <div>
            <h2 className="sw-bp-card-title">关键决策与不做的事</h2>
            <p className="sw-bp-card-desc">
              已经定下的方案、没有采用的方案和理由，以及明确不做的范围。
            </p>
          </div>
        </div>
        {adrs.length === 0 && trimmed.length === 0 ? (
          <div className="sw-bp-empty-note">暂无决策记录。</div>
        ) : (
          <div className="sw-bp-arch-stack">
            {adrs.length > 0 && (
              <div className="sw-bp-adr-grid">
                {adrs.map(adr => (
                  <article key={adr.id} className="sw-bp-adr-card">
                    <h3 className="sw-bp-adr-topic">{adr.topic}</h3>
                    <div className="sw-bp-adr-row">
                      <span className="sw-bp-adr-key">结论</span>
                      <span>{adr.decision}</span>
                    </div>
                    <div className="sw-bp-adr-row">
                      <span className="sw-bp-adr-key">未采用的方案与理由</span>
                      <span className="sw-bp-muted">{adr.rejectedAlternatives}</span>
                    </div>
                  </article>
                ))}
              </div>
            )}

            {trimmed.length > 0 && (
              <div className="sw-bp-trimmed-box">
                <div className="sw-bp-sub-heading">明确不做</div>
                <ul className="sw-bp-bullet-list">
                  {trimmed.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  )
}

/** Choosing a state in the diagram narrows the list below it to that state's own transitions. */
function StateMachineCard({ machine }: { machine: BlueprintStateMachineSpec }) {
  const [selected, setSelected] = React.useState<string | null>(null)
  const chosen = selected !== null && machine.states.includes(selected) ? selected : null
  const transitions = machine.transitions.filter(tr => chosen === null || tr.from === chosen || tr.to === chosen)

  return (
    <article
      className="sw-bp-sm-card"
      onKeyDown={event => {
        if (event.key === 'Escape' && chosen !== null) {
          event.stopPropagation()
          setSelected(null)
        }
      }}
    >
      <div className="sw-bp-sm-head">
        <h3 className="sw-bp-sm-title">{machine.objectName}</h3>
        {machine.description && <p className="sw-bp-sm-desc">{machine.description}</p>}
      </div>

      <StateFlowDiagram machine={machine} selected={chosen} onSelect={setSelected} />

      <div className="sw-bp-sm-rules">
        {machine.transitions.length > 0 && (
          <div className="sw-bp-sub-block" aria-live="polite">
            <div className="sw-bp-sub-heading">状态变化条件{chosen !== null && `：${chosen}`}</div>
            {transitions.length > 0 ? (
              <ul className="sw-bp-transition-list">
                {transitions.map((tr, idx) => (
                  <li key={`${tr.from}-${tr.to}-${idx}`} className="sw-bp-transition-item">
                    <span className="sw-bp-transition-path">
                      {tr.from} → {tr.to}
                    </span>
                    <span className="sw-bp-transition-trigger">触发：{tr.trigger}</span>
                    <span className="sw-bp-transition-guard">条件：{tr.guard}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="sw-bp-empty-inline">这个状态还没有登记变化条件。</div>
            )}
          </div>
        )}

        {machine.invariants.length > 0 && (
          <div className="sw-bp-sub-block">
            <div className="sw-bp-sub-heading">始终成立的规则</div>
            <ul className="sw-bp-bullet-list">
              {machine.invariants.map((inv, idx) => (
                <li key={idx}>{inv}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </article>
  )
}
