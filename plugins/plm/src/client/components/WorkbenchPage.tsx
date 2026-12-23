import React from 'react';
import { WorkbenchPageHeader } from '@soundworkbench/workbench-kit/patterns';

const HasPageTitle = React.createContext(false);

// Blocks may also mount without the workbench page that normally owns the heading.
export function StandaloneHeading({ title, actions }: { title: string; actions?: React.ReactNode }) {
  return React.useContext(HasPageTitle) ? null : <WorkbenchPageHeader title={title} actions={actions} />;
}

const PageHeaderSlots = React.createContext<{ navigation?: React.ReactNode; actions?: React.ReactNode }>({});

export function TimesheetHeading({ title, description, children }: {
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  const { navigation, actions } = React.useContext(PageHeaderSlots);
  return (
    <WorkbenchPageHeader title={title} description={description} actions={
      <>{navigation}{actions}{children}</>
    } />
  );
}

interface WorkbenchPageProps {
  contentHeader?: boolean;
  inset?: boolean;
  scrolled?: boolean;
  onToggleMobileNav?: () => void;
  title?: string;
  group?: string;
  controls?: React.ReactNode;
  actions?: React.ReactNode;
  contentRef?: React.Ref<HTMLElement>;
  children?: React.ReactNode;
}

export function WorkbenchPage({
  contentHeader, inset, scrolled, onToggleMobileNav, title, group, controls, actions, contentRef, children,
}: WorkbenchPageProps) {
  const mobileNavBtn = onToggleMobileNav && (
    <button
      type="button"
      className="ops-icon-btn ops-mobile-toggle"
      id="btnMobileNav"
      aria-label="展开导航菜单"
      title="展开导航菜单"
      onClick={onToggleMobileNav}
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        width="18"
        height="18"
      >
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <path d="M9 4v16" />
      </svg>
    </button>
  );

  if (contentHeader) {
    return (
      <main className="ops-content rd-content-header" id="mainContent" ref={contentRef}>
        <PageHeaderSlots.Provider value={{ navigation: mobileNavBtn, actions }}>
          {children}
        </PageHeaderSlots.Provider>
      </main>
    );
  }

  return (
    <>
      {!inset && title && (
        <header className="ops-topbar" id="topBar" data-scrolled={scrolled ? 'true' : 'false'}>
          {mobileNavBtn}
          <div className="ops-topbar-crumb">
            {group && <>
              <span className="ops-topbar-crumb-prefix">{group}</span>
              <span className="ops-topbar-crumb-sep" aria-hidden="true">/</span>
            </>}
            <strong className="ops-topbar-title">{title}</strong>
          </div>
          {controls}
          <div className="ops-topbar-right">{actions}</div>
        </header>
      )}
      <main className="ops-content" id="mainContent" ref={contentRef}>
        {inset && title && (
          <WorkbenchPageHeader title={title} actions={actions} />
        )}
        <HasPageTitle.Provider value={Boolean(title)}>{children}</HasPageTitle.Provider>
      </main>
    </>
  );
}
