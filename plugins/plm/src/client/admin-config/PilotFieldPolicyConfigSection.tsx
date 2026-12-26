import React, { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { Button, Checkbox, CollectionView, type CollectionColumnOption } from '@soundworkbench/workbench-kit';
import {
  DEFAULT_PILOT_FIELD_POLICY, PILOT_FIELDS, PILOT_POLICY_KEY, PILOT_POSITIONS,
  normalizePilotFieldPolicy, type PilotField, type PilotFieldPolicy, type PilotPosition,
} from '../../shared/doc-rma-pilot/field-policy';
import { errorText } from '../api/feedback';
import { PlmApiError } from '../api/workbenchApi';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import { callShellConfig } from './platformConfigApi';

const labels: Record<PilotField, [string, string]> = {
  create_and_base: ['新建与基础', '新建与基础字段'],
  production_order_and_status: ['订单与状态', '生产订单编码与批次状态'],
  planned_qty: ['计划数', '计划试制数'],
  built_qty: ['实际数', '实际试制数（含分批投产）'],
  passed_qty_and_notes: ['通过与备注', '一次通过数与备注'],
  sw_versions: ['固件与镜像', '固件与镜像版本'],
  hw_version: ['硬件版本', '硬件版本'],
  mech_version: ['结构版本', '结构版本'],
  void_batch: ['软作废', '软作废'],
  manage_issues: ['关联问题', '关联试制问题'],
  register_shortage: ['登记缺料', '登记与修改缺料需求、缺口及阻塞标记'],
  update_shortage_eta: ['到料跟进', '回填采购单号、预计到料日、进度与备注'],
  apply_shortage_substitute: ['选用替代料', '选用已批准替代料'],
  urge_shortage: ['缺料催办', '催办紧急缺料'],
};

type Snapshot = { value: PilotFieldPolicy; version: number };

function readSnapshot(result: Snapshot): Snapshot {
  if (!result?.value || !Number.isSafeInteger(result.version) || result.version < 0) {
    throw new Error('未取得有效的权限配置或版本，请重新加载');
  }
  return { value: normalizePilotFieldPolicy(result.value), version: result.version };
}

export function PilotFieldPolicyConfigSection({ busy = false }: { busy?: boolean }) {
  const [draft, setDraft] = useState<Snapshot>();
  const [reload, setReload] = useState(0);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  useLayoutEffect(ensureKitRecordsStyles, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void callShellConfig<Snapshot>({
      action: 'platformConfigRuntime', method: 'GET', params: PILOT_POLICY_KEY, signal,
    }).then(result => {
      if (!signal.aborted) setDraft(readSnapshot(result));
    }).catch(err => {
      if (!signal.aborted) setError(errorText(err, '加载试制权限失败'));
    });
    return () => controller.abort();
  }, [reload]);

  const disabled = busy || saving || !draft;
  const columns = useMemo<CollectionColumnOption<PilotPosition>[]>(() => [
    {
      key: 'label', label: '岗位', primary: true, pinned: 'left', width: 116,
      render: position => <span className="font-medium" title={position.roles.join('、')}>{position.label}</span>,
    },
    ...PILOT_FIELDS.map<CollectionColumnOption<PilotPosition>>(field => {
      const [label, description] = labels[field];
      return {
        key: field, label, align: 'center', locked: true, width: label.length * 14 + 36,
        render: position => (
          <span className="inline-flex w-full items-center justify-center" title={description}>
            <Checkbox aria-label={position.label + ' · ' + description}
              checked={draft?.value[field].includes(position.key) ?? false}
              disabled={disabled || (field === 'register_shortage' && position.key === 'buyer')}
              onCheckedChange={checked => {
                setMessage('');
                setDraft(current => {
                  if (!current || disabled) return current;
                  const others = current.value[field].filter(key => key !== position.key);
                  const owners = checked === true ? [...others, position.key] : others;
                  return { ...current, value: { ...current.value, [field]: owners } };
                });
              }} />
          </span>
        ),
      };
    }),
  ], [draft, disabled]);

  async function save(payload: PilotFieldPolicy, success: string) {
    if (disabled || !draft) return;
    setSaving(true);
    setMessage('');
    setError('');
    try {
      const saved = await callShellConfig<Snapshot>({
        action: 'platformConfigChange', method: 'POST',
        data: { ...PILOT_POLICY_KEY, expectedVersion: draft.version, payload: normalizePilotFieldPolicy(payload) },
      });
      setDraft(readSnapshot(saved));
      setMessage(success);
    } catch (err) {
      setError(err instanceof PlmApiError && err.status === 409
        ? '权限配置已被其他人更新，请重新加载后再修改'
        : errorText(err, '保存试制权限失败'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="rd-config-panel grid gap-3" aria-label="样机试制字段权限">
      <div className="rd-config-row min-w-0">
        <h3 className="font-medium">样机试制字段权限</h3>
        <span className="flex-1 text-sm text-muted-foreground">{draft && 'v' + draft.version}</span>
        <Button variant="outline" disabled={disabled}
          onClick={() => void save(DEFAULT_PILOT_FIELD_POLICY, '已恢复默认试制权限')}>恢复默认</Button>
        <Button disabled={disabled} onClick={() => draft && void save(draft.value, '已保存试制权限')}>
          {saving ? '保存中…' : '保存权限'}
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">勾选后该岗位可编辑对应字段或执行操作。兼任多个岗位时，权限合并生效。恢复默认会直接保存。</p>
      <label className="inline-flex items-center gap-2 text-sm">
        <Checkbox aria-label="缺料催办同步通知飞书" disabled={disabled}
          checked={draft?.value.shortageFeishuNotifyEnabled ?? false}
          onCheckedChange={checked => {
            setMessage('');
            setDraft(current => current && !disabled
              ? { ...current, value: { ...current.value, shortageFeishuNotifyEnabled: checked === true } }
              : current);
          }} />
        缺料催办同步通知飞书
      </label>
      {error && <div role="alert" className="rd-config-row text-sm text-destructive">
        {error}
        <Button variant="outline" size="sm" disabled={busy || saving} onClick={() => {
          setDraft(undefined);
          setError('');
          setReload(n => n + 1);
        }}>重新加载</Button>
      </div>}
      {message && <p role="status" className="text-sm">{message}</p>}
      {draft ? <div className="min-w-0">
        <CollectionView<PilotPosition> label="试制岗位权限矩阵" items={PILOT_POSITIONS}
          getItemId={position => position.key} columns={columns}
          modes={['list']} defaultDisplayMode="list" tableEngine="grid" density="compact" searchable={false} />
      </div> : !error && <p role="status">正在加载试制权限…</p>}
    </section>
  );
}
