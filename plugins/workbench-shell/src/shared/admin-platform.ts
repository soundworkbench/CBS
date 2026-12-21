export interface PlatformPlugin {
  name: string;
  kind: 'native' | 'workbench';
  enabled: boolean;
}

export interface AdminPlatformOverview {
  nativeAdminPath: '/admin';
  plugins: PlatformPlugin[];
  metrics: {
    nativeActive: number | null;
    nativeUnused: number | null;
    workbenches: number;
  };
  tables: { native: number; business: number; total: number } | null;
  capabilities: {
    title: string; titleEn: string;
    module: string;
    status: 'active' | 'installed_unused' | 'custom_supplement';
    description: string; descriptionEn: string;
  }[];
}
