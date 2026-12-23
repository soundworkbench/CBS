export const sunsetLabels = {
  allLogin: '全员登录放通',
  liveCards: '飞书真实审批卡片与 @人通知',
  nativeOnly: '新项目强制原生',
  legacySync: '存量只读同步',
} as const;

export type SunsetKey = keyof typeof sunsetLabels;
export interface SunsetChange {
  key: SunsetKey;
  enabled: boolean;
  reason: string;
  version: number;
}
export interface SunsetState {
  flags: Record<SunsetKey, boolean>;
  version: number;
  audit: Array<SunsetChange & { before: boolean; operator: string; time: string }>;
}
