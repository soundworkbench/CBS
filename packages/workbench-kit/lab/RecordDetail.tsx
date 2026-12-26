import * as React from 'react'
import {
  AlertTriangle,
  Building2,
  ChevronDown,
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
import { Button, DetailDrawer, StatusPill } from '../src/patterns'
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
  RecordWorkflowAccordion,
  RelativeAgeIndicator,
  SignoffChecklist,
  TimelineList,
  type ActivityEntry,
  type RecordDetailStep,
  type RecordDetailTab,
  type RecordMiniMetricItem,
  type RecordWorkflowStep,
  type SignoffChecklistItem,
  type SignoffStatus,
  type TimelineItem,
} from '../src/records'

type ObjectKey = 'project' | 'deal' | 'account' | 'product' | 'part' | 'bom' | 'capa' | 'triage'
type FormKey = 'deal' | 'bom' | 'capa' | 'triage'

const formChoices: readonly { key: FormKey; label: string }[] = [
  { key: 'deal', label: 'A 型 · 三栏驾驶舱 (商机)' },
  { key: 'bom', label: 'B 型 · 工程宽画布 (MEMS BOM)' },
  { key: 'capa', label: 'C 型 · 合规阶段流 (QMS 8D)' },
  { key: 'triage', label: 'D 型 · 悬浮抽屉分拣 (缺陷队列)' },
]

const objectChoices: readonly { key: 'project' | 'deal' | 'account' | 'product' | 'part'; label: string }[] = [
  { key: 'project', label: '① 研发项目' },
  { key: 'deal', label: '② 商机' },
  { key: 'account', label: '③ 客户' },
  { key: 'product', label: '④ 产品' },
  { key: 'part', label: '⑤ 物料' },
]

type Interaction = TimelineItem & { entryKind?: ActivityEntry['kind'] | '字段变更' }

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
    entryKind: '跟进记录',
    kind: 'comment',
    actor: '华东销售组',
    status: 'comment',
    time: '06-14 16:20',
    detail: '已发送 CRY2623 工业声学成像仪选型对比与校准服务清单，客户技术团队确认 128 通道方案满足产线漏气定位需求。',
  },
  {
    id: 'sys-stage-1',
    entryKind: '字段变更',
    kind: 'system',
    actor: '系统',
    status: 'info',
    time: '06-12 09:05',
    detail: '商机阶段由「方案报价」自动流转至「商务评审」',
  },
  {
    id: 'blocker-1',
    entryKind: '跨部门卡点',
    kind: 'milestone',
    actor: '交付支持组',
    role: '跨部门卡点',
    status: 'rejected',
    time: '06-08 14:30',
    detail: '客户要求同步提供出厂计量校准溯源包，需确认互易校准仪试产排期是否覆盖首批交付窗口。',
  },
  {
    id: 'field-1',
    entryKind: '字段变更',
    kind: 'system',
    actor: '系统',
    status: 'info',
    time: '06-05 11:10',
    detail: '新增 2 年年度校准服务包，预计签约金额由 48 万元更新为 52 万元',
  },
]

const initialAccountHistory: Interaction[] = [
  {
    id: 'acc-1',
    entryKind: '跟进记录',
    kind: 'comment',
    actor: '大客户组',
    status: 'approved',
    time: '06-12 15:00',
    detail: '与蓝海消费电子集团智能硬件 BG 完成年度框架协议预审，确认声学检测 BU 与整机产线 BU 共用集采阶梯价。',
  },
  {
    id: 'acc-2',
    entryKind: '跟进记录',
    kind: 'comment',
    actor: '技术支持组',
    status: 'info',
    time: '06-04 10:15',
    detail: '完成华东工厂声学暗室现场巡检，客户计划 Q3 扩充 2 套产线声学成像仪。',
  },
]

interface BomNode {
  id: string
  code: string
  name: string
  level: number
  parentId?: string
  qty: string
  unitCost: string
  lifecycle: '优选' | '受控' | '单供预警'
  supplier: string
  leadTime: string
  stock: string
  spec: string
  ecn: string
}

