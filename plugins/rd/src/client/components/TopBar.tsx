import { RdSelect } from '../ui/RdSelect';
import React from 'react';
import { WorkbenchPage } from './WorkbenchPage';
import { Search } from 'lucide-react';
import type {
  PlanningBundleData,
  RdProject,
  WorkflowData,
} from '../../shared/types.js';
import { useHorizontalGlide } from '../hooks/useGliding.js';
import type { NavKey } from './Sidebar.js';

const TECH_STATUS_OPTIONS = ['ALL', '已成熟', '需迭代', '未掌握', '规划方向'] as const;

export function CommandPaletteTrigger({
  onOpen,
}: {
  onOpen?: () => void;
}) {
  if (!onOpen) return null;
  return (
    <button
      type="button"
      data-cmdk-trigger="true"
      aria-label="打开全局命令面板 (Cmd+K)"
      title="全局快速检索与跳转 (⌘K / Ctrl+K)"
      onClick={onOpen}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        height: 30,
        padding: '0 10px',
        borderRadius: 999,
        border: '1px solid var(--cs-border-subtle)',
        background: 'var(--cs-surface)',
        color: 'var(--cs-muted)',
        fontSize: 12,
        fontWeight: 500,
        cursor: 'pointer',
        whiteSpace: 'nowrap',
      }}
    >
      <Search size={13} strokeWidth={1.75} aria-hidden="true" />
      <span>搜索</span>
      <kbd
        style={{
          fontSize: 11,
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
          padding: '1px 5px',
          borderRadius: 4,
          border: '1px solid var(--cs-border-subtle)',
          background: 'var(--cs-subtle)',
          color: 'var(--cs-text-heading)',
        }}
      >
        ⌘K
      </kbd>
    </button>
  );
}

interface DomainPageProps {
  inset?: boolean;
  children?: React.ReactNode;
  nav: NavKey;
  scrolled: boolean;
  onToggleMobileNav?: () => void;
  // Flow controls
  richProjects: RdProject[];
  currentProject: RdProject | undefined;
  currentWorkflow: WorkflowData | undefined;
  roleFilter: string;
  flowMode: 'l2' | 'l3';
  refreshingProject: boolean;
  onChangeProject: (projectId: string) => void;
  onRefreshProject: () => void;
  onChangeRoleFilter: (role: string) => void;
  onChangeFlowMode: (mode: 'l2' | 'l3') => void;
  // Waist controls
  hasWaistSel: boolean;
  onClearWaist: () => void;
  // Product tree controls
  planning: PlanningBundleData | null;
  ptLine: string;
  ptFamily: string;
  ptQuery: string;
  onChangePtLine: (lineCode: string) => void;
  onChangePtFamily: (famCode: string) => void;
  onChangePtQuery: (query: string) => void;
  // Tech tree controls
  ttStatus: string;
  onChangeTtStatus: (st: string) => void;
  // IPD-Ops project scope controls
  allProjects?: RdProject[];
  ipdOpsProjectId?: string;
  onChangeIpdOpsProjectId?: (projectId: string) => void;
  // Global Cmd+K Command Palette trigger
  onOpenCommandPalette?: () => void;
}

