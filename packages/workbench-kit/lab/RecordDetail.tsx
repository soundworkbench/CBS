import * as React from 'react'
import {
  AlertTriangle,
  Building2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Download,
  FileCheck,
  FileText,
  GitBranch,
  Layers,
  MessageSquarePlus,
  Plus,
  Send,
  ShieldCheck,
  Sparkles,
  Wrench,
} from '../src/shared-icons'
import { Choice, SceneBar, SceneState, useSave, useShowcase } from './Sample'
import { Button, StatusPill } from '../src/patterns'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../src/table'
import {
  ActivityComposer,
  AudioSummaryCard,
  RecordDetailLayout,
  RecordDetailStepper,
  RecordFocusBanner,
  RecordPropertyGroup,
  RecordQuickActions,
  RecordRelatedGroup,
  RelativeAgeIndicator,
  SignoffChecklist,
  TimelineList,
  type ActivityEntry,
  type RecordDetailStep,
  type RecordDetailTab,
  type RecordMiniMetricItem,
  type SignoffChecklistItem,
  type SignoffStatus,
  type TimelineItem,
} from '../src/records'

type ObjectKey = 'project' | 'deal' | 'account' | 'product' | 'part'

const objectChoices: readonly { key: ObjectKey; label: string }[] = [
  { key: 'project', label: '① 研发项目' },
  { key: 'deal', label: '② 商机' },
  { key: 'account', label: '③ 客户' },
  { key: 'product', label: '④ 产品' },
  { key: 'part', label: '⑤ 物料' },
]

type Interaction = TimelineItem & { kind: ActivityEntry['kind'] | '字段变更' }

const projectSteps: readonly RecordDetailStep[] = [
  { id: 'concept', label: '概念立项', meta: '已完成' },
  { id: 'design', label: '方案设计', meta: '当前' },
  { id: 'proto', label: '样机验证' },
  { id: 'pilot', label: '试产导入' },
  { id: 'mp', label: '量产发布' },
]

const dealSteps: readonly RecordDetailStep[] = [
  { id: 'lead', label: '线索确认' },
  { id: 'qualify', label: '需求澄清' },
  { id: 'proposal', label: '方案报价' },
  { id: 'review', label: '商务评审', meta: '9 天' },
  { id: 'won', label: '赢单签约' },
]

const accountSteps: readonly RecordDetailStep[] = [
  { id: 'prospect', label: '潜在客户' },
  { id: 'onboarding', label: '认证导入' },
  { id: 'strategic', label: '战略合作' },
  { id: 'renewal', label: '长期续约' },
]

const productSteps: readonly RecordDetailStep[] = [
  { id: 'pre', label: '预研验证' },
  { id: 'evt', label: 'EVT 样机' },
  { id: 'dvt', label: 'DVT 测试' },
  { id: 'pvt', label: 'PVT 试产' },
  { id: 'mp', label: 'MP 量产' },
]

const partSteps: readonly RecordDetailStep[] = [
  { id: 'eval', label: '选型评估' },
  { id: 'sample', label: '样品承认' },
  { id: 'preferred', label: '优选量产' },
  { id: 'caution', label: '限用预警' },
  { id: 'eol', label: '停产替代' },
]

const initialProjectSignoffs: SignoffChecklistItem[] = [
  {
    id: 'veto-cal',
    label: '【一票否决】声压校准溯源证书归档',
    owner: '计量质量组',
    status: 'rejected',
    note: '缺少 1 kHz 参考传声器二级校准报告，归档后方可解除样机阶段卡点。',
  },
  {
    id: 'veto-mems',
    label: '【一票否决】核心 MEMS 传感器二供锁定',
    owner: '供应链工程组',
    status: 'pending',
    note: '二供温漂一致性测试尚缺 -20℃ 低温段数据。',
  },
  {
    id: 'prd-spec',
    label: '互易校准腔体机械公差评审',
    owner: '结构设计组',
    status: 'passed',
    note: '公差带已收敛至 ±0.015 mm。',
  },
  {
    id: 'fw-plan',
    label: '嵌入式校准算法验证方案',
    owner: '算法软件组',
    status: 'passed',
  },
]

const projectTeamRoles = [
  { role: '项目经理 (PM)', member: '张工', group: '声学计量组', assigned: true },
  { role: '声学系统架构师', member: '待指派', group: '声学研发部', assigned: false },
  { role: '硬件电路负责人', member: '待指派', group: '硬件工程部', assigned: false },
  { role: '结构设计负责人', member: '待指派', group: '结构工程部', assigned: false },
  { role: '嵌入式固件负责人', member: '待指派', group: '软件工程部', assigned: false },
  { role: '声学算法负责人', member: '待指派', group: '算法部', assigned: false },
  { role: '计量校准负责人', member: '待指派', group: '质量中心', assigned: false },
  { role: 'DQA 质量代表', member: '待指派', group: '质量中心', assigned: false },
  { role: 'NPI 试产导入代表', member: '待指派', group: '制造工程部', assigned: false },
  { role: '供应链采购代表', member: '待指派', group: '供应链部', assigned: false },
  { role: '器件可靠性代表', member: '待指派', group: '测试实验室', assigned: false },
  { role: '安规与 EMC 代表', member: '待指派', group: '合规实验室', assigned: false },
  { role: '工业设计代表', member: '待指派', group: '产品设计部', assigned: false },
  { role: '测试治具代表', member: '待指派', group: '测试工程部', assigned: false },
  { role: '成本核算代表', member: '待指派', group: '财经部', assigned: false },
  { role: '产品市场代表', member: '待指派', group: '产品管理部', assigned: false },
  { role: '技术文档代表', member: '待指派', group: '资料工程部', assigned: false },
] as const

const initialDealHistory: Interaction[] = [
  {
    id: 'follow-1',
    kind: '跟进记录',
    actor: '华东销售组',
    status: 'comment',
    time: '06-14 16:20',
    detail: '已发送 CRY2623 工业声学成像仪选型对比与校准服务清单，客户技术团队确认 128 通道方案满足产线漏气定位需求。',
  },
  {
    id: 'blocker-1',
    kind: '跨部门卡点',
    actor: '交付支持组',
    role: '跨部门卡点',
    status: 'rejected',
    time: '06-08 14:30',
    detail: '客户要求同步提供出厂计量校准溯源包，需确认互易校准仪试产排期是否覆盖首批交付窗口。',
  },
  {
    id: 'field-1',
    kind: '字段变更',
    actor: '商务组',
    role: '字段变更',
    status: 'info',
    time: '06-05 11:10',
    detail: '新增 2 年年度校准服务包，预计签约金额由 48 万元调整为 52 万元。',
  },
]

