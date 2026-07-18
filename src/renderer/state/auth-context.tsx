import { type ReactNode, createContext } from 'react';
import type { AuthState } from '../../shared/ipc-types';

export interface AuthContextValue {
  authState: AuthState;
  login: (clientId: string, clientSecret: string) => Promise<{ success: boolean; error?: string }>;
  logout: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider(_props: { children: ReactNode }): ReactNode {
  throw new Error('NotImplemented: AuthProvider -- Skill 11');
}
