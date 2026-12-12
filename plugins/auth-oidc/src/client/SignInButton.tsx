import { signInColors } from "./theme.tokens";
import React, { useEffect, useState } from 'react';
import { Alert, Button } from 'antd';
import { useAPIClient, type AuthenticatorRecord } from '@nocobase/client';
import {
  buildLoginRedirectUrl,
  CLIENT_SIGN_IN_LABEL,
  completeOidcExchangeOnce,
  hasOidcCompleteSignal,
} from './exchange';

export interface WorkbenchOidcSignInButtonProps {
  authenticator?: AuthenticatorRecord;
}

const KNOWN_ERROR_MESSAGES: Record<string, string> = {
  access_denied: '您取消了飞书统一认证授权，请重试。',
  oidc_error: '统一认证返回异常，请稍后重试。',
  invalid_request: '认证请求参数无效，请联系管理员检查配置。',
  server_error: '统一认证服务暂时不可用，请稍后重试。',
};

function readUrlErrorCode(): string | null {
  if (typeof window === 'undefined' || !window.location?.search) return null;
  const params = new URLSearchParams(window.location.search);
  const code = params.get('oidc_error');
  if (!code) return null;
  return KNOWN_ERROR_MESSAGES[code] || '飞书统一认证登录失败，请稍后重试或联系管理员。';
}

const FeishuShieldIcon: React.FC = () => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    aria-hidden="true"
    style={{ display: 'inline-block', verticalAlign: '-2px', marginRight: 8 }}
  >
    <path
      d="M12 2L4 5.5V11.5C4 16.7 7.4 21.3 12 22.8C16.6 21.3 20 16.7 20 11.5V5.5L12 2Z"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
    />
    <path
      d="M8.5 12.2L10.9 14.6L15.8 9.6"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

export const WorkbenchOidcSignInButton: React.FC<WorkbenchOidcSignInButtonProps> = ({
  authenticator,
}) => {
  const api = useAPIClient();
  const [exchanging, setExchanging] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(() => readUrlErrorCode());

  useEffect(() => {
    if (typeof window === 'undefined' || !window.location) return;
    if (!hasOidcCompleteSignal(window.location.search)) return;

    let cancelled = false;
    setExchanging(true);
    completeOidcExchangeOnce(api).then((result) => {
      if (cancelled) return;
      setExchanging(false);
      if (!result.ok && result.errorMessage) {
        setErrorMsg(result.errorMessage);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [api]);

  const publicOpts = authenticator?.options?.public;
  const label =
    (typeof publicOpts?.buttonTitle === 'string' && publicOpts.buttonTitle.trim()) ||
    authenticator?.title ||
    CLIENT_SIGN_IN_LABEL;

  const handleClick = () => {
    if (typeof window === 'undefined' || !window.location) return;
    const target = buildLoginRedirectUrl(window.location.search);
    window.location.assign(target);
  };

  return (
    <div style={{ width: '100%' }}>
      {errorMsg ? (
        <Alert
          type="error"
          showIcon
          message={errorMsg}
          style={{ marginBottom: 12, textAlign: 'left' }}
        />
      ) : null}
      <Button
        block
        size="large"
        loading={exchanging}
        onClick={handleClick}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        style={{
          backgroundColor: hovered ? signInColors.hover : signInColors.base,
          borderColor: hovered ? signInColors.hover : signInColors.base,
          color: signInColors.text,
          fontWeight: 600,
          height: 44,
          borderRadius: 8,
          boxShadow: '0 4px 12px rgba(23, 0, 87, 0.22)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          transition: 'background-color 180ms ease, border-color 180ms ease',
        }}
      >
        <FeishuShieldIcon />
        <span>{exchanging ? '正在完成飞书认证登录…' : label}</span>
      </Button>
    </div>
  );
};