const memsBomNodes: readonly BomNode[] = [
  {
    id: 'mod-root',
    code: 'MOD-MEMS-128A',
    name: '128 阵元 MEMS 声学阵列模组',
    level: 0,
    qty: '1 套',
    unitCost: '¥1,840',
    lifecycle: '受控',
    supplier: '声学总装车间',
    leadTime: '14 天',
    stock: '42 套',
    spec: '128ch 螺旋阵列 · 2–65 kHz · IP65',
    ecn: 'ECN-2026-088（Rev 3.2）',
  },
  {
    id: 'pcba-arr',
    code: 'PCBA-ARR-128',
    name: '128 通道数字麦克风采集板',
    level: 1,
    parentId: 'mod-root',
    qty: '1 块',
    unitCost: '¥1,320',
    lifecycle: '优选',
    supplier: '华东精密 SMT 厂',
    leadTime: '10 天',
    stock: '68 块',
    spec: '8 层沉金 FR-4 · 低噪 LDO 独立供电',
    ecn: 'ECN-2026-074',
  },
  {
    id: 'mat-mems',
    code: 'MAT-MEMS-402',
    name: '高灵敏度 MEMS 声学传感器',
    level: 2,
    parentId: 'pcba-arr',
    qty: '128 pcs',
    unitCost: '¥6.40',
    lifecycle: '单供预警',
    supplier: '微声传感科技（主供）',
    leadTime: '28 天',
    stock: '4,800 pcs',
    spec: 'SNR 68 dB · -40~85℃ · ±0.5 dB 匹配',
    ecn: '待二供低温温漂闭环',
  },
  {
    id: 'ic-fpga',
    code: 'IC-FPGA-XC7',
    name: '并行波束成形 FPGA 处理器',
    level: 2,
    parentId: 'pcba-arr',
    qty: '1 pcs',
    unitCost: '¥318',
    lifecycle: '优选',
    supplier: '芯桥分销渠道',
    leadTime: '21 天',
    stock: '190 pcs',
    spec: '100K 逻辑单元 · 128 路 PDM 同步解调',
    ecn: 'ECN-2026-052',
  },
  {
    id: 'conn-fpc',
    code: 'CONN-FPC-40',
    name: '屏蔽高速板对板连接器',
    level: 2,
    parentId: 'pcba-arr',
    qty: '2 pcs',
    unitCost: '¥18.5',
    lifecycle: '优选',
    supplier: '联达精密连接件',
    leadTime: '7 天',
    stock: '1,240 pcs',
    spec: '0.4 mm 间距 · 40 pin · 防脱锁扣',
    ecn: '无变更',
  },
  {
    id: 'mech-hsg',
    code: 'MECH-HSG-AL6061',
    name: 'CNC 阳极氧化铝合金阵列腔体',
    level: 1,
    parentId: 'mod-root',
    qty: '1 件',
    unitCost: '¥420',
    lifecycle: '受控',
    supplier: '恒精度机加工中心',
    leadTime: '12 天',
    stock: '55 件',
    spec: 'AL6061-T6 · 平面度 ±0.02 mm',
    ecn: 'ECN-2026-088',
  },
  {
    id: 'gask-sil',
    code: 'GASK-SIL-IP65',
    name: '防尘透声硅胶密封垫圈',
    level: 2,
    parentId: 'mech-hsg',
    qty: '1 件',
    unitCost: '¥24.0',
    lifecycle: '优选',
    supplier: '蓝盾橡胶制品',
    leadTime: '5 天',
    stock: '620 件',
    spec: '邵氏 50A · 声学透射衰减 <0.3 dB',
    ecn: '无变更',
  },
]

const capaStepperSteps: readonly RecordDetailStep[] = [
  { id: 'd1', label: 'D1 小组' },
  { id: 'd2', label: 'D2 问题' },
  { id: 'd3', label: 'D3 围堵' },
  { id: 'd4', label: 'D4 根因' },
  { id: 'd5', label: 'D5 纠正' },
  { id: 'd6', label: 'D6 验证' },
  { id: 'd7', label: 'D7 预防' },
  { id: 'd8', label: 'D8 关闭' },
]

interface DefectRecord {
  id: string
  code: string
  title: string
  module: string
  severity: 'danger' | 'warn' | 'info'
  severityLabel: string
  owner: string
  status: string
  ageDays: number
  summary: string
  timeline: readonly TimelineItem[]
}

