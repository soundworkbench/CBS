import type { Chapter, Check } from './panels';

export type AnnualStatus = 'draft' | 'in_review' | 'locked';
export type AnnualOperation = 'submit' | 'return' | 'approve' | 'reopen';
export type AnnualTransition = { line: string; revision: number; operation: AnnualOperation; reason?: string };
export type ReviewIssue = { code: string; message: string; items?: Check['items'] };
export type TargetDifference = {
  line: string; name: string; year: number; target: number | null; total: number | null; difference: number | null;
};
export type ReviewSummary = {
  checks: Check[]; blockers: ReviewIssue[]; redFlags: ReviewIssue[]; differences: TargetDifference[];
};
export type AnnualState = {
  status: AnnualStatus; revision: number; version: number; snapshotId: string | null;
  summary: ReviewSummary | null; reason: string | null;
};
export type AnnualView = AnnualState & { canSubmit: boolean; canReview: boolean; canReopen: boolean };
export type AnnualRelease = { id: string; version: number; at: string; actor: string; sha256: string };
export type AnnualDocument = { key: string; title: string; markdown: string | null; updatedAt: string };
export type AnnualContent = {
  record: Record<string, unknown>; chapters: Chapter[]; documents: AnnualDocument[];
  sectionStatuses: Record<string, unknown>[]; ownerState: Record<string, unknown> | null;
  tables: Record<string, unknown>[];
};
export type AnnualSnapshot = AnnualRelease & { summary: ReviewSummary; content: AnnualContent };
export type AnnualTransitionResult = { applied: true; state: AnnualView } | { applied: false; summary: ReviewSummary };
