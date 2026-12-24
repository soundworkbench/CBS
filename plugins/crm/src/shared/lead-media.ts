export const mediaTypes = {
  image: ['image/png', 'image/jpeg', 'image/webp'],
  audio: ['audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/wav', 'audio/webm', 'audio/ogg'],
};
export type MediaKind = keyof typeof mediaTypes;
// Base64 adds a third, so 6 MiB of media stay below the 10 MB request body limit of the host.
export const mediaLimits = { image: 6 * 1024 ** 2, audio: 6 * 1024 ** 2 };

export interface MediaInput {
  mediaKind: MediaKind;
  mimeType: string;
  dataBase64: string;
  fileName?: string;
  hintText?: string;
}

export interface MediaFields {
  companyName: string;
  contactName: string;
  phone: string;
  requirementText: string;
  channelCode: string;
  productLine: string;
  suggestedPlan: string;
  confidence: number;
  warnings: string[];
  transcript?: string;
}

export type MediaResult = ({ ok: true } & MediaFields) | {
  ok: false;
  degraded: true;
  code: 'AI_GATEWAY_NOT_CONFIGURED' | 'AI_TIMEOUT' | 'AI_PARSE_FAILED';
  message: string;
  warnings: string[];
};
