import type { Database } from '@nocobase/database';
import type {
  ParamCategoryCode,
  ParamDataType,
  ParamParentGroup,
} from '../../shared/parametric-lib/index';
import { toPlain, isUniqueConstraintError } from './errors';
import { categoryDefaults } from './category-defaults';

export interface ParamTemplateSeedItem {
  category_code: ParamCategoryCode;
  category_name: string;
  parent_group: ParamParentGroup;
  param_key: string;
  param_label: string;
  data_type: ParamDataType;
  base_unit: string;
  display_units_json: string[];
  enum_options_json: string[];
  is_required: boolean;
  sort_order: number;
}

export interface CategoryCatalogMeta {
  category_code: ParamCategoryCode;
  category_name: string;
  parent_group: ParamParentGroup;
}

interface RawParamDef {
  key: string;
  label: string;
  type: ParamDataType;
  unit?: string;
  units?: string[];
  options?: string[];
  required?: boolean;
}

interface CategorySpec {
  code: ParamCategoryCode;
  name: string;
  group: ParamParentGroup;
  params: RawParamDef[];
}

const machinedMaterials = ['6061 铝合金', '7075 铝合金', 'SUS304 不锈钢', 'SUS316 不锈钢', '黄铜 H59', '钛合金 TC4'];
const fastenerMaterials = ['SUS304 不锈钢', 'SUS316 不锈钢', '碳钢镀锌', '碳钢发黑', '碳钢', '黄铜', '尼龙', '铝合金'];
const fastenerHeads = ['盘头十字', '沉头十字', '内六角圆柱头', '滚花手拧', '铜柱/螺母', '垫圈'];
const torxHeads = ['沉头梅花', '盘头梅花'];
const packagingTypes = ['仪器安全箱', 'EVA 内衬', '彩盒/纸箱', '防静电袋', '导热垫片/硅脂', '标签/铭牌'];
const additionalGrades = ['201', '303', '316L', '430'].map(grade => `SUS${grade} 不锈钢`);

// Existing installations seed missing keys only. Extend unchanged defaults without rewriting custom templates.
export function effectiveEnumOptions(category: string, key: string, options: string[]): string[] {
  const previous = key === 'material' && category === 'enclosure_machined' ? machinedMaterials
    : key === 'material' && category === 'fastener_mech' ? fastenerMaterials
    : key === 'head_type' && category === 'fastener_mech' ? fastenerHeads
    : key === 'aux_type' && category === 'packaging_aux' ? packagingTypes : undefined;
  if (!previous || previous.length !== options.length || !previous.every((v, i) => options[i] === v)) return options;
  return [...previous, ...(key === 'material' ? additionalGrades : key === 'head_type' ? torxHeads : ['珍珠棉/EPE'])];
}

