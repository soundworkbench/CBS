import type { IpdIssueCreateInput, IpdIssueRecord } from '../../shared/ipd-ops/types.js';
import type {
  IpdNodeAgentDrawerResponse,
  IpdReviewFindingItem,
  SaveDeliverableContentInput,
  SaveDeliverableContentResult,
  TriggerNodeAgentEventInput,
  TriggerNodeAgentEventResult,
} from './ipdClientTypes.js';

export interface NodeAgentSectionsApi {
  loadAgentDrawer?: (params: { projectId: string; nodeKey: string }) => Promise<IpdNodeAgentDrawerResponse>;
  saveDeliverableContent?: (input: SaveDeliverableContentInput) => Promise<SaveDeliverableContentResult>;
  triggerAgentEvent?: (input: TriggerNodeAgentEventInput) => Promise<TriggerNodeAgentEventResult>;
  createIssue?: (input: IpdIssueCreateInput) => Promise<IpdIssueRecord>;
}

export interface NodeAgentSectionsProps {
  projectId: string;
  nodeKey: string;
  nodeName: string;
  isReadonly: boolean;
  deliverablesReadonly?: boolean;
  api?: NodeAgentSectionsApi;
  onDeliverableSaved?: () => Promise<void> | void;
  onConvertFindingToIssue?: (draft: IpdIssueCreateInput, finding: IpdReviewFindingItem) => Promise<void> | void;
}
