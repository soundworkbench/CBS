import type { ActionContext, ServerApplication } from '@nocobase/server';
import { z } from 'zod';
import type { QmsCapaRecord, QmsPartPlmContext } from '../../shared/types';
import { QmsAccessError, redactPiiText } from '../access-control';

type PlmAction = 'qmsPartSafetyProfile' | 'plmWhereUsed' | 'qmsCapaCreateEcr' | 'plmEcns' | 'plmDocReleasesSince'
  | 'qmsSupplierRisks' | 'qmsUpsertSupplierRisk' | 'qmsEscalatedIssuesSince' | 'qmsCapaBackfillIssue';
export type PlmBridge = (name: PlmAction, params: Record<string, unknown>) => Promise<unknown>;

export function requireBridge(bridge?: PlmBridge): PlmBridge {
  if (!bridge) throw new QmsAccessError('PLM_UNAVAILABLE', 503, 'PLM 服务暂不可用');
  return bridge;
}

export function hostPlmBridge(app: ServerApplication, ctx: ActionContext): PlmBridge | undefined {
  const manager = app.resourceManager?.getAction ? app.resourceManager : app.resourcer;
  if (!manager?.getAction) return undefined;
  // The previous resource name stays available while PLM and QMS archives roll out separately.
  const resource = ['plmWorkbench', 'rdWorkbench'].find(name => manager.isDefined?.(name) !== false);
  if (!resource) return undefined;
  return async (name, params) => {
    if (!manager?.getAction) {
      throw new QmsAccessError('PLM_BRIDGE_UNAVAILABLE', 503, 'PLM 跨台服务暂不可用');
    }
    const baseAction = manager.getAction(resource, name);
    if (!baseAction || typeof baseAction.clone !== 'function') {
      throw new QmsAccessError('PLM_BRIDGE_UNAVAILABLE', 503, `PLM 跨台接口 ${name} 暂不可用`);
    }
    const action = baseAction.clone();
    const write = name === 'qmsUpsertSupplierRisk' || name === 'qmsCapaCreateEcr' || name === 'qmsCapaBackfillIssue';
    const method = write ? 'POST' : 'GET';
    action.resourceName = resource;
    action.actionName = name;
    action.mergeParams(write ? { values: params } : params);
    if (!action.params || typeof action.params !== 'object') {
      action.params = write ? { values: params, filter: {} } : { ...params, filter: {} };
    } else {
      if (write && action.params.values === undefined) {
        action.params.values = params;
      }
      if (action.params.filter === undefined) {
        action.params.filter = {};
      }
    }

    // Preserve Koa Request prototype (get, header, headers, path, url, ip, ...)
    // so Koa delegates like ctx.get('authorization') never lose this.request.get.
    const innerRequest = ctx.request && typeof ctx.request === 'object'
      ? Object.create(
          ctx.request,
          Object.getOwnPropertyDescriptors({
            method,
            query: write ? {} : params,
            body: write ? params : {},
          }),
        )
      : {
          method,
          headers: ctx.headers ?? {},
          query: write ? {} : params,
          body: write ? params : {},
        };

    // Isolate response status, body, headers and flags so nested actions never
    // pollute the outer QMS HTTP response.
    let innerStatus = 200;
    let innerBody: unknown = undefined;
    const innerResponseHeaders: Record<string, string | string[]> = {};
    const setInnerHeader = (
      field: string | Record<string, string | string[]>,
      val?: string | string[],
    ) => {
      if (typeof field === 'string') {
        if (val !== undefined) innerResponseHeaders[field.toLowerCase()] = val;
      } else if (field && typeof field === 'object') {
        for (const [key, value] of Object.entries(field)) {
          innerResponseHeaders[key.toLowerCase()] = value;
        }
      }
    };
    const getInnerHeader = (field: string): string => {
      const value = innerResponseHeaders[field.toLowerCase()];
      return Array.isArray(value) ? value.join(', ') : (value ?? '');
    };
    const appendInnerHeader = (field: string, val: string | string[]) => {
      const key = field.toLowerCase();
      const prev = innerResponseHeaders[key];
      if (prev === undefined) {
        innerResponseHeaders[key] = val;
      } else {
        const prevList = Array.isArray(prev) ? prev : [prev];
        const nextList = Array.isArray(val) ? val : [val];
        innerResponseHeaders[key] = [...prevList, ...nextList];
      }
    };
    const removeInnerHeader = (field: string) => {
      delete innerResponseHeaders[field.toLowerCase()];
    };

    const statusBodyDescriptors: PropertyDescriptorMap = {
      status: {
        enumerable: true,
        configurable: true,
        get: () => innerStatus,
        set: (value: number) => {
          innerStatus = value;
        },
      },
      body: {
        enumerable: true,
        configurable: true,
        get: () => innerBody,
        set: (value: unknown) => {
          innerBody = value;
        },
      },
    };

    const innerResponse = ctx.response && typeof ctx.response === 'object'
      ? Object.create(ctx.response, {
          ...Object.getOwnPropertyDescriptors({
            header: innerResponseHeaders,
            headers: innerResponseHeaders,
            set: setInnerHeader,
            get: getInnerHeader,
            append: appendInnerHeader,
            remove: removeInnerHeader,
          }),
          ...statusBodyDescriptors,
        })
      : undefined;

    const inner: ActionContext = Object.create(ctx, {
      ...Object.getOwnPropertyDescriptors({
        action,
        method,
        state: { ...ctx.state },
        withoutDataWrapping: false,
        request: innerRequest,
        ...(innerResponse ? { response: innerResponse } : {}),
        set: setInnerHeader,
      }),
      ...statusBodyDescriptors,
    });

    action.setContext(inner);
    await action.execute(inner, async () => {});
    if (inner.status === 401 || inner.status === 403) {
      throw new QmsAccessError('PLM_FORBIDDEN', inner.status, '当前账号没有相应的 PLM 权限');
    }
    if (inner.status < 200 || inner.status >= 300) {
      throw new QmsAccessError('PLM_ACTION_FAILED', inner.status, 'PLM 操作失败，请核实物料及变更信息');
    }
    // RD's sendJson explicitly wraps even internal action results.
    return inner.body && typeof inner.body === 'object' && 'data' in inner.body
      ? (inner.body as { data: unknown }).data : inner.body;
  };
}