export function DomainPage(props: DomainPageProps) {
  const {
    inset,
    children,
    nav,
    scrolled,
    onToggleMobileNav,
    richProjects,
    currentProject,
    currentWorkflow,
    roleFilter,
    flowMode,
    refreshingProject,
    onChangeProject,
    onRefreshProject,
    onChangeRoleFilter,
    onChangeFlowMode,
    hasWaistSel,
    onClearWaist,
    planning,
    ptLine,
    ptFamily,
    ptQuery,
    onChangePtLine,
    onChangePtFamily,
    onChangePtQuery,
    ttStatus,
    onChangeTtStatus,
    allProjects = [],
    ipdOpsProjectId = '',
    onChangeIpdOpsProjectId,
    onOpenCommandPalette,
  } = props;

  const flowPill = useHorizontalGlide(
    `${nav}:${flowMode}`,
    '.cs-tab-pill[data-state="active"]',
  );
  const ptLinePill = useHorizontalGlide(
    `${nav}:${ptLine}:${planning?.lines.length ?? 0}`,
    '.cs-tab-pill[data-state="active"]',
  );
  const ttStatusPill = useHorizontalGlide(
    `${nav}:${ttStatus}`,
    '.cs-tab-pill[data-state="active"]',
  );

  const page = (title: string, group?: string, controls?: React.ReactNode, actions?: React.ReactNode) => (
    <WorkbenchPage
      inset={inset}
      title={inset && nav === 'workbox' ? undefined : title}
      group={group}
      scrolled={scrolled}
      onToggleMobileNav={onToggleMobileNav}
      controls={controls}
      actions={<>{actions}<CommandPaletteTrigger onOpen={onOpenCommandPalette} /></>}
    >
      {children}
    </WorkbenchPage>
  );

  if (nav === 'workbox') return page('个人工作台', 'IPD');
  if (nav === 'insights') return page('洞察', '洞察');
  if (nav === 'timesheet') {
    return (
      <WorkbenchPage contentHeader onToggleMobileNav={inset ? undefined : onToggleMobileNav}
        actions={!inset && <CommandPaletteTrigger onOpen={onOpenCommandPalette} />}>
        {children}
      </WorkbenchPage>
    );
  }
  if (nav === 'cbb') return page('CBB 货架', '规划');
  if (nav === 'projects') return page('研发项目');

  if (nav === 'tasks' || nav === 'issues') {
    return page(nav === 'tasks' ? '研发任务' : '问题与缺陷', 'IPD',
      onChangeIpdOpsProjectId && allProjects.length > 0 && (
        <RdSelect
          className="cs-select cs-select--strong"
          id="ipdOpsProjectSwitcher"
          aria-label="按项目筛选"
          value={ipdOpsProjectId}
          onValueChange={(nextValue) => onChangeIpdOpsProjectId(nextValue)}
          options={[
            { value: '', label: `全部项目（${allProjects.length}）` },
            ...allProjects.map((p) => ({ value: p.id, label: p.n })),
          ]}
        />
      ),
    );
  }

  if (nav === 'flow') {
    const roles = currentWorkflow
      ? Array.from(new Set(currentWorkflow.nodes.map((n) => n.rl))).sort()
      : [];

    return page('研发流程', undefined,
      <>
        <RdSelect
          className="cs-select cs-select--strong"
          id="projSwitcher"
          aria-label="切换项目"
          value={currentProject?.id ?? ''}
          onValueChange={(nextValue) => onChangeProject(nextValue)}
          options={richProjects.map((x) => ({ value: x.id, label: x.n }))}
        />
        <button
          type="button"
          className={`ops-icon-btn ops-icon-btn--muted ${refreshingProject ? 'is-spinning' : ''}`}
          id="btnRefreshProject"
          aria-label="手动刷新当前项目流程"
          title="手动刷新当前项目流程"
          disabled={refreshingProject || !currentProject}
          onClick={onRefreshProject}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
            width="15"
            height="15"
          >
            <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
            <path d="M3 3v5h5" />
            <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
            <path d="M16 16h5v5" />
          </svg>
        </button>
      </>,
      <>
        <RdSelect
          className="cs-select"
          id="roleFilterSel"
          aria-label="按 PDT 角色筛选"
          value={roleFilter}
          onValueChange={(nextValue) => onChangeRoleFilter(nextValue)}
          options={[
            { value: 'ALL', label: '全部角色' },
            ...roles.map((r) => ({ value: r, label: `只看 ${r}` })),
          ]}
        />
        <div className="cs-tabs-pill" ref={flowPill.containerRef}>
          {flowPill.rect.ready && (
            <i
              className="cs-tab-pill-thumb"
              aria-hidden="true"
              style={{
                transform: `translate3d(${flowPill.rect.left}px, 0, 0) scaleX(${flowPill.rect.width / 100})`,
              }}
            />
          )}
          <button
            type="button"
            className="cs-tab-pill"
            data-fmode="l2"
            data-state={flowMode === 'l2' ? 'active' : 'inactive'}
            onClick={() => onChangeFlowMode('l2')}
          >
            二级活动
          </button>
          <button
            type="button"
            className="cs-tab-pill"
            data-fmode="l3"
            data-state={flowMode === 'l3' ? 'active' : 'inactive'}
            onClick={() => onChangeFlowMode('l3')}
          >
            三级活动
          </button>
        </div>
      </>,
    );
  }

  if (nav === 'waist') {
    return page('产品规划', undefined,
      <>
        {hasWaistSel && (
          <button
            type="button"
            className="cs-btn cs-btn--secondary"
            id="btnClearWaist"
            onClick={onClearWaist}
          >
            清除选中
          </button>
        )}
      </>,
    );
  }

  if (nav === 'ptree') {
    const lines = planning?.lines ?? [];
    const curLine = lines.find((l) => l.code === ptLine) ?? lines[0];
    return page('产品树', undefined,
      <>
        <div className="cs-tabs-pill" ref={ptLinePill.containerRef}>
          {ptLinePill.rect.ready && (
            <i
              className="cs-tab-pill-thumb"
              aria-hidden="true"
              style={{
                transform: `translate3d(${ptLinePill.rect.left}px, 0, 0) scaleX(${ptLinePill.rect.width / 100})`,
              }}
            />
          )}
          {lines.map((l) => (
            <button
              key={l.code}
              type="button"
              className="cs-tab-pill"
              data-ptline={l.code}
              data-state={ptLine === l.code ? 'active' : 'inactive'}
              onClick={() => onChangePtLine(l.code)}
            >
              {l.short}
            </button>
          ))}
        </div>
      </>,
      <>
        <RdSelect
          className="cs-select"
          id="ptFamSel"
          aria-label="按产品类筛选"
          value={ptFamily}
          onValueChange={(nextValue) => onChangePtFamily(nextValue)}
          options={[
            { value: 'ALL', label: '全部产品类' },
            ...(curLine?.families ?? []).map((f) => ({ value: f.code, label: f.name })),
          ]}
        />
        <input
          className="cs-search"
          id="ptSearch"
          type="search"
          placeholder="搜索产品或型号"
          value={ptQuery}
          onChange={(e) => onChangePtQuery(e.target.value)}
          aria-label="搜索产品或型号"
        />
      </>,
    );
  }

  return page('技术树', undefined,
    <>
      <div className="cs-tabs-pill" ref={ttStatusPill.containerRef}>
        {ttStatusPill.rect.ready && (
          <i
            className="cs-tab-pill-thumb"
            aria-hidden="true"
            style={{
              transform: `translate3d(${ttStatusPill.rect.left}px, 0, 0) scaleX(${ttStatusPill.rect.width / 100})`,
            }}
          />
        )}
        {TECH_STATUS_OPTIONS.map((st) => (
          <button
            key={st}
            type="button"
            className="cs-tab-pill"
            data-ttst={st}
            data-state={ttStatus === st ? 'active' : 'inactive'}
            onClick={() => onChangeTtStatus(st)}
          >
            {st === 'ALL' ? '全部' : st}
          </button>
        ))}
      </div>
    </>,
  );
}
