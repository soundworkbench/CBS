import { registerTransport } from '../api/injectAllApiClients';
import { createWorkbenchActionRequester } from '../part-selector/partSelectorApi';
import { useEffect, useMemo } from 'react';
import type { APIClientLike } from '@nocobase/client';
import type {
  BusinessCaseCreateInput,
  BusinessCaseFreezeInput,
  BusinessCaseListFilter,
  BusinessCaseListResponse,
  BusinessCaseRecord,
  BusinessCaseUpdateInput,
  PostLaunchReviewCreateInput,
  PostLaunchReviewListFilter,
  PostLaunchReviewListResponse,
  PostLaunchReviewRecord,
  PostLaunchReviewUpdateInput,
  RoadmapDependencyCreateInput,
  RoadmapDependencyRecord,
  RoadmapDependencyUpdateInput,
  RoadmapDepsListFilter,
  RoadmapDepsListResponse,
  ScenarioComparisonResult,
} from '../../shared/commercial-loop/index';

export class CommercialLoopApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'CommercialLoopApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface CommercialLoopApiClient {
  listBusinessCases(filter?: BusinessCaseListFilter): Promise<BusinessCaseListResponse>;
  getBusinessCase(id: number): Promise<BusinessCaseRecord>;
  createBusinessCase(input: BusinessCaseCreateInput): Promise<BusinessCaseRecord>;
  updateBusinessCase(id: number, patch: BusinessCaseUpdateInput): Promise<BusinessCaseRecord>;
  freezeBusinessCase(id: number, input: BusinessCaseFreezeInput): Promise<BusinessCaseRecord>;
  compareBusinessCases(projectCode: string): Promise<ScenarioComparisonResult>;
  listRoadmapDeps(filter?: RoadmapDepsListFilter): Promise<RoadmapDepsListResponse>;
  createRoadmapDep(input: RoadmapDependencyCreateInput): Promise<RoadmapDependencyRecord>;
  updateRoadmapDep(id: number, patch: RoadmapDependencyUpdateInput): Promise<RoadmapDependencyRecord>;
  deleteRoadmapDep(id: number): Promise<{ deleted: boolean; id: number }>;
  listPostLaunchReviews(filter?: PostLaunchReviewListFilter): Promise<PostLaunchReviewListResponse>;
  createPostLaunchReview(input: PostLaunchReviewCreateInput): Promise<PostLaunchReviewRecord>;
  updatePostLaunchReview(
    id: number,
    patch: PostLaunchReviewUpdateInput,
  ): Promise<PostLaunchReviewRecord>;
}

let activeHostClient: APIClientLike | null = null;

export function setCommercialLoopApiClient(client: APIClientLike | null): void {
  activeHostClient = client;
}

type UseApiClientHook = () => APIClientLike | null;

function resolveHostUseApiClient(): UseApiClientHook | null {
  try {
    if (typeof require === 'function') {
      const mod = require('@nocobase/client') as { useAPIClient?: UseApiClientHook };
      if (typeof mod?.useAPIClient === 'function') {
        return mod.useAPIClient;
      }
    }
  } catch {
    // Peer dependency absent in standalone / Vitest JSDOM environment
  }
  const nbGlobal = (
    globalThis as unknown as { NocoBaseClient?: { useAPIClient?: UseApiClientHook } }
  ).NocoBaseClient;
  if (typeof nbGlobal?.useAPIClient === 'function') {
    return nbGlobal.useAPIClient;
  }
  return null;
}

export function createCommercialLoopApi(
  hostClient: APIClientLike | null = activeHostClient,
): CommercialLoopApiClient {
  const request = createWorkbenchActionRequester({
    getClient: () => hostClient ?? activeHostClient,
    codePrefix: 'COMMERCIAL_LOOP_HTTP',
    createError: (status, code, message, details) =>
      new CommercialLoopApiError(status, code, message, details),
    extractExtraDetails: true,
  });

  return {
    listBusinessCases: (filter = {}) =>
      request<BusinessCaseListResponse>({
        action: 'businessCasesList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),
    getBusinessCase: (id) =>
      request<BusinessCaseRecord>({
        action: 'businessCaseGet',
        method: 'GET',
        params: { id },
      }),
    createBusinessCase: (input) =>
      request<BusinessCaseRecord>({
        action: 'businessCaseCreate',
        method: 'POST',
        data: input,
      }),
    updateBusinessCase: (id, patch) =>
      request<BusinessCaseRecord>({
        action: 'businessCaseUpdate',
        method: 'POST',
        data: { id, ...patch },
      }),
    freezeBusinessCase: (id, input) =>
      request<BusinessCaseRecord>({
        action: 'businessCaseFreeze',
        method: 'POST',
        data: { id, ...input },
      }),
    compareBusinessCases: (projectCode) =>
      request<ScenarioComparisonResult>({
        action: 'businessCaseCompare',
        method: 'GET',
        params: { project_code: projectCode },
      }),
    listRoadmapDeps: (filter = {}) =>
      request<RoadmapDepsListResponse>({
        action: 'roadmapDepsList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),
    createRoadmapDep: (input) =>
      request<RoadmapDependencyRecord>({
        action: 'roadmapDepCreate',
        method: 'POST',
        data: input,
      }),
    updateRoadmapDep: (id, patch) =>
      request<RoadmapDependencyRecord>({
        action: 'roadmapDepUpdate',
        method: 'POST',
        data: { id, ...patch },
      }),
    deleteRoadmapDep: (id) =>
      request<{ deleted: boolean; id: number }>({
        action: 'roadmapDepDelete',
        method: 'POST',
        data: { id },
      }),
    listPostLaunchReviews: (filter = {}) =>
      request<PostLaunchReviewListResponse>({
        action: 'plrList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),
    createPostLaunchReview: (input) =>
      request<PostLaunchReviewRecord>({
        action: 'plrCreate',
        method: 'POST',
        data: input,
      }),
    updatePostLaunchReview: (id, patch) =>
      request<PostLaunchReviewRecord>({
        action: 'plrUpdate',
        method: 'POST',
        data: { id, ...patch },
      }),
  };
}

export function useCommercialLoopApi(
  explicitClient?: APIClientLike | null,
): CommercialLoopApiClient {
  let contextClient: APIClientLike | null = null;
  const hostHook = resolveHostUseApiClient();
  if (hostHook) {
    try {
      contextClient = hostHook();
    } catch {
      contextClient = null;
    }
  }
  const resolved = explicitClient ?? contextClient;

  useEffect(() => {
    if (resolved) setCommercialLoopApiClient(resolved);
  }, [resolved]);

  return useMemo(() => createCommercialLoopApi(resolved), [resolved]);
}

registerTransport(setCommercialLoopApiClient);
