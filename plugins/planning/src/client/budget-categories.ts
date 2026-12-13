export type Category = 'all' | 'budget' | 'resources' | 'staff' | 'confirmation';
export const categories = [
  { id: 'all', label: '费用与编制', matches: /费用包|年度预算|预算编制|721|资源配置|人力|人员|编制口径/ },
  { id: 'budget', label: '费用包', matches: /费用包|年度预算|预算编制/ },
  { id: 'resources', label: '资源 721', matches: /721|资源配置/ },
  { id: 'staff', label: '人力编制', matches: /人力|人员|编制口径/ },
  { id: 'confirmation', label: '待确认', matches: /待确认|待审|已有数据|已预填/ },
] as const;
