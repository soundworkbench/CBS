import { Toaster } from '@soundworkbench/workbench-kit/patterns';
import React from 'react';
import type { APIClientLike } from '@nocobase/client';
import type { CommandSearchItem } from '../../shared/power-ux/index';
import { type PlanningProductOption } from '../ipd/index';
import { extractSnapshotMemberNames } from './projectMemberNames';
import type { NavKey } from './Sidebar';
import type { BuildWorkbenchSheetArgs } from './WorkbenchDrawers';
import { deferPanel } from '../deferPanel';

const WorkbenchSheet = deferPanel(() => import('./WorkbenchDrawers').then(m => m.WorkbenchSheet));
const CreateProjectWizard = deferPanel(() => import('../ipd/index').then(m => m.CreateProjectWizard));
const ProjectSheet = deferPanel(() => import('./FlowDomainContainer').then(m => m.ProjectSheet));
const CommandPaletteModal = deferPanel(() => import('../power-ux/CommandPaletteModal').then(m => m.CommandPaletteModal));

export interface WorkbenchOverlaysProps {
  nav: NavKey;
  apiClient: APIClientLike | null;
  sheetArgs: BuildWorkbenchSheetArgs;
  immediateClose: boolean;
  onRequestCloseSheet: () => void;
  createWizardOpen: boolean;
  planningProductOptions: PlanningProductOption[];
  onCloseCreateWizard: () => void;
  onProjectCreated: (workItemId: string, name: string) => void;
  onFlowDataChanged: () => Promise<void>;
  onToast: (msg: string) => void;
  enableCommandPalette: boolean;
  commandPaletteOpen: boolean;
  onCommandPaletteOpenChange: (open: boolean) => void;
  onSelectCommandItem: (item: CommandSearchItem) => void;
  toasterId: string;
  theme?: 'light' | 'dark';
}

export function WorkbenchOverlays({
  nav,
  apiClient,
  sheetArgs,
  immediateClose,
  onRequestCloseSheet,
  createWizardOpen,
  planningProductOptions,
  onCloseCreateWizard,
  onProjectCreated,
  onFlowDataChanged,
  onToast,
  enableCommandPalette,
  commandPaletteOpen,
  onCommandPaletteOpenChange,
  onSelectCommandItem,
  toasterId, theme,
}: WorkbenchOverlaysProps) {
  const { sheet, snapshot } = sheetArgs;
  const fallbackMembers = React.useMemo(() => extractSnapshotMemberNames(snapshot), [snapshot]);
  const showSheet = sheet.type !== 'none' && sheet.type !== 'roadmap';
  const [sheetMounted, setSheetMounted] = React.useState(false);
  const [wizardMounted, setWizardMounted] = React.useState(false);
  const [paletteMounted, setPaletteMounted] = React.useState(false);
  React.useEffect(() => {
    if (showSheet) setSheetMounted(true);
    if (createWizardOpen) setWizardMounted(true);
    if (commandPaletteOpen) setPaletteMounted(true);
  }, [createWizardOpen, showSheet, commandPaletteOpen]);
  React.useEffect(() => {
    if (!enableCommandPalette) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || (event as unknown as { keyCode?: number }).keyCode === 229 || typeof event.key !== 'string') {
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        onCommandPaletteOpenChange(!commandPaletteOpen);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [enableCommandPalette, commandPaletteOpen, onCommandPaletteOpenChange]);
  return (
    <>
      {(showSheet || sheetMounted) && <WorkbenchSheet args={sheetArgs}
        immediateClose={immediateClose} onRequestClose={onRequestCloseSheet} />}

      {(wizardMounted || createWizardOpen) && <CreateProjectWizard
        open={createWizardOpen}
        apiClient={apiClient}
        planningProducts={planningProductOptions}
        fallbackMembers={fallbackMembers}
        onClose={onCloseCreateWizard}
        onCreated={(created) => onProjectCreated(created.project.workItemId, created.project.name)}
      />}

      {sheet.type === 'roadmap' && snapshot && nav === 'projects' && (
        <ProjectSheet key={sheet.projectId} {...sheet} apiClient={apiClient} snapshot={snapshot}
          onClose={onRequestCloseSheet} onScheduled={sheetArgs.onScheduled} onDataChanged={onFlowDataChanged} onToast={onToast} />
      )}

      {enableCommandPalette && (paletteMounted || commandPaletteOpen) && (
        <CommandPaletteModal
          open={commandPaletteOpen}
          enableGlobalShortcut={false}
          onOpenChange={onCommandPaletteOpenChange}
          onSelectItem={onSelectCommandItem}
        />
      )}

      <Toaster id={toasterId} theme={theme ?? 'light'} />
    </>
  );
}
