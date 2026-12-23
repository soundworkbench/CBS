import type { EntitySpec } from '../src/media'
import { covers, marks, productShots, type ProductShot } from './media-art'

/* All companies, products, figures and reports below are made up. */

export const channels = {
  official: '官网', wechat: '公众号', media: '行业媒体', video: '视频', tender: '招标平台', standard: '标准机构',
} as const
export type Channel = keyof typeof channels
export const kinds = ['新品', '应用', '标准', '招标', '经营'] as const

/** Another report on the same event, with a text of its own. */
export interface Report {
  key: string
  title: string
  source: string
  time: string
  body: string
}

export interface Story {
  id: string
  company: string
  mark?: string
  time: string
  channel: Channel
  kind: typeof kinds[number]
  title: string
  summary: string
  body: string
  covers?: readonly { src: string; alt: string }[]
  insight?: string
  related?: readonly Report[]
  picked?: boolean
}

export const stories: readonly Story[] = [
  { id: 'S-01', company: '澄湖声学', mark: marks.wave, time: '12月21日', channel: 'official', kind: '新品', picked: true,
    title: '澄湖声学发布手持声学成像仪，巡检时可直接标出气体泄漏点',
    summary: '新机集成 128 个麦克风，在 0.3 至 50 米范围内定位压缩空气泄漏，并按声级估算年损失。现场照片、声像图与设备编号一并写入巡检记录。',
    body: '仪器支持离线作业，回到网络环境后自动补传记录。首批机器计划在明年一季度交付，配套软件可导出维修工单。',
    covers: [
      { src: covers.leak, alt: '声学成像画面中，管道法兰处的泄漏点以暖色标出' },
      { src: covers.workshop, alt: '车间产线上方的固定式声学检测工位' },
      { src: covers.spectrum, alt: '泄漏声的时频图' },
    ],
    insight: '泄漏损失直接折算成费用，设备主管更容易据此申请维修预算。',
    related: [
      { key: 'trial', title: '手持成像仪现场试用：三小时查出 17 处漏点', source: '仪表观察', time: '12月20日',
        body: '试用在一家食品厂的空压站进行。17 处漏点中有 11 处位于快插接头，当天即可更换。编辑部按 0.7 MPa 管压估算，全年可少用电约 2.6 万千瓦时。' },
      { key: 'methods', title: '压缩空气泄漏检测的四种做法与适用场景', source: '工业听诊', time: '12月18日',
        body: '文章比较了肥皂水、保压测试、超声听诊与声学成像。小范围复查用前两种就够，管廊和高处管线更适合成像，因为不必逐点靠近。' },
    ] },
  { id: 'S-02', company: '全国声学计量技术组', time: '12月20日', channel: 'standard', kind: '标准', picked: true,
    title: '声级计检定规程征求意见，新增低频段与自噪声的考核要求',
    summary: '征求意见稿把低频下限扩展到 10 Hz，并要求在报告中单列自噪声。意见反馈截止到明年 1 月 31 日。',
    body: '现行规程下已检定的仪器在有效期内继续使用。新增项目需要低频声耦合腔，检定机构应提前评估设备能力。',
    insight: '在售的二级声级计需要补测低频响应，建议先排查 3 款主力机型。' },
  { id: 'S-03', company: '北岸测控', mark: marks.ring, time: '12月20日', channel: 'wechat', kind: '应用',
    title: '产线噪声检测从抽检改为全检，电机异响漏检率降到千分之二',
    summary: '某电机工厂在四条产线加装隔声检测工位，单件节拍 6 秒。系统用频谱特征区分轴承、齿轮与装配异响，可疑件自动分流复检。',
    body: '项目用三个月积累了 4.2 万条样本，其中异常样本 610 条。工程师每周复核一次误判件，再更新判定阈值。',
    covers: [{ src: covers.workshop, alt: '电机产线上的隔声检测工位' }] },
  { id: 'S-04', company: '远汀市生态环境监测站', time: '12月19日', channel: 'tender', kind: '招标',
    title: '城市功能区噪声自动监测系统采购，计划新建 46 个点位',
    summary: '预算 1,280 万元，要求一级声级计、气象联动与五年运维。投标截止时间为明年 1 月 15 日 9:30。',
    body: '评分中技术部分占 55 分，其中数据有效率与远程校准各占 10 分。项目不接受联合体投标。',
    covers: [{ src: covers.station, alt: '傍晚城市中的户外噪声监测杆' }] },
  { id: 'S-05', company: '砚山仪器', mark: marks.banner, time: '12月18日', channel: 'media', kind: '经营',
    title: '砚山仪器前三季度声学业务增长 18%，海外订单占比过半',
    summary: '公司把增长归因于汽车声品质测试与消费电子产线检测。研发投入占营收 14%，新增两处校准实验室。',
    body: '管理层预计四季度增速放缓，原因是部分整车项目验收推迟到明年。',
    related: [{ key: 'lab', title: '砚山仪器扩建校准实验室，明年中投入使用', source: '仪表观察', time: '12月15日',
      body: '新实验室面积 900 平方米，将开展声校准器与测量传声器的校准。设备安装预计在明年二季度完成。' }] },
  { id: 'S-06', company: '白榆振动', mark: marks.peak, time: '12月17日', channel: 'video', kind: '应用', picked: true,
    title: '全消声室里怎样测一台风扇：从布点到声功率级计算',
    summary: '视频演示了十点半球面布点、背景噪声修正与重复性检查。文末附有计算表模板。',
    body: '演示使用半径 1 米的测量半球面，风扇按额定转速运行 10 分钟后开始采集。',
    covers: [
      { src: covers.chamber, alt: '全消声室内的被测风扇与半球面传声器布点' },
      { src: covers.spectrum, alt: '风扇噪声的时频图' },
    ] },
  // The host promised a picture that does not load.
  { id: 'S-07', company: '澄湖声学', mark: marks.wave, time: '12月16日', channel: 'wechat', kind: '应用',
    title: '用声学成像找到变电站的局部放电，停电检修前先锁定间隔',
    summary: '运维人员在 12 米外完成扫描，定位到两处绝缘子放电，随后用特高频法复核。整个过程不需要停电。',
    body: '超声频段受风噪影响小，适合户外作业。雨天和高湿环境下的误报仍需人工判断。',
    covers: [{ src: 'data:image/png;base64,AAAA', alt: '变电站声学成像画面' }] },
  { id: 'S-08', company: '北岸测控', mark: marks.ring, time: '12月15日', channel: 'official', kind: '新品',
    title: '北岸测控推出 32 通道同步采集前端，单机覆盖整车通过噪声测试',
    summary: '各通道采样率 204.8 kHz，机箱间用光纤同步。标配声品质与阶次分析模块，兼容常见传声器供电方式。',
    body: '前端支持电池供电 5 小时，车内与路侧机箱可通过无线链路对时。',
    covers: [{ src: covers.spectrum, alt: '整车通过噪声的时频图' }] },
  { id: 'S-09', company: '远汀传感', time: '12月13日', channel: 'media', kind: '新品',
    title: '数字麦克风阵列模组量产，信噪比达到 74 dB',
    summary: '模组尺寸 40 × 40 mm，面向会议终端与工业听诊设备。样品申请已经开放，最小起订量为 500 片。',
    body: '模组内置波束成形，主控可直接读取声源方位角。' },
  { id: 'S-10', company: '全国声学计量技术组', time: '12月12日', channel: 'standard', kind: '标准',
    title: '工作场所噪声测量方法修订立项，拟纳入个体剂量计的佩戴要求',
    summary: '修订重点包括采样时长、佩戴位置与冲击噪声的处理。草案预计在明年三季度完成。',
    body: '起草组正在征集不同行业的实测数据，用来评估佩戴位置带来的偏差。' },
  { id: 'S-11', company: '白榆振动', mark: marks.peak, time: '12月11日', channel: 'official', kind: '新品',
    title: '三轴加速度计加入温漂补偿，零下 40 度仍保持 3% 精度',
    summary: '补偿参数写入传感器内部，更换采集设备后无需重新标定。首发量程为 ±50 g 与 ±500 g。',
    body: '传感器质量 9 克，适合轻薄结构的模态试验。' },
  { id: 'S-12', company: '砚山仪器', mark: marks.banner, time: '12月9日', channel: 'tender', kind: '招标',
    title: '砚山仪器中标轨道交通车内噪声评估项目',
    summary: '合同金额 368 万元，服务期 18 个月，覆盖三条线路的新车型式试验与运营抽测。',
    body: '项目交付包括测量报告、异常工况录音与整改建议。' },
]

