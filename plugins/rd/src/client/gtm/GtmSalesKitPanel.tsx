import { errorText } from '../api/feedback';
import { Checkbox } from '@soundworkbench/workbench-kit/patterns';
import { Textarea } from '@soundworkbench/workbench-kit/patterns';
import { RdSelect } from '../ui/RdSelect';
import React, { useCallback, useEffect, useId, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  FileCheck,
  Lock,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
} from 'lucide-react';
import {
  countSalesKitWords,
  evaluateOnePagerWordCount,
  GTM_AUDIENCE_SCOPE_LABELS,
  GTM_AUDIENCE_SCOPES,
  GTM_SALES_KIT_APPROVAL_STATUS_LABELS,
  GTM_SALES_KIT_TYPE_LABELS,
  GTM_SALES_KIT_TYPES,
  GTM_TARGET_ROLE_LABELS,
  GTM_TARGET_ROLES,
  type GtmAudienceScope,
  type GtmSalesKitApprovalStatus,
  type GtmSalesKitRecord,
  type GtmSalesKitType,
  type GtmTargetRole,
} from '../../shared/gtm/index';
import { GtmApiError, type GtmApiClient } from './gtmApi';
import { gtmStyles as styles, gtmButton, gtmChip, gtmGrid, gtmNotice, type GtmTone } from './gtmStyles';

export interface GtmSalesKitPanelProps {
  api: GtmApiClient;
  canWrite?: boolean;
  productId?: string | number | null;
  onDataChanged?: () => void;
}

const APPROVAL_BADGE_TONES: Record<GtmSalesKitApprovalStatus, GtmTone> = {
  draft: 'neutral',
  in_review: 'warning',
  published: 'success',
  superseded: 'neutral',
};

