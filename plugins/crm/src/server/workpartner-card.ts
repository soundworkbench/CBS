import type { DraftView } from './workpartner-service';
import { CHANGE_LABELS } from './workpartner-text';

const plain = (content: string) => ({ tag: 'plain_text', content });

export function confirmationText(draft: Omit<DraftView, 'confirmation_text'>) {
  const target = draft.candidates.find(item => item.entity_key === draft.selected_entity_key);
  return [
    target ? '跟进对象：' + target.label : '请先选择跟进对象',
    '摘要：' + draft.summary,
    draft.next_action && '下一步：' + draft.next_action,
    draft.business_changes.length > 0 && '文字涉及' + draft.business_changes.map(key => CHANGE_LABELS[key]).join('、') +
      '，仅随跟进留痕，不会修改商机',
    '确认后写入客户时间轴，三十分钟内可撤回',
  ].filter(Boolean).join('\n');
}

// Message card 2.0. The text of a member only ever goes into plain elements, where it cannot mention anybody.
export function draftCard(draft: DraftView, ownerUnionId: string) {
  const value = { tool: 'crm_commit_followup', draft_id: draft.draft_id, owner_union_id: ownerUnionId };
  const callback = (extra: Record<string, unknown>) => [{ type: 'callback', value: { ...value, ...extra } }];
  const selected = draft.selected_entity_key;
  const button = (label: string, type: string, mode: string, explicitConfirm: boolean) => ({
    tag: 'button', text: plain(label), type,
    behaviors: callback({ action: 'submit', mode, explicit_confirm: explicitConfirm, ...(selected ? { selected_entity_key: selected } : {}) }),
  });
  return {
    schema: '2.0',
    config: { update_multi: true },
    header: { title: plain('确认客户跟进'), template: 'blue' },
    body: {
      elements: [
        { tag: 'div', text: plain(draft.confirmation_text) },
        ...(draft.candidates.length > 1 ? [{
          tag: 'select_static', name: 'selected_entity_key', placeholder: plain('选择客户或商机'),
          options: draft.candidates.map(item => ({ text: plain(item.label), value: item.entity_key })),
          ...(selected ? { initial_option: selected } : {}), behaviors: callback({ action: 'select_entity' }),
        }] : []),
        button('确认提交', 'primary', 'commit', true),
        button('仅记跟进', 'default', 'followup_only', false),
        button('忽略', 'default', 'discard', false),
      ],
    },
  };
}