const initialDefects: readonly DefectRecord[] = [
  {
    id: 'bug-312',
    code: 'BUG-2026-312',
    title: '高频 40 kHz 频段底噪抬升 2.1 dB',
    module: '128 阵元采集板',
    severity: 'danger',
    severityLabel: '严重',
    owner: '硬件工程组 · 周工',
    status: '待分拣',
    ageDays: 2,
    summary: '低温复测样机在 40 kHz 窄带出现周期性开关电源杂散，疑似 LDO 退耦电容焊盘寄生电感偏高。',
    timeline: [
      { id: 'b312-1', kind: 'comment', actor: '测试实验室', status: 'comment', time: '今天 10:15', detail: '已上传频谱对比截图，仅 Rev 3.1 批次 2 号机复现。' },
      { id: 'b312-s1', kind: 'system', actor: '系统', status: 'info', time: '昨天 18:20', detail: '严重度由「一般」自动升级为「严重」' },
      { id: 'b312-s2', kind: 'system', actor: '系统', status: 'info', time: '昨天 16:00', detail: '关联至模组 MOD-MEMS-128A' },
    ],
  },
  {
    id: 'bug-315',
    code: 'BUG-2026-315',
    title: 'FPGA 采集帧同步偶发丢包（千分之三）',
    module: '嵌入式固件',
    severity: 'warn',
    severityLabel: '重要',
    owner: '固件组 · 林工',
    status: '定位中',
    ageDays: 4,
    summary: '连续采集 4 小时后 DMA 环形缓冲指针回绕存在 1 个时钟周期竞争。',
    timeline: [
      { id: 'b315-1', kind: 'comment', actor: '固件组 · 林工', status: 'approved', time: '今天 09:40', detail: '已在仿真环境复现竞争条件，准备合入双缓冲修复补丁。' },
      { id: 'b315-s1', kind: 'system', actor: '系统', status: 'info', time: '06-14 14:12', detail: '状态由「待分拣」变更为「定位中」' },
    ],
  },
  {
    id: 'bug-319',
    code: 'BUG-2026-319',
    title: '校准向导暗色模式次级提示对比度偏低',
    module: '上位机界面',
    severity: 'info',
    severityLabel: '常规',
    owner: '前端交互组 · 许工',
    status: '待分拣',
    ageDays: 1,
    summary: '暗色主题下校准步骤辅助说明文字对比度约 3.8:1，需切换至标准 --sw-muted-text 令牌。',
    timeline: [
      { id: 'b319-1', kind: 'comment', actor: '体验评审组', status: 'comment', time: '昨天 15:30', detail: '建议统一复用 CBS 语义令牌，避免手写透明度。' },
      { id: 'b319-s1', kind: 'system', actor: '系统', status: 'info', time: '昨天 15:05', detail: '自动指派至前端交互组' },
    ],
  },
  {
    id: 'bug-324',
    code: 'BUG-2026-324',
    title: '低温启动自检超时未给出恢复指引',
    module: '校准服务',
    severity: 'warn',
    severityLabel: '重要',
    owner: '算法软件组 · 何工',
    status: '待验证',
    ageDays: 3,
    summary: '-20℃ 环境下参考源预热耗时超过 15 秒阈值，界面直接报错中断。',
    timeline: [
      { id: 'b324-1', kind: 'comment', actor: '算法软件组 · 何工', status: 'approved', time: '今天 11:05', detail: '已将低温预热阈值动态放宽至 30 秒并补齐进度提示。' },
      { id: 'b324-s1', kind: 'system', actor: '系统', status: 'info', time: '昨天 11:40', detail: '状态由「定位中」变更为「待验证」' },
    ],
  },
]

