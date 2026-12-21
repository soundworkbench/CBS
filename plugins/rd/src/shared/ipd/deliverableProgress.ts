import type { IpdNodeDeliverable } from './types';

type Entry = Pick<IpdNodeDeliverable, 'isRequired' | 'artifactRefId' | 'lastVerifiedStatus'>;

export function deliverableProgress(items: readonly Entry[]) {
  const required = items.filter(item => item.isRequired);
  return {
    progressTotal: required.length,
    progressDone: required.filter(item => item.lastVerifiedStatus === 'pass' ||
      (item.lastVerifiedStatus !== 'block' && item.artifactRefId?.trim())).length,
  };
}
