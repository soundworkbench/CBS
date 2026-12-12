import { Plugin } from '@nocobase/client';
import { WorkbenchOidcAdminSettingsForm } from './AdminSettingsForm';
import {
  CLIENT_AUTH_TYPE,
  CLIENT_SIGN_IN_LABEL,
  completeOidcExchangeOnce,
  hasOidcCompleteSignal,
  resetClientExchangeState,
} from './exchange';
import { useLayoutEffect, useSyncExternalStore } from 'react';
import organization from '../../../../org/default/organization.json';
import { WorkbenchOidcSignInButton } from './SignInButton';
import { enhanceLoginBranding, isLoginPath } from './login-branding';

export class PluginAuthOidcClient extends Plugin {
  async load(): Promise<void> {
    // Exchange one-time HttpOnly ticket before route guards run when returning from OIDC callback
    if (
      typeof window !== 'undefined' &&
      window.location &&
      hasOidcCompleteSignal(window.location.search)
    ) {
      await completeOidcExchangeOnce(this.app.apiClient);
    }

    // Own the whole login route, including the interval before publicList resolves.
    const host = this.app;
    const subscribe = (listener: () => void) => {
      const router = host.router?.router;
      if (router) return router.subscribe(listener);
      window.addEventListener('popstate', listener);
      return () => window.removeEventListener('popstate', listener);
    };
    host.addProvider?.(function LoginBrandingProvider({ children }) {
      const login = useSyncExternalStore(subscribe, () => isLoginPath(window.location.pathname), () => false);
      useLayoutEffect(() => {
        if (login) return enhanceLoginBranding(organization.brandName, organization.locale === 'zh-CN' ? '登录' : 'Sign in');
      }, [login]);
      return children;
    });

    const auth = this.app.pm?.get('auth');
    if (auth && typeof auth.registerType === 'function') {
      auth.registerType(CLIENT_AUTH_TYPE, {
        label: CLIENT_SIGN_IN_LABEL,
        title: CLIENT_SIGN_IN_LABEL,
        getAuthType: () => CLIENT_AUTH_TYPE,
        components: {
          SignInButton: WorkbenchOidcSignInButton,
          AdminSettingsForm: WorkbenchOidcAdminSettingsForm,
        },
      });
    }

    if (typeof this.app.addComponents === 'function') {
      this.app.addComponents({
        WorkbenchOidcSignInButton,
        WorkbenchOidcAdminSettingsForm,
      });
    }
  }
}

export {
  WorkbenchOidcSignInButton,
  WorkbenchOidcAdminSettingsForm,
  enhanceLoginBranding,
  completeOidcExchangeOnce,
  hasOidcCompleteSignal,
  resetClientExchangeState,
};

export default PluginAuthOidcClient;