const CATEGORY_SPECS: readonly CategorySpec[] = [
  // ==================== 1. Passive (5) ====================
  {
    code: 'resistor_smd',
    name: '贴片电阻',
    group: 'passive',
    params: [
      { key: 'resistance_ohm', label: '标称阻值', type: 'number_si', unit: 'Ω', units: ['mΩ', 'Ω', 'kΩ', 'MΩ'], required: true },
      { key: 'tolerance_pct', label: '阻值精度', type: 'number_si', unit: '%', units: ['%'] },
      { key: 'power_w', label: '额定功率', type: 'number_si', unit: 'W', units: ['mW', 'W'] },
      { key: 'package_case', label: '封装尺寸', type: 'enum', options: ['0201', '0402', '0603', '0805', '1206', '1210', '2010', '2512'], required: true },
      { key: 'tcr_ppm', label: '温度系数 TCR', type: 'number_si', unit: 'ppm/℃', units: ['ppm/℃'] },
      { key: 'voltage_v', label: '最大工作电压', type: 'number_si', unit: 'V', units: ['V'] },
    ],
  },
  {
    code: 'capacitor_mlcc',
    name: '贴片电容/MLCC',
    group: 'passive',
    params: [
      { key: 'capacitance_f', label: '标称容值', type: 'number_si', unit: 'F', units: ['pF', 'nF', 'μF', 'mF'], required: true },
      { key: 'voltage_v', label: '额定电压', type: 'number_si', unit: 'V', units: ['V'], required: true },
      { key: 'dielectric', label: '介质材质', type: 'enum', options: ['C0G/NP0', 'X7R', 'X5R', 'X7S', 'X6S', 'Y5V'] },
      { key: 'tolerance_pct', label: '容值精度', type: 'number_si', unit: '%', units: ['%'] },
      { key: 'tolerance_f', label: '容值绝对容差', type: 'number_si', unit: 'F', units: ['pF'] },
      { key: 'package_case', label: '封装尺寸', type: 'enum', options: ['0201', '0402', '0603', '0805', '1206', '1210', '1812'], required: true },
    ],
  },
  {
    code: 'capacitor_elec',
    name: '电解/钽电容',
    group: 'passive',
    params: [
      { key: 'capacitance_f', label: '标称容值', type: 'number_si', unit: 'F', units: ['μF', 'mF'], required: true },
      { key: 'voltage_v', label: '额定电压', type: 'number_si', unit: 'V', units: ['V'], required: true },
      { key: 'capacitor_type', label: '电容类型', type: 'enum', options: ['铝电解电容', '固态铝电解', '贴片钽电容', '超级电容'] },
      { key: 'esr_ohm', label: '等效串联电阻 ESR', type: 'number_si', unit: 'Ω', units: ['mΩ', 'Ω'] },
      { key: 'package_case', label: '封装/壳号', type: 'text' },
    ],
  },
  {
    code: 'inductor',
    name: '电感/磁珠',
    group: 'passive',
    params: [
      { key: 'inductance_h', label: '电感量', type: 'number_si', unit: 'H', units: ['nH', 'μH', 'mH'] },
      { key: 'impedance_ohm', label: '磁珠阻抗 (@100MHz)', type: 'number_si', unit: 'Ω', units: ['Ω', 'kΩ'] },
      { key: 'rated_current_a', label: '额定/饱和电流', type: 'number_si', unit: 'A', units: ['mA', 'A'] },
      { key: 'dcr_ohm', label: '直流内阻 DCR', type: 'number_si', unit: 'Ω', units: ['mΩ', 'Ω'] },
      { key: 'package_case', label: '封装尺寸', type: 'text' },
    ],
  },
  {
    code: 'crystal_osc',
    name: '晶振/时钟器件',
    group: 'passive',
    params: [
      { key: 'frequency_hz', label: '标称频率', type: 'number_si', unit: 'Hz', units: ['kHz', 'MHz'], required: true },
      { key: 'freq_tolerance_ppm', label: '频偏精度', type: 'number_si', unit: 'ppm', units: ['ppm'] },
      { key: 'load_cap_f', label: '负载电容 CL', type: 'number_si', unit: 'F', units: ['pF'] },
      { key: 'osc_type', label: '晶振类型', type: 'enum', options: ['无源晶振', '有源晶振', 'TCXO 温补晶振', 'VCXO 压控晶振'] },
      { key: 'package_case', label: '封装尺寸', type: 'text' },
    ],
  },

  // ==================== 2. Semiconductor (3) ====================
  {
    code: 'diode_mos',
    name: '二三极管/MOS/TVS',
    group: 'semiconductor',
    params: [
      { key: 'semiconductor_kind', label: '器件类型', type: 'enum', options: ['肖特基二极管', '开关二极管', 'TVS/ESD 防护', '稳压二极管', 'NMOS', 'PMOS', '三极管'], required: true },
      { key: 'voltage_v', label: '耐压 Vds/Vrrm', type: 'number_si', unit: 'V', units: ['V'] },
      { key: 'rated_current_a', label: '额定电流 Id/If', type: 'number_si', unit: 'A', units: ['mA', 'A'] },
      { key: 'rds_on_ohm', label: '导通电阻 Rds(on)', type: 'number_si', unit: 'Ω', units: ['mΩ', 'Ω'] },
      { key: 'package_case', label: '封装形式', type: 'text' },
    ],
  },
  {
    code: 'analog_ic',
    name: '运放/ADC/电源IC',
    group: 'semiconductor',
    params: [
      { key: 'ic_function', label: '功能类别', type: 'enum', options: ['运算放大器', '仪表放大器', 'ADC 模数转换', 'DAC 数模转换', 'LDO 稳压器', 'DC-DC 开关电源', '电压基准'], required: true },
      { key: 'supply_voltage_v', label: '供电电压', type: 'number_si', unit: 'V', units: ['V'] },
      { key: 'output_voltage_v', label: '输出电压', type: 'number_si', unit: 'V', units: ['mV', 'V'] },
      { key: 'channels', label: '通道数', type: 'number_si', unit: 'ch', units: ['ch'] },
      { key: 'bandwidth_hz', label: '带宽/采样率', type: 'number_si', unit: 'Hz', units: ['kHz', 'MHz'] },
      { key: 'package_case', label: '封装形式', type: 'text' },
    ],
  },
  {
    code: 'mcu_soc',
    name: 'MCU/DSP/FPGA',
    group: 'semiconductor',
    params: [
      { key: 'core_arch', label: '内核/架构', type: 'enum', options: ['ARM Cortex-M', 'ARM Cortex-A', 'DSP', 'FPGA/Zynq', 'RISC-V'], required: true },
      { key: 'clock_freq_hz', label: '最高主频', type: 'number_si', unit: 'Hz', units: ['MHz', 'GHz'] },
      { key: 'flash_size_bytes', label: 'Flash/逻辑容量', type: 'number_si', unit: 'B', units: ['KB', 'MB'] },
      { key: 'supply_voltage_v', label: '核心/IO 电压', type: 'number_si', unit: 'V', units: ['V'] },
      { key: 'package_case', label: '封装形式', type: 'text' },
    ],
  },

  // ==================== 3. Acoustic & Sensor (3) ====================
  {
    code: 'mems_mic',
    name: 'MEMS 拾音器',
    group: 'measurement_sensor',
    params: [
      { key: 'sensitivity_dbv', label: '灵敏度', type: 'number_si', unit: 'dBV', units: ['dBV'], required: true },
      { key: 'snr_db', label: '信噪比 SNR', type: 'number_si', unit: 'dB', units: ['dB'], required: true },
      { key: 'aop_dbspl', label: '测量过载点 AOP', type: 'number_si', unit: 'dBSPL', units: ['dBSPL'] },
      { key: 'output_interface', label: '输出接口', type: 'enum', options: ['PDM 数字', 'I2S 数字', '模拟单端', '模拟差分'] },
      { key: 'port_location', label: '进音孔位置', type: 'enum', options: ['底进音', '顶进音'] },
      { key: 'package_case', label: '封装尺寸', type: 'text' },
    ],
  },
  {
    code: 'acoustic_transducer',
    name: '测量换能器/超声探头',
    group: 'measurement_sensor',
    params: [
      { key: 'center_freq_hz', label: '中心频率', type: 'number_si', unit: 'Hz', units: ['kHz', 'MHz'], required: true },
      { key: 'sensitivity_dbv', label: '接收灵敏度', type: 'number_si', unit: 'dBV', units: ['dBV'] },
      { key: 'bandwidth_hz', label: '有效带宽', type: 'number_si', unit: 'Hz', units: ['kHz', 'MHz'] },
      { key: 'impedance_ohm', label: '谐振阻抗', type: 'number_si', unit: 'Ω', units: ['Ω', 'kΩ'] },
      { key: 'ip_rating', label: '防护等级', type: 'enum', options: ['IP54', 'IP65', 'IP67', 'IP68'] },
    ],
  },
  {
    code: 'sensor_module',
    name: '气体/环境传感器',
    group: 'measurement_sensor',
    params: [
      { key: 'sensor_type', label: '传感类型', type: 'enum', options: ['温湿度', '气压', '红外热成像', '气体/VOC', 'IMU/加速度', '激光测距/光电'], required: true },
      { key: 'interface_bus', label: '通信接口', type: 'enum', options: ['I2C', 'SPI', 'UART', '模拟电压', 'CAN', 'MIPI'] },
      { key: 'supply_voltage_v', label: '供电电压', type: 'number_si', unit: 'V', units: ['V'] },
      { key: 'accuracy_pct', label: '测量精度', type: 'number_si', unit: '%', units: ['%'] },
    ],
  },

  // ==================== 4. Interconnect & Power (4) ====================
  {
    code: 'connector',
    name: '连接器/线束',
    group: 'interconnect_power',
    params: [
      { key: 'connector_type', label: '连接器类型', type: 'enum', options: ['排针/排母', '板对板 BTB', 'FPC/FFC', 'USB Type-C', 'RJ45/网口', '航空/防水插头', '端子/线束'], required: true },
      { key: 'pitch_mm', label: '引脚间距 Pitch', type: 'number_si', unit: 'mm', units: ['mm'] },
      { key: 'pin_count', label: '针脚数 Pin', type: 'number_si', unit: 'P', units: ['P'] },
      { key: 'rated_current_a', label: '额定电流', type: 'number_si', unit: 'A', units: ['A'] },
      { key: 'mount_type', label: '安装方式', type: 'enum', options: ['SMD 贴片', 'DIP 插件', '线缆装配', '面板安装'] },
    ],
  },
  {
    code: 'battery_pack',
    name: '电池/锂电包',
    group: 'interconnect_power',
    params: [
      { key: 'chemistry', label: '电芯体系', type: 'enum', options: ['锂离子 18650/21700', '锂聚合物软包', '磷酸铁锂', '纽扣电池'], required: true },
      { key: 'voltage_v', label: '标称电压', type: 'number_si', unit: 'V', units: ['V'], required: true },
      { key: 'capacity_ah', label: '额定容量', type: 'number_si', unit: 'Ah', units: ['mAh', 'Ah'], required: true },
      { key: 'ex_proof_grade', label: '防爆认证等级', type: 'enum', options: ['非防爆', 'Ex ib IIC T4', 'Ex ia IIC T4'] },
    ],
  },
  {
    code: 'power_module',
    name: '电源模块/适配器',
    group: 'interconnect_power',
    params: [
      { key: 'input_voltage_v', label: '输入电压', type: 'number_si', unit: 'V', units: ['V'] },
      { key: 'output_voltage_v', label: '输出电压', type: 'number_si', unit: 'V', units: ['V'], required: true },
      { key: 'power_w', label: '额定输出功率', type: 'number_si', unit: 'W', units: ['W'], required: true },
      { key: 'isolation_v', label: '隔离耐压', type: 'number_si', unit: 'V', units: ['V', 'kV'] },
    ],
  },
  {
    code: 'display_input',
    name: '显示屏/按键',
    group: 'interconnect_power',
    params: [
      { key: 'component_type', label: '器件类型', type: 'enum', options: ['LCD/IPS 屏', 'OLED 屏', '电容触摸屏', '轻触按键', '旋转编码器', 'LED 指示灯'], required: true },
      { key: 'screen_size_inch', label: '屏幕尺寸', type: 'number_si', unit: 'in', units: ['in'] },
      { key: 'resolution', label: '分辨率/规格', type: 'text' },
      { key: 'interface_bus', label: '控制接口', type: 'enum', options: ['MIPI-DSI', 'RGB', 'SPI', 'I2C', 'GPIO'] },
    ],
  },

  // ==================== 5. Mechanical & Board (5) ====================
  {
    code: 'enclosure_machined',
    name: '机加结构件',
    group: 'mechanical',
    params: [
      { key: 'material', label: '基材牌号', type: 'enum', options: machinedMaterials, required: true },
      { key: 'surface_finish', label: '表面处理', type: 'enum', options: ['本色阳极氧化', '黑色阳极氧化', '喷砂硬质氧化', '喷砂', '电泳', '化学镀镍', '钝化/本色'] },
      { key: 'tolerance_mm', label: '关键加工公差', type: 'number_si', unit: 'mm', units: ['mm'] },
      { key: 'length_mm', label: '外形主尺寸', type: 'number_si', unit: 'mm', units: ['mm'] },
    ],
  },
  {
    code: 'molded_plastic',
    name: '注塑/密封件',
    group: 'mechanical',
    params: [
      { key: 'material', label: '塑胶/弹性体材料', type: 'enum', options: ['PC+ABS', 'PA66+GF30', 'POM 赛钢', '硅胶/LSR', 'TPU 护套', '氟橡胶 FKM', '泡棉'], required: true },
      { key: 'flame_rating', label: '阻燃等级', type: 'enum', options: ['UL94 V-0', 'UL94 V-2', 'UL94 HB'] },
      { key: 'shore_hardness', label: '邵氏硬度', type: 'text' },
      { key: 'color', label: '外观色号', type: 'text' },
    ],
  },
  {
    code: 'fastener_mech',
    name: '紧固件/螺钉',
    group: 'mechanical',
    params: [
      { key: 'thread_spec', label: '螺纹规格', type: 'enum', options: ['M1.4', 'M1.6', 'M2', 'M2.5', 'M3', 'M4', 'M5', 'M6', 'M8', 'M10', 'M12'], required: true },
      { key: 'length_mm', label: '公称长度', type: 'number_si', unit: 'mm', units: ['mm'], required: true },
      { key: 'material', label: '材质/表面', type: 'enum', options: fastenerMaterials },
      { key: 'head_type', label: '头型/形式', type: 'enum', options: [...fastenerHeads, ...torxHeads] },
    ],
  },
  {
    code: 'pcb_board',
    name: 'PCBA/裸板',
    group: 'mechanical',
    params: [
      { key: 'layer_count', label: '板层数', type: 'number_si', unit: '层', units: ['层'], required: true },
      { key: 'board_thickness_mm', label: '板厚', type: 'number_si', unit: 'mm', units: ['mm'] },
      { key: 'surface_finish', label: '焊盘工艺', type: 'enum', options: ['沉金 ENIG', '喷锡 HASL', 'OSP 防氧化', '沉银'] },
      { key: 'base_material', label: '板材型号', type: 'enum', options: ['FR-4 TG150', 'FR-4 TG170', '高频 Rogers', '铝基板', '软硬结合板'] },
    ],
  },
  {
    code: 'packaging_aux',
    name: '包装/辅材',
    group: 'mechanical',
    params: [
      { key: 'aux_type', label: '辅材类型', type: 'enum', options: packagingTypes, required: true },
      { key: 'length_mm', label: '主尺寸', type: 'number_si', unit: 'mm', units: ['mm'] },
      { key: 'is_esd_safe', label: '防静电 ESD 合规', type: 'boolean' },
    ],
  },
  {
    code: 'through_hole_passive', name: '直插阻容/薄膜电容', group: 'passive',
    params: [
      { key: 'resistance_ohm', label: '标称阻值', type: 'number_si', unit: 'Ω', units: ['Ω', 'kΩ', 'MΩ'] },
      { key: 'capacitance_f', label: '标称容量', type: 'number_si', unit: 'F', units: ['pF', 'nF', 'μF'] },
      { key: 'voltage_v', label: '额定电压', type: 'number_si', unit: 'V', units: ['V'] },
      { key: 'tolerance_pct', label: '精度', type: 'number_si', unit: '%', units: ['%'] },
    ],
  },
];

