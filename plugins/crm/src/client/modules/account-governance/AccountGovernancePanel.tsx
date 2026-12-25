import React, { useState } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@soundworkbench/workbench-kit';
import { Alert, Button } from '@soundworkbench/workbench-kit/patterns';
import { MoreHorizontal } from 'lucide-react';
import type { AccountDetailResponse } from '../../api';
import type { MaskedCollaborator } from './api';
import { CollaboratorTeamPanel } from './CollaboratorTeamPanel';
import { DecisionOrgchartPanel } from './DecisionOrgchart';
import { SafeMergeDialog, type MergeCandidateOption } from './SafeMergeDialog';

type DetailWithGovernance = AccountDetailResponse & {
  canManageCollaborators?: boolean;
};

export interface AccountGovernancePanelProps {
  accountId: string;
  accountName: string;
  detail: DetailWithGovernance | null;
  readOnly: boolean;
  canMerge: boolean;
  mergeCandidates?: readonly MergeCandidateOption[];
  onMutated(): void;
  onRevoked?(): void;
}

/**
 * Governance extension mounted in the RecordDetailLayout v2 right column beneath contacts:
 * collapsible read-only decision reporting chain, masked collaborator team management,
 * and safe-merge dialog behind a "更多" trigger (all write entries hidden for read-only viewers).
 */
export function AccountGovernancePanel({
  accountId,
  accountName,
  detail,
  readOnly,
  canMerge,
  mergeCandidates = [],
  onMutated,
  onRevoked,
}: AccountGovernancePanelProps) {
  const [mergeOpen, setMergeOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const collaborators: readonly MaskedCollaborator[] = (detail?.collaborators ?? []).map((item, index) => ({
    userId: item.userId ?? null,
    userName: item.userName ?? `成员${index + 1}`,
    accessLevel: item.accessLevel,
  }));
  const canManageCollaborators = Boolean(!readOnly && detail?.canManageCollaborators);
  const allowMerge = !readOnly && canMerge;

  return (
    <div
      data-slot="account-governance-panel"
      style={{ display: 'flex', flexDirection: 'column', gap: '10px', fontSize: '13px' }}
    >
      {notice && <Alert role="status">{notice}</Alert>}

      <DecisionOrgchartPanel
        accountId={accountId}
        onRevoked={onRevoked}
      />

      <CollaboratorTeamPanel
        accountId={accountId}
        collaborators={collaborators}
        readOnly={readOnly}
        canManageCollaborators={canManageCollaborators}
        onMutated={onMutated}
        onRevoked={onRevoked}
      />

      {allowMerge && (
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="outline" size="sm" aria-label="客户治理更多操作">
                <MoreHorizontal size={14} aria-hidden="true" />
                治理更多
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" aria-label="客户治理菜单">
              <DropdownMenuItem onSelect={() => setMergeOpen(true)}>
                安全合并重复档案
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}

      <SafeMergeDialog
        open={mergeOpen}
        onOpenChange={setMergeOpen}
        sourceAccountId={accountId}
        sourceAccountName={accountName}
        candidates={mergeCandidates}
        readOnly={readOnly}
        canMerge={allowMerge}
        onMerged={result => {
          setNotice(`已完成安全合并：来源档案 #${result.mergedId} 已停用并迁入目标档案 #${result.targetId}。`);
          onMutated();
        }}
        onRevoked={onRevoked}
      />
    </div>
  );
}
