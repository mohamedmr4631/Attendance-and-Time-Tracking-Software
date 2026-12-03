import React, { createContext, useCallback, useContext, useState } from 'react';
import { Eye, EyeOff, Lock, LogIn, User } from 'lucide-react';
import { SCHEMA_LIMITS, type SessionUser } from '../types/attendance';
import {
  getBrowserNotificationStatus,
  requestBrowserNotificationPermission,
  type BrowserNotificationStatus,
} from '../utils/notifications';
import { PWAInstallButton } from './PWAInstallButton';

interface AuthContextValue {
  user: SessionUser | null;
  token: string | null;
  isAdmin: boolean;
  signOutUser: () => void;
  notificationPermission: BrowserNotificationStatus;
  requestNotificationPermission: () => Promise<BrowserNotificationStatus>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function useFirebaseAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useFirebaseAuth must be used inside FirebaseProvider');
  }
  return ctx;
}

export function FirebaseProvider({ children }: { children: React.ReactNode }) {
  // Hold session token strictly in React memory (never localStorage/sessionStorage)
  const [user, setUser] = useState<SessionUser | null>(null);
  const [token, setToken] = useState<string | null>(null);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [notificationPermission, setNotificationPermission] =
    useState<BrowserNotificationStatus>(() => getBrowserNotificationStatus());

  const requestNotificationPermission = useCallback(async () => {
    const status = await requestBrowserNotificationPermission();
    setNotificationPermission(status);
    return status;
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);

    const cleanUsername = username.trim();
    if (cleanUsername.length < SCHEMA_LIMITS.USERNAME_MIN || !password) {
      setAuthError('يرجى إدخال اسم المستخدم وكلمة المرور.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: cleanUsername, password }),
      });
      const data = (await res.json()) as {
        token?: string;
        user?: SessionUser;
        error?: string;
      };

      if (!res.ok || !data.token || !data.user) {
        setAuthError(data.error ?? 'تعذر تسجيل الدخول. تحقق من البيانات.');
        return;
      }

      setToken(data.token);
      setUser(data.user);
      setPassword('');

      // Request browser notification permission right upon login
      const currentStatus = getBrowserNotificationStatus();
      if (currentStatus === 'default') {
        void requestNotificationPermission();
      }
    } catch {
      setAuthError('تعذر الاتصال بالخادم. يرجى المحاولة مجدداً.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const signOutUser = () => {
    setToken(null);
    setUser(null);
    setUsername('');
    setPassword('');
    setAuthError(null);
  };

  if (!user || !token) {
    return (
      <div className="min-h-screen bg-[#f4f6f9] dark:bg-[#0c0c0e] text-slate-900 dark:text-[#edeff2] flex flex-col justify-between transition-colors">
        <header className="px-4 sm:px-10 py-5 bg-white dark:bg-[#0c0c0e] border-b border-slate-200 dark:border-[#edeff2]/[0.08] flex items-center justify-between gap-4 transition-colors">
          <span className="font-display text-lg font-bold tracking-wider text-slate-900 dark:text-[#edeff2] whitespace-nowrap shrink-0">
            نظام البصمة السحابي
          </span>
          <div className="flex items-center gap-4 shrink-0">
            <PWAInstallButton />
            <span className="hidden sm:inline font-mono text-[11px] tracking-wider text-slate-500 dark:text-[#edeff2]/55 whitespace-nowrap shrink-0">
              بوابة الحضور والانصراف
            </span>
          </div>
        </header>

        <main className="w-full max-w-md mx-auto my-auto px-4 py-8 sm:py-12">
          <form
            onSubmit={handleLogin}
            className="bg-white dark:bg-[#16161a] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[4px] p-6 sm:p-8 space-y-5 shadow-xs dark:shadow-none"
          >
            <div className="text-center pb-4 border-b border-slate-200 dark:border-[#edeff2]/[0.08]">
              <h1 className="font-display text-xl font-bold text-[#2563eb] dark:text-[#3b82f6] tracking-wide">
                تسجيل الدخول
              </h1>
              <p className="text-xs text-slate-500 dark:text-[#edeff2]/65 mt-1.5">
                أدخل اسم المستخدم وكلمة المرور المحددين من الإدارة.
              </p>
            </div>

            <div>
              <label
                htmlFor="loginUsername"
                className="block font-mono text-[11px] text-slate-600 dark:text-[#edeff2]/65 mb-2"
              >
                اسم المستخدم
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 dark:text-[#edeff2]/45 absolute right-3 top-1/2 -translate-y-1/2" />
                <input
                  id="loginUsername"
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  maxLength={SCHEMA_LIMITS.USERNAME_MAX}
                  autoComplete="username"
                  placeholder="أدخل اسم المستخدم"
                  className="w-full h-11 pr-10 pl-3.5 bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] text-sm text-slate-900 dark:text-[#edeff2] placeholder:text-slate-400 dark:placeholder:text-[#edeff2]/35 focus:border-[#3b82f6] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="loginPassword"
                className="block font-mono text-[11px] text-slate-600 dark:text-[#edeff2]/65 mb-2"
              >
                كلمة المرور
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 dark:text-[#edeff2]/45 absolute right-3 top-1/2 -translate-y-1/2" />
                <input
                  id="loginPassword"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  maxLength={SCHEMA_LIMITS.PASSWORD_MAX}
                  autoComplete="current-password"
                  placeholder="أدخل كلمة المرور"
                  className="w-full h-11 pr-10 pl-10 bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] text-sm font-mono text-slate-900 dark:text-[#edeff2] placeholder:text-slate-400 dark:placeholder:text-[#edeff2]/35 focus:border-[#3b82f6] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700 dark:text-[#edeff2]/50 dark:hover:text-[#edeff2] rounded-[2px]"
                >
                  {showPassword ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            {authError && (
              <div
                role="alert"
                className="p-3 rounded-[2px] bg-red-50 border border-red-200 text-xs font-medium text-red-700 dark:bg-red-500/10 dark:border-red-500/30 dark:text-red-300"
              >
                {authError}
              </div>
            )}

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full inline-flex items-center justify-center gap-2 min-h-[44px] px-5 bg-[#3b82f6] hover:bg-[#2563eb] disabled:opacity-60 text-white text-sm font-semibold rounded-[2px] transition-colors"
            >
              <LogIn className="w-4 h-4 shrink-0" />
              <span>{isSubmitting ? 'جاري التحقق...' : 'دخول إلى النظام'}</span>
            </button>
          </form>
        </main>

        <footer className="px-4 sm:px-10 py-4 bg-white dark:bg-[#0c0c0e] border-t border-slate-200 dark:border-[#edeff2]/[0.08] flex items-center justify-between font-mono text-[11px] text-slate-500 dark:text-[#edeff2]/50 transition-colors">
          <span>نظام البصمة السحابي © 2026</span>
          <span>بوابة الحضور والانصراف</span>
        </footer>
      </div>
    );
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        isAdmin: user.role === 'admin',
        signOutUser,
        notificationPermission,
        requestNotificationPermission,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
