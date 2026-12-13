import { Toaster } from '@soundworkbench/workbench-kit/patterns';
import { CommandPaletteModal } from '../power-ux/CommandPaletteModal';
import React from 'react';
import type { APIClientLike } from '@nocobase/client';
import type { CommandSearchItem } from '../../shared/power-ux/index';
import type { RdProject, WorkflowNode } from '../../shared/types';
import { type PlanningProductOption } from '../ipd/index';
import type { NavKey } from './Sidebar';
import type { BuildWorkbenchSheetArgs } from './WorkbenchDrawers';
import { deferPanel } from '../deferPanel';

const WorkbenchSheet = deferPanel(() => import('./WorkbenchDrawers').then(m => m.WorkbenchSheet));
const CreateProjectWizard = deferPanel(() => import('../ipd/index').then(m => m.CreateProjectWizard));
const IpdFlowNodeDrawers = deferPanel(() => import('./IpdFlowNodeDrawers').then(m => m.IpdFlowNodeDrawers));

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
  currentProject: RdProject | undefined;
  selectedFlowNodeKey: string | null;
  selectedFlowFallbackNode: WorkflowNode | null;
  onCloseFlowNodeDrawer: () => void;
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
  currentProject,
  selectedFlowNodeKey,
  selectedFlowFallbackNode,
  onCloseFlowNodeDrawer,
  onFlowDataChanged,
  onToast,
  enableCommandPalette,
  commandPaletteOpen,
  onCommandPaletteOpenChange,
  onSelectCommandItem,
  toasterId, theme,
}: WorkbenchOverlaysProps) {
  const showSheet = sheetArgs.sheet.type !== 'none';
  const [sheetMounted, setSheetMounted] = React.useState(false);
  const [wizardMounted, setWizardMounted] = React.useState(false);
  const [flowMounted, setFlowMounted] = React.useState(false);
  const showFlow = nav === 'flow' && Boolean(selectedFlowNodeKey);
  React.useEffect(() => {
    if (showSheet) setSheetMounted(true);
    if (createWizardOpen) setWizardMounted(true);
    if (showFlow) setFlowMounted(true);
  }, [createWizardOpen, showFlow, showSheet]);
  return (
    <>
      {(showSheet || sheetMounted) && <WorkbenchSheet args={sheetArgs}
        immediateClose={immediateClose} onRequestClose={onRequestCloseSheet} />}

      {(wizardMounted || createWizardOpen) && <CreateProjectWizard
        open={createWizardOpen}
        apiClient={apiClient}
        planningProducts={planningProductOptions}
        onClose={onCloseCreateWizard}
        onCreated={(created) => onProjectCreated(created.project.workItemId, created.project.name)}
      />}

      {(flowMounted || showFlow) && <IpdFlowNodeDrawers
        key={currentProject?.id}
        open={nav === 'flow' && Boolean(selectedFlowNodeKey)}
        apiClient={apiClient}
        project={currentProject}
        selectedNodeKey={selectedFlowNodeKey}
        fallbackNode={selectedFlowFallbackNode}
        onClose={onCloseFlowNodeDrawer}
        onDataChanged={onFlowDataChanged}
        onToast={onToast}
      />}

      {enableCommandPalette && (
        <CommandPaletteModal
          open={commandPaletteOpen}
          onOpenChange={onCommandPaletteOpenChange}
          onSelectItem={onSelectCommandItem}
        />
      )}

      <Toaster id={toasterId} theme={theme ?? 'light'} />
    </>
  );
}