export const GtmSalesKitPanel: React.FC<GtmSalesKitPanelProps> = ({
  api,
  canWrite = true,
  productId,
  onDataChanged,
}) => {
  const productScopeId =
    productId !== undefined && productId !== null && String(productId).trim()
      ? String(productId).trim()
      : undefined;
  const [kits, setKits] = useState<GtmSalesKitRecord[]>([]);
  const [internalFaqLockedCount, setInternalFaqLockedCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<GtmSalesKitType | ''>('');

  const [createOpen, setCreateOpen] = useState(false);
  const [kitCode, setKitCode] = useState('');
  const [kitType, setKitType] = useState<GtmSalesKitType>('one_pager');
  const [targetRoles, setTargetRoles] = useState<GtmTargetRole[]>(['sales', 'presales_fae']);
  const [title, setTitle] = useState('');
  const [summaryContent, setSummaryContent] = useState('');
  const [audienceScope, setAudienceScope] = useState<GtmAudienceScope>('customer');
  const [externalShareAllowed, setExternalShareAllowed] = useState(true);
  const [versionLabel, setVersionLabel] = useState('v1.0');
  const [validateDraft, setValidateDraft] = useState(false);
  const [conflictingCode, setConflictingCode] = useState<string | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const fieldId = useId();

  const fieldErrors = {
    kit_code: !kitCode.trim() ? '请输入工具包编码'
      : kitCode.trim() === conflictingCode ? '工具包编码已存在' : '',
    title: !title.trim() ? '请输入工具包标题' : '',
    summary_content: !summaryContent.trim() ? '请输入正文' : '',
    target_roles: !targetRoles.length ? '请选择至少一个受众角色' : '',
  };
  type FieldName = keyof typeof fieldErrors;
  const fieldAttrs = (field: FieldName) => ({
    name: field,
    'aria-invalid': validateDraft && Boolean(fieldErrors[field]),
    'aria-describedby': validateDraft && fieldErrors[field] ? `${fieldId}-${field}` : undefined,
  });
  const fieldError = (field: FieldName) => validateDraft && fieldErrors[field] && (
    <small id={`${fieldId}-${field}`} role="alert" style={styles.dangerText}>{fieldErrors[field]}</small>
  );

  const draftWordCount = countSalesKitWords(summaryContent);
  const draftOnePagerGuidance =
    kitType === 'one_pager' ? evaluateOnePagerWordCount(draftWordCount) : null;

  const loadKits = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await api.listSalesKits({
        kit_type: typeFilter || undefined,
        ...(productScopeId ? { product_tree_node_id: productScopeId } : {}),
      });
      setKits(res.items);
      setInternalFaqLockedCount(res.internal_faq_locked_count);
    } catch (err) {
      setErrorMsg(errorText(err, '加载六五六销售工具包失败'));
    } finally {
      setLoading(false);
    }
  }, [api, typeFilter, productScopeId]);

  useEffect(() => {
    void loadKits();
  }, [loadKits]);

  const handleSelectKitType = (nextType: GtmSalesKitType) => {
    setKitType(nextType);
    if (nextType === 'internal_faq') {
      setAudienceScope('internal_only');
      setExternalShareAllowed(false);
    }
  };

  const toggleRole = (role: GtmTargetRole) => {
    setTargetRoles((prev) =>
      prev.includes(role) ? prev.filter((r) => r !== role) : [...prev, role],
    );
  };

  const handleCreate = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busyId === -1) return;
    const form = e.currentTarget;
    setValidateDraft(true);
    setCreateError(null);
    const invalidField = (Object.keys(fieldErrors) as FieldName[]).find((field) => fieldErrors[field]);
    if (invalidField) {
      form.querySelector<HTMLElement>(invalidField === 'target_roles' ? '[role="checkbox"]' : `[name="${invalidField}"]`)?.focus();
      return;
    }
    setBusyId(-1);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      await api.upsertSalesKit({
        kit_code: kitCode.trim(),
        kit_type: kitType,
        target_roles_json: targetRoles,
        title: title.trim(),
        summary_content: summaryContent.trim(),
        audience_scope: kitType === 'internal_faq' ? 'internal_only' : audienceScope,
        external_share_allowed: kitType === 'internal_faq' ? false : externalShareAllowed,
        version_label: versionLabel.trim() || 'v1.0',
      });
      setKitCode('');
      setTitle('');
      setSummaryContent('');
      setValidateDraft(false);
      setConflictingCode(null);
      setCreateOpen(false);
      await loadKits();
      onDataChanged?.();
    } catch (err) {
      if (err instanceof GtmApiError && err.code === 'DUPLICATE_KIT_CODE') {
        setConflictingCode(kitCode.trim());
        form.querySelector<HTMLElement>('[name="kit_code"]')?.focus();
      } else {
        setCreateError(errorText(err, '保存销售工具包失败'));
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleTransition = async (
    kit: GtmSalesKitRecord,
    targetStatus: GtmSalesKitApprovalStatus,
  ) => {
    setBusyId(kit.id);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      await api.publishSalesKit({
        id: kit.id,
        expected_lock_version: kit.lock_version,
        target_status: targetStatus,
      });
      setNoticeMsg(`工具包「${kit.kit_code}」已流转至 ${GTM_SALES_KIT_APPROVAL_STATUS_LABELS[targetStatus]}`);
      await loadKits();
      onDataChanged?.();
    } catch (err) {
      setErrorMsg(errorText(err, '审批流转失败'));
    } finally {
      setBusyId(null);
    }
  };

  const handleExportCheck = async (kit: GtmSalesKitRecord) => {
    setBusyId(kit.id);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await api.checkSalesKitExport(kit.id);
      setNoticeMsg(res.watermark_notice);
    } catch (err) {
      setErrorMsg(errorText(err, '外发合规核验未通过'));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div style={styles.stack} data-gtm-panel="gtm-sales-kit">
      <div style={styles.card}>
        <div style={styles.split}>
          <div>
            <h2 style={styles.panelTitle}>
              <BookOpen style={styles.panelIcon} />
              销售工具包
            </h2>
          </div>
          <div style={styles.row}>
            <span style={gtmChip('danger')}>
              <Lock style={styles.icon} />
              内部 FAQ 锁定 {internalFaqLockedCount} 份
            </span>
            <button
              type="button"
              onClick={() => void loadKits()}
              style={gtmButton()}
            >
              <RefreshCw style={styles.icon} />
              刷新
            </button>
            {canWrite && <button
              type="button"
              data-gtm-kit-new-btn="true"
              disabled={busyId === -1}
              onClick={() => setCreateOpen((v) => !v)}
              style={gtmButton('primary')}
            >
              <Plus style={styles.icon} />
              新建工具包
            </button>}
          </div>
        </div>

        {/* 6-Type Matrix Filter Strip */}
        <div style={styles.filterRow}>
          <button
            type="button"
            onClick={() => setTypeFilter('')}
            style={gtmButton(typeFilter === '' ? 'primary' : 'neutral')}
          >
            全部
          </button>
          {GTM_SALES_KIT_TYPES.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTypeFilter(t)}
              style={gtmButton(typeFilter === t ? 'primary' : t === 'internal_faq' ? 'danger' : 'neutral')}
            >
              {GTM_SALES_KIT_TYPE_LABELS[t]}
            </button>
          ))}
        </div>

        {errorMsg && (
          <div
            role="alert"
            style={{ ...gtmNotice('danger'), marginTop: 12 }}
          >
            <AlertTriangle style={styles.alertIcon} />
            <span>{errorMsg}</span>
          </div>
        )}
        {noticeMsg && (
          <div style={{ ...gtmNotice('success'), marginTop: 12 }}>
            <CheckCircle2 style={styles.alertIcon} />
            <span>{noticeMsg}</span>
          </div>
        )}

        {canWrite && createOpen && (
          <form
            onSubmit={handleCreate}
            style={styles.form}
          >
            <div style={styles.fields}>
              <label style={styles.stack}>
                编码
                <input type="text" value={kitCode} maxLength={64} {...fieldAttrs('kit_code')}
                  onChange={(e) => setKitCode(e.target.value)} placeholder="如 KIT-2624-OP-01" style={styles.control} />
                {fieldError('kit_code')}
              </label>
              <RdSelect
                aria-label="选择工具包类型"
                value={kitType}
                onValueChange={(nextValue) => handleSelectKitType(nextValue as GtmSalesKitType)}
                style={styles.control}
                options={GTM_SALES_KIT_TYPES.map((t) => ({ value: t, label: GTM_SALES_KIT_TYPE_LABELS[t] }))}
              />
              <label style={styles.stack}>
                标题
                <input type="text" value={title} maxLength={255} {...fieldAttrs('title')}
                  onChange={(e) => setTitle(e.target.value)} placeholder="工具包标题" style={styles.control} />
                {fieldError('title')}
              </label>
              <input
                type="text"
                value={versionLabel}
                onChange={(e) => setVersionLabel(e.target.value)}
                placeholder="版本（如 v1.0）"
                style={styles.control}
              />
            </div>

            {kitType === 'config_quote' && (
              <div style={gtmNotice('warning')}>
                合规提示：标准配置与目录价指引仅允许公开目录价区间与标准选配编码，严禁录入采购成本底价或供应商实采价。
              </div>
            )}

            <label style={styles.stack}>
              正文
              <Textarea rows={4} value={summaryContent} maxLength={20000} {...fieldAttrs('summary_content')}
                onChange={(e) => setSummaryContent(e.target.value)}
                placeholder="输入工具包核心内容摘要（销售一纸禅建议控制在 300–500 字）..." style={styles.textarea} />
              {fieldError('summary_content')}
            </label>

            {draftOnePagerGuidance && (
              <div
                data-gtm-one-pager-meter="true"
                style={gtmNotice(draftOnePagerGuidance.status === 'optimal' ? 'success' : 'warning')}
              >
                销售一纸禅字数仪表：{draftOnePagerGuidance.message}
              </div>
            )}

            <div style={styles.commands} role="group" aria-label="受众角色">
              {GTM_TARGET_ROLES.map((role) => (
                <label
                  key={role}
                  style={styles.roleChoice}
                >
                  <Checkbox
                    {...fieldAttrs('target_roles')}
                    checked={targetRoles.includes(role)}
                    onCheckedChange={() => toggleRole(role)}
                  />
                  <span>{GTM_TARGET_ROLE_LABELS[role]}</span>
                </label>
              ))}
              {fieldError('target_roles')}
            </div>

            {createError && <div role="alert" style={gtmNotice('danger')}>{createError}</div>}
            <div style={styles.split}>
              <div style={styles.commands}>
                <RdSelect
                  aria-label="选择受众范围"
                  aria-describedby={kitType === 'internal_faq' ? `${fieldId}-internal-faq` : undefined}
                  disabled={kitType === 'internal_faq'}
                  value={kitType === 'internal_faq' ? 'internal_only' : audienceScope}
                  onValueChange={(nextValue) => {
                    const nextScope = nextValue as GtmAudienceScope;
                    setAudienceScope(nextScope);
                    if (nextScope === 'internal_only') setExternalShareAllowed(false);
                  }}
                  style={styles.control}
                  options={GTM_AUDIENCE_SCOPES.map((sc) => ({ value: sc, label: `受众：${GTM_AUDIENCE_SCOPE_LABELS[sc]}` }))}
                />
                <label style={styles.inline}>
                  <Checkbox
                    disabled={kitType === 'internal_faq' || audienceScope === 'internal_only'}
                    checked={kitType === 'internal_faq' ? false : externalShareAllowed}
                    onCheckedChange={(next) => setExternalShareAllowed(next === true)}
                  />
                  <span>允许受控外发</span>
                </label>
                {kitType === 'internal_faq' && (
                  <span id={`${fieldId}-internal-faq`} style={gtmNotice('danger')}>
                    <ShieldAlert style={styles.alertIcon} />内部 FAQ 仅限内部，严禁外发客户或渠道。
                  </span>
                )}
              </div>
              <button
                type="submit"
                disabled={busyId === -1}
                style={gtmButton('primary', busyId === -1)}
              >
                保存工具包草稿
              </button>
            </div>
          </form>
        )}
      </div>

      {loading && kits.length === 0 ? (
        <div style={styles.empty}>
          正在加载销售工具包...
        </div>
      ) : kits.length === 0 ? (
        <div style={styles.empty}>
          暂无工具包记录，点击右上角「新建工具包」创建六五六销售使能资料。
        </div>
      ) : (
        <div style={gtmGrid(380)}>
          {kits.map((kit) => {
            const isInternalFaq = kit.kit_type === 'internal_faq';
            return (
              <article
                key={kit.id}
                data-gtm-kit-card={kit.kit_code}
                style={styles.card}
              >
                <div style={styles.topSplit}>
                  <div style={styles.compact}>
                    <div style={styles.wrap}>
                      <span style={styles.code}>
                        {kit.kit_code}
                      </span>
                      <span style={styles.pill}>
                        {GTM_SALES_KIT_TYPE_LABELS[kit.kit_type]}
                      </span>
                      <span
                        style={gtmChip(APPROVAL_BADGE_TONES[kit.approval_status])}
                      >
                        {GTM_SALES_KIT_APPROVAL_STATUS_LABELS[kit.approval_status]}
                      </span>
                      <span style={styles.small}>{kit.version_label}</span>
                    </div>
                    <h3 style={styles.itemTitle}>{kit.title}</h3>
                  </div>

                  {isInternalFaq ? (
                    <span
                      data-gtm-internal-faq-badge="true"
                      style={gtmChip('danger')}
                    >
                      <ShieldAlert style={styles.icon} />
                      严禁外发客户
                    </span>
                  ) : (
                    <span style={styles.pill}>
                      {GTM_AUDIENCE_SCOPE_LABELS[kit.audience_scope]}
                    </span>
                  )}
                </div>

                <p style={styles.summaryText}>
                  {kit.summary_content}
                </p>

                {kit.one_pager_guidance && (
                  <div
                    data-gtm-one-pager-guidance={kit.one_pager_guidance.status}
                    style={{ ...gtmNotice(kit.one_pager_guidance.status === 'optimal' ? 'success' : 'warning'), marginTop: 8 }}
                  >
                    一纸禅字数核验：{kit.one_pager_guidance.message}
                  </div>
                )}

                <div style={styles.meta}>
                  <span>适用角色：</span>
                  {kit.target_roles_json.map((role) => (
                    <span
                      key={role}
                      style={styles.pill}
                    >
                      {GTM_TARGET_ROLE_LABELS[role] ?? role}
                    </span>
                  ))}
                  <span style={styles.autoMargin}>字数 {kit.word_count}</span>
                </div>

                <div style={styles.footer}>
                  <span style={styles.caption}>
                    创建人 #{kit.created_by_user_id}
                    {kit.reviewer_user_id ? ` · 评审发布人 #${kit.reviewer_user_id}` : ' · 发布须满足 SoD'}
                  </span>
                  <div style={styles.wrap}>
                    {canWrite && kit.approval_status === 'draft' && (
                      <button
                        type="button"
                        disabled={busyId === kit.id}
                        onClick={() => void handleTransition(kit, 'in_review')}
                        style={gtmButton('warning', busyId === kit.id)}
                      >
                        <Send style={styles.icon} />
                        提交评审
                      </button>
                    )}
                    {canWrite && kit.approval_status === 'in_review' && (
                      <button
                        type="button"
                        data-gtm-kit-publish-btn={kit.kit_code}
                        disabled={busyId === kit.id}
                        onClick={() => void handleTransition(kit, 'published')}
                        style={gtmButton('primary', busyId === kit.id)}
                      >
                        <FileCheck style={styles.icon} />
                        评审通过并发布
                      </button>
                    )}
                    {kit.approval_status === 'published' && (
                      <>
                        <button
                          type="button"
                          disabled={busyId === kit.id || isInternalFaq}
                          onClick={() => void handleExportCheck(kit)}
                          style={gtmButton('accent', busyId === kit.id || isInternalFaq)}
                        >
                          {isInternalFaq ? '内部 FAQ 禁外发' : '外发合规核验'}
                        </button>
                        {canWrite && (
                          <button
                            type="button"
                            disabled={busyId === kit.id}
                            onClick={() => void handleTransition(kit, 'superseded')}
                            style={gtmButton('neutral', busyId === kit.id)}
                          >
                            设为已取代
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
