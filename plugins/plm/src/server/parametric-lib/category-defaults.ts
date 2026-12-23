export const nodeKinds = ['sap_group', 'subgroup', 'leaf_category', 'fallback_unclassified'] as const;
export interface ParseRule { pattern: string; priority?: number }
export interface Category {
  code: string;
  name: string;
  parent_code: string | null;
  node_kind: typeof nodeKinds[number];
  sap_product_types_json: string[];
  parse_rules_json: (ParseRule | string)[];
  is_mechanical: boolean;
  is_enabled: boolean;
  sort_order: number;
  lock_version: number;
}

const rules: Record<string, ParseRule[]> = {
  packaging_aux: [
    { priority: 10, pattern: '标签|铭牌|衬垫|包装盒|纸箱|内衬|泡沫|\\bEPE\\b|防震箱' },
    { priority: 230, pattern: '包装|安全箱|仪器箱|\\bEVA\\b|彩盒|防静电袋|贴纸|条码|标贴|导热垫|泡棉|珍珠棉' },
  ],
  pcb_board: [
    { priority: 20, pattern: '^pcb-|[\\s/]pcb-|转接板|按键板|功能板|印制板|电路板|裸板|pcba' },
    { priority: 220, pattern: 'pcb' },
  ],
  analog_ic: [
    { priority: 30, pattern: '有源滤波器|滤波器?芯片|filters ?- ?active|integrated circuits \\(ics\\) / interface|\\(ics\\) / linear|\\(ics\\) / audio' },
    { priority: 200, pattern: '\\bLP5907|运放|放大器|adc|dac|ldo|dc-?dc|基准源|电源ic|稳压芯片' },
  ],
  mems_mic: [{ priority: 40, pattern: '硅麦|拾音器|microphone|\\bmic\\b' }],
  acoustic_transducer: [{ priority: 50, pattern: '换能器|超声探头|超声波传感器|压电陶瓷|transducer' }],
  capacitor_elec: [{ priority: 55, pattern: '电解电容|铝电解|固态电容|钽电容|超级电容' }],
  through_hole_passive: [{ priority: 58, pattern: '直插[阻容]|插件[阻容]|直插电[阻容]|插件电[阻容]|轴向电阻|色环电阻|绕线电阻|薄膜电容|安规电容|涤纶电容|独石电容|\\bCBB' }],
  resistor_smd: [{ priority: 60, pattern: '电阻|resistor' }],
  capacitor_mlcc: [{ priority: 80, pattern: 'mlcc|电容|capacitor' }],
  inductor: [{ priority: 90, pattern: '磁珠|电感|inductor|ferrite|\\d[unm]h\\b|\\dr@100mhz' }],
  crystal_osc: [{ priority: 100, pattern: '晶振|晶体振荡器|tcxo|vcxo|oscillator|crystal' }],
  fastener_mech: [{ priority: 110, pattern: '螺钉|螺丝|螺母|螺柱|铜柱|垫片|垫圈|平垫|弹垫|螺栓|紧固件|fastener' }],
  connector: [{ priority: 120, pattern: '连接器|排针|排母|接插件|线束|插头|插座|接头|座子|type-?c|fpc|ffc|rj45|connector|\\d ?[*×x] ?\\d{1,3}p\\b' }],
  battery_pack: [{ priority: 130, pattern: '电池|锂电|电芯|18650|21700|battery' }],
  power_module: [{ priority: 140, pattern: '电源模块|适配器|开关电源|ac-?dc|dc-?dc模块' }],
  display_input: [{ priority: 150, pattern: '显示屏|lcd|oled|触摸屏|按键|编码器|led指示灯' }],
  sensor_module: [{ priority: 160, pattern: '传感器|温湿度|气压|热成像|气体检测|imu|加速度计|sensor' }],
  mcu_soc: [{ priority: 190, pattern: 'mcu|microcontrollers?\\b|微控制器|单片机|dsp|fpga|zynq|stm32|cortex-?m|soc' }],
  diode_mos: [{ priority: 210, pattern: '二极管|三极管|mos管|nmos|pmos|tvs|esd|肖特基|稳压管' }],
  molded_plastic: [{ priority: 240, pattern: '注塑|塑胶|硅胶|密封圈|o型圈|护套|pc\\+abs|tpu|pom' }],
  enclosure_machined: [{ priority: 250, pattern: '机加|cnc|铝合金|外壳|腔体|支架|6061|7075|不锈钢|钣金|压铸|法兰|黄铜|阳极氧化|喷砂|电泳' }],
};

export function categoryDefaults(leaves: readonly { category_code: string; category_name: string; parent_group: string }[]) {
  const rows: Category[] = [];
  function add(code: string, name: string, node_kind: Category['node_kind'], parent_code: string | null, types: string[] = []) {
    rows.push({
      code, name, node_kind, parent_code, sap_product_types_json: types, parse_rules_json: rules[code] ?? [],
      is_mechanical: parent_code === 'mechanical' && code !== 'pcb_board',
      is_enabled: true, lock_version: 1, sort_order: (rows.length + 1) * 10,
    });
  }
  add('electronics', '电子元器件', 'sap_group', null, ['9005']);
  add('mechanical', '五金结构与机械', 'sap_group', null, ['9007','9009','9010']);
  add('packaging', '标签包材与辅料', 'sap_group', null, ['9008']);
  add('in_house', '自产整机与半成品', 'sap_group', null, ['9001','9003','9004','FERT']);
  add('custom', '定制成品与测试设备', 'sap_group', null, ['9006']);
  add('services', '软件服务与其他', 'sap_group', null, ['9002','9011','9012','SERV']);
  add('other', '其他待归类', 'sap_group', null);
  add('electronics_passive', '被动元件', 'subgroup', 'electronics');
  add('electronics_semiconductor', '半导体与集成电路', 'subgroup', 'electronics');
  add('electronics_measurement_sensor', '声学与测量传感', 'subgroup', 'electronics');
  add('electronics_interconnect_power', '连接与电源/显示', 'subgroup', 'electronics');
  for (const leaf of leaves) {
    add(leaf.category_code, leaf.category_name, 'leaf_category',
      leaf.parent_group === 'mechanical' ? 'mechanical' : 'electronics_' + leaf.parent_group);
  }
  add('electronics_other', '待归类电子件', 'fallback_unclassified', 'electronics');
  add('mechanical_other', '待归类机械件', 'fallback_unclassified', 'mechanical');
  return rows;
}
