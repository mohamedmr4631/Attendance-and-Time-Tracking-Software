import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react';
import {
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  type User as FirebaseAuthUser,
} from 'firebase/auth';
import { get, onValue, ref } from 'firebase/database';
import {
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogIn,
  LogOut,
  Mail,
  RefreshCw,
} from 'lucide-react';
import { auth, db } from '../firebase';
import { SCHEMA_LIMITS, type SessionUser } from '../types/attendance';
import { mapFirebaseAuthError } from '../utils/authErrors';
import {
  hasClearUidRoleRecord,
  normalizeEmail,
  OWNER_ADMIN_EMAIL,
  resolveAppUserRole,
  type RoleResolutionSource,
} from '../utils/authRoleResolution';
import {
  getBrowserNotificationStatus,
  requestBrowserNotificationPermission,
  type BrowserNotificationStatus,
} from '../utils/notifications';
import { mapRtdbRecord, normalizeAppUser } from '../utils/rtdbHelpers';
import { PWAInstallButton } from './PWAInstallButton';

interface AuthContextValue {
  user: SessionUser | null;
  firebaseUser: FirebaseAuthUser | null;
  accounts: SessionUser[];
  accountsLoading: boolean;
  isAdmin: boolean;
  signOutUser: () => Promise<void>;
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

function mapRtdbProfileError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (
    msg.includes('permission_denied') ||
    msg.includes('PERMISSION_DENIED') ||
    msg.includes('Permission denied')
  ) {
    return 'تم تسجيل الدخول بنجاح، لكن قواعد Firebase Realtime Database ترفض قراءة بيانات المستخدم (app_users). يرجى مراجعة قواعد الأمان في لوحة Firebase.';
  }
  if (
    msg.includes('unavailable') ||
    msg.includes('offline') ||
    msg.includes('network')
  ) {
    return 'تعذر الوصول إلى Firebase Realtime Database. يرجى التحقق من اتصال الإنترنت ثم المحاولة مجدداً.';
  }
  return 'حدث خطأ أثناء قراءة صلاحيات المستخدم من Firebase Realtime Database. يرجى المحاولة مجدداً.';
}

function logRoleResolutionInDev(
  source: RoleResolutionSource,
  resolvedUser: SessionUser,
  uid: string
): void {
  if (import.meta.env.DEV) {
    console.info('[Auth Role Resolution]', {
      source,
      role: resolvedUser.role,
      uid,
      email: resolvedUser.email,
      isActive: resolvedUser.isActive,
    });
  }
}

