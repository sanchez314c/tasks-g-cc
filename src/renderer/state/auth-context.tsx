import { type ReactNode, createContext, useState, useEffect, useCallback } from 'react';
import type { AuthState } from '../../shared/ipc-types';

export interface AuthContextValue {
  authState: AuthState;
  login: (clientId: string, clientSecret: string) => Promise<{ success: boolean; error?: string }>;
  logout: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider(props: { children: ReactNode }): ReactNode {
  const [authState, setAuthState] = useState<AuthState>({ status: 'unauthenticated' });

  useEffect(() => {
    // Fetch initial auth status
    void window.taskdeck.authStatus().then((result) => {
      setAuthState(
        result.authenticated
          ? { status: 'authenticated' }
          : { status: 'unauthenticated' },
      );
    });

    // Subscribe to push events -- unsubscribe on unmount (leak prevention)
    const unsub = window.taskdeck.onAuthStateChanged((data) => {
      setAuthState(data);
    });

    return unsub;
  }, []);

  const login = useCallback(
    async (clientId: string, clientSecret: string): Promise<{ success: boolean; error?: string }> => {
      const result = await window.taskdeck.authStart({ clientId, clientSecret });
      if (result.success) {
        setAuthState({ status: 'authenticated' });
      }
      return result;
    },
    [],
  );

  const logout = useCallback(async (): Promise<void> => {
    await window.taskdeck.authLogout();
    setAuthState({ status: 'unauthenticated' });
  }, []);

  return (
    <AuthContext value={{ authState, login, logout }}>
      {props.children}
    </AuthContext>
  );
}
