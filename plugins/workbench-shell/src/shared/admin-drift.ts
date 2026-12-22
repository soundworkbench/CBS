export type DriftType = 'departed_with_access' | 'service_overprivileged' | 'ghost_or_unnamed'
  | 'cross_dept_drift' | 'mcp_denied_spike' | 'exception_expiring';

export interface DriftFinding {
  subject: string;
  department: string;
  type: DriftType;
  permissions: string[];
  risk: 'high' | 'medium' | 'low';
}

export interface RoleException {
  id: string;
  subject: string;
  roleName: string;
  expiresAt: string;
  updatedAt: string;
  expiring: boolean;
}

export interface AdminDriftAudit {
  metrics: {
    totalUsers: number;
    compliantUsers: number;
    complianceRate: number;
    highCount: number;
    mediumCount: number;
    lowCount: number;
    expiringExceptions: number;
  };
  items: DriftFinding[];
  exceptions: RoleException[];
}