const profileSchema = z.object({
  isExProof: z.boolean().optional(),
  exProof: z.boolean().optional(),
  signals: z.array(z.string()).default([]),
  reason: z.string().nullish(),
  certNo: z.string().nullish(),
  exAncestors: z.array(z.string()).default([]),
}).refine(
  (value) => typeof value.isExProof === 'boolean' || typeof value.exProof === 'boolean',
  { message: 'Missing isExProof/exProof flag in PLM safety profile' },
);
const bomSchema = z.object({
  usedInProducts: z.array(z.string()).default([]),
  topLevelProducts: z.array(z.object({ material: z.string(), name: z.string() })).default([]),
});

async function whereUsed(bridge: PlmBridge, sap: string) {
  return bomSchema.parse(await bridge('plmWhereUsed', { sap, refresh: 'true' }));
}

export async function lookupPartPlmContext(bridge: PlmBridge, partCode: string): Promise<QmsPartPlmContext> {
  const profile = profileSchema.parse(await bridge('qmsPartSafetyProfile', { sapCode: partCode }));
  // BOM has a separate RD permission. Its failure must never erase a safety hit.
  const bom = await whereUsed(bridge, partCode).catch(() => null);
  const evidence = [profile.reason, profile.certNo, ...profile.signals, ...profile.exAncestors]
    .filter((s): s is string => Boolean(s)).map(redactPiiText);
  return {
    exProof: Boolean(profile.isExProof ?? profile.exProof), evidence: [...new Set(evidence)],
    affectedProducts: bom?.usedInProducts.map(redactPiiText) ?? [],
    ...(!bom && { bomUnavailable: true }),
  };
}

export async function createPlmEcr(bridge: PlmBridge, capa: QmsCapaRecord) {
  const part = capa.partCode.trim();
  if (!part || part.length > 80) {
    throw new QmsAccessError('INVALID_PART', 400, '请先填写不超过 80 个字符的目标料号');
  }
  const bom = await whereUsed(bridge, part).catch(err => {
    // RD allows QMS to submit an ECR independently of BOM read access.
    if (err instanceof QmsAccessError && err.status === 403) return { topLevelProducts: [], usedInProducts: [] };
    throw err;
  });
  const products = bom.topLevelProducts.map(product => product.material);
  const targetMaterials = [...new Set([part, ...products])];
  if (targetMaterials.length > 50) {
    throw new QmsAccessError('TOO_MANY_MATERIALS', 400, '受影响料号超过 PLM 单次申请上限 50 项');
  }
  const response = await bridge('qmsCapaCreateEcr', {
    capaCode: capa.capaCode, idempotencyKey: capa.capaCode, sourceNcrCode: capa.sourceNcrCode,
    title: capa.title, partSapCode: part, targetMaterials,
    rootCause: [capa.occurrenceCause, capa.escapeCause].filter(Boolean).join(' / ').slice(0, 1000),
    capaAction: capa.permanentActions.slice(0, 1000),
    evalNote: bom.usedInProducts.map(redactPiiText).join('、').slice(0, 1000),
  });
  return z.object({
    ok: z.literal(true), capaCode: z.literal(capa.capaCode), idempotencyKey: z.literal(capa.capaCode),
    ecr: z.object({ ecrNo: z.string().trim().min(1).max(100), status: z.string().min(1) }),
  }).parse(response).ecr;
}

export async function requireEffectiveEcn(bridge: PlmBridge, code: string) {
  const response = await bridge('plmEcns', { q: code, refresh: 'true' });
  const { items } = z.object({ items: z.array(z.object({ id: z.string(), status: z.string() })) }).parse(response);
  const ecn = items.find(item => item.id === code);
  if (ecn?.status !== '已生效') {
    throw new QmsAccessError('ECN_NOT_RELEASED', 409, `PLM 工程变更 ${code} 未生效（${ecn?.status ?? '未找到'}），禁止 CAPA 结案`);
  }
}
