import { z } from 'zod';
import { QMS_SUPPLIER_RISKS, type QmsSupplierFreeze } from '../../shared/supplierQuality';
import { code, parse, positiveId, text, type Params } from '../services/inspectionDb';
import type { PlmBridge } from './index';

const riskQuery = z.object({
  supplierCode: code(80).optional(), partSapCode: code(80).optional(),
  riskLevel: z.enum(QMS_SUPPLIER_RISKS).optional(),
  activeOnly: z.union([z.boolean(), z.enum(['true', 'false', '1', '0'])]).transform(String).optional(),
});
const risk = z.object({
  id: positiveId, supplierCode: code(80), supplierName: text(200).optional(), partSapCode: code(80).nullish(),
  riskLevel: z.enum(QMS_SUPPLIER_RISKS), freezePreferred: z.boolean().optional(), active: z.boolean().optional(),
  reason: text(2000).optional(), scarNo: code(80).nullish(), expiresAt: z.string().nullish(),
  createdAt: z.string().optional(), updatedAt: z.string().optional(),
});

export async function listPlmSupplierRisks(query: Params, bridge?: PlmBridge) {
  const args = parse(riskQuery, query);
  const degraded = { items: [], degraded: true };
  if (!bridge) return degraded;
  try {
    const result = await bridge('qmsSupplierRisks', args);
    const { items } = z.object({ ok: z.literal(true).optional(), items: z.array(risk) }).parse(result);
    return { items, count: items.length, degraded: false };
  } catch {
    return degraded;
  }
}

export async function syncSupplierRisk(item: QmsSupplierFreeze, bridge?: PlmBridge) {
  if (!bridge) return null;
  const { freezeCode, supplierCode, supplierName, partSapCode, targetRiskLevel, freezePreferred, reason } = item;
  try {
    const result = await bridge('qmsUpsertSupplierRisk', {
      idempotencyKey: freezeCode, supplierCode, supplierName, ...(partSapCode && { partSapCode }),
      riskLevel: targetRiskLevel, freezePreferred, reason,
    });
    const response = z.object({
      ok: z.literal(true),
      risk: z.object({
        id: positiveId, supplierCode: z.literal(supplierCode).optional(), partSapCode: z.literal(partSapCode).optional(),
        riskLevel: z.literal(targetRiskLevel).optional(), freezePreferred: z.literal(freezePreferred).optional(),
      }),
    }).parse(result);
    return response.risk.id;
  } catch {
    return null;
  }
}
