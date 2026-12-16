import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { get, onValue, ref, set } from 'firebase/database';
import {
  Eye,
  EyeOff,
  Lock,
  LogIn,
  RefreshCw,
  ShieldCheck,
  User,
} from 'lucide-react';
import { db } from '../firebase';
import {
  SCHEMA_LIMITS,
  type SessionUser,
  type StoredAppUser,
} from '../types/attendance';
import {
  generateSafeId,
  hashUserPassword,
  normalizeUsername,
  verifyUserPassword,
} from '../utils/crypto';
import {
  getBrowserNotificationStatus,
  requestBrowserNotificationPermission,
  type BrowserNotificationStatus,
} from '../utils/notifications';
import { mapRtdbRecord, normalizeAppUser } from '../utils/rtdbHelpers';
import { PWAInstallButton } from './PWAInstallButton';

interface AuthContextValue {
  user: SessionUser | null;
  accounts: SessionUser[];
  accountsLoading: boolean;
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

function toSessionUser(record: StoredAppUser): SessionUser {
  return {
    id: record.id,
    username: record.username,
    role: record.role,
    roleTitle: record.roleTitle,
    employeeId: record.employeeId,
    isActive: record.isActive,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function mapRtdbAuthError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (
    msg.includes('permission_denied') ||
    msg.includes('PERMISSION_DENIED') ||
    msg.includes('Permission denied')
  ) {
    return 'قاعدة بيانات Firebase Realtime Database ترفض الوصول حالياً. يرجى مراجعة قواعد الأمان (Realtime Database Rules) في مشروع Firebase.';
  }
  if (
    msg.includes('unavailable') ||
    msg.includes('offline') ||
    msg.includes('network')
  ) {
    return 'تعذر الوصول إلى Firebase Realtime Database. يرجى التحقق من اتصال الإنترنت ثم المحاولة مجدداً.';
  }
  return 'حدث خطأ أثناء الاتصال بقاعدة بيانات Firebase Realtime Database. يرجى المحاولة مجدداً.';
}

export function FirebaseProvider({ children }: { children: React.ReactNode }) {
  // Hold active session strictly in React memory (never localStorage/sessionStorage)
  const [user, setUser] = useState<SessionUser | null>(null);
  const [storedAccounts, setStoredAccounts] = useState<StoredAppUser[]>([]);
  const [accountsLoading, setAccountsLoading] = useState(true);
  const [databaseError, setDatabaseError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [notificationPermission, setNotificationPermission] =
    useState<BrowserNotificationStatus>(() => getBrowserNotificationStatus());

  // Real-time Firebase Realtime Database listener (onValue) for app_users
  useEffect(() => {
    setAccountsLoading(true);
    setDatabaseError(null);

    const usersRef = ref(db, 'app_users');
    const unsub = onValue(
      usersRef,
      (snapshot) => {
        const list = mapRtdbRecord(snapshot.val(), normalizeAppUser);
        list.sort((a, b) => a.createdAt - b.createdAt);
        setStoredAccounts(list);
        setAccountsLoading(false);
        setDatabaseError(null);
      },
      (err) => {
        console.error('RTDB app_users listener error:', err);
        setAccountsLoading(false);
        setDatabaseError(mapRtdbAuthError(err));
      }
    );

    return () => unsub();
  }, [retryKey]);

  // Keep signed-in session synchronized in real time with Realtime Database changes
  useEffect(() => {
    if (!user || accountsLoading) return;
    const liveMatch = storedAccounts.find((a) => a.id === user.id);
    if (!liveMatch || !liveMatch.isActive) {
      setUser(null);
      setAuthError('تم تعطيل أو حذف هذا الحساب من قبل المدير.');
      return;
    }
    if (
      liveMatch.username !== user.username ||
      liveMatch.role !== user.role ||
      liveMatch.roleTitle !== user.roleTitle ||
      liveMatch.employeeId !== user.employeeId ||
      liveMatch.updatedAt !== user.updatedAt
    ) {
      setUser(toSessionUser(liveMatch));
    }
  }, [storedAccounts, accountsLoading, user]);

  const publicAccounts = useMemo(
    () => storedAccounts.map(toSessionUser),
    [storedAccounts]
  );

  const requestNotificationPermission = useCallback(async () => {
    const status = await requestBrowserNotificationPermission();
    setNotificationPermission(status);
    return status;
  }, []);

  const isFirstRunSetup =
    !accountsLoading && !databaseError && storedAccounts.length === 0;

  const handleFirstRunSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);

    const cleanUsername = normalizeUsername(username).slice(
      0,
      SCHEMA_LIMITS.USERNAME_MAX
    );
    if (cleanUsername.length < SCHEMA_LIMITS.USERNAME_MIN) {
      setAuthError('اسم المستخدم يجب أن يكون حرفين على الأقل.');
      return;
    }
    if (
      password.length < SCHEMA_LIMITS.PASSWORD_MIN ||
      password.length > SCHEMA_LIMITS.PASSWORD_MAX
    ) {
      setAuthError(
        `كلمة المرور يجب أن تكون بين ${SCHEMA_LIMITS.PASSWORD_MIN} و ${SCHEMA_LIMITS.PASSWORD_MAX} أحرف.`
      );
      return;
    }
    if (password !== confirmPassword) {
      setAuthError('كلمتا المرور غير متطابقتين.');
      return;
    }

    setIsSubmitting(true);
    try {
      // Double-check RTDB before creating initial admin
      const existingSnap = await get(ref(db, 'app_users'));
      if (existingSnap.exists()) {
        const existingList = mapRtdbRecord(existingSnap.val(), normalizeAppUser);
        if (existingList.length > 0) {
          setAuthError('تم إعداد حساب المدير مسبقاً. يرجى تسجيل الدخول بحسابك.');
          return;
        }
      }

      const now = Date.now();
      const userId = generateSafeId('usr');
      const employeeId = generateSafeId('emp');
      const passwordHash = await hashUserPassword(password);

      const newAdminDoc: Omit<StoredAppUser, 'id'> = {
        username: cleanUsername,
        usernameLower: cleanUsername.toLowerCase(),
        role: 'admin',
        roleTitle: 'مدير النظام',
        employeeId,
        passwordHash,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      };

      await set(ref(db, `app_users/${userId}`), newAdminDoc);

      setUser(toSessionUser({ id: userId, ...newAdminDoc }));
      setPassword('');
      setConfirmPassword('');

      const currentStatus = getBrowserNotificationStatus();
      if (currentStatus === 'default') {
        void requestNotificationPermission();
      }
    } catch (err) {
      setAuthError(mapRtdbAuthError(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);

    const cleanUsername = normalizeUsername(username);
    if (cleanUsername.length < SCHEMA_LIMITS.USERNAME_MIN || !password) {
      setAuthError('يرجى إدخال اسم المستخدم وكلمة المرور.');
      return;
    }

    setIsSubmitting(true);
    try {
      const targetLower = cleanUsername.toLowerCase();
      let matched = storedAccounts.find(
        (u) => u.usernameLower === targetLower
      );

      // Direct RTDB lookup fallback
      if (!matched) {
        const snap = await get(ref(db, 'app_users'));
        if (snap.exists()) {
          const allUsers = mapRtdbRecord(snap.val(), normalizeAppUser);
          matched = allUsers.find((u) => u.usernameLower === targetLower);
        }
      }

      if (!matched || !matched.passwordHash) {
        setAuthError('اسم المستخدم أو كلمة المرور غير صحيحة.');
        return;
      }

      const validPassword = await verifyUserPassword(
        password,
        matched.passwordHash
      );
      if (!validPassword) {
        setAuthError('اسم المستخدم أو كلمة المرور غير صحيحة.');
        return;
      }

      if (!matched.isActive) {
        setAuthError('تم تعطيل هذا الحساب من قبل المدير.');
        return;
      }

      setUser(toSessionUser(matched));
      setPassword('');

      const currentStatus = getBrowserNotificationStatus();
      if (currentStatus === 'default') {
        void requestNotificationPermission();
      }
    } catch (err) {
      setAuthError(mapRtdbAuthError(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const signOutUser = () => {
    setUser(null);
    setUsername('');
    setPassword('');
    setConfirmPassword('');
    setAuthError(null);
  };

  if (!user) {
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
          {accountsLoading ? (
            <div className="bg-white dark:bg-[#16161a] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[4px] p-8 text-center space-y-3 shadow-xs dark:shadow-none">
              <RefreshCw className="w-6 h-6 text-[#2563eb] dark:text-[#3b82f6] animate-spin mx-auto" />
              <p className="text-sm font-semibold text-slate-800 dark:text-[#edeff2]">
                جاري الاتصال بقاعدة البيانات اللحظية...
              </p>
              <p className="text-xs text-slate-500 dark:text-[#edeff2]/55">
                Firebase Realtime Database — مزامنة فورية
              </p>
            </div>
          ) : databaseError ? (
            <div className="bg-white dark:bg-[#16161a] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[4px] p-6 sm:p-8 space-y-4 shadow-xs dark:shadow-none">
              <div className="text-center pb-3 border-b border-slate-200 dark:border-[#edeff2]/[0.08]">
                <h1 className="font-display text-lg font-bold text-red-600 dark:text-red-400">
                  تنبيه اتصال Realtime Database
                </h1>
              </div>
              <div
                role="alert"
                className="p-3 rounded-[2px] bg-red-50 border border-red-200 text-xs font-medium text-red-700 dark:bg-red-500/10 dark:border-red-500/30 dark:text-red-300 leading-relaxed"
              >
                {databaseError}
              </div>
              <button
                type="button"
                onClick={() => setRetryKey((k) => k + 1)}
                className="w-full inline-flex items-center justify-center gap-2 min-h-[44px] px-5 bg-[#3b82f6] hover:bg-[#2563eb] text-white text-sm font-semibold rounded-[2px] transition-colors"
              >
                <RefreshCw className="w-4 h-4 shrink-0" />
                <span>إعادة المحاولة</span>
              </button>
            </div>
          ) : isFirstRunSetup ? (
            <form
              onSubmit={handleFirstRunSetup}
              className="bg-white dark:bg-[#16161a] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[4px] p-6 sm:p-8 space-y-5 shadow-xs dark:shadow-none"
            >
              <div className="text-center pb-4 border-b border-slate-200 dark:border-[#edeff2]/[0.08]">
                <div className="inline-flex items-center justify-center w-10 h-10 rounded-[4px] bg-[#3b82f6]/10 text-[#2563eb] dark:text-[#3b82f6] mb-2">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <h1 className="font-display text-xl font-bold text-[#2563eb] dark:text-[#3b82f6] tracking-wide">
                  إعداد حساب المدير الرئيسي
                </h1>
                <p className="text-xs text-slate-500 dark:text-[#edeff2]/65 mt-1.5 leading-relaxed">
                  قاعدة البيانات اللحظية جاهزة وفارغة. أنشئ حساب المدير الأول الآن ثم أضف الموظفين من لوحة التحكم.
                </p>
              </div>

              <div>
                <label
                  htmlFor="setupUsername"
                  className="block font-mono text-[11px] text-slate-600 dark:text-[#edeff2]/65 mb-2"
                >
                  اسم المدير
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-400 dark:text-[#edeff2]/45 absolute right-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="setupUsername"
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    maxLength={SCHEMA_LIMITS.USERNAME_MAX}
                    autoComplete="username"
                    placeholder="مثال: محمد رجب"
                    className="w-full h-11 pr-10 pl-3.5 bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] text-sm text-slate-900 dark:text-[#edeff2] placeholder:text-slate-400 dark:placeholder:text-[#edeff2]/35 focus:border-[#3b82f6] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="setupPassword"
                  className="block font-mono text-[11px] text-slate-600 dark:text-[#edeff2]/65 mb-2"
                >
                  كلمة المرور
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 dark:text-[#edeff2]/45 absolute right-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="setupPassword"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    maxLength={SCHEMA_LIMITS.PASSWORD_MAX}
                    autoComplete="new-password"
                    placeholder="4 أحرف على الأقل"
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

              <div>
                <label
                  htmlFor="setupConfirmPassword"
                  className="block font-mono text-[11px] text-slate-600 dark:text-[#edeff2]/65 mb-2"
                >
                  تأكيد كلمة المرور
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 dark:text-[#edeff2]/45 absolute right-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="setupConfirmPassword"
                    type={showPassword ? 'text' : 'password'}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    maxLength={SCHEMA_LIMITS.PASSWORD_MAX}
                    autoComplete="new-password"
                    placeholder="أعد إدخال كلمة المرور"
                    className="w-full h-11 pr-10 pl-3.5 bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] text-sm font-mono text-slate-900 dark:text-[#edeff2] placeholder:text-slate-400 dark:placeholder:text-[#edeff2]/35 focus:border-[#3b82f6] focus:outline-none"
                  />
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
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>
                  {isSubmitting
                    ? 'جاري الحفظ في Realtime Database...'
                    : 'حفظ حساب المدير والدخول'}
                </span>
              </button>
            </form>
          ) : (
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
          )}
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
        accounts: publicAccounts,
        accountsLoading,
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
