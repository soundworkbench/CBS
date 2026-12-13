import type { Database } from '@nocobase/database';
import {
  CAD_PILOT_TOOL_LABELS,
  CAD_PILOT_TOOL_MODES,
  CAD_PILOT_TOOLS,
  CadPilotHeartbeatSchema,
  CadPilotRegisterSchema,
  CadPilotVerifySchema,
  type CadPilotAgentRecord,
  type CadPilotDashboardResponse,
  type CadPilotHeartbeatInput,
  type CadPilotRegisterInput,
  type CadPilotStatus,
  type CadPilotTool,
  type CadPilotToolCoverageItem,
  type CadPilotVerifyInput,
} from '../../shared/wave4-readiness/index';
import {
  assertSapApproverAuthorized,
  assertWave4Authenticated,
  assertZeroPiiAndNoPrivatePath,
  buildTxOpts,
  getModelOrThrow,
  hasWave4PrivilegedRole,
  isUniqueConstraintError,
  runInTransaction,
  toIsoStringOrNull,
  toPlain,
  Wave4ReadinessError,
  type Wave4ReadinessActor,
} from './errors';

function isToolPilotVerified(
  cadTool: CadPilotTool,
  dbViewVerified: boolean,
  checkinSmokePassed: boolean,
): boolean {
  const mode = CAD_PILOT_TOOL_MODES[cadTool];
  return mode === 'ecad_sql_view' ? dbViewVerified : checkinSmokePassed;
}

function computeVerifiedStatus(params: {
  cadTool: CadPilotTool;
  dbViewVerified: boolean;
  checkinSmokePassed: boolean;
  hasHeartbeat: boolean;
  explicitStatus?: CadPilotStatus;
}): CadPilotStatus {
  if (params.explicitStatus === 'offline') return 'offline';
  if (isToolPilotVerified(params.cadTool, params.dbViewVerified, params.checkinSmokePassed)) {
    return 'pilot_verified';
  }
  if (params.explicitStatus && params.explicitStatus !== 'pilot_verified') {
    return params.explicitStatus;
  }
  return params.hasHeartbeat ? 'online' : 'registered';
}

function mapCadPilotAgent(row: unknown): CadPilotAgentRecord {
  const p = toPlain(row);
  return {
    id: Number(p.id),
    agent_code: String(p.agent_code ?? ''),
    cad_tool: String(p.cad_tool ?? 'solidworks') as CadPilotTool,
    workstation_alias: String(p.workstation_alias ?? ''),
    os_version: String(p.os_version ?? ''),
    cad_version: String(p.cad_version ?? ''),
    plugin_version: String(p.plugin_version ?? ''),
    db_view_verified: Boolean(p.db_view_verified),
    checkin_smoke_passed: Boolean(p.checkin_smoke_passed),
    reported_db_view_ok: Boolean(p.reported_db_view_ok),
    reported_checkin_smoke_ok: Boolean(p.reported_checkin_smoke_ok),
    registered_by_user_id:
      p.registered_by_user_id !== null && p.registered_by_user_id !== undefined
        ? Number(p.registered_by_user_id)
        : null,
    registered_by_name: String(p.registered_by_name ?? '研发工程师'),
    verified_by_user_id:
      p.verified_by_user_id !== null && p.verified_by_user_id !== undefined
        ? Number(p.verified_by_user_id)
        : null,
    verified_by_name: p.verified_by_name ? String(p.verified_by_name) : null,
    status: String(p.status ?? 'registered') as CadPilotStatus,
    last_heartbeat_at: toIsoStringOrNull(p.last_heartbeat_at),
    notes: String(p.notes ?? ''),
    lock_version: Number(p.lock_version ?? 1),
    created_at: toIsoStringOrNull(p.created_at ?? p.createdAt),
    updated_at: toIsoStringOrNull(p.updated_at ?? p.updatedAt),
  };
}

export interface CadPilotListFilter {
  cad_tool?: CadPilotTool | 'ALL';
  status?: CadPilotStatus | 'ALL';
  q?: string;
}

