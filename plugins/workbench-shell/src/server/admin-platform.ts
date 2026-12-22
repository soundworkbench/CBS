import type { AdminPlatformOverview, PlatformPlugin } from '../shared/admin-platform';
import { isBusinessDomain } from '../shared/catalog';
import type { WorkbenchRegistry } from '../shared/registry';
import type { HostApp } from './index';
import type { McpDatabase } from './mcp-keys';

const capabilities = [
  ['身份认证与单点登录', 'Authentication and SSO', ['auth', 'auth-oidc'],
    '统一登录入口，接入外部身份源。', 'Connect identity providers to a shared sign-in.'],
  ['细粒度权限 ACL', 'Fine-grained access control', ['acl'],
    '按角色限制数据范围和字段操作。', 'Scope records and field actions by role.'],
  ['组织与部门', 'Organization and departments', ['departments', 'organization'],
    '复用部门层级和人员归属。', 'Reuse the department tree and memberships.'],
  ['数据表与数据源', 'Collections and data sources', ['collection-manager', 'data-source-manager'],
    '集中管理字段、关联和外部数据源。', 'Manage fields, relations and external sources.'],
  ['可视化工作流引擎', 'Visual workflows', ['workflow'],
    '编排触发条件、审批和自动任务。', 'Design triggers, approvals and automated tasks.'],
  ['文件存储与预览', 'File storage and preview', ['file-manager', 'file-preview'],
    '统一管理附件存储和在线预览。', 'Manage attachment storage and previews.'],
  ['站内与邮件通知', 'In-app and email notifications', ['notification-manager', 'notification-in-app-message', 'notification-email'],
    '按事件配置通知渠道和模板。', 'Choose channels and templates for each event.'],
  ['数据备份与恢复', 'Backup and recovery', ['backup-restore', 'backups', 'backup'],
    '备份数据并验证恢复流程。', 'Back up data and verify recovery.'],
  ['系统日志与接口文档', 'System logs and API docs', ['logger', 'api-doc', 'api-docs'],
    '结合请求日志和接口定义排查问题。', 'Trace requests against API definitions.'],
] as const;

interface PluginFields {
  name?: unknown; packageName?: unknown; enabled?: unknown; installed?: unknown;
}
interface PluginInstance extends PluginFields { options?: PluginFields }
type PluginMap = Map<string, PluginInstance> | PluginInstance[] | Record<string, PluginInstance>;
interface Manager { getPlugins?(): PluginMap; plugins?: PluginMap }
interface PluginModel {
  rawAttributes?: Record<string, unknown>;
  findAll(options: object): Promise<PluginFields[]>;
}

function identifier(value: unknown) {
  return typeof value === 'string' && value.length <= 160 && /^(?:@[\w.-]+\/)?[a-z0-9][\w.-]*$/i.test(value)
    ? value : undefined;
}

function project(rows: PluginFields[], domains: Set<string>) {
  const plugins = new Map<string, PlatformPlugin>();
  for (const row of rows) {
    if (!row || row.installed === false || row.installed === 0) continue;
    const name = identifier(row.packageName) ?? identifier(row.name);
    if (!name) continue;
    const id = name.replace(/^(?:@[^/]+\/)?plugin-/, '').replace(/-workbench$/, '');
    const business = name.startsWith('@soundworkbench/plugin-') ||
      (!name.startsWith('@nocobase/plugin-') && (domains.has(id) || domains.has(identifier(row.name) ?? '')));
    plugins.set(name, { name, kind: business ? 'workbench' : 'native', enabled: row.enabled === true || row.enabled === 1 });
  }
  return [...plugins.values()].sort((a, b) => a.name.localeCompare(b.name));
}

async function inventory(app: HostApp, db: McpDatabase, domains: Set<string>) {
  try {
    const fields = ['name', 'packageName', 'enabled', 'installed'];
    const model = db.getCollection?.('applicationPlugins')?.model as unknown as PluginModel | undefined;
    if (model?.findAll) {
      const attributes = fields.filter(field => !model.rawAttributes || Object.hasOwn(model.rawAttributes, field));
      return project(await model.findAll({ attributes, raw: true }), domains);
    }
    const host = db as unknown as { getRepository(name: string): { find(options: object): Promise<PluginFields[]> } };
    return project(await host.getRepository('applicationPlugins').find({ fields }), domains);
  } catch {
    // Some hosts expose only the loaded plugins through the plugin manager.
  }
  try {
    const pm = (app as HostApp & { pm?: Manager }).pm;
    const source = await pm?.getPlugins?.() ?? pm?.plugins;
    if (!source) return null;
    const entries = source instanceof Map ? source.entries() : Object.entries(source);
    const rows: PluginFields[] = [];
    for (const [id, plugin] of entries) {
      if (!plugin) continue;
      rows.push({
        name: plugin.name ?? plugin.options?.name ?? (Array.isArray(source) ? undefined : id),
        packageName: plugin.packageName ?? plugin.options?.packageName,
        enabled: plugin.enabled ?? plugin.options?.enabled ?? true,
        installed: plugin.installed ?? plugin.options?.installed,
      });
    }
    return project(rows, domains);
  } catch {
    return null;
  }
}

function tableCounts(db: McpDatabase, domains: Set<string>) {
  try {
    const source = (db as McpDatabase & { collections?: Map<string, unknown> | Record<string, unknown> }).collections;
    if (!source) return null;
    const names = source instanceof Map ? [...source.keys()] : Object.keys(source);
    const prefixes = new Set(['sw', 'wb', 'rd', 'plm', 'ontology', 'insights', 'hub', 'planning', 'qms', 'crm', ...domains]);
    const business = names.filter(name => typeof name === 'string' &&
      name.includes('_') && prefixes.has(name.slice(0, name.indexOf('_')))).length;
    return { native: names.length - business, business, total: names.length };
  } catch {
    return null;
  }
}

export async function platformOverview(app: HostApp, db: McpDatabase, registry: WorkbenchRegistry): Promise<AdminPlatformOverview> {
  const domains = new Set(registry.getSnapshot().filter(isBusinessDomain).map(domain => domain.id));
  const plugins = await inventory(app, db, domains);
  const native = plugins?.filter(plugin => plugin.kind === 'native');
  const modules = new Map(native?.map(plugin => [plugin.name.replace(/^(@nocobase\/)?plugin-/, ''), plugin.enabled]));
  return {
    nativeAdminPath: '/admin',
    plugins: plugins ?? [],
    metrics: {
      nativeActive: native?.filter(plugin => plugin.enabled).length ?? null,
      nativeUnused: native?.filter(plugin => !plugin.enabled).length ?? null,
      workbenches: domains.size,
    },
    tables: tableCounts(db, domains),
    capabilities: capabilities.map(([title, titleEn, ids, description, descriptionEn]) => {
      const installed = ids.filter(id => modules.has(id));
      const active = installed.some(id => modules.get(id));
      return {
        title, titleEn, module: installed.length ? installed.join(' / ') : ids[0],
        status: active ? 'active' : installed.length ? 'installed_unused' : 'custom_supplement',
        description, descriptionEn,
      };
    }),
  };
}
