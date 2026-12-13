import { CommandPaletteModal } from '../power-ux/CommandPaletteModal';
import React from 'react';
import type { APIClientLike } from '@nocobase/client';
import type { CommandSearchItem } from '../../shared/power-ux/index';
import type { RdProject, WorkflowNode } from '../../shared/types';
import { type PlanningProductOption } from '../ipd/index';
import { DetailSheet } from './DetailSheet';
import type { NavKey } from './Sidebar';
import type { SheetState, WorkbenchSheetProps } from './WorkbenchDrawers';
import { deferPanel } from '../deferPanel';

const CreateProjectWizard = deferPanel(() => import('../ipd/index').then(m => m.CreateProjectWizard));
const IpdFlowNodeDrawers = deferPanel(() => import('./IpdFlowNodeDrawers').then(m => m.IpdFlowNodeDrawers));

export interface WorkbenchOverlaysProps {
  nav: NavKey;
  apiClient: APIClientLike | null;
  sheet: SheetState;
  sheetProps: WorkbenchSheetProps;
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
  toastVisible: boolean;
  toastMsg: string;
}

export function WorkbenchOverlays({
  nav,
  apiClient,
  sheetProps,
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
  toastVisible,
  toastMsg,
}: WorkbenchOverlaysProps) {
  const [wizardMounted, setWizardMounted] = React.useState(false);
  const [flowMounted, setFlowMounted] = React.useState(false);
  const showFlow = nav === 'flow' && Boolean(selectedFlowNodeKey);
  React.useEffect(() => {
    if (createWizardOpen) setWizardMounted(true);
    if (showFlow) setFlowMounted(true);
  }, [createWizardOpen, showFlow]);
  return (
    <>
      <DetailSheet
        open={sheetProps.open}
        immediateClose={immediateClose}
        swapKey={sheetProps.swapKey}
        title={sheetProps.title}
        subtitle={sheetProps.subtitle}
        headerAction={sheetProps.headerAction}
        body={sheetProps.body}
        footer={sheetProps.footer}
        focusNodeKey={sheetProps.focusNodeKey}
        onRequestClose={onRequestCloseSheet}
      />

      {(wizardMounted || createWizardOpen) && <CreateProjectWizard
        open={createWizardOpen}
        apiClient={apiClient}
        planningProducts={planningProductOptions}
        onClose={onCloseCreateWizard}
        onCreated={(created) => onProjectCreated(created.project.workItemId, created.project.name)}
      />}

      {(flowMounted || showFlow) && <IpdFlowNodeDrawers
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

      <div className={`cs-toast ${toastVisible ? 'is-show' : ''}`} id="csToast" role="status" aria-live="polite">
        {toastMsg}
      </div>
    </>
  );
}