const initialAccountHistory: Interaction[] = [
  {
    id: 'acc-1',
    kind: '跟进记录',
    actor: '大客户组',
    status: 'approved',
    time: '06-12 15:00',
    detail: '与蓝海消费电子集团智能硬件 BG 完成年度框架协议预审，确认声学检测 BU 与整机产线 BU 共用集采阶梯价。',
  },
  {
    id: 'acc-2',
    kind: '跟进记录',
    actor: '技术支持组',
    status: 'info',
    time: '06-04 10:15',
    detail: '完成华东工厂声学暗室现场巡检，客户计划 Q3 扩充 2 套产线声学成像仪。',
  },
]

function resolveInitialObject(recordParam: string | null): ObjectKey {
  if (recordParam === 'deal' || recordParam === 'OPP-2026-205' || recordParam === 'OP-205') return 'deal'
  if (recordParam === 'account' || recordParam === 'ACC-1088') return 'account'
  if (recordParam === 'product' || recordParam === 'PRD-CRY2623') return 'product'
  if (recordParam === 'part' || recordParam === 'MAT-MEMS-402') return 'part'
  return 'project'
}

export function RecordDetailSample() {
  const { scene, open, getParam, setParam } = useShowcase()
  const save = useSave()

  const [activeObject, setActiveObject] = React.useState<ObjectKey>(() => resolveInitialObject(getParam('record')))
  const [rightCollapsed, setRightCollapsed] = React.useState(false)
  const [tabByObject, setTabByObject] = React.useState<Record<ObjectKey, string>>({
    project: 'overview',
    deal: 'timeline',
    account: 'overview',
    product: 'specs',
    part: 'where-used',
  })
  const [signoffs, setSignoffs] = React.useState<SignoffChecklistItem[]>(initialProjectSignoffs)
  const [entriesByObject, setEntriesByObject] = React.useState<Partial<Record<ObjectKey, Interaction[]>>>({})
  const [callChecked, setCallChecked] = React.useState<Record<string, boolean>>({})
  const [notice, setNotice] = React.useState<string>('')
  const [editableValues, setEditableValues] = React.useState({
    projectOwner: '张工 · 声学计量组',
    projectDate: '2026-09-30',
    dealNextStep: '周四确认分期付款与校准包交付日',
  })

  React.useEffect(() => {
    if (scene === 'draft' && (activeObject === 'project' || activeObject === 'deal' || activeObject === 'account')) {
      setTabByObject(prev => (prev[activeObject] === 'timeline' ? prev : { ...prev, [activeObject]: 'timeline' }))
    }
  }, [scene, activeObject])

  const jumpTo = (target: ObjectKey, reason?: string) => {
    setActiveObject(target)
    setParam('record', target)
    if (reason) setNotice(reason)
  }

  const setActiveTab = (obj: ObjectKey, tabId: string) => {
    setTabByObject(prev => ({ ...prev, [obj]: tabId }))
  }

  const updateSignoffStatus = (id: string, nextStatus: SignoffStatus) => {
    setSignoffs(prev => prev.map(item => (item.id === id ? { ...item, status: nextStatus } : item)))
    setNotice(`已更新交付项状态为「${nextStatus === 'passed' ? '已通过' : nextStatus === 'rejected' ? '未通过' : nextStatus === 'na' ? '不适用' : '待审'}」`)
  }

  const appendEntry = async (obj: ObjectKey, entry: ActivityEntry) => {
    await save()
    setEntriesByObject(prev => ({
      ...prev,
      [obj]: [entry, ...(prev[obj] ?? [])],
    }))
    setNotice(`已写入新的${entry.kind}`)
  }

  const handleInlineEdit = (key: keyof typeof editableValues, label: string, nextValue: string) => {
    setEditableValues(prev => ({ ...prev, [key]: nextValue }))
    setNotice(`已原地更新「${label}」为 ${nextValue}`)
  }

  if (scene === 'empty') {
    return (
      <>
        <SceneBar />
        <SceneState name="记录">
          <RecordDetailLayout
            code="NEW-2026-001"
            copyableCode
            title="新建空态记录"
            subtitle="待补全归属与阶段"
            status={<StatusPill tone="neutral">草稿</StatusPill>}
            onBack={() => open('collection', { params: { view: 'board' } })}
            backLabel="返回数据视图"
            rightCollapsed={rightCollapsed}
            onRightCollapsedChange={setRightCollapsed}
            lifecycleBar={<RecordDetailStepper steps={projectSteps} currentStepId="concept" readonly />}
            properties={[{
              id: 'empty-props',
              title: '基础属性',
              content: (
                <RecordPropertyGroup
                  items={[
                    { label: '负责人', emptyText: '待分配', editable: true, onEdit: () => setNotice('触发原地指派负责人') },
                    { label: '目标日期', emptyText: '未设定', tabular: true },
                  ]}
                />
              ),
            }]}
            tabs={[
              { id: 'overview', label: '概览', content: <p className="lab-note">暂无概览记录，可先在左栏补全属性或从右栏添加关联对象。</p> },
              { id: 'timeline', label: '推进记录', count: 0, content: <p className="lab-note">暂无推进记录</p> },
            ]}
            related={(
              <>
                <RecordRelatedGroup
                  title="关联产品"
                  items={[]}
                  emptyActionLabel="添加关联产品"
                  onEmptyAction={() => setNotice('已触发「添加关联产品」选择器')}
                />
                <RecordRelatedGroup
                  title="关联文档"
                  items={[]}
                  emptyActionLabel="添加关联文档"
                  onEmptyAction={() => setNotice('已触发「添加关联文档」选择器')}
                />
              </>
            )}
          />
        </SceneState>
      </>
    )
  }

  /* ------------------------------------------------------------------------ */
  /*  Render selected CBS v2 object template                                  */
  /* ------------------------------------------------------------------------ */

  const renderDetail = () => {
    if (activeObject === 'project') {
      const vetoCount = signoffs.filter(item => item.id.startsWith('veto-') && item.status !== 'passed').length
      const doneCount = signoffs.filter(item => item.status === 'passed').length
      const projectMetrics: RecordMiniMetricItem[] = [
        { id: 'deliverables', label: '交付完成', value: `${doneCount}/${signoffs.length}`, tone: doneCount === signoffs.length ? 'ok' : 'accent' },
        { id: 'days', label: '距评审', value: '12 天' },
        { id: 'veto', label: '否决卡点', value: `${vetoCount} 项`, tone: vetoCount > 0 ? 'danger' : 'ok' },
      ]
      const projectHistory: Interaction[] = [
        ...(entriesByObject.project ?? []),
        {
          id: 'prj-1',
          kind: '跟进记录',
          actor: '声学计量组',
          status: 'approved',
          time: '06-15 14:10',
          detail: '已完成互易校准腔体机械公差会签，下一步等待计量质量组归档 1 kHz 溯源证书。',
        },
        {
          id: 'prj-2',
          kind: '跨部门卡点',
          actor: '供应链工程组',
          status: 'rejected',
          time: '06-11 09:45',
          detail: '高灵敏度 MEMS 声学传感器二供低温段温漂尚未闭环，已关联至物料 MAT-MEMS-402 跟进。',
        },
      ]

      const tabs: RecordDetailTab[] = [
        {
          id: 'overview',
          label: '概览',
          content: (
            <div className="lab-detail-pane">
              <SignoffChecklist
                title="立项交付与一票否决清单"
                items={signoffs}
                onStatusChange={updateSignoffStatus}
              />
            </div>
          ),
        },
        {
          id: 'deliverables',
          label: '交付清单',
          count: signoffs.length,
          content: (
            <Table aria-label="立项交付清单">
              <TableHeader>
                <TableRow>
                  <TableHead>交付物</TableHead>
                  <TableHead>责任组</TableHead>
                  <TableHead>签核状态</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {signoffs.map(item => (
                  <TableRow key={item.id}>
                    <TableCell>{item.label}</TableCell>
                    <TableCell>{item.owner}</TableCell>
                    <TableCell>
                      <StatusPill tone={item.status === 'passed' ? 'ok' : item.status === 'rejected' ? 'danger' : 'warn'}>
                        {item.status === 'passed' ? '已通过' : item.status === 'rejected' ? '阻断' : '待审'}
                      </StatusPill>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ),
        },
        {
          id: 'timeline',
          label: '推进记录',
          count: projectHistory.length,
          content: <TimelineList items={projectHistory} label="研发项目推进记录" />,
        },
        {
          id: 'team',
          label: '团队 1/17',
          content: (
            <div className="lab-detail-pane">
              <p className="lab-note">低频 17 角色团队矩阵已收归二级页签，不再霸占概览首屏。</p>
              <Table aria-label="项目团队角色矩阵">
                <TableHeader>
                  <TableRow>
                    <TableHead>标准角色</TableHead>
                    <TableHead>归属部门</TableHead>
                    <TableHead>当前配置</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {projectTeamRoles.map(row => (
                    <TableRow key={row.role}>
                      <TableCell>{row.role}</TableCell>
                      <TableCell>{row.group}</TableCell>
                      <TableCell>
                        <StatusPill tone={row.assigned ? 'ok' : 'neutral'}>{row.member}</StatusPill>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ),
        },
      ]

      return (
        <RecordDetailLayout
          key="project"
          code="PRJ-2026-041"
          copyableCode
          title="互易校准仪"
          subtitle="声学计量产线 · 新产品开发"
          status={<StatusPill tone="warn">方案设计</StatusPill>}
          metric="38%"
          onBack={() => open('collection', { params: { view: 'board' } })}
          backLabel="返回数据视图"
          rightCollapsed={rightCollapsed}
          onRightCollapsedChange={setRightCollapsed}
          actions={(
            <RecordQuickActions
              items={[
                { id: 'log', label: '记推进', icon: <MessageSquarePlus size={15} />, tone: 'accent', onClick: () => setActiveTab('project', 'timeline') },
                { id: 'blocker', label: '提卡点', icon: <AlertTriangle size={15} />, onClick: () => setActiveTab('project', 'overview') },
                { id: 'review', label: '发评审', icon: <ClipboardCheck size={15} />, onClick: () => setNotice('已发起「互易校准仪」方案阶段评审') },
                { id: 'export', label: '导出', icon: <Download size={15} />, onClick: () => setNotice('已导出立项交付清单（PRJ-2026-041）') },
              ]}
            />
          )}
          miniMetrics={projectMetrics}
          properties={[
            {
              id: 'prj-base',
              title: '基础属性',
              content: (
                <RecordPropertyGroup
                  items={[
                    {
                      label: '项目经理',
                      value: editableValues.projectOwner,
                      editable: true,
                      onEdit: () => handleInlineEdit(
                        'projectOwner',
                        '项目经理',
                        editableValues.projectOwner === '张工 · 声学计量组' ? '陈工 · 声学研发部' : '张工 · 声学计量组',
                      ),
                    },
                    { label: '产品线', value: '声学计量仪器' },
                    {
                      label: '目标发布',
                      value: editableValues.projectDate,
                      tabular: true,
                      editable: true,
                      onEdit: () => handleInlineEdit(
                        'projectDate',
                        '目标发布',
                        editableValues.projectDate === '2026-09-30' ? '2026-10-15' : '2026-09-30',
                      ),
                    },
                    { label: '研发预算', value: '86 万元', tabular: true },
                  ]}
                />
              ),
            },
          ]}
          lifecycleBar={(
            <RecordDetailStepper
              aria-label="研发项目生命周期"
              steps={projectSteps}
              currentStepId="design"
              readonly
            />
          )}
          focusBanner={vetoCount > 0 ? (
            <RecordFocusBanner
              tone="danger"
              title={`${vetoCount} 项一票否决卡点待解除`}
              description="声压校准溯源证书未归档、核心 MEMS 传感器二供未锁定，解除前不可转入样机验证。"
              actionLabel="查看卡点"
              onAction={() => setActiveTab('project', 'overview')}
            />
          ) : undefined}
          tabs={tabs}
          activeTab={tabByObject.project}
          onTabChange={id => setActiveTab('project', id)}
          composer={tabByObject.project === 'timeline' ? (
            <ActivityComposer actor="声学计量组" onSubmit={entry => appendEntry('project', entry)} />
          ) : undefined}
          alertCount={vetoCount}
          related={(
            <>
              <RecordRelatedGroup
                title="待补齐前置项"
                items={[
                  {
                    id: 'sig-cal',
                    title: '1 kHz 声压校准溯源证书',
                    meta: '计量质量组 · 阻断样机评审',
                    status: <StatusPill tone="danger">缺件</StatusPill>,
                    onClick: () => setActiveTab('project', 'overview'),
                  },
                ]}
              />
              <RecordRelatedGroup
                title="关联产品"
                items={[
                  {
                    id: 'rel-prd',
                    code: 'PRD-CRY2623',
                    title: 'CRY2623 工业声学成像仪',
                    meta: '量产主力机型 · 共享校准底座',
                    status: <StatusPill tone="ok">MP</StatusPill>,
                    onClick: () => jumpTo('product', '已跳转至关联产品：CRY2623 工业声学成像仪'),
                  },
                ]}
              />
              <RecordRelatedGroup
                title="核心物料"
                items={[
                  {
                    id: 'rel-mat',
                    code: 'MAT-MEMS-402',
                    title: '高灵敏度 MEMS 声学传感器',
                    meta: '二供验证中 · 6 周交期',
                    status: <StatusPill tone="warn">单一主供</StatusPill>,
                    onClick: () => jumpTo('part', '已跳转至核心物料：高灵敏度 MEMS 声学传感器'),
                  },
                ]}
              />
              <RecordRelatedGroup
                title="关联商机"
                items={[
                  {
                    id: 'rel-opp',
                    code: 'OPP-2026-205',
                    title: '某头部客户声学成像仪采购',
                    meta: '蓝海消费电子集团 · 52 万元',
                    onClick: () => jumpTo('deal', '已跳转至关联商机：某头部客户声学成像仪采购'),
                  },
                ]}
              />
              <RecordRelatedGroup
                title="关联变更单"
                items={[]}
                emptyActionLabel="添加变更单"
                onEmptyAction={() => setNotice('已触发「添加变更单」关联选择器')}
              />
            </>
          )}
        />
      )
    }

    if (activeObject === 'deal') {
      const dealCallEntry: Interaction = {
        id: 'deal-call',
        kind: '通话纪要',
        actor: '华东销售组',
        role: '客户通话',
        status: 'info',
        time: '06-15 10:40',
        detail: (
          <AudioSummaryCard
            durationSeconds={258}
            points={[
              '客户确认 7 月中旬产线改造窗口，要求设备与校准证书同步到场。',
              '双方确认采用 CRY2623 128 通道工业声学成像仪，含 2 年计量校准服务。',
            ]}
            actions={[
              { id: 'schedule', label: '下午复核产线进场窗口', checked: !!callChecked.schedule },
              { id: 'cert', label: '发送校准溯源样件说明', checked: !!callChecked.cert },
            ]}
            onActionChange={(id, checked) => setCallChecked(prev => ({ ...prev, [id]: checked }))}
          />
        ),
      }
      const dealHistory = [...(entriesByObject.deal ?? []), dealCallEntry, ...initialDealHistory]
      const dealBlockers = dealHistory.filter(item => item.kind === '跨部门卡点')

      const tabs: RecordDetailTab[] = [
        {
          id: 'timeline',
          label: '推进记录',
          count: dealHistory.length,
          content: <TimelineList items={dealHistory} label="商机推进记录" />,
        },
        {
          id: 'quote',
          label: '报价明细',
          count: 2,
          content: (
            <Table aria-label="商机报价明细">
              <TableHeader>
                <TableRow>
                  <TableHead>产品 / 服务</TableHead>
                  <TableHead>数量</TableHead>
                  <TableHead>小计</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow>
                  <TableCell>CRY2623 工业声学成像仪（标准版）</TableCell>
                  <TableCell>2 台</TableCell>
                  <TableCell>48.0 万元</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell>2 年年度计量校准服务包</TableCell>
                  <TableCell>2 套</TableCell>
                  <TableCell>4.0 万元</TableCell>
                </TableRow>
              </TableBody>
            </Table>
          ),
        },
        {
          id: 'blockers',
          label: '阻断卡点',
          count: dealBlockers.length,
          content: <TimelineList items={dealBlockers} label="跨部门阻断卡点" />,
        },
        {
          id: 'criteria',
          label: '赢单要素',
          content: (
            <RecordPropertyGroup
              items={[
                { label: '采购决策人', value: '周总监 · 智能硬件 BG' },
                { label: '技术评估人', value: '林工 · 声学测试部' },
                { label: '核心优势', value: '128 通道高信噪比阵列 + 本地计量校准服务闭环' },
                { label: '竞争风险', value: '交付周期敏感，需确保 7 月 15 日前完成验收' },
              ]}
            />
          ),
        },
      ]

      return (
        <RecordDetailLayout
          key="deal"
          code="OPP-2026-205"
          copyableCode
          title="某头部客户声学成像仪采购"
          subtitle="蓝海消费电子集团 · 智能硬件 BG"
          status={<StatusPill tone="warn">商务评审</StatusPill>}
          metric="52 万元"
          onBack={() => open('collection', { params: { view: 'board' } })}
          backLabel="返回数据视图"
          rightCollapsed={rightCollapsed}
          onRightCollapsedChange={setRightCollapsed}
          actions={(
            <RecordQuickActions
              items={[
                { id: 'log', label: '记推进', icon: <MessageSquarePlus size={15} />, tone: 'accent', onClick: () => setActiveTab('deal', 'timeline') },
                { id: 'quote', label: '看报价', icon: <FileText size={15} />, onClick: () => setActiveTab('deal', 'quote') },
                { id: 'blocker', label: '提卡点', icon: <AlertTriangle size={15} />, onClick: () => setActiveTab('deal', 'blockers') },
                { id: 'send', label: '发方案', icon: <Send size={15} />, onClick: () => setNotice('已生成客户版方案与报价链接') },
              ]}
            />
          )}
          miniMetrics={[
            { id: 'prob', label: '赢单概率', value: '75%', tone: 'accent' },
            { id: 'stay', label: '阶段停留', value: '9 天', tone: 'warn' },
            { id: 'close', label: '预计签约', value: '07-15' },
          ]}
          properties={[
            {
              id: 'deal-base',
              title: '商机属性',
              content: (
                <RecordPropertyGroup
                  items={[
                    { label: '负责小组', value: '华东销售组' },
                    { label: '客户联系人', value: '林工 · 声学测试部' },
                    { label: '当前停留', value: <RelativeAgeIndicator days={9} tone="warn" /> },
                    {
                      label: '下次跟进',
                      value: editableValues.dealNextStep,
                      editable: true,
                      onEdit: () => handleInlineEdit(
                        'dealNextStep',
                        '下次跟进',
                        editableValues.dealNextStep === '周四确认分期付款与校准包交付日'
                          ? '周五下午复核合同盖章与发货排期'
                          : '周四确认分期付款与校准包交付日',
                      ),
                    },
                  ]}
                />
              ),
            },
          ]}
          lifecycleBar={(
            <RecordDetailStepper
              aria-label="商机赢单阶段"
              steps={dealSteps}
              currentStepId="review"
              readonly
            />
          )}
          focusBanner={(
            <RecordFocusBanner
              tone="warn"
              title="商务评审已停留 9 天 · 待确认付款条款与现场进场窗口"
              description="客户要求校准溯源包随主设备同期交付，请先与研发/交付对齐排期。"
              actionLabel="查看卡点"
              onAction={() => setActiveTab('deal', 'blockers')}
            />
          )}
          tabs={tabs}
          activeTab={tabByObject.deal}
          onTabChange={id => setActiveTab('deal', id)}
          composer={tabByObject.deal === 'timeline' ? (
            <ActivityComposer actor="华东销售组" onSubmit={entry => appendEntry('deal', entry)} />
          ) : undefined}
          alertCount={1}
          related={(
            <>
              <RecordRelatedGroup
                title="关联客户"
                items={[
                  {
                    id: 'deal-acc',
                    code: 'ACC-1088',
                    title: '蓝海消费电子集团',
                    meta: '战略合作 · 华东大区',
                    status: <StatusPill tone="ok">战略</StatusPill>,
                    onClick: () => jumpTo('account', '已跳转至关联客户：蓝海消费电子集团'),
                  },
                ]}
              />
              <RecordRelatedGroup
                title="关联产品"
                items={[
                  {
                    id: 'deal-prd',
                    code: 'PRD-CRY2623',
                    title: 'CRY2623 工业声学成像仪',
                    meta: '2 台 · 含 2 年校准服务包',
                    onClick: () => jumpTo('product', '已跳转至关联产品：CRY2623 工业声学成像仪'),
                  },
                ]}
              />
              <RecordRelatedGroup
                title="支撑研发项目"
                items={[
                  {
                    id: 'deal-prj',
                    code: 'PRJ-2026-041',
                    title: '互易校准仪',
                    meta: '校准溯源支撑 · 方案设计中',
                    onClick: () => jumpTo('project', '已跳转至研发项目：互易校准仪'),
                  },
                ]}
              />
              <RecordRelatedGroup
                title="关联合同"
                items={[]}
                emptyActionLabel="添加合同草案"
                onEmptyAction={() => setNotice('已触发「添加合同草案」向导')}
              />
            </>
          )}
        />
      )
    }

    if (activeObject === 'account') {
      const accountHistory = [...(entriesByObject.account ?? []), ...initialAccountHistory]
      const tabs: RecordDetailTab[] = [
        {
          id: 'overview',
          label: '360 概况',
          content: (
            <div className="lab-detail-pane">
              <Table aria-label="三层签约主体架构">
                <TableHeader>
                  <TableRow>
                    <TableHead>组织层级</TableHead>
                    <TableHead>签约主体 / 事业部</TableHead>
                    <TableHead>主责业务</TableHead>
                    <TableHead>合作状态</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TableRow>
                    <TableCell>集团总部</TableCell>
                    <TableCell>蓝海消费电子集团有限公司</TableCell>
                    <TableCell>框架集采协议</TableCell>
                    <TableCell><StatusPill tone="ok">已签框架</StatusPill></TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell>BG 事业群</TableCell>
                    <TableCell>智能硬件 BG</TableCell>
                    <TableCell>产线声学检测装备</TableCell>
                    <TableCell><StatusPill tone="info">重点拓展</StatusPill></TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell>BU 事业部</TableCell>
                    <TableCell>声学检测 BU</TableCell>
                    <TableCell>CRY2623 声学成像采购</TableCell>
                    <TableCell><StatusPill tone="warn">评审中</StatusPill></TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell>BU 事业部</TableCell>
                    <TableCell>整机产线 BU</TableCell>
                    <TableCell>年度计量校准服务</TableCell>
                    <TableCell><StatusPill tone="ok">履约中</StatusPill></TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </div>
          ),
        },
        {
          id: 'deals',
          label: '在跟商机',
          count: 3,
          content: (
            <Table aria-label="客户在跟商机汇总">
              <TableHeader>
                <TableRow>
                  <TableHead>商机编号</TableHead>
                  <TableHead>商机名称</TableHead>
                  <TableHead>阶段</TableHead>
                  <TableHead>预计金额</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow onClick={() => jumpTo('deal', '已从客户商机汇总跳转至 OPP-2026-205')}>
                  <TableCell><code translate="no">OPP-2026-205</code></TableCell>
                  <TableCell>某头部客户声学成像仪采购</TableCell>
                  <TableCell><StatusPill tone="warn">商务评审</StatusPill></TableCell>
                  <TableCell>52 万元</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell><code translate="no">OPP-2026-218</code></TableCell>
                  <TableCell>整机产线 BU 声学暗室升级</TableCell>
                  <TableCell><StatusPill tone="info">方案报价</StatusPill></TableCell>
                  <TableCell>78 万元</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell><code translate="no">OPP-2026-229</code></TableCell>
                  <TableCell>年度传感器批量校准续约</TableCell>
                  <TableCell><StatusPill tone="neutral">需求澄清</StatusPill></TableCell>
                  <TableCell>38 万元</TableCell>
                </TableRow>
              </TableBody>
            </Table>
          ),
        },
        {
          id: 'timeline',
          label: '统一互动',
          count: accountHistory.length,
          content: <TimelineList items={accountHistory} label="客户统一互动时间轴" />,
        },
      ]

      return (
        <RecordDetailLayout
          key="account"
          code="ACC-1088"
          copyableCode
          title="蓝海消费电子集团"
          subtitle="战略大客户 · 华东大区"
          status={<StatusPill tone="ok">战略合作</StatusPill>}
          metric="168 万元"
          onBack={() => open('collection', { params: { view: 'board' } })}
          backLabel="返回数据视图"
          rightCollapsed={rightCollapsed}
          onRightCollapsedChange={setRightCollapsed}
          actions={(
            <RecordQuickActions
              items={[
                { id: 'visit', label: '记拜访', icon: <MessageSquarePlus size={15} />, tone: 'accent', onClick: () => setActiveTab('account', 'timeline') },
                { id: 'new-deal', label: '建商机', icon: <Plus size={15} />, onClick: () => setNotice('已为「蓝海消费电子集团」打开新建商机抽屉') },
                { id: 'org', label: '看主体', icon: <Building2 size={15} />, onClick: () => setActiveTab('account', 'overview') },
                { id: 'credit', label: '查授信', icon: <ShieldCheck size={15} />, onClick: () => setNotice('授信额度正常：AAA 级 · 账期 60 天') },
              ]}
            />
          )}
          miniMetrics={[
            { id: 'opps', label: '在跟商机', value: '3 个', tone: 'accent' },
            { id: 'entities', label: '签约主体', value: '4 家' },
            { id: 'yoy', label: '年度同比', value: '+28%', tone: 'ok' },
          ]}
          properties={[
            {
              id: 'acc-base',
              title: '客户概况',
              content: (
                <RecordPropertyGroup
                  items={[
                    { label: '大客户经理', value: '华东大客户组' },
                    { label: '所属行业', value: '消费电子与智能制造' },
                    { label: '信用评级', value: 'AAA · 月结 60 天' },
                    { label: '框架协议', value: '有效至 2026-12-31', tabular: true },
                  ]}
                />
              ),
            },
          ]}
          lifecycleBar={(
            <RecordDetailStepper
              aria-label="客户合作阶段"
              steps={accountSteps}
              currentStepId="strategic"
              readonly
            />
          )}
          focusBanner={(
            <RecordFocusBanner
              tone="info"
              title="Q3 集采窗口开启 · 3 笔在跟商机合计 168 万元"
              description="建议统筹智能硬件 BG 声学成像与年度校准包联合报价，提升签约转化率。"
              actionLabel="查看商机汇总"
              onAction={() => setActiveTab('account', 'deals')}
            />
          )}
          tabs={tabs}
          activeTab={tabByObject.account}
          onTabChange={id => setActiveTab('account', id)}
          composer={tabByObject.account === 'timeline' ? (
            <ActivityComposer actor="华东大客户组" onSubmit={entry => appendEntry('account', entry)} />
          ) : undefined}
          related={(
            <>
              <RecordRelatedGroup
                title="在跟商机"
                items={[
                  {
                    id: 'acc-deal',
                    code: 'OPP-2026-205',
                    title: '某头部客户声学成像仪采购',
                    meta: '商务评审 · 52 万元',
                    status: <StatusPill tone="warn">评审中</StatusPill>,
                    onClick: () => jumpTo('deal', '已跳转至商机：某头部客户声学成像仪采购'),
                  },
                ]}
              />
              <RecordRelatedGroup
                title="主力产品"
                items={[
                  {
                    id: 'acc-prd',
                    code: 'PRD-CRY2623',
                    title: 'CRY2623 工业声学成像仪',
                    meta: '已部署 4 套 · 拟增购 2 套',
                    onClick: () => jumpTo('product', '已跳转至产品：CRY2623 工业声学成像仪'),
                  },
                ]}
              />
              <RecordRelatedGroup
                title="关联服务单"
                items={[]}
                emptyActionLabel="添加服务单"
                onEmptyAction={() => setNotice('已触发「添加服务单」关联动作')}
              />
            </>
          )}
        />
      )
    }

    if (activeObject === 'product') {
      const tabs: RecordDetailTab[] = [
        {
          id: 'specs',
          label: '核心规格',
          content: (
            <Table aria-label="CRY2623 核心规格参数表">
              <TableHeader>
                <TableRow>
                  <TableHead>参数项</TableHead>
                  <TableHead>量产基准 (V2.4)</TableHead>
                  <TableHead>在研目标 (V2.5)</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow>
                  <TableCell>麦克风阵列通道</TableCell>
                  <TableCell>128 通道数字 MEMS</TableCell>
                  <TableCell>128 通道（双供兼容）</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell>有效频率范围</TableCell>
                  <TableCell>2 kHz – 100 kHz</TableCell>
                  <TableCell>1.5 kHz – 100 kHz</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell>动态范围 / 精度</TableCell>
                  <TableCell>&gt; 120 dB · ±0.5 dB</TableCell>
                  <TableCell>&gt; 124 dB · ±0.3 dB</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell>防护等级 / 续航</TableCell>
                  <TableCell>IP54 · 4.5 h</TableCell>
                  <TableCell>IP54 · 5.5 h</TableCell>
                </TableRow>
              </TableBody>
            </Table>
          ),
        },
        {
          id: 'versions',
          label: '版本线',
          count: 2,
          content: (
            <Table aria-label="产品在研与量产版本线">
              <TableHeader>
                <TableRow>
                  <TableHead>版本号</TableHead>
                  <TableHead>阶段</TableHead>
                  <TableHead>变更要点</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow>
                  <TableCell><code translate="no">V2.4-MP</code></TableCell>
                  <TableCell><StatusPill tone="ok">量产在售</StatusPill></TableCell>
                  <TableCell>标准量产版本，累计出货 1,280 台，良率 98.6%</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell><code translate="no">V2.5-DVT</code></TableCell>
                  <TableCell><StatusPill tone="info">在研验证</StatusPill></TableCell>
                  <TableCell>导入高灵敏度 MEMS 传感器二供，优化低频信噪比</TableCell>
                </TableRow>
              </TableBody>
            </Table>
          ),
        },
        {
          id: 'bom',
          label: '关键 BOM',
          count: 2,
          content: (
            <Table aria-label="产品关键 BOM">
              <TableHeader>
                <TableRow>
                  <TableHead>物料编码</TableHead>
                  <TableHead>物料名称</TableHead>
                  <TableHead>单台用量</TableHead>
                  <TableHead>供应状态</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow onClick={() => jumpTo('part', '已从产品 BOM 跳转至物料：高灵敏度 MEMS 声学传感器')}>
                  <TableCell><code translate="no">MAT-MEMS-402</code></TableCell>
                  <TableCell>高灵敏度 MEMS 声学传感器</TableCell>
                  <TableCell>128 pcs</TableCell>
                  <TableCell><StatusPill tone="warn">单一主供</StatusPill></TableCell>
                </TableRow>
                <TableRow>
                  <TableCell><code translate="no">MAT-FPGA-118</code></TableCell>
                  <TableCell>波束成形专用 FPGA 芯片</TableCell>
                  <TableCell>1 pcs</TableCell>
                  <TableCell><StatusPill tone="ok">双供齐备</StatusPill></TableCell>
                </TableRow>
              </TableBody>
            </Table>
          ),
        },
        {
          id: 'quality',
          label: '质量与变更',
          count: 1,
          content: (
            <TimelineList
              label="产品质量与工程变更"
              items={[
                {
                  id: 'ecn-19',
                  actor: '硬件工程部',
                  role: 'ECN-2026-19',
                  status: 'pending',
                  time: '06-14 11:20',
                  detail: '申请导入 MEMS 传感器二供并同步更新阵列校准系数表，等待质量中心会签。',
                },
              ]}
            />
          ),
        },
      ]

      return (
        <RecordDetailLayout
          key="product"
          code="PRD-CRY2623"
          copyableCode
          title="CRY2623 工业声学成像仪"
          subtitle="工业声学成像产品线 · 量产主力机型"
          status={<StatusPill tone="ok">量产在售</StatusPill>}
          metric="V2.4"
          onBack={() => open('collection', { params: { view: 'board' } })}
          backLabel="返回数据视图"
          rightCollapsed={rightCollapsed}
          onRightCollapsedChange={setRightCollapsed}
          actions={(
            <RecordQuickActions
              items={[
                { id: 'ecn', label: '发 ECN', icon: <GitBranch size={15} />, tone: 'accent', onClick: () => setActiveTab('product', 'quality') },
                { id: 'bom', label: '看 BOM', icon: <Layers size={15} />, onClick: () => setActiveTab('product', 'bom') },
                { id: 'spec', label: '核规格', icon: <FileCheck size={15} />, onClick: () => setActiveTab('product', 'specs') },
                { id: 'export', label: '导规格', icon: <Download size={15} />, onClick: () => setNotice('已导出 CRY2623 规格书（V2.4）') },
              ]}
            />
          )}
          miniMetrics={[
            { id: 'yield', label: '量产良率', value: '98.6%', tone: 'ok' },
            { id: 'dev', label: '在研版本', value: 'V2.5', tone: 'accent' },
            { id: 'ecn', label: '待审 ECN', value: '1 项', tone: 'warn' },
          ]}
          properties={[
            {
              id: 'prd-base',
              title: '产品标识',
              content: (
                <RecordPropertyGroup
                  items={[
                    { label: '产品经理', value: '声学成像产品组' },
                    { label: '当前量产', value: 'V2.4-MP', mono: true },
                    { label: '校准周期', value: '12 个月 / 次' },
                    { label: '合规认证', value: 'CE · RoHS · 防爆可选' },
                  ]}
                />
              ),
            },
          ]}
          lifecycleBar={(
            <RecordDetailStepper
              aria-label="产品生命周期"
              steps={productSteps}
              currentStepId="mp"
              readonly
            />
          )}
          focusBanner={(
            <RecordFocusBanner
              tone="warn"
              title="ECN-2026-19 待会签 · 涉及 MEMS 麦克风二供切换"
              description="需同步确认 V2.5 阵列校准系数与高灵敏度 MEMS 声学传感器温漂报告。"
              actionLabel="查看变更"
              onAction={() => setActiveTab('product', 'quality')}
            />
          )}
          tabs={tabs}
          activeTab={tabByObject.product}
          onTabChange={id => setActiveTab('product', id)}
          alertCount={1}
          related={(
            <>
              <RecordRelatedGroup
                title="关联研发项目"
                items={[
                  {
                    id: 'prd-prj',
                    code: 'PRJ-2026-041',
                    title: '互易校准仪',
                    meta: '配套计量校准装备 · 方案设计',
                    onClick: () => jumpTo('project', '已跳转至研发项目：互易校准仪'),
                  },
                ]}
              />
              <RecordRelatedGroup
                title="关键物料 BOM"
                items={[
                  {
                    id: 'prd-mat',
                    code: 'MAT-MEMS-402',
                    title: '高灵敏度 MEMS 声学传感器',
                    meta: '单台 128 pcs · ECN 关联物料',
                    status: <StatusPill tone="warn">单一主供</StatusPill>,
                    onClick: () => jumpTo('part', '已跳转至物料：高灵敏度 MEMS 声学传感器'),
                  },
                ]}
              />
              <RecordRelatedGroup
                title="关联商机"
                items={[
                  {
                    id: 'prd-opp',
                    code: 'OPP-2026-205',
                    title: '某头部客户声学成像仪采购',
                    meta: '拟采购 2 台 · 52 万元',
                    onClick: () => jumpTo('deal', '已跳转至商机：某头部客户声学成像仪采购'),
                  },
                ]}
              />
            </>
          )}
        />
      )
    }

    // ⑤ 物料（高灵敏度 MEMS 声学传感器）
    const partTabs: RecordDetailTab[] = [
      {
        id: 'where-used',
        label: 'Where-Used BOM',
        count: 2,
        content: (
          <Table aria-label="反查 Where-Used BOM 表格">
            <TableHeader>
              <TableRow>
                <TableHead>上层对象</TableHead>
                <TableHead>编码</TableHead>
                <TableHead>单机用量</TableHead>
                <TableHead>阶段 / 影响</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow onClick={() => jumpTo('product', '已从 Where-Used BOM 跳转至产品：CRY2623 工业声学成像仪')}>
                <TableCell>CRY2623 工业声学成像仪</TableCell>
                <TableCell><code translate="no">PRD-CRY2623</code></TableCell>
                <TableCell>128 pcs</TableCell>
                <TableCell><StatusPill tone="ok">MP 量产</StatusPill></TableCell>
              </TableRow>
              <TableRow onClick={() => jumpTo('project', '已从 Where-Used BOM 跳转至研发项目：互易校准仪')}>
                <TableCell>互易校准仪</TableCell>
                <TableCell><code translate="no">PRJ-2026-041</code></TableCell>
                <TableCell>4 pcs</TableCell>
                <TableCell><StatusPill tone="warn">方案设计</StatusPill></TableCell>
              </TableRow>
            </TableBody>
          </Table>
        ),
      },
      {
        id: 'inventory',
        label: '库存与替代料',
        count: 2,
        content: (
          <Table aria-label="库存与替代料清单">
            <TableHeader>
              <TableRow>
                <TableHead>物料编码</TableHead>
                <TableHead>角色</TableHead>
                <TableHead>可用库存</TableHead>
                <TableHead>验证结论</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow>
                <TableCell><code translate="no">MAT-MEMS-402</code></TableCell>
                <TableCell>主供优选</TableCell>
                <TableCell>1,420 pcs</TableCell>
                <TableCell><StatusPill tone="ok">已承认</StatusPill></TableCell>
              </TableRow>
              <TableRow>
                <TableCell><code translate="no">MAT-MEMS-402B</code></TableCell>
                <TableCell>二供候选</TableCell>
                <TableCell>160 pcs</TableCell>
                <TableCell><StatusPill tone="warn">温漂验证中</StatusPill></TableCell>
              </TableRow>
            </TableBody>
          </Table>
        ),
      },
      {
        id: 'compliance',
        label: '合规与环保',
        content: (
          <RecordPropertyGroup
            items={[
              { label: 'RoHS 2.0', value: '符合（2026 年度检测报告有效）' },
              { label: 'REACH SVHC', value: '未检出高关注物质' },
              { label: '潮敏等级', value: 'MSL 1 · 回流焊 260℃' },
              { label: '关键指标', value: 'SNR 68 dB(A) · 灵敏度 -38 ±1 dBV' },
            ]}
          />
        ),
      },
    ]

    return (
      <RecordDetailLayout
        key="part"
        code="MAT-MEMS-402"
        copyableCode
        title="高灵敏度 MEMS 声学传感器"
        subtitle="关键声学器件 · A 类优选物料"
        status={<StatusPill tone="info">优选量产</StatusPill>}
        metric="1,420 pcs"
        onBack={() => open('collection', { params: { view: 'board' } })}
        backLabel="返回数据视图"
        rightCollapsed={rightCollapsed}
        onRightCollapsedChange={setRightCollapsed}
        actions={(
          <RecordQuickActions
            items={[
              { id: 'where', label: '反查 BOM', icon: <Layers size={15} />, tone: 'accent', onClick: () => setActiveTab('part', 'where-used') },
              { id: 'alt', label: '看替代', icon: <Wrench size={15} />, onClick: () => setActiveTab('part', 'inventory') },
              { id: 'comp', label: '核合规', icon: <ShieldCheck size={15} />, onClick: () => setActiveTab('part', 'compliance') },
              { id: 'rfq', label: '催二供', icon: <Sparkles size={15} />, onClick: () => setNotice('已向供应链工程组发送二供温漂验证催办') },
            ]}
          />
        )}
        miniMetrics={[
          { id: 'stock', label: '可用库存', value: '1,420', tone: 'ok' },
          { id: 'safety', label: '安全库存', value: '800' },
          { id: 'leadtime', label: '采购交期', value: '6 周', tone: 'warn' },
        ]}
        properties={[
          {
            id: 'part-base',
            title: '物料属性',
            content: (
              <RecordPropertyGroup
                items={[
                  { label: '封装规格', value: 'LGA 3.5×2.65 mm', mono: true },
                  { label: '信噪比', value: '68 dB(A)', tabular: true },
                  { label: '生命周期', value: 'Active · 优选' },
                  { label: '合规状态', value: 'RoHS / REACH 通过' },
                ]}
              />
            ),
          },
        ]}
        lifecycleBar={(
          <RecordDetailStepper
            aria-label="物料生命周期"
            steps={partSteps}
            currentStepId="preferred"
            readonly
          />
        )}
        focusBanner={(
          <RecordFocusBanner
            tone="danger"
            title="单一主供风险 · 二供温漂一致性验证逾期 3 天"
            description="反查影响 1 款量产机型（CRY2623）与 1 项在研项目（互易校准仪），请尽快完成低温段测试。"
            actionLabel="查看替代料"
            onAction={() => setActiveTab('part', 'inventory')}
          />
        )}
        tabs={partTabs}
        activeTab={tabByObject.part}
        onTabChange={id => setActiveTab('part', id)}
        alertCount={1}
        related={(
          <>
            <RecordRelatedGroup
              title="反查产品 (Where-Used)"
              items={[
                {
                  id: 'part-prd',
                  code: 'PRD-CRY2623',
                  title: 'CRY2623 工业声学成像仪',
                  meta: '单台 128 pcs · 量产主力机型',
                  status: <StatusPill tone="ok">MP</StatusPill>,
                  onClick: () => jumpTo('product', '已跳转至产品：CRY2623 工业声学成像仪'),
                },
              ]}
            />
            <RecordRelatedGroup
              title="引用研发项目"
              items={[
                {
                  id: 'part-prj',
                  code: 'PRJ-2026-041',
                  title: '互易校准仪',
                  meta: '单台 4 pcs · 一票否决关联项',
                  status: <StatusPill tone="warn">阻断中</StatusPill>,
                  onClick: () => jumpTo('project', '已跳转至研发项目：互易校准仪'),
                },
              ]}
            />
            <RecordRelatedGroup
              title="关联质量异常"
              items={[]}
              emptyActionLabel="添加质量异常"
              onEmptyAction={() => setNotice('已触发「添加质量异常」登记流程')}
            />
          </>
        )}
      />
    )
  }

  return (
    <>
      <SceneBar />
      <div className="lab-detail-toolbar">
        <div className="lab-detail-switcher">
          <span className="lab-note" aria-hidden="true">核心对象样板</span>
          <Choice
            label="核心对象样板"
            items={objectChoices}
            value={activeObject}
            onChange={next => jumpTo(next)}
          />
        </div>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => setRightCollapsed(prev => !prev)}
        >
          {rightCollapsed ? <ChevronLeft size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
          {rightCollapsed ? '展开右栏' : '收起右栏'}
        </Button>
      </div>

      <details className="lab-detail-rule">
        <summary>三栏黄金法则：左 256px 身份与扁平属性 · 中 弹性单源阶段与主工作区 · 右 272px 实时信号与关联（可一键收起）</summary>
        <p>
          全页严守 L0–L3 去套框降噪与 13px/12px 密度基准：生命周期阶段条全局单源置顶于中栏，低频配置（如 17 角色团队矩阵）收归二级页签，空关联折叠为安静的单行「+ 添加关联」按钮；点击右栏关联对象可直接跨对象跳转体验。
        </p>
      </details>

      {notice && (
        <div role="status" aria-live="polite" className="lab-detail-notice">
          {notice}
        </div>
      )}

      <SceneState name="记录">
        {renderDetail()}
      </SceneState>
    </>
  )
}