export const PARAM_CATEGORY_CATALOG: readonly CategoryCatalogMeta[] = CATEGORY_SPECS.map((c) => ({
  category_code: c.code,
  category_name: c.name,
  parent_group: c.group,
}));

export const PARAM_CATEGORY_NAME_MAP: Readonly<Record<string, string>> = Object.fromEntries(
  PARAM_CATEGORY_CATALOG.map((c) => [c.category_code, c.category_name]),
);

export const PARAM_TEMPLATE_SEEDS: readonly ParamTemplateSeedItem[] = CATEGORY_SPECS.flatMap(
  (cat) =>
    cat.params.map((p, idx) => ({
      category_code: cat.code,
      category_name: cat.name,
      parent_group: cat.group,
      param_key: p.key,
      param_label: p.label,
      data_type: p.type,
      base_unit: p.unit ?? '',
      display_units_json: p.units ? [...p.units] : p.unit ? [p.unit] : [],
      enum_options_json: p.options ? effectiveEnumOptions(cat.code, p.key, [...p.options]) : [],
      is_required: Boolean(p.required),
      sort_order: (idx + 1) * 10,
    })),
);

export const CATEGORY_SEEDS = categoryDefaults(PARAM_CATEGORY_CATALOG);

/**
 * Idempotently initializes all industrial categories and their parameter templates
 * into `rd_plm_param_templates` without overwriting customized templates.
 */