function resolveInitialObject(recordParam: string | null): ObjectKey {
  if (recordParam === 'deal' || recordParam === 'OPP-2026-205' || recordParam === 'OP-205') return 'deal'
  if (recordParam === 'account' || recordParam === 'ACC-1088') return 'account'
  if (recordParam === 'product' || recordParam === 'PRD-CRY2623') return 'product'
  if (recordParam === 'part' || recordParam === 'MAT-MEMS-402') return 'part'
  if (recordParam === 'bom' || recordParam === 'MOD-MEMS-128A') return 'bom'
  if (recordParam === 'capa' || recordParam === 'CAPA-2026-019') return 'capa'
  if (recordParam === 'triage' || recordParam === 'defects') return 'triage'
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
    bom: 'bom-tree',
    capa: 'steps',
    triage: 'queue',
  })
  const [signoffs, setSignoffs] = React.useState<SignoffChecklistItem[]>(initialProjectSignoffs)
  const [entriesByObject, setEntriesByObject] = React.useState<Partial<Record<ObjectKey, Interaction[]>>>({})
  const [callChecked, setCallChecked] = React.useState<Record<string, boolean>>({})
  const [notice, setNotice] = React.useState<string>('')
  const [editableValues, setEditableValues] = React.useState({
    projectOwner: '张工 · 声学计量组',
    projectDate: '2026-09-30',
    dealTeam: 'east',
    dealCloseDate: '2026-07-15',
    dealNextStep: '周四确认分期付款与校准包交付日',
  })
  const [selectedBomId, setSelectedBomId] = React.useState<string>('mat-mems')
  const [expandedBomIds, setExpandedBomIds] = React.useState<Record<string, boolean>>({
    'mod-root': true,
    'pcba-arr': true,
    'mech-hsg': true,
  })
  const [capaCurrentId, setCapaCurrentId] = React.useState<'d4' | 'd5'>('d4')
  const [d4Gates, setD4Gates] = React.useState<Record<string, boolean>>({
    'g-5why': true,
    'g-repro': true,
    'g-lab-sign': false,
  })
  const [defects, setDefects] = React.useState<DefectRecord[]>(() => [...initialDefects])
  const [drawerIndex, setDrawerIndex] = React.useState<number | null>(null)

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
    const mapped: Interaction = {
      ...entry,
      entryKind: entry.kind,
      kind: entry.kind === '跨部门卡点' ? 'milestone' : 'comment',
    }
    setEntriesByObject(prev => ({
      ...prev,
      [obj]: [mapped, ...(prev[obj] ?? [])],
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
          entryKind: '跟进记录',
          kind: 'comment',
          actor: '声学计量组',
          status: 'approved',
          time: '06-15 14:10',
          detail: '已完成互易校准腔体机械公差会签，下一步等待计量质量组归档 1 kHz 溯源证书。',
        },
        {
          id: 'prj-2',
          entryKind: '跨部门卡点',
          kind: 'milestone',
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
          content: null,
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
          leftModules={[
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
                  ]}
                />
              ),
            },
            {
              id: 'prj-plan',
              title: '计划与预算',
              content: (
                <RecordPropertyGroup
                  items={[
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
          centerModules={tabByObject.project === 'overview' ? [
            {
              id: 'signoff',
              title: '立项交付与一票否决清单',
              content: <SignoffChecklist items={signoffs} onStatusChange={updateSignoffStatus} />,
            },
            {
              id: 'updates',
              title: '最近动态',
              content: <TimelineList items={projectHistory.slice(0, 2)} label="最近两次推进记录" />,
            },
          ] : undefined}
          tabs={tabs}
          activeTab={tabByObject.project}
          onTabChange={id => setActiveTab('project', id)}
          composer={tabByObject.project === 'timeline' ? (
            <ActivityComposer actor="声学计量组" onSubmit={entry => appendEntry('project', entry)} />
          ) : undefined}
          alertCount={vetoCount}
          rightModules={[
            { id: 'review', title: '评审准备', content: (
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
            ) },
            { id: 'links', title: '产品与供应链', content: (
              <>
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
              </>
            ) },
            { id: 'business', title: '商机与变更', content: (
              <>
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
            ) },
          ]}
        />
      )
    }

    if (activeObject === 'deal') {
      const dealCallEntry: Interaction = {
        id: 'deal-call',
        entryKind: '通话纪要',
        kind: 'comment',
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
      const dealBlockers = dealHistory.filter(item => item.entryKind === '跨部门卡点')

      const tabs: RecordDetailTab[] = [
        {
          id: 'timeline',
          label: '推进记录',
          count: dealHistory.length,
          content: <TimelineList items={dealHistory} label="商机推进记录" collapseSystemLogs />,
        },
        {
          id: 'quote',
          label: '报价明细（宽表）',
          count: 2,
          preferWideCanvas: true,
          content: (
            <Table aria-label="商机报价明细">
              <TableHeader>
                <TableRow>
                  <TableHead>产品 / 服务</TableHead>
                  <TableHead>规格版本</TableHead>
                  <TableHead>数量</TableHead>
                  <TableHead>含税单价</TableHead>
                  <TableHead>小计</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow>
                  <TableCell>CRY2623 工业声学成像仪（标准版）</TableCell>
                  <TableCell>128 通道 · IP65</TableCell>
                  <TableCell>2 台</TableCell>
                  <TableCell>24.0 万元</TableCell>
                  <TableCell>48.0 万元</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell>2 年年度计量校准服务包</TableCell>
                  <TableCell>含二级溯源证书</TableCell>
                  <TableCell>2 套</TableCell>
                  <TableCell>2.0 万元</TableCell>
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
          preset="cockpit-3col"
          resizable
          storageKey="cbs-showcase-deal-3col"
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
            { id: 'close', label: '预计签约', value: editableValues.dealCloseDate.slice(5) },
          ]}
          properties={[
            {
              id: 'deal-base',
              title: '商机属性',
              content: (
                <RecordPropertyGroup
                  items={[
                    {
                      label: '负责小组',
                      editable: {
                        value: editableValues.dealTeam,
                        type: 'select',
                        options: [
                          { value: 'east', label: '华东销售组' },
                          { value: 'south', label: '华南销售组' },
                          { value: 'north', label: '华北销售组' },
                        ],
                        onSave: next => handleInlineEdit('dealTeam', '负责小组', next),
                      },
                    },
                    { label: '客户联系人', value: '林工 · 声学测试部' },
                    { label: '当前停留', value: <RelativeAgeIndicator days={9} tone="warn" /> },
                    {
                      label: '预计签约',
                      tabular: true,
                      editable: {
                        value: editableValues.dealCloseDate,
                        type: 'date',
                        onSave: next => handleInlineEdit('dealCloseDate', '预计签约', next),
                      },
                    },
                    {
                      label: '下次跟进',
                      editable: {
                        value: editableValues.dealNextStep,
                        type: 'text',
                        placeholder: '输入下一步跟进计划',
                        onSave: next => handleInlineEdit('dealNextStep', '下次跟进', next),
                      },
                    },
                    {
                      label: '归属大区',
                      editable: {
                        value: '华东大区（只读锁定）',
                        disabled: true,
                        onSave: () => {},
                      },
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

    if (activeObject === 'bom') {
      const selectedBom = memsBomNodes.find(node => node.id === selectedBomId) ?? memsBomNodes[0]!
      const hasChildren = (id: string) => memsBomNodes.some(node => node.parentId === id)
      const isVisible = (node: BomNode): boolean => {
        if (!node.parentId) return true
        if (!expandedBomIds[node.parentId]) return false
        const parent = memsBomNodes.find(item => item.id === node.parentId)
        return parent ? isVisible(parent) : true
      }
      const visibleBomNodes = memsBomNodes.filter(isVisible)

      return (
        <RecordDetailLayout
          key="bom"
          preset="engineering-wide"
          resizable
          storageKey="cbs-showcase-bom-wide"
          code="MOD-MEMS-128A"
          copyableCode
          title="128 阵元 MEMS 声学阵列模组 BOM"
          subtitle="Rev 3.2"
          status={<StatusPill tone="ok">量产受控</StatusPill>}
          metric="¥1,840"
          onBack={() => open('collection', { params: { view: 'tree' } })}
          backLabel="返回物料树"
          rightTitle="器件检查器"
          rightCollapsed={rightCollapsed}
          onRightCollapsedChange={setRightCollapsed}
          headerSummary={(
            <div className="lab-bom-header-meta">
              <span className="lab-bom-thumb" aria-hidden="true">128</span>
              <span>总子件 7 项</span>
              <span>单供预警 1 项</span>
              <span>生效 ECN-2026-088</span>
            </div>
          )}
          actions={(
            <Button size="sm" onClick={() => setNotice('已为 MOD-MEMS-128A 发起 ECN 变更草案')}>
              发起 ECN 变更
            </Button>
          )}
          tabs={[
            {
              id: 'bom-tree',
              label: '多级 BOM 树表',
              count: memsBomNodes.length,
              content: (
                <Table aria-label="128 阵元 MEMS 模组多级 BOM" className="lab-bom-table">
                  <TableHeader>
                    <TableRow>
                      <TableHead>层级 / 料号</TableHead>
                      <TableHead>子件名称</TableHead>
                      <TableHead>用量</TableHead>
                      <TableHead>单件成本</TableHead>
                      <TableHead>状态</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {visibleBomNodes.map(node => {
                      const expandable = hasChildren(node.id)
                      const isOpen = Boolean(expandedBomIds[node.id])
                      return (
                        <TableRow
                          key={node.id}
                          className="lab-bom-row"
                          data-selected={node.id === selectedBom.id ? 'true' : undefined}
                          onClick={() => setSelectedBomId(node.id)}
                        >
                          <TableCell>
                            <span
                              className="lab-bom-cell-tree"
                              style={{ paddingInlineStart: `${node.level * 18}px` }}
                            >
                              {expandable ? (
                                <button
                                  type="button"
                                  className="lab-bom-toggle"
                                  aria-label={`${isOpen ? '折叠' : '展开'} ${node.name}`}
                                  aria-expanded={isOpen}
                                  onClick={event => {
                                    event.stopPropagation()
                                    setExpandedBomIds(prev => ({ ...prev, [node.id]: !prev[node.id] }))
                                  }}
                                >
                                  {isOpen ? <ChevronDown size={13} aria-hidden /> : <ChevronRight size={13} aria-hidden />}
                                </button>
                              ) : (
                                <span style={{ width: 20, display: 'inline-block' }} aria-hidden="true" />
                              )}
                              <code translate="no">{node.code}</code>
                            </span>
                          </TableCell>
                          <TableCell>{node.name}</TableCell>
                          <TableCell>{node.qty}</TableCell>
                          <TableCell>{node.unitCost}</TableCell>
                          <TableCell>
                            <StatusPill
                              tone={node.lifecycle === '单供预警' ? 'warn' : node.lifecycle === '优选' ? 'ok' : 'info'}
                            >
                              {node.lifecycle}
                            </StatusPill>
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              ),
            },
            {
              id: 'ecn-log',
              label: '变更履历',
              count: 2,
              content: (
                <TimelineList
                  label="模组 BOM 变更履历"
                  collapseSystemLogs
                  items={[
                    { id: 'ecn-1', kind: 'milestone', actor: '结构工程组', status: 'approved', time: '06-10 17:20', detail: 'ECN-2026-088：铝合金腔体平面度公差收紧至 ±0.02 mm。' },
                    { id: 'ecn-s1', kind: 'system', actor: '系统', status: 'info', time: '06-10 17:21', detail: 'BOM 版本由 Rev 3.1 自动发布为 Rev 3.2' },
                    { id: 'ecn-2', kind: 'comment', actor: '硬件工程组', status: 'comment', time: '06-03 11:05', detail: 'ECN-2026-074：更新 128 路麦克风供电滤波电容选型。' },
                  ]}
                />
              ),
            },
          ]}
          activeTab={tabByObject.bom}
          onTabChange={id => setActiveTab('bom', id)}
          alertCount={1}
          related={(
            <>
              <RecordPropertyGroup
                title="当前选中子件"
                items={[
                  { label: '料号', value: selectedBom.code, mono: true },
                  { label: '名称', value: selectedBom.name },
                  { label: '核心规格', value: selectedBom.spec },
                  { label: '单件成本', value: selectedBom.unitCost, tabular: true },
                  { label: '在库可用', value: selectedBom.stock, tabular: true },
                  { label: '主供应商', value: selectedBom.supplier },
                  { label: '标准交期', value: selectedBom.leadTime, tabular: true },
                  { label: '最近 ECN', value: selectedBom.ecn },
                ]}
              />
              <RecordRelatedGroup
                title="关联整机产品"
                items={[
                  {
                    id: 'bom-prd',
                    code: 'PRD-CRY2623',
                    title: 'CRY2623 工业声学成像仪',
                    meta: '主力搭载机型 · MP 量产',
                    status: <StatusPill tone="ok">MP</StatusPill>,
                    onClick: () => jumpTo('product', '已跳转至搭载整机：CRY2623 工业声学成像仪'),
                  },
                ]}
              />
            </>
          )}
        />
      )
    }

    if (activeObject === 'capa') {
      const capaSteps: RecordWorkflowStep[] = [
        {
          id: 'd1',
          code: 'D1',
          title: '成立跨职能小组',
          status: 'completed',
          summary: '已组建 5 人小组 · 组长：质量工程组陈工',
          content: <p className="lab-note">成员覆盖质量工程、声学研发、硬件电路、供应链工程及测试实验室。</p>,
        },
        {
          id: 'd2',
          code: 'D2',
          title: '问题描述',
          status: 'completed',
          summary: '2026-06 批次 3 台设备低温频响漂移 >1.2 dB',
          content: <p className="lab-note">在 -20℃ 环境舱复测中，1–8 kHz 频段出现幅频漂移超差。</p>,
        },
        {
          id: 'd3',
          code: 'D3',
          title: '临时围堵措施',
          status: 'completed',
          summary: '已隔离库存 28 套并启用 100% 低温复检',
          content: <p className="lab-note">完成成品仓与在制品全量冻结，已出货客户零受影响。</p>,
        },
        {
          id: 'd4',
          code: 'D4',
          title: '根因分析与验证',
          status: capaCurrentId === 'd4' ? 'current' : 'completed',
          summary: capaCurrentId === 'd5' ? '已锁定 MEMS 批次封装应力源并完成低温舱复现签核' : undefined,
          dueLabel: capaCurrentId === 'd4' ? '距到期 2 天' : '已完成',
          content: <p className="lab-note">勾选下方最后 1 项准出核验，即可实时解锁流转至 D5。</p>,
          gateChecklist: [
            { id: 'g-5why', label: '完成 5-Why 与鱼骨图分析并归档', checked: !!d4Gates['g-5why'], required: true, owner: '质量工程组' },
            { id: 'g-repro', label: '低温舱 (-20℃) 复现漂移波形并锁定批次号', checked: !!d4Gates['g-repro'], required: true, owner: '测试实验室' },
            { id: 'g-lab-sign', label: '声学实验室签核根因验证报告', checked: !!d4Gates['g-lab-sign'], required: true, owner: '声学实验室' },
          ],
          onToggleGateItem: capaCurrentId === 'd4'
            ? (itemId, checked) => setD4Gates(prev => ({ ...prev, [itemId]: checked }))
            : undefined,
        },
        {
          id: 'd5',
          code: 'D5',
          title: '永久纠正措施',
          status: capaCurrentId === 'd5' ? 'current' : 'upcoming',
          dueLabel: capaCurrentId === 'd5' ? '当前阶段' : '待解锁',
          content: <p className="lab-note">拟导入二供封装应力筛选工步，并同步更新来料 IQC 低温抽检规范。</p>,
          gateChecklist: capaCurrentId === 'd5'
            ? [
                { id: 'g-ecn', label: '提交 ECN 并完成 IQC 低温检验规范修订', checked: false, required: true, owner: '供应链工程组' },
              ]
            : undefined,
        },
      ]

      return (
        <RecordDetailLayout
          key="capa"
          preset="workflow-2col"
          code="CAPA-2026-019"
          copyableCode
          title="8D 质量纠正与预防 · 低温频响漂移"
          subtitle="ISO 9001 合规受控流程"
          status={<StatusPill tone={capaCurrentId === 'd5' ? 'ok' : 'warn'}>{capaCurrentId === 'd5' ? 'D5 纠正中' : 'D4 根因分析'}</StatusPill>}
          metric={capaCurrentId === 'd5' ? '4/8 步' : '3/8 步'}
          onBack={() => open('collection', { params: { view: 'board' } })}
          backLabel="返回质量队列"
          rightTitle="合规元信息与追溯"
          rightCollapsed={rightCollapsed}
          onRightCollapsedChange={setRightCollapsed}
          lifecycleBar={(
            <RecordDetailStepper
              aria-label="8D 阶段进度"
              steps={capaStepperSteps}
              currentStepId={capaCurrentId}
              readonly
            />
          )}
          miniMetrics={[
            { id: 'lot', label: '受影响批次', value: '3 台', tone: 'danger' },
            { id: 'iso', label: '围堵隔离', value: '28 套', tone: 'ok' },
          ]}
          properties={[
            {
              id: 'capa-meta',
              title: '合规元信息',
              content: (
                <RecordPropertyGroup
                  items={[
                    { label: '流程编号', value: 'CAPA-2026-019', mono: true },
                    { label: '责任组长', value: '质量工程组 · 陈工' },
                    { label: '严重等级', value: 'Major（重要异常）' },
                    { label: '目标关闭日', value: '2026-07-08', tabular: true },
                  ]}
                />
              ),
            },
          ]}
          tabs={[
            {
              id: 'steps',
              label: '8D 顺序推进',
              count: capaSteps.length,
              content: (
                <RecordWorkflowAccordion
                  aria-label="QMS 8D 合规阶段流"
                  steps={capaSteps}
                  advanceLabel="流转至下一阶段"
                  onAdvance={step => {
                    if (step.id === 'd4') {
                      setCapaCurrentId('d5')
                      setNotice('D4 准出核验已全部通过，流程已推进至 D5 永久纠正措施')
                    }
                  }}
                />
              ),
            },
            {
              id: 'audit',
              label: '审计留痕',
              count: 3,
              content: (
                <TimelineList
                  label="CAPA 审计时间轴"
                  collapseSystemLogs
                  items={[
                    { id: 'c-1', kind: 'milestone', actor: '质量工程组 · 陈工', status: 'approved', time: '06-14 16:00', detail: 'D3 临时围堵复核闭环，成品仓 28 套已完成隔离贴标。' },
                    { id: 'c-s1', kind: 'system', actor: '系统', status: 'info', time: '06-14 16:01', detail: '阶段由 D3 自动流转至 D4 根因分析' },
                    { id: 'c-2', kind: 'comment', actor: '测试实验室', status: 'comment', time: '06-13 11:20', detail: '已上传 -20℃ 频响复测原始曲线包。' },
                  ]}
                />
              ),
            },
          ]}
          activeTab={tabByObject.capa}
          onTabChange={id => setActiveTab('capa', id)}
          related={(
            <>
              <RecordRelatedGroup
                title="关联受影响模组"
                items={[
                  {
                    id: 'capa-bom',
                    code: 'MOD-MEMS-128A',
                    title: '128 阵元 MEMS 声学阵列模组',
                    meta: 'Rev 3.2 · 隔离 28 套',
                    onClick: () => jumpTo('bom', '已跳转至关联模组 BOM：MOD-MEMS-128A'),
                  },
                ]}
              />
              <RecordRelatedGroup
                title="关联供应商 SCAR"
                items={[
                  {
                    id: 'capa-part',
                    code: 'MAT-MEMS-402',
                    title: '高灵敏度 MEMS 声学传感器',
                    meta: '单供预警 · 待二供验证',
                    status: <StatusPill tone="warn">跟进中</StatusPill>,
                    onClick: () => jumpTo('part', '已跳转至关联物料：MAT-MEMS-402'),
                  },
                ]}
              />
            </>
          )}
        />
      )
    }

    if (activeObject === 'triage') {
      const activeDefect = drawerIndex != null ? defects[drawerIndex] ?? null : null
      return (
        <section className="lab-triage-shell" aria-label="研发缺陷队列">
          <header className="lab-triage-head">
            <div>
              <h2>研发缺陷分拣队列（D 型 · 10px 悬浮抽屉连续分拣）</h2>
              <p className="lab-note">点击任意缺陷行或「开始连续分拣」，在 10px 悬浮 DetailDrawer 内使用上一条 / 下一条连续处理。</p>
            </div>
            <Button size="sm" onClick={() => setDrawerIndex(0)}>
              开始连续分拣
            </Button>
          </header>

          <Table aria-label="研发缺陷分拣列表">
            <TableHeader>
              <TableRow>
                <TableHead>编号</TableHead>
                <TableHead>缺陷标题</TableHead>
                <TableHead>归属模块</TableHead>
                <TableHead>严重度</TableHead>
                <TableHead>负责人</TableHead>
                <TableHead>状态</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {defects.map((defect, index) => (
                <TableRow
                  key={defect.id}
                  className="lab-bom-row"
                  data-selected={drawerIndex === index ? 'true' : undefined}
                  onClick={() => setDrawerIndex(index)}
                >
                  <TableCell><code translate="no">{defect.code}</code></TableCell>
                  <TableCell>{defect.title}</TableCell>
                  <TableCell>{defect.module}</TableCell>
                  <TableCell><StatusPill tone={defect.severity}>{defect.severityLabel}</StatusPill></TableCell>
                  <TableCell>{defect.owner}</TableCell>
                  <TableCell><StatusPill tone="neutral">{defect.status}</StatusPill></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>

          <DetailDrawer
            open={activeDefect !== null}
            onOpenChange={openState => {
              if (!openState) setDrawerIndex(null)
            }}
            recordKey={activeDefect?.id}
            code={activeDefect?.code}
            title={activeDefect?.title ?? ''}
            description={activeDefect ? `${activeDefect.module} · 第 ${(drawerIndex ?? 0) + 1} / ${defects.length} 条` : undefined}
            status={activeDefect ? <StatusPill tone={activeDefect.severity}>{activeDefect.severityLabel}</StatusPill> : undefined}
            className="lab-triage-floating-drawer"
            onPrev={drawerIndex != null && drawerIndex > 0 ? () => setDrawerIndex(drawerIndex - 1) : undefined}
            onNext={drawerIndex != null && drawerIndex < defects.length - 1 ? () => setDrawerIndex(drawerIndex + 1) : undefined}
            headerExtra={activeDefect && (
              <div className="lab-row">
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={drawerIndex == null || drawerIndex <= 0}
                  onClick={() => setDrawerIndex(idx => (idx != null && idx > 0 ? idx - 1 : idx))}
                >
                  上一条
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={drawerIndex == null || drawerIndex >= defects.length - 1}
                  onClick={() => setDrawerIndex(idx => (idx != null && idx < defects.length - 1 ? idx + 1 : idx))}
                >
                  下一条
                </Button>
              </div>
            )}
            footer={activeDefect && (
              <Button
                size="sm"
                onClick={() => {
                  setDefects(prev => prev.map((item, idx) => (idx === drawerIndex ? { ...item, status: '已分拣' } : item)))
                  setNotice(`已完成 ${activeDefect.code} 分拣`)
                }}
              >
                标记已分拣
              </Button>
            )}
          >
            {activeDefect && (
              <div className="lab-detail-pane">
                <p className="lab-note">{activeDefect.summary}</p>
                <RecordPropertyGroup
                  title="缺陷属性"
                  items={[
                    { label: '归属模块', value: activeDefect.module },
                    {
                      label: '当前状态',
                      editable: {
                        value: activeDefect.status,
                        type: 'select',
                        options: [
                          { value: '待分拣', label: '待分拣' },
                          { value: '定位中', label: '定位中' },
                          { value: '待验证', label: '待验证' },
                          { value: '已分拣', label: '已分拣' },
                        ],
                        onSave: next => {
                          setDefects(prev => prev.map((item, idx) => (idx === drawerIndex ? { ...item, status: next } : item)))
                          setNotice(`已更新 ${activeDefect.code} 状态为「${next}」`)
                        },
                      },
                    },
                    { label: '负责人', value: activeDefect.owner },
                    { label: '停留时长', value: <RelativeAgeIndicator days={activeDefect.ageDays} /> },
                  ]}
                />
                <TimelineList
                  label="缺陷活动流"
                  items={activeDefect.timeline}
                  collapseSystemLogs
                />
              </div>
            )}
          </DetailDrawer>
        </section>
      )
    }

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

  const activeForm: FormKey | undefined = (
    activeObject === 'deal' || activeObject === 'bom' || activeObject === 'capa' || activeObject === 'triage'
  ) ? activeObject : undefined
  const activeCoreObject: 'project' | 'deal' | 'account' | 'product' | 'part' | undefined = (
    activeObject === 'project' || activeObject === 'deal' || activeObject === 'account' || activeObject === 'product' || activeObject === 'part'
  ) ? activeObject : undefined

  return (
    <>
      <SceneBar />
      <div className="lab-detail-forms-bar">
        <span className="lab-note" aria-hidden="true">一底座四形态</span>
        <Choice
          label="一底座四形态"
          items={formChoices}
          value={activeForm ?? 'deal'}
          onChange={next => jumpTo(next)}
        />
      </div>
      <div className="lab-detail-toolbar">
        <div className="lab-detail-switcher">
          <span className="lab-note" aria-hidden="true">核心对象样板</span>
          <Choice
            label="核心对象样板"
            items={objectChoices}
            value={activeCoreObject ?? 'project'}
            onChange={next => jumpTo(next)}
          />
        </div>
        {activeObject !== 'triage' && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setRightCollapsed(prev => !prev)}
          >
            {rightCollapsed ? <ChevronLeft size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
            {rightCollapsed ? '展开右栏' : '收起右栏'}
          </Button>
        )}
      </div>

      <details className="lab-detail-rule">
        <summary>一底座四形态：A 三栏驾驶舱 · B 工程宽画布（≥74%） · C 合规阶段流（68%/32%） · D 10px 悬浮抽屉分拣</summary>
        <p>
          全页严守 L0–L3 去套框降噪与 13px/12px 密度基准：支持宽表智能让宽、无障碍可拖拽分栏、悬停原地编辑、合规步骤折叠与准出核验解锁、以及降噪单轨时间轴。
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
