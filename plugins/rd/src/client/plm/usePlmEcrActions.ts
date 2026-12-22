import { useCallback, useState, type Dispatch, type SetStateAction } from 'react';
import type { PlmEcn, PlmEcr, PlmEcrAction, PlmEcrProxySignoff, PlmEcrCreateInput, PlmEcrTransitionInput } from '../../shared/plm/index.js';
import { errorText } from '../api/feedback';
import { invalidateSwr } from '../api/routeCache';
import { createPlmEcr, dispatchPlmEcrNotify, PlmApiError, signoffPlmEcrNode, transitionPlmEcr, updatePlmEcr } from './plmApi.js';
import type { PlmChangeSubTab } from './PlmEcnBoard.js';
import type { ActiveDrawerKind, PlmTabKey } from './usePlmWorkspaceState.js';

interface EcrActionsArgs {
  setEcrs: Dispatch<SetStateAction<PlmEcr[]>>;
  setEcns: Dispatch<SetStateAction<PlmEcn[]>>;
  setTab: (tab: PlmTabKey) => void;
  setChangeSubTab: (tab: PlmChangeSubTab) => void;
  setActiveDrawer: (drawer: ActiveDrawerKind) => void;
  onToast?: (message: string) => void;
}

export function usePlmEcrActions({
  setEcrs, setEcns, setTab, setChangeSubTab, setActiveDrawer, onToast,
}: EcrActionsArgs) {
  const [transitioningEcr, setTransitioningEcr] = useState<boolean>(false);
  const [signingEcrNode, setSigningEcrNode] = useState<boolean>(false);
  const [dispatchingEcrNotify, setDispatchingEcrNotify] = useState<boolean>(false);
  const [creatingEcr, setCreatingEcr] = useState<boolean>(false);
  const [updatingEcr, setUpdatingEcr] = useState<boolean>(false);

  const handleCreateEcr = useCallback(
    async (input: PlmEcrCreateInput) => {
      setCreatingEcr(true);
      try {
        const res = await createPlmEcr(input);
        invalidateSwr('plm:ecrs');
        setEcrs((prev) => [res.ecr, ...prev]);
        setTab('ecn');
        setChangeSubTab('ecr');
        setActiveDrawer({ kind: 'ecr', ecrNo: res.ecr.ecrNo });
        onToast?.(
          res.ecr.status === 'draft'
            ? `已保存草稿 ${res.ecr.ecrNo}`
            : `已发起变更申请 ${res.ecr.ecrNo}`,
        );
      } finally {
        setCreatingEcr(false);
      }
    },
    [onToast, setTab, setEcrs, setChangeSubTab, setActiveDrawer],
  );

  const handleUpdateEcr = useCallback(
    async (ecrNo: string, input: PlmEcrCreateInput) => {
      setUpdatingEcr(true);
      try {
        const res = await updatePlmEcr({ ecrNo, ...input });
        invalidateSwr('plm:ecrs');
        setEcrs((prev) => prev.map((x) => (x.ecrNo === res.ecr.ecrNo ? res.ecr : x)));
        setActiveDrawer({ kind: 'ecr', ecrNo: res.ecr.ecrNo });
        onToast?.(
          res.ecr.status === 'draft'
            ? `已保存草稿 ${res.ecr.ecrNo}`
            : `已提交并发起会签 ${res.ecr.ecrNo}`,
        );
      } finally {
        setUpdatingEcr(false);
      }
    },
    [onToast, setEcrs, setActiveDrawer],
  );

  const handleTransitionEcr = useCallback(
    async (
      ecr: PlmEcr,
      action: PlmEcrAction,
      opts?: Omit<PlmEcrTransitionInput, 'action' | 'ecrNo'>,
    ) => {
      setTransitioningEcr(true);
      try {
        const res = await transitionPlmEcr({ ...opts, ecrNo: ecr.ecrNo, action });
        invalidateSwr('plm:ecrs');
        setEcrs((prev) => prev.map((x) => (x.ecrNo === res.ecr.ecrNo ? res.ecr : x)));
        if (res.createdEcn) {
          setEcns((prev) => [res.createdEcn!, ...prev]);
          setChangeSubTab('ecn');
          setActiveDrawer({ kind: 'ecn', id: res.createdEcn.id });
          onToast?.(`已将 ${res.ecr.ecrNo} 转为正式变更单 ${res.createdEcn.id}`);
        } else if (action === 'update_applicant') {
          onToast?.(`${res.ecr.ecrNo} 已保存申请人`);
        } else if (action === 'submit_review') {
          onToast?.(`${res.ecr.ecrNo} 已提交会签`);
        } else {
          onToast?.(
            action === 'submit'
              ? `${res.ecr.ecrNo} 已提交评估`
              : action === 'approve'
                ? `${res.ecr.ecrNo} 已批准，可点击「转为正式 ECN」`
                : `${res.ecr.ecrNo} 已驳回`,
          );
        }
      } catch (err) {
        if (err instanceof PlmApiError && err.status === 403 && err.code === 'SOD_VIOLATION') {
          throw err;
        }
        onToast?.(errorText(err, 'ECR 流转失败'));
      } finally {
        setTransitioningEcr(false);
      }
    },
    [onToast, setEcrs, setEcns, setChangeSubTab, setActiveDrawer],
  );

  const handleSignoffEcrNode = useCallback(
    async (
      ecr: PlmEcr,
      nodeId: string,
      decision: 'approved' | 'rejected',
      comment?: string,
      proxy?: PlmEcrProxySignoff,
    ) => {
      setSigningEcrNode(true);
      try {
        const res = await signoffPlmEcrNode({
          ecrNo: ecr.ecrNo,
          nodeId,
          decision,
          comment,
          ...proxy,
        });
        invalidateSwr('plm:ecrs');
        setEcrs((prev) => prev.map((x) => (x.ecrNo === res.ecr.ecrNo ? res.ecr : x)));
        onToast?.(
          decision === 'rejected'
            ? `${res.ecr.ecrNo} 已签批「不予变更」`
            : res.allRequiredApproved
              ? `${res.ecr.ecrNo} 全部必签节点已通过，流转至「评审通过待通告」`
              : `${res.ecr.ecrNo} 节点「${res.signedNode.roleLabel}」已同意变更`,
        );
      } finally {
        setSigningEcrNode(false);
      }
    },
    [onToast, setEcrs],
  );

  const handleDispatchEcrNotify = useCallback(
    async (ecr: PlmEcr, mode: 'dry_run' | 'mark_notified', note?: string) => {
      setDispatchingEcrNotify(true);
      try {
        const res = await dispatchPlmEcrNotify({ ecrNo: ecr.ecrNo, mode, note });
        setEcrs((prev) => prev.map((x) => (x.ecrNo === res.ecr.ecrNo ? res.ecr : x)));
        onToast?.(
          mode === 'mark_notified'
            ? `${res.ecr.ecrNo} 已标记通知并归档`
            : `${res.ecr.ecrNo} 通告干跑预演完成`,
        );
        return res;
      } finally {
        setDispatchingEcrNotify(false);
      }
    },
    [onToast, setEcrs],
  );

  return {
    transitioningEcr,
    signingEcrNode,
    dispatchingEcrNotify,
    creatingEcr,
    updatingEcr,
    handleCreateEcr,
    handleUpdateEcr,
    handleTransitionEcr,
    handleSignoffEcrNode,
    handleDispatchEcrNotify,
  };
}