export const productStatus = { 在售: 'ok', 试产: 'info', 停产: 'quiet' } as const
export interface Product {
  id: string
  name: string
  vendor: string
  mark?: string
  category: '声级计' | '传声器' | '成像仪' | '声源' | '振动'
  status: keyof typeof productStatus
  shot: ProductShot | null
  specs: readonly (EntitySpec & { id: string })[]
}

export const products: readonly Product[] = [
  { id: 'CH-S310', name: '手持一级声级计', vendor: '澄湖声学', mark: marks.wave, category: '声级计', status: '在售', shot: 'meter',
    specs: [{ id: 'range', label: '测量范围', value: '18–140', unit: 'dB(A)' }, { id: 'band', label: '频率范围', value: '10 Hz–20 kHz' }, { id: 'runtime', label: '续航', value: 16, unit: 'h' }] },
  { id: 'CH-V128', name: '手持声学成像仪', vendor: '澄湖声学', mark: marks.wave, category: '成像仪', status: '试产', shot: 'imager',
    specs: [{ id: 'microphones', label: '麦克风数', value: 128, unit: '个' }, { id: 'band', label: '频率范围', value: '2–100 kHz' }, { id: 'distance', label: '定位距离', value: '0.3–50', unit: 'm' }] },
  { id: 'YT-M40', name: '半英寸测量传声器', vendor: '远汀传感', category: '传声器', status: '在售', shot: 'microphone',
    specs: [{ id: 'sensitivity', label: '灵敏度', value: 50, unit: 'mV/Pa' }, { id: 'band', label: '频率范围', value: '3.15 Hz–20 kHz' }, { id: 'noise', label: '本底噪声', value: 14.6, unit: 'dB(A)' }] },
  { id: 'BA-F32', name: '多通道声振采集前端', vendor: '北岸测控', mark: marks.ring, category: '振动', status: '在售', shot: 'frontend',
    specs: [{ id: 'channels', label: '同步通道', value: 32, unit: '路' }, { id: 'rate', label: '采样率', value: 204.8, unit: 'kHz' }, { id: 'dynamics', label: '动态范围', value: 128, unit: 'dB' }] },
  { id: 'YS-D12', name: '十二面体无指向声源', vendor: '砚山仪器', mark: marks.banner, category: '声源', status: '在售', shot: 'source',
    specs: [{ id: 'power', label: '声功率级', value: 122, unit: 'dB' }, { id: 'band', label: '频率范围', value: '50 Hz–16 kHz' }, { id: 'weight', label: '质量', value: 8.4, unit: 'kg' }] },
  { id: 'YS-C94', name: '一级声校准器', vendor: '砚山仪器', mark: marks.banner, category: '声源', status: '在售', shot: 'calibrator',
    specs: [{ id: 'level', label: '标称声压级', value: '94 / 114', unit: 'dB' }, { id: 'accuracy', label: '准确度', value: '±0.2', unit: 'dB' }, { id: 'battery', label: '电池', value: null },
      // Measured, and really 0.
      { id: 'correction', label: '自由场修正', value: 0, unit: 'dB' }] },
  { id: 'CH-P20', name: '个体噪声剂量计', vendor: '澄湖声学', mark: marks.wave, category: '声级计', status: '在售', shot: 'dosimeter',
    specs: [{ id: 'range', label: '测量范围', value: '55–141', unit: 'dB(A)' }, { id: 'runtime', label: '续航', value: 40, unit: 'h' }, { id: 'weight', label: '质量', value: 62, unit: 'g' }] },
  { id: 'BY-A3', name: '三轴压电加速度计', vendor: '白榆振动', mark: marks.peak, category: '振动', status: '在售', shot: 'accelerometer',
    specs: [{ id: 'span', label: '量程', value: '±50', unit: 'g' }, { id: 'band', label: '频率范围', value: '0.5 Hz–8 kHz' }, { id: 'weight', label: '质量', value: 9, unit: 'g' }] },
  // No picture has been taken yet, and only one figure is known.
  { id: 'YT-E7', name: '低噪声仿真耳', vendor: '远汀传感', category: '传声器', status: '试产', shot: null,
    specs: [{ id: 'band', label: '频率范围', value: '20 Hz–20 kHz' }, { id: 'noise', label: '本底噪声', value: '—' }, { id: 'weight', label: '质量' }] },
]

export const shotOf = ({ shot }: Product) => shot && productShots[shot]