export async function seedParametricTemplates(
  db: Database,
): Promise<{ total: number; created: number; skipped: number }> {
  const col = db.getCollection('rd_plm_param_templates');
  if (!col?.model) {
    return { total: PARAM_TEMPLATE_SEEDS.length, created: 0, skipped: PARAM_TEMPLATE_SEEDS.length };
  }

  const categories = db.getCollection('rd_plm_categories')?.model;
  const now = new Date();
  if (categories) {
    const codes = new Set((await categories.findAll({})).map((row: unknown) => toPlain(row).code));
    for (const seed of CATEGORY_SEEDS) {
      if (codes.has(seed.code)) continue;
      try {
        await categories.create({ ...seed, updated_by_name: '', created_at: now, updated_at: now });
      } catch (error) {
        if (!isUniqueConstraintError(error)) throw error;
      }
    }
  }
  const existingRows = await col.model.findAll({});
  const existingKeys = new Set<string>();
  for (const row of existingRows) {
    const p = toPlain(row);
    if (p.lock_version === 1 && p.is_enabled !== false && Array.isArray(p.enum_options_json)) {
      const options = effectiveEnumOptions(p.category_code, p.param_key, p.enum_options_json);
      if (options !== p.enum_options_json) {
        await col.model.update({ enum_options_json: options, updated_at: now, lock_version: 2 },
          { where: { id: p.id, lock_version: 1, enum_options_json: { [Symbol.for('eq')]: p.enum_options_json } } });
      }
    }
    const cat = String(p.category_code ?? '').trim();
    const key = String(p.param_key ?? '').trim();
    if (cat && key) existingKeys.add(`${cat}::${key}`);
  }

  let created = 0;
  let skipped = 0;

  for (const seed of PARAM_TEMPLATE_SEEDS) {
    const composite = `${seed.category_code}::${seed.param_key}`;
    if (existingKeys.has(composite)) {
      skipped += 1;
      continue;
    }
    try {
      await col.model.create({
        ...seed, is_enabled: true, external_aliases_json: [],
        lock_version: 1, created_at: now, updated_at: now,
      });
    } catch (error) {
      if (!isUniqueConstraintError(error)) throw error;
      skipped += 1;
      continue;
    }
    existingKeys.add(composite);
    created += 1;
  }

  return { total: PARAM_TEMPLATE_SEEDS.length, created, skipped };
}
