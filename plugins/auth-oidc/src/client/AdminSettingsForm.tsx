import React, { useEffect, useState } from 'react';
import { Alert, Descriptions, Space, Tag, Typography } from 'antd';
import { useAPIClient } from '@nocobase/client';
import { CLIENT_AUTH_TYPE, CLIENT_LOGIN_PATH, CLIENT_STATUS_RESOURCE } from './exchange';

interface OidcStatusData {
  authenticatorName: string;
  configured: boolean;
  allowlistConfigured: boolean;
  loginPath: string;
  callbackUrl: string;
  exchangePath: string;
  statusPath: string;
}

export const WorkbenchOidcAdminSettingsForm: React.FC = () => {
  const api = useAPIClient();
  const [status, setStatus] = useState<OidcStatusData | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    let active = true;
    api
      .request<Record<string, unknown>>({
        url: CLIENT_STATUS_RESOURCE,
        method: 'get',
      })
      .then((res) => {
        if (!active) return;
        const raw = (res?.data ?? {}) as Record<string, unknown>;
        const payload =
          raw && typeof raw.data === 'object' && raw.data !== null
            ? (raw.data as unknown as OidcStatusData)
            : (raw as unknown as OidcStatusData);
        setStatus(payload);
      })
      .catch(() => {
        if (!active) return;
        setLoadFailed(true);
      });
    return () => {
      active = false;
    };
  }, [api]);

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Alert
        type={status?.configured && status?.allowlistConfigured ? 'success' : 'warning'}
        showIcon
        message="统一认证（OIDC）由服务端环境变量驱动（Fail-Closed）"
        description="客户端密钥由服务端配置。登录依据环境白名单与数据库白名单，任一适用的停用规则优先。"
      />

      {loadFailed ? (
        <Alert type="error" showIcon message="无法读取统一认证运行状态" />
      ) : (
        <Descriptions bordered size="small" column={1}>
          <Descriptions.Item label="认证器标识">
            <Typography.Text code>{status?.authenticatorName || CLIENT_AUTH_TYPE}</Typography.Text>
          </Descriptions.Item>
          <Descriptions.Item label="OIDC 密钥状态">
            {status ? (
              <Tag color={status.configured ? 'green' : 'red'}>
                {status.configured ? '已配置' : '未配置（Fail-Closed）'}
              </Tag>
            ) : (
              <Tag>检测中…</Tag>
            )}
          </Descriptions.Item>
          <Descriptions.Item label="白名单准入状态">
            {status ? (
              <Tag color={status.allowlistConfigured ? 'green' : 'red'}>
                {status.allowlistConfigured ? '已启用白名单' : '白名单为空（已默认拒绝）'}
              </Tag>
            ) : (
              <Tag>检测中…</Tag>
            )}
          </Descriptions.Item>
          <Descriptions.Item label="回调地址 (redirect_uri)">
            <Typography.Text code copyable>
              {status?.callbackUrl || CLIENT_LOGIN_PATH.replace(/:login$/, ':callback')}
            </Typography.Text>
          </Descriptions.Item>
          <Descriptions.Item label="登录入口">
            <Typography.Text code>{status?.loginPath || CLIENT_LOGIN_PATH}</Typography.Text>
          </Descriptions.Item>
        </Descriptions>
      )}
    </Space>
  );
};