export async function getCadPilotDashboard(
  db: Database,
  filter: CadPilotListFilter = {},
  actor?: Wave4ReadinessActor,
): Promise<CadPilotDashboardResponse> {
  const model = getModelOrThrow(db, 'rd_cad_pilot_agents');
  const allRows: CadPilotAgentRecord[] = (await model.findAll({ order: [['id', 'DESC']] })).map(
    mapCadPilotAgent,
  );

  // Coverage counts ONLY authoritatively verified agents (verified_by_user_id present & status === pilot_verified)
  const toolCoverage: CadPilotToolCoverageItem[] = CAD_PILOT_TOOLS.map((tool) => {
    const toolRows = allRows.filter((r) => r.cad_tool === tool);
    const verifiedAgents = toolRows.filter(
      (r) =>
        r.status === 'pilot_verified' &&
        r.verified_by_user_id !== null &&
        isToolPilotVerified(tool, r.db_view_verified, r.checkin_smoke_passed),
    ).length;
    const onlineAgents = toolRows.filter(
      (r) => r.status === 'online' || r.status === 'pilot_verified',
    ).length;
    const offlineAgents = toolRows.filter((r) => r.status === 'offline').length;
    return {
      cad_tool: tool,
      label: CAD_PILOT_TOOL_LABELS[tool],
      integrationMode: CAD_PILOT_TOOL_MODES[tool],
      totalAgents: toolRows.length,
      onlineAgents,
      verifiedAgents,
      offlineAgents,
      covered: verifiedAgents > 0,
    };
  });

  const coveredToolsCount = toolCoverage.filter((item) => item.covered).length;
  const totalToolsCount = CAD_PILOT_TOOLS.length;
  const coverageRate = Math.round((coveredToolsCount / totalToolsCount) * 100);

  const q = (filter.q ?? '').trim().toLowerCase();
  const filtered = allRows.filter((row) => {
    if (filter.cad_tool && filter.cad_tool !== 'ALL' && row.cad_tool !== filter.cad_tool) return false;
    if (filter.status && filter.status !== 'ALL' && row.status !== filter.status) return false;
    if (q) {
      const hay = `${row.agent_code} ${row.workstation_alias} ${row.cad_tool} ${row.cad_version} ${row.os_version} ${row.notes}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return {
    rows: filtered,
    total: filtered.length,
    permissions: {
      canVerifyCadPilot: actor ? hasWave4PrivilegedRole(actor.roles) : false,
      currentUserId: actor?.numericUserId ?? 0,
    },
    toolCoverage,
    coveredToolsCount,
    totalToolsCount,
    coverageRate,
  };
}

export async function registerCadPilotAgent(
  db: Database,
  rawInput: CadPilotRegisterInput,
  actor: Wave4ReadinessActor,
): Promise<CadPilotAgentRecord> {
  assertWave4Authenticated(actor);
  const parsed = CadPilotRegisterSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new Wave4ReadinessError('INVALID_INPUT', 400, 'CAD 实机试点工位登记参数校验失败', {
      issues: parsed.error.issues,
    });
  }

  const data = parsed.data;
  assertZeroPiiAndNoPrivatePath(data.agent_code, '实机代理编码');
  assertZeroPiiAndNoPrivatePath(data.workstation_alias, '脱敏工位代号');
  assertZeroPiiAndNoPrivatePath(data.os_version, '操作系统版本');
  assertZeroPiiAndNoPrivatePath(data.cad_version, 'CAD 软件版本');
  assertZeroPiiAndNoPrivatePath(data.plugin_version, '插件版本');
  assertZeroPiiAndNoPrivatePath(data.notes, '备注');

  const model = getModelOrThrow(db, 'rd_cad_pilot_agents');
  const now = new Date();
  try {
    const created = await model.create({
      agent_code: data.agent_code,
      cad_tool: data.cad_tool,
      workstation_alias: data.workstation_alias,
      os_version: data.os_version,
      cad_version: data.cad_version,
      plugin_version: data.plugin_version,
      db_view_verified: false,
      checkin_smoke_passed: false,
      reported_db_view_ok: false,
      reported_checkin_smoke_ok: false,
      registered_by_user_id: actor.numericUserId,
      registered_by_name: actor.name,
      verified_by_user_id: null,
      verified_by_name: null,
      status: 'registered',
      last_heartbeat_at: null,
      notes: data.notes,
      lock_version: 1,
      created_at: now,
      updated_at: now,
    });
    return mapCadPilotAgent(created);
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw new Wave4ReadinessError(
        'DUPLICATE_AGENT_CODE',
        409,
        `实机代理编码 ${data.agent_code} 已存在，请使用心跳上报更新状态`,
      );
    }
    throw err;
  }
}

/**
 * Records a workstation heartbeat.
 * Security & Evidence Boundary (P1-4):
 * - Existing agent heartbeats MUST be sent by the bound `registered_by_user_id` or `rd_builder`/`admin`.
 * - Self-reported `db_view_verified` / `checkin_smoke_passed` from heartbeat are stored strictly
 *   in `reported_db_view_ok` / `reported_checkin_smoke_ok` and NEVER promote `pilot_verified`.
 */
export async function recordCadPilotHeartbeat(
  db: Database,
  rawInput: CadPilotHeartbeatInput,
  actor: Wave4ReadinessActor,
): Promise<CadPilotAgentRecord> {
  assertWave4Authenticated(actor);
  const parsed = CadPilotHeartbeatSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new Wave4ReadinessError('INVALID_INPUT', 400, 'CAD 实机心跳参数校验失败', {
      issues: parsed.error.issues,
    });
  }

  const data = parsed.data;
  assertZeroPiiAndNoPrivatePath(data.agent_code, '实机代理编码');
  if (data.workstation_alias) assertZeroPiiAndNoPrivatePath(data.workstation_alias, '脱敏工位代号');
  if (data.os_version) assertZeroPiiAndNoPrivatePath(data.os_version, '操作系统版本');
  if (data.cad_version) assertZeroPiiAndNoPrivatePath(data.cad_version, 'CAD 软件版本');
  if (data.plugin_version) assertZeroPiiAndNoPrivatePath(data.plugin_version, '插件版本');
  if (data.notes) assertZeroPiiAndNoPrivatePath(data.notes, '备注');

  const model = getModelOrThrow(db, 'rd_cad_pilot_agents');
  const now = new Date();

  return runInTransaction(db, async (tx) => {
    const existingRow = await model.findOne({
      where: { agent_code: data.agent_code },
      ...buildTxOpts(tx, true),
    });

    if (!existingRow) {
      if (!data.auto_register || !data.cad_tool || !data.workstation_alias) {
        throw new Wave4ReadinessError(
          'AGENT_NOT_REGISTERED',
          404,
          `未找到已登记实机代理 ${data.agent_code}，请先登记工位或显式传 auto_register=true、cad_tool 与脱敏 workstation_alias`,
        );
      }

      const created = await model.create(
        {
          agent_code: data.agent_code,
          cad_tool: data.cad_tool,
          workstation_alias: data.workstation_alias,
          os_version: data.os_version ?? '',
          cad_version: data.cad_version ?? '',
          plugin_version: data.plugin_version ?? '',
          db_view_verified: false,
          checkin_smoke_passed: false,
          reported_db_view_ok: Boolean(data.db_view_verified),
          reported_checkin_smoke_ok: Boolean(data.checkin_smoke_passed),
          registered_by_user_id: actor.numericUserId,
          registered_by_name: actor.name,
          verified_by_user_id: null,
          verified_by_name: null,
          status: 'online',
          last_heartbeat_at: now,
          notes: data.notes ?? '',
          lock_version: 1,
          created_at: now,
          updated_at: now,
        },
        buildTxOpts(tx, false),
      );
      return mapCadPilotAgent(created);
    }

    const existing = mapCadPilotAgent(existingRow);
    const isOwner =
      existing.registered_by_user_id !== null &&
      existing.registered_by_user_id === actor.numericUserId;
    if (!isOwner && !hasWave4PrivilegedRole(actor.roles)) {
      throw new Wave4ReadinessError(
        'AGENT_OWNER_MISMATCH',
        403,
        `工位 ${existing.agent_code} 已绑定其他登记主体，当前账号无权代报心跳（仅限原登记主体或 rd_builder / admin）`,
      );
    }

    const nextReportedDb =
      data.db_view_verified !== undefined ? data.db_view_verified : existing.reported_db_view_ok;
    const nextReportedSmoke =
      data.checkin_smoke_passed !== undefined
        ? data.checkin_smoke_passed
        : existing.reported_checkin_smoke_ok;
    const nextStatus: CadPilotStatus =
      existing.status === 'pilot_verified' && existing.verified_by_user_id !== null
        ? 'pilot_verified'
        : 'online';

    const [updatedCount] = await model.update(
      {
        os_version: data.os_version ?? existing.os_version,
        cad_version: data.cad_version ?? existing.cad_version,
        plugin_version: data.plugin_version ?? existing.plugin_version,
        reported_db_view_ok: nextReportedDb,
        reported_checkin_smoke_ok: nextReportedSmoke,
        status: nextStatus,
        last_heartbeat_at: now,
        notes: data.notes !== undefined ? data.notes : existing.notes,
        lock_version: existing.lock_version + 1,
        updated_at: now,
      },
      {
        where: { id: existing.id, lock_version: existing.lock_version },
        ...buildTxOpts(tx, false),
      },
    );
    if (!updatedCount) {
      throw new Wave4ReadinessError('LOCK_VERSION_CONFLICT', 409, '心跳上报并发冲突，请重试');
    }

    const refreshed = await model.findOne({
      where: { id: existing.id },
      ...buildTxOpts(tx, false),
    });
    return mapCadPilotAgent(refreshed);
  });
}

/**
 * Authoritative CAD/ECAD pilot verification sign-off.
 * Strictly restricted to `rd_builder` / `admin` roles so regular users cannot self-certify.
 */
export async function verifyCadPilotAgent(
  db: Database,
  rawInput: CadPilotVerifyInput,
  actor: Wave4ReadinessActor,
): Promise<CadPilotAgentRecord> {
  assertSapApproverAuthorized(actor, 'CAD/ECAD 实机试点权威验收');
  const parsed = CadPilotVerifySchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new Wave4ReadinessError('INVALID_INPUT', 400, '实机试点验证参数校验失败', {
      issues: parsed.error.issues,
    });
  }

  const data = parsed.data;
  if (data.notes) assertZeroPiiAndNoPrivatePath(data.notes, '验证备注');

  const model = getModelOrThrow(db, 'rd_cad_pilot_agents');

  return runInTransaction(db, async (tx) => {
    const row = await model.findOne({ where: { id: data.id }, ...buildTxOpts(tx, true) });
    if (!row) {
      throw new Wave4ReadinessError('NOT_FOUND', 404, `未找到编号为 ${data.id} 的实机试点工位`);
    }
    const existing = mapCadPilotAgent(row);
    if (existing.lock_version !== data.expected_lock_version) {
      throw new Wave4ReadinessError(
        'LOCK_VERSION_CONFLICT',
        409,
        `实机代理 ${existing.agent_code} 已被他人更新（当前版本 ${existing.lock_version}），请刷新后重试`,
      );
    }

    const nextDbView =
      data.db_view_verified !== undefined ? data.db_view_verified : existing.db_view_verified;
    const nextSmoke =
      data.checkin_smoke_passed !== undefined
        ? data.checkin_smoke_passed
        : existing.checkin_smoke_passed;
    const nextStatus = computeVerifiedStatus({
      cadTool: existing.cad_tool,
      dbViewVerified: nextDbView,
      checkinSmokePassed: nextSmoke,
      hasHeartbeat: Boolean(existing.last_heartbeat_at),
      explicitStatus: data.status,
    });
    const isVerified = nextStatus === 'pilot_verified';

    const [updatedCount] = await model.update(
      {
        db_view_verified: nextDbView,
        checkin_smoke_passed: nextSmoke,
        verified_by_user_id: isVerified ? actor.numericUserId : null,
        verified_by_name: isVerified ? actor.name : null,
        status: nextStatus,
        notes: data.notes !== undefined ? data.notes : existing.notes,
        lock_version: existing.lock_version + 1,
        updated_at: new Date(),
      },
      {
        where: { id: existing.id, lock_version: data.expected_lock_version },
        ...buildTxOpts(tx, false),
      },
    );
    if (!updatedCount) {
      throw new Wave4ReadinessError('LOCK_VERSION_CONFLICT', 409, '实机验证更新并发冲突，请刷新后重试');
    }

    const refreshed = await model.findOne({
      where: { id: existing.id },
      ...buildTxOpts(tx, false),
    });
    return mapCadPilotAgent(refreshed);
  });
}
