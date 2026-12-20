import * as React from 'react'
import type { BlueprintArchitectureSpec } from './types'

export interface ArchitectureTabProps {
  architecture?: BlueprintArchitectureSpec
}

export function ArchitectureTab({ architecture }: ArchitectureTabProps) {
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
      {/* 1. 四层单一底座分层 */}
      <section className="sw-bp-card" data-bp-arch-block="layers" aria-label="四层单一底座分层">
        <div className="sw-bp-card-head">
          <div>
            <h2 className="sw-bp-card-title">四层单一底座分层</h2>
            <p className="sw-bp-card-desc">
              声明式定义壳层、视觉原语、业务台与数据安全底座的职责边界，严禁跨层耦合。
            </p>
          </div>
        </div>
        {layers.length === 0 ? (
          <div className="sw-bp-empty-note">暂未配置四层底座分层声明。</div>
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
      </section>

      {/* 2. 核心领域对象与关键状态机（含不变式） */}
      <section
        className="sw-bp-card"
        data-bp-arch-block="stateMachines"
        aria-label="核心领域对象与关键状态机"
      >
        <div className="sw-bp-card-head">
          <div>
            <h2 className="sw-bp-card-title">核心领域对象与关键状态机（含不变式）</h2>
            <p className="sw-bp-card-desc">
              聚焦核心业务对象的生命周期流转、关键跃迁硬门控及不可违背不变式。
            </p>
          </div>
        </div>
        {stateMachines.length === 0 ? (
          <div className="sw-bp-empty-note">暂未配置核心领域对象与状态机声明。</div>
        ) : (
          <div className="sw-bp-sm-grid">
            {stateMachines.map(machine => (
              <article key={machine.id} className="sw-bp-sm-card">
                <div className="sw-bp-sm-head">
                  <h3 className="sw-bp-sm-title">{machine.objectName}</h3>
                  {machine.description && (
                    <p className="sw-bp-sm-desc">{machine.description}</p>
                  )}
                </div>

                {machine.states.length > 0 && (
                  <div className="sw-bp-state-chain" aria-label={`${machine.objectName} 状态流转链`}>
                    {machine.states.map((state, idx) => (
                      <React.Fragment key={`${state}-${idx}`}>
                        <span className="sw-bp-state-node">{state}</span>
                        {idx < machine.states.length - 1 && (
                          <span className="sw-bp-state-arrow" aria-hidden="true">-&gt;</span>
                        )}
                      </React.Fragment>
                    ))}
                  </div>
                )}

                {machine.transitions.length > 0 && (
                  <div className="sw-bp-sub-block">
                    <div className="sw-bp-sub-heading">关键跃迁与硬门控规则</div>
                    <ul className="sw-bp-transition-list">
                      {machine.transitions.map((tr, idx) => (
                        <li key={`${tr.from}-${tr.to}-${idx}`} className="sw-bp-transition-item">
                          <span className="sw-bp-transition-path">
                            {tr.from} -&gt; {tr.to}
                          </span>
                          <span className="sw-bp-transition-trigger">触发：{tr.trigger}</span>
                          <span className="sw-bp-transition-guard">门控：{tr.guard}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {machine.invariants.length > 0 && (
                  <div className="sw-bp-sub-block">
                    <div className="sw-bp-sub-heading">不可违背不变式</div>
                    <ul className="sw-bp-bullet-list">
                      {machine.invariants.map((inv, idx) => (
                        <li key={idx}>{inv}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </section>

      {/* 3. 跨工作台单源正本与数据流边界 */}
      <section
        className="sw-bp-card"
        data-bp-arch-block="dataBoundaries"
        aria-label="跨工作台单源正本与数据流边界"
      >
        <div className="sw-bp-card-head">
          <div>
            <h2 className="sw-bp-card-title">跨工作台单源正本与数据流边界</h2>
            <p className="sw-bp-card-desc">
              明确每类核心对象的唯一写入正本与下游只读消费契约，杜绝多源回写覆盖。
            </p>
          </div>
        </div>
        {dataBoundaries.length === 0 ? (
          <div className="sw-bp-empty-note">暂未配置单源正本与数据流边界。</div>
        ) : (
          <div className="sw-bp-grid-table sw-bp-grid-4" role="table" aria-label="单源正本边界表">
            <div className="sw-bp-grid-row sw-bp-grid-head" role="row">
              <div className="sw-bp-grid-cell" role="columnheader">核心对象</div>
              <div className="sw-bp-grid-cell" role="columnheader">唯一写入正本</div>
              <div className="sw-bp-grid-cell" role="columnheader">下游只读 / 消费方</div>
              <div className="sw-bp-grid-cell" role="columnheader">协作与隔离契约</div>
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

      {/* 4. 角色权限矩阵与公私隔离护栏 */}
      <section
        className="sw-bp-card"
        data-bp-arch-block="permissionMatrix"
        aria-label="角色权限矩阵与公私隔离护栏"
      >
        <div className="sw-bp-card-head">
          <div>
            <h2 className="sw-bp-card-title">角色权限矩阵与公私隔离护栏</h2>
            <p className="sw-bp-card-desc">
              按角色与核心对象声明读、写、审、导出与个人接口边界，落实职责分离与公私隔离。
            </p>
          </div>
        </div>
        {permissionRows.length === 0 && securityGuards.length === 0 ? (
          <div className="sw-bp-empty-note">暂未配置角色权限矩阵与公私隔离护栏。</div>
        ) : (
          <div className="sw-bp-arch-stack">
            {permissionRows.length > 0 && (
              <div className="sw-bp-grid-table sw-bp-grid-7" role="table" aria-label="角色权限矩阵">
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
                <div className="sw-bp-sub-heading">安全与公私隔离护栏</div>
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

      {/* 5. 质量底线、失败降级与回退基线 */}
      <section
        className="sw-bp-card"
        data-bp-arch-block="qualityBaselines"
        aria-label="质量底线、失败降级与回退基线"
      >
        <div className="sw-bp-card-head">
          <div>
            <h2 className="sw-bp-card-title">质量底线、失败降级与回退基线</h2>
            <p className="sw-bp-card-desc">
              约定性能、包体、可用性与一致性硬指标，以及异常发生时的降级与可逆回退路径。
            </p>
          </div>
        </div>
        {qualityBaselines.length === 0 ? (
          <div className="sw-bp-empty-note">暂未配置质量底线与降级回退基线。</div>
        ) : (
          <div className="sw-bp-grid-table sw-bp-grid-3" role="table" aria-label="质量底线与降级策略表">
            <div className="sw-bp-grid-row sw-bp-grid-head" role="row">
              <div className="sw-bp-grid-cell" role="columnheader">维度</div>
              <div className="sw-bp-grid-cell" role="columnheader">硬指标 / 规则</div>
              <div className="sw-bp-grid-cell" role="columnheader">降级或回退策略</div>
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

      {/* 6. 关键架构决策记录（ADR）与明确裁剪红线 */}
      <section
        className="sw-bp-card"
        data-bp-arch-block="adrs"
        aria-label="关键架构决策记录与明确裁剪红线"
      >
        <div className="sw-bp-card-head">
          <div>
            <h2 className="sw-bp-card-title">关键架构决策记录（ADR）与明确裁剪红线</h2>
            <p className="sw-bp-card-desc">
              固化已拍板的关键架构取舍与否决理由，并列出永久不做的范围边界。
            </p>
          </div>
        </div>
        {adrs.length === 0 && trimmed.length === 0 ? (
          <div className="sw-bp-empty-note">暂未配置关键架构决策记录与裁剪红线。</div>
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
                      <span className="sw-bp-adr-key">否决方案与理由</span>
                      <span className="sw-bp-muted">{adr.rejectedAlternatives}</span>
                    </div>
                  </article>
                ))}
              </div>
            )}

            {trimmed.length > 0 && (
              <div className="sw-bp-trimmed-box">
                <div className="sw-bp-sub-heading">明确裁剪红线（永久不做）</div>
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
