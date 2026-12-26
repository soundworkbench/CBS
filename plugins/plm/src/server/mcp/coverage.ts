import { preResearchTools } from './tools/pre-research';

export const MCP_DOMAIN_COVERAGE_MANIFEST = {
  domains: {
    'biz-overview': ['biz_overview_summary'],
    'biz-products': ['product_catalog_list', 'product_detail_get', 'product_versions_list', 'product_update', 'product_version_upsert'],
    'biz-growth': ['gtm_launches_list'],
    insights: ['insight_actions_list', 'insight_idea_create'],
    'plan-portfolio': ['portfolio_matrix_list'],
    'plan-roadmap': ['roadmap_list'],
    'plan-business-case': ['biz_cases_list', 'biz_case_get', 'biz_plr_list'],
    'rd-dashboard': ['plm_get_rd_dashboard'],
    projects: [
      'ipd_projects_list', 'ipd_project_detail', 'ipd_project_update', 'ipd_node_update',
      'ipd_deliverables_list', 'ipd_deliverable_upsert', 'ipd_node_attachment_upload', 'ipd_node_attachment_upload_init', 'ipd_project_context_get', 'ipd_project_context_upsert',
      'ipd_node_skills_list', 'ipd_node_skill_upsert', 'ipd_node_task_pack_get',
      'ipd_events_poll', 'ipd_event_ack',
    ],
    weekly: ['plm_standup_board_get', 'plm_standup_focus_save', 'plm_standup_item_mark'],
    tasks: [
      'ipd_tasks_list', 'ipd_task_create', 'ipd_task_update', 'ipd_member_directory_list',
      'ipd_requirements_list', 'ipd_requirement_upsert',
    ],
    risks: ['ipd_risks_list', 'ipd_risk_upsert'],
    issues: ['ipd_issues_list', 'ipd_issue_create', 'ipd_issue_transition'],
    tests: ['test_plans_list', 'test_run_record', 'ipd_rtm_and_complaints_get'],
    reviews: [
      'ipd_reviews_list', 'ipd_review_criteria_get', 'ipd_review_findings_submit',
      'ipd_prereview_checklist_toggle', 'ipd_node_attachment_read', 'ipd_node_comment_create', 'ipd_node_comments_list',
    ],
    'plan-changes': ['ipd_plan_changes_list', 'ipd_plan_change_detail', 'ipd_plan_change_draft_create'],
    schedule: ['schedule_capacity_list'],
    timesheet: ['ipd_timesheet_list', 'ipd_timesheet_log'],
    'plm-parts': ['plm_parts_search', 'eng_materials_search'],
    'plm-bom': ['plm_ebom_query', 'eng_bom_get'],
    'plm-cad': ['plm_vault_files_list'],
    'plm-ecn': ['plm_changes_list', 'plm_ecr_draft_create', 'eng_ecn_list'],
    'eng-prototypes': ['plm_prototypes_list', 'plm_pilot_rma_log'],
    'eng-certs': ['plm_certs_avl_list'],
    'eng-reuse': ['plm_reuse_list'],
    'pre-research': preResearchTools.map(tool => tool.name),
  },
  permanentlyForbidden: ['计划变更提交、审批、驳回、特批', '硬删除', '项目软删除、批量删除与回收站恢复', '权限配置', '原件下载', '密钥管理'],
} as const;
