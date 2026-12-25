export type QuotesTab = 'quotes' | 'channel';

export type QuoteStatus = 'draft' | 'pending' | 'approved' | 'expired' | 'void';

export type ChannelStatus = 'pending' | 'approved' | 'rejected' | 'expired';

export type ConflictLevel = 'none' | 'soft' | 'hard';

export interface QuoteProduct {
  productCode: string;
  name: string;
  line: string;
  category: string;
  model: string | null;
}

export interface QuoteLineInput {
  productCode?: string | null;
  spec?: string | null;
  qty: string;
  unitPrice: string;
  discount: string;
  taxRate: string;
}

export interface QuoteLineCalculated extends QuoteLineInput {
  product?: QuoteProduct | null;
  subtotal: string;
  net: string;
  gross: string;
}

export interface QuotePreviewResponse {
  currency: string;
  taxIncluded: boolean;
  items: QuoteLineCalculated[];
  netTotal: string;
  grossTotal: string;
  requiresApproval: boolean;
  approvalLevel: number;
}

export interface QuoteRecord {
  id: string;
  quoteNo: string;
  versionNo: number;
  status: QuoteStatus;
  currency: string;
  netTotal: string;
  grossTotal: string;
  expiresAt: string;
  lockVersion?: number;
  dealId?: string;
  dealName?: string;
  customerName?: string;
  taxIncluded?: boolean;
  requiresApproval?: boolean;
  approvalLevel?: number;
  reason?: string | null;
  allowedActions: string[];
  items?: QuoteLineCalculated[];
}

export interface QuoteListResponse {
  rows: QuoteRecord[];
  total: number;
  allowedActions: string[];
}

export interface QuoteProductListResponse {
  rows: QuoteProduct[];
  total: number;
}

export interface QuoteDraftPayload {
  id?: string;
  lockVersion?: number;
  dealId: string;
  currency: string;
  taxIncluded: boolean;
  expiresAt: string;
  items: QuoteLineInput[];
}

export interface QuoteExportDocument {
  id: string;
  quoteNo: string;
  versionNo: number;
  lockVersion: number;
  status: QuoteStatus;
  expiresAt: string;
  currency: string;
  taxIncluded: boolean;
  netTotal: string;
  grossTotal: string;
  items: QuoteLineCalculated[];
}

export interface QuoteSendResponse {
  id: string;
  status: QuoteStatus;
  sent: boolean;
}

export interface ChannelRegistrationInput {
  customerName: string;
  countryCode: string;
  province: string;
  city: string;
  productCode: string;
  amount: string;
  expiresAt: string;
}

export interface ChannelRegistrationRecord {
  id: string;
  status: ChannelStatus;
  customerName?: string;
  countryCode?: string;
  province?: string;
  city?: string;
  productCode?: string;
  amount?: string;
  ownerId?: string;
  reason?: string | null;
  startsAt?: string | null;
  expiresAt?: string;
  conflict?: ConflictLevel;
  allowedActions: string[];
}

export interface ChannelListResponse {
  rows: ChannelRegistrationRecord[];
  total: number;
  allowedActions: string[];
}

export interface ChannelCheckResponse {
  conflict: ConflictLevel;
}

export interface AuthorizedDealOption {
  id: string;
  name: string;
  accountId: string;
  accountName: string;
  productLine: string;
  stage: string;
  amount: number;
}
