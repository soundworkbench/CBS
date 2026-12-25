import type { IpdNodeDeliverable } from './types';

export function verificationFields(status: string) {
  const verdict = status === 'verified' ? 'pass' : status === 'blocked' ? 'fail' : 'pending';
  return { status, last_verified_status: verdict, last_verified_at: verdict === 'pending' ? null : new Date() };
}

type Entry = Pick<IpdNodeDeliverable, 'isRequired' | 'hasSubmittedAttachment' | 'artifactRefId' | 'lastVerifiedStatus'>;

export function deliverableProgress(items: readonly Entry[]) {
  const required = items.filter(item => item.isRequired);
  return {
    progressTotal: required.length,
    progressDone: required.filter(item => item.lastVerifiedStatus === 'pass' ||
      (item.lastVerifiedStatus === 'pending' && (item.hasSubmittedAttachment || item.artifactRefId?.trim()))).length,
  };
}