export function FirebaseProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<FirebaseAuthUser | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [user, setUser] = useState<SessionUser | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [accounts, setAccounts] = useState<SessionUser[]>([]);
  const [accountsLoading, setAccountsLoading] = useState(false);
  const [databaseError, setDatabaseError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isResettingPassword, setIsResettingPassword] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authInfo, setAuthInfo] = useState<string | null>(null);
  const [notificationPermission, setNotificationPermission] =
    useState<BrowserNotificationStatus>(() => getBrowserNotificationStatus());

  // 1. Real Firebase Auth session state listener (onAuthStateChanged)
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (fbUser) => {
      setFirebaseUser(fbUser);
      setAuthReady(true);

      if (!fbUser) {
        setUser(null);
        setProfileLoading(false);
        setAccounts([]);
        setAccountsLoading(false);
        setDatabaseError(null);
      }
    });

    return () => unsubscribe();
  }, []);

  // 2. Resilient real-time Auth / Role Resolution:
  //    a) First read app_users/<uid> via onValue
  //    b) If missing, non-object (e.g. true / "" / null), or role not explicitly set ->
  //       fallback to scanning valid object records inside app_users (email / employeeId / username)
  //    c) Owner admin email (mohamed.mr4631@gmail.com) is always resolved as admin ("مدير النظام")
  useEffect(() => {
    if (!authReady || !firebaseUser) return;

    let cancelled = false;
    setProfileLoading(true);
    setDatabaseError(null);

    const applyResolution = async (
      uidVal: unknown,
      allUsersVal?: unknown
    ) => {
      const resolved = resolveAppUserRole({
        firebaseUser,
        uidSnapshotVal: uidVal,
        allUsersSnapshotVal: allUsersVal,
      });

      if (cancelled) return;

      logRoleResolutionInDev(resolved.source, resolved.user, firebaseUser.uid);

      if (!resolved.user.isActive) {
        setProfileLoading(false);
        setUser(null);
        setAuthError('تم تعطيل هذا الحساب من قبل المدير.');
        await signOut(auth).catch(() => {});
        return;
      }

      setUser(resolved.user);
      setProfileLoading(false);
      setDatabaseError(null);
    };

    const safelyFetchAllAppUsers = async (): Promise<unknown> => {
      try {
        const allSnap = await get(ref(db, 'app_users'));
        return allSnap.exists() ? allSnap.val() : null;
      } catch (fallbackErr) {
        if (import.meta.env.DEV) {
          console.warn(
            '[Auth Role Resolution] app_users fallback lookup skipped:',
            fallbackErr
          );
        }
        return null;
      }
    };

    const safelyFetchLegacyUidNode = async (): Promise<unknown> => {
      try {
        const legacySnap = await get(ref(db, `users/${firebaseUser.uid}`));
        return legacySnap.exists() ? legacySnap.val() : null;
      } catch {
        return null;
      }
    };

    const userNodeRef = ref(db, `app_users/${firebaseUser.uid}`);
    const unsub = onValue(
      userNodeRef,
      async (snapshot) => {
        const uidVal = snapshot.exists() ? snapshot.val() : null;

        if (hasClearUidRoleRecord(uidVal)) {
          await applyResolution(uidVal, null);
          return;
        }

        // Missing node, non-object value (true / "" / null), or missing explicit role -> fallback lookup
        const allUsersVal = await safelyFetchAllAppUsers();
        if (allUsersVal !== null) {
          await applyResolution(uidVal, allUsersVal);
          return;
        }

        const legacyUidVal = await safelyFetchLegacyUidNode();
        await applyResolution(
          hasClearUidRoleRecord(legacyUidVal) ? legacyUidVal : uidVal,
          null
        );
      },
      async (err) => {
        console.error(`RTDB app_users/${firebaseUser.uid} listener error:`, err);
        if (cancelled) return;

        // Do not let a single-node read error break login or downgrade the owner admin
        const allUsersVal = await safelyFetchAllAppUsers();
        const fbEmail = normalizeEmail(firebaseUser.email);

        if (allUsersVal !== null || fbEmail === OWNER_ADMIN_EMAIL) {
          await applyResolution(null, allUsersVal);
          return;
        }

        const legacyUidVal = await safelyFetchLegacyUidNode();
        if (hasClearUidRoleRecord(legacyUidVal)) {
          await applyResolution(legacyUidVal, null);
          return;
        }

        setProfileLoading(false);
        setDatabaseError(mapRtdbProfileError(err));
      }
    );

    return () => {
      cancelled = true;
      unsub();
    };
  }, [authReady, firebaseUser, retryKey]);

  // 3. Real-time directory listener for app_users (ONLY when verified role === 'admin')
  const isVerifiedAdmin = user?.role === 'admin';

  useEffect(() => {
    if (!authReady || !firebaseUser || !isVerifiedAdmin) {
      setAccounts([]);
      setAccountsLoading(false);
      return;
    }

    setAccountsLoading(true);
    const allUsersRef = ref(db, 'app_users');
    const unsub = onValue(
      allUsersRef,
      (snapshot) => {
        const list = mapRtdbRecord(snapshot.val(), normalizeAppUser);
        list.sort((a, b) => a.createdAt - b.createdAt);
        setAccounts(list);
        setAccountsLoading(false);
      },
      (err) => {
        console.error('RTDB app_users directory listener error:', err);
        setAccounts([]);
        setAccountsLoading(false);
      }
    );

    return () => unsub();
  }, [authReady, firebaseUser, isVerifiedAdmin]);

  const requestNotificationPermission = useCallback(async () => {
    const status = await requestBrowserNotificationPermission();
    setNotificationPermission(status);
    return status;
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthInfo(null);

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      setAuthError('يرجى إدخال البريد الإلكتروني.');
      return;
    }
    if (!SCHEMA_LIMITS.EMAIL_PATTERN.test(cleanEmail)) {
      setAuthError('صيغة البريد الإلكتروني غير صحيحة.');
      return;
    }
    if (!password) {
      setAuthError('يرجى إدخال كلمة المرور.');
      return;
    }

    setIsSubmitting(true);
    try {
      await signInWithEmailAndPassword(auth, cleanEmail, password);
      setPassword('');

      const currentStatus = getBrowserNotificationStatus();
      if (currentStatus === 'default') {
        void requestNotificationPermission();
      }
    } catch (err) {
      setAuthError(mapFirebaseAuthError(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResetPassword = async () => {
    setAuthError(null);
    setAuthInfo(null);

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !SCHEMA_LIMITS.EMAIL_PATTERN.test(cleanEmail)) {
      setAuthError(
        'يرجى كتابة بريدك الإلكتروني الصحيح أولاً لإرسال رابط إعادة تعيين كلمة المرور.'
      );
      return;
    }

    setIsResettingPassword(true);
    try {
      await sendPasswordResetEmail(auth, cleanEmail);
      setAuthInfo(
        'تم إرسال رابط إعادة تعيين كلمة المرور إلى بريدك الإلكتروني بنجاح. راجع صندوق الوارد أو الرسائل غير المرغوب فيها.'
      );
    } catch (err) {
      setAuthError(mapFirebaseAuthError(err));
    } finally {
      setIsResettingPassword(false);
    }
  };

  const signOutUser = useCallback(async () => {
    setAuthError(null);
    setAuthInfo(null);
    try {
      await signOut(auth);
    } finally {
      setUser(null);
      setAccounts([]);
      setPassword('');
    }
  }, []);

  // Gate 1: Wait for Firebase Auth initialization or live UID role resolution
  if (!authReady || (firebaseUser && (profileLoading || !user))) {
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
          {databaseError ? (
            <div className="bg-white dark:bg-[#16161a] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[4px] p-6 sm:p-8 space-y-4 shadow-xs dark:shadow-none">
              <div className="text-center pb-3 border-b border-slate-200 dark:border-[#edeff2]/[0.08]">
                <h1 className="font-display text-lg font-bold text-red-600 dark:text-red-400">
                  تنبيه اتصال قاعدة البيانات
                </h1>
              </div>
              <div
                role="alert"
                className="p-3 rounded-[2px] bg-red-50 border border-red-200 text-xs font-medium text-red-700 dark:bg-red-500/10 dark:border-red-500/30 dark:text-red-300 leading-relaxed"
              >
                {databaseError}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setRetryKey((k) => k + 1)}
                  className="flex-1 inline-flex items-center justify-center gap-2 min-h-[44px] px-4 bg-[#3b82f6] hover:bg-[#2563eb] text-white text-sm font-semibold rounded-[2px] transition-colors"
                >
                  <RefreshCw className="w-4 h-4 shrink-0" />
                  <span>إعادة المحاولة</span>
                </button>
                <button
                  type="button"
                  onClick={() => void signOutUser()}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 border border-slate-300 dark:border-[#edeff2]/[0.14] text-slate-700 dark:text-[#edeff2]/80 hover:bg-slate-100 dark:hover:bg-[#1e1e24] text-sm font-semibold rounded-[2px] transition-colors"
                >
                  <LogOut className="w-4 h-4 shrink-0" />
                  <span>خروج</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="bg-white dark:bg-[#16161a] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[4px] p-8 text-center space-y-3 shadow-xs dark:shadow-none">
              <RefreshCw className="w-6 h-6 text-[#2563eb] dark:text-[#3b82f6] animate-spin mx-auto" />
              <p className="text-sm font-semibold text-slate-800 dark:text-[#edeff2]">
                {!authReady
                  ? 'جاري التحقق من جلسة الدخول...'
                  : 'جاري التحقق من صلاحيات الحساب...'}
              </p>
              <p className="text-xs text-slate-500 dark:text-[#edeff2]/55">
                Firebase Authentication &amp; Realtime Database
              </p>
            </div>
          )}
        </main>

        <footer className="px-4 sm:px-10 py-4 bg-white dark:bg-[#0c0c0e] border-t border-slate-200 dark:border-[#edeff2]/[0.08] flex items-center justify-between font-mono text-[11px] text-slate-500 dark:text-[#edeff2]/50 transition-colors">
          <span>نظام البصمة السحابي © 2026</span>
          <span>بوابة الحضور والانصراف</span>
        </footer>
      </div>
    );
  }

  // Gate 2: Unauthenticated -> Email & Password Firebase Auth Login Screen
  if (!firebaseUser || !user) {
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
            noValidate
            className="bg-white dark:bg-[#16161a] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[4px] p-6 sm:p-8 space-y-5 shadow-xs dark:shadow-none"
          >
            <div className="text-center pb-4 border-b border-slate-200 dark:border-[#edeff2]/[0.08]">
              <h1 className="font-display text-xl font-bold text-[#2563eb] dark:text-[#3b82f6] tracking-wide">
                تسجيل الدخول
              </h1>
              <p className="text-xs text-slate-500 dark:text-[#edeff2]/65 mt-1.5">
                أدخل بريدك الإلكتروني وكلمة المرور المعتمدة من الإدارة.
              </p>
            </div>

            <div>
              <label
                htmlFor="loginEmail"
                className="block font-mono text-[11px] text-slate-600 dark:text-[#edeff2]/65 mb-2"
              >
                البريد الإلكتروني
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 dark:text-[#edeff2]/45 absolute right-3 top-1/2 -translate-y-1/2" />
                <input
                  id="loginEmail"
                  type="email"
                  dir="ltr"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  maxLength={SCHEMA_LIMITS.EMAIL_MAX}
                  autoComplete="email"
                  inputMode="email"
                  placeholder="name@company.com"
                  className="w-full h-11 pr-10 pl-3.5 text-left bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] text-sm font-mono text-slate-900 dark:text-[#edeff2] placeholder:text-slate-400 dark:placeholder:text-[#edeff2]/35 focus:border-[#3b82f6] focus:outline-none"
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
                  aria-label={
                    showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'
                  }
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
                className="p-3 rounded-[2px] bg-red-50 border border-red-200 text-xs font-medium text-red-700 dark:bg-red-500/10 dark:border-red-500/30 dark:text-red-300 leading-relaxed"
              >
                {authError}
              </div>
            )}

            {authInfo && (
              <div
                role="status"
                className="p-3 rounded-[2px] bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-700 dark:bg-[#10b981]/10 dark:border-[#10b981]/30 dark:text-[#10b981] leading-relaxed"
              >
                {authInfo}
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

            <div className="pt-1 flex items-center justify-center">
              <button
                type="button"
                disabled={isResettingPassword}
                onClick={() => void handleResetPassword()}
                className="inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-[#2563eb] dark:text-[#edeff2]/60 dark:hover:text-[#3b82f6] transition-colors disabled:opacity-50"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>
                  {isResettingPassword
                    ? 'جاري إرسال رابط الاستعادة...'
                    : 'نسيت كلمة المرور؟'}
                </span>
              </button>
            </div>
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
        firebaseUser,
        accounts,
        accountsLoading,
        isAdmin: isVerifiedAdmin,
        signOutUser,
        notificationPermission,
        requestNotificationPermission,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
