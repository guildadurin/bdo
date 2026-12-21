import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { auth, googleProvider } from '../lib/firebase';
import { ADMIN_EMAIL } from '../lib/guildData';

interface AuthContextValue {
  user: User | null;
  authReady: boolean;
  isAdmin: boolean;
  signingIn: boolean;
  authError: string | null;
  familyName: string;
  setFamilyName: (name: string) => void;
  signInWithGoogle: () => Promise<void>;
  logout: () => Promise<void>;
  clearAuthError: () => void;
}

const FAMILY_STORAGE_KEY = 'durin_bdo_family_name';

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [familyName, setFamilyNameState] = useState<string>(() => {
    try {
      return window.localStorage.getItem(FAMILY_STORAGE_KEY) ?? '';
    } catch {
      return '';
    }
  });

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAuthReady(true);
      if (currentUser) {
        setFamilyNameState((prev) => {
          if (prev.trim().length >= 2) return prev;
          const fallback = (currentUser.displayName ?? 'Aventureiro')
            .split(/\s+/)[0]
            .slice(0, 40);
          return fallback || 'Aventureiro';
        });
      }
    });
    return unsubscribe;
  }, []);

  const setFamilyName = (next: string) => {
    const clean = next.slice(0, 40);
    setFamilyNameState(clean);
    try {
      window.localStorage.setItem(FAMILY_STORAGE_KEY, clean);
    } catch {
      // Ignore storage quota errors
    }
  };

  const signInWithGoogle = async () => {
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (error) {
      const code = (error as { code?: string })?.code ?? '';
      if (code === 'auth/popup-closed-by-user') {
        setAuthError(null);
      } else {
        setAuthError('Não foi possível concluir o login com Google. Tente novamente.');
      }
    } finally {
      setSigningIn(false);
    }
  };

  const logout = async () => {
    setAuthError(null);
    try {
      await signOut(auth);
    } catch {
      setAuthError('Falha ao encerrar a sessão.');
    }
  };

  const isAdmin = Boolean(
    user &&
      user.emailVerified &&
      user.email?.toLowerCase() === ADMIN_EMAIL.toLowerCase()
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        authReady,
        isAdmin,
        signingIn,
        authError,
        familyName,
        setFamilyName,
        signInWithGoogle,
        logout,
        clearAuthError: () => setAuthError(null),
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth deve ser utilizado dentro de AuthProvider.');
  return ctx;
}
