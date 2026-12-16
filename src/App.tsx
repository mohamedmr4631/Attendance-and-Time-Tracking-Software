import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  get,
  onValue,
  ref,
  serverTimestamp,
  set,
  update,
} from 'firebase/database';
import { Bell, BellRing, CheckCircle2, X, XCircle } from 'lucide-react';
import { AdminDashboard } from './components/AdminDashboard';
import { EmployeeTerminal } from './components/EmployeeTerminal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FirebaseProvider, useFirebaseAuth } from './components/FirebaseProvider';
import { LogsView } from './components/LogsView';
import { OfflineIndicator } from './components/OfflineIndicator';
import { TopBar } from './components/TopBar';
import { db, handleDatabaseError, OperationType } from './firebase';
import { ThemeProvider } from './hooks/useTheme';
import {
  DEFAULT_HR_POLICY,
  SCHEMA_LIMITS,
  type AppTab,
  type AttendanceLog,
  type AttendanceRequest,
  type Branch,
  type BranchSettings,
  type BreakRequest,
  type Employee,
} from './types/attendance';
import { getAttendanceRequestTypeLabelAr } from './utils/attendanceMetrics';
import {
  formatTimestampAr,
  getOrCreateDeviceId,
  hashEmployeePin,
  playNotificationChime,
} from './utils/crypto';
import { showBrowserNotification } from './utils/notifications';
import {
  mapRtdbRecord,
  normalizeAttendanceLog,
  normalizeAttendanceRequest,
  normalizeBranch,
  normalizeBranchSettings,
  normalizeBreakRequest,
  normalizeEmployee,
} from './utils/rtdbHelpers';

const DEFAULT_BRANCH_SETTINGS: BranchSettings = {
  allowedIp: '',
  branchName: 'الفرع الرئيسي',
  shiftStart: DEFAULT_HR_POLICY.SHIFT_START,
  graceMinutes: DEFAULT_HR_POLICY.GRACE_MINUTES,
  maxBreakMinutes: DEFAULT_HR_POLICY.MAX_BREAK_MINUTES,
  targetDailyHours: DEFAULT_HR_POLICY.TARGET_DAILY_HOURS,
};

function AttendanceWorkspace() {
  const {
    user,
    isAdmin,
    signOutUser,
    notificationPermission,
    requestNotificationPermission,
  } = useFirebaseAuth();
  const [activeTab, setActiveTab] = useState<AppTab>(() =>
    isAdmin ? 'admin' : 'employee'
  );
  const [deviceId] = useState(() => getOrCreateDeviceId());
  const [notifBannerDismissed, setNotifBannerDismissed] = useState(false);

  const [currentIp, setCurrentIp] = useState('');
  const [ipLoading, setIpLoading] = useState(true);
  const [ipError, setIpError] = useState(false);

  const [branchSettings, setBranchSettings] = useState<BranchSettings>(
    DEFAULT_BRANCH_SETTINGS
  );
  const [branches, setBranches] = useState<Branch[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [employeesLoading, setEmployeesLoading] = useState(true);
  const [logs, setLogs] = useState<AttendanceLog[]>([]);
  const [logsLoading, setLogsLoading] = useState(true);
  const [breakRequests, setBreakRequests] = useState<BreakRequest[]>([]);
  const [attendanceRequests, setAttendanceRequests] = useState<AttendanceRequest[]>([]);
  const [asyncError, setAsyncError] = useState<Error | null>(null);
  const seenNotifIdsRef = useRef<Set<string>>(new Set());

  if (asyncError) {
    throw asyncError;
  }

  const detectIp = useCallback(async () => {
    setIpLoading(true);
    setIpError(false);
    try {
      const res = await fetch('https://api.ipify.org?format=json');
      if (!res.ok) throw new Error('IP lookup failed');
      const data = (await res.json()) as { ip?: string };
      setCurrentIp(data.ip ?? '');
    } catch {
      setIpError(true);
      setCurrentIp('');
    } finally {
      setIpLoading(false);
    }
  }, []);

  useEffect(() => {
    void detectIp();
  }, [detectIp]);

  // Ensure non-admin employee's linked record exists in Realtime Database
  useEffect(() => {
    if (!user || isAdmin) return;
    const empRef = ref(db, `employees/${user.employeeId}`);
    void (async () => {
      try {
        const snap = await get(empRef);
        if (!snap.exists()) {
          const defaultPinHash = await hashEmployeePin(user.employeeId, '0000');
          await set(empRef, {
            name: user.username.slice(0, SCHEMA_LIMITS.EMP_NAME_MAX),
            roleTitle: (user.roleTitle || 'موظف').slice(0, SCHEMA_LIMITS.ROLE_TITLE_MAX),
            pinHash: defaultPinHash,
            status: 'out',
            deviceId: null,
            lastCheckIn: null,
            lastBreakStart: null,
            totalBreakMs: 0,
            isActive: true,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      } catch (err) {
        try {
          handleDatabaseError(err, OperationType.WRITE, `employees/${user.employeeId}`);
        } catch (wrapped) {
          setAsyncError(
            wrapped instanceof Error ? wrapped : new Error(String(wrapped))
          );
        }
      }
    })();
  }, [user, isAdmin]);

  // Real-time branch settings listener (onValue)
  useEffect(() => {
    if (!user) return;
    const branchRef = ref(db, 'settings/branch');
    const unsub = onValue(
      branchRef,
      async (snap) => {
        if (snap.exists()) {
          setBranchSettings(
            normalizeBranchSettings(snap.val() as Record<string, unknown>)
          );
        } else if (isAdmin) {
          try {
            await set(branchRef, {
              allowedIp: '',
              branchName: 'الفرع الرئيسي',
              shiftStart: DEFAULT_HR_POLICY.SHIFT_START,
              graceMinutes: DEFAULT_HR_POLICY.GRACE_MINUTES,
              maxBreakMinutes: DEFAULT_HR_POLICY.MAX_BREAK_MINUTES,
              targetDailyHours: DEFAULT_HR_POLICY.TARGET_DAILY_HOURS,
              updatedAt: serverTimestamp(),
              updatedBy: user.id,
            });
          } catch (err) {
            try {
              handleDatabaseError(err, OperationType.CREATE, 'settings/branch');
            } catch (wrapped) {
              setAsyncError(
                wrapped instanceof Error ? wrapped : new Error(String(wrapped))
              );
            }
          }
        }
      },
      (err) => {
        try {
          handleDatabaseError(err, OperationType.GET, 'settings/branch');
        } catch (wrapped) {
          setAsyncError(
            wrapped instanceof Error ? wrapped : new Error(String(wrapped))
          );
        }
      }
    );

    return () => unsub();
  }, [user, isAdmin]);

  // Real-time multi-branch configurations & shifts listener (onValue)
  useEffect(() => {
    if (!user) return;
    const branchesRef = ref(db, 'branches');
    const unsub = onValue(
      branchesRef,
      (snapshot) => {
        const list = mapRtdbRecord(snapshot.val(), normalizeBranch);
        list.sort((a, b) => a.name.localeCompare(b.name, 'ar'));
        setBranches(list);
      },
      (err) => {
        try {
          handleDatabaseError(err, OperationType.LIST, 'branches');
        } catch (wrapped) {
          setAsyncError(
            wrapped instanceof Error ? wrapped : new Error(String(wrapped))
          );
        }
      }
    );

    return () => unsub();
  }, [user]);

  // Real-time employees directory listener (admin sees all; employee sees only own record)
  useEffect(() => {
    if (!user) return;
    setEmployeesLoading(true);

    if (isAdmin) {
      const empRef = ref(db, 'employees');
      const unsub = onValue(
        empRef,
        (snapshot) => {
          const all = mapRtdbRecord(snapshot.val(), normalizeEmployee);
          setEmployees(all);
          setEmployeesLoading(false);
        },
        (err) => {
          setEmployeesLoading(false);
          try {
            handleDatabaseError(err, OperationType.LIST, 'employees');
          } catch (wrapped) {
            setAsyncError(
              wrapped instanceof Error ? wrapped : new Error(String(wrapped))
            );
          }
        }
      );

      return () => unsub();
    }

    const ownEmpRef = ref(db, `employees/${user.employeeId}`);
    const unsub = onValue(
      ownEmpRef,
      (snapshot) => {
        if (snapshot.exists() && typeof snapshot.val() === 'object') {
          const own = normalizeEmployee(
            user.employeeId,
            snapshot.val() as Record<string, unknown>
          );
          setEmployees(own.isActive ? [own] : []);
        } else {
          setEmployees([]);
        }
        setEmployeesLoading(false);
      },
      (err) => {
        setEmployeesLoading(false);
        try {
          handleDatabaseError(
            err,
            OperationType.GET,
            `employees/${user.employeeId}`
          );
        } catch (wrapped) {
          setAsyncError(
            wrapped instanceof Error ? wrapped : new Error(String(wrapped))
          );
        }
      }
    );

    return () => unsub();
  }, [user, isAdmin]);

  // Real-time attendance logs listener (onValue)
  useEffect(() => {
    if (!user) return;
    setLogsLoading(true);

    const logsRef = ref(db, 'attendance_logs');
    const unsub = onValue(
      logsRef,
      (snapshot) => {
        const all = mapRtdbRecord(snapshot.val(), normalizeAttendanceLog);
        const filtered = isAdmin
          ? all
          : all.filter((l) => l.employeeId === user.employeeId);
        filtered.sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0));
        setLogs(filtered.slice(0, 50));
        setLogsLoading(false);
      },
      (err) => {
        setLogsLoading(false);
        try {
          handleDatabaseError(err, OperationType.LIST, 'attendance_logs');
        } catch (wrapped) {
          setAsyncError(
            wrapped instanceof Error ? wrapped : new Error(String(wrapped))
          );
        }
      }
    );

    return () => unsub();
  }, [user, isAdmin]);

  // Real-time break permission requests listener (onValue)
  useEffect(() => {
    if (!user) return;

    const reqRef = ref(db, 'break_requests');
    const unsub = onValue(
      reqRef,
      (snapshot) => {
        const all = mapRtdbRecord(snapshot.val(), normalizeBreakRequest);
        const list = isAdmin
          ? all
          : all.filter((r) => r.employeeId === user.employeeId);
        list.sort((a, b) => (b.requestedAt ?? 0) - (a.requestedAt ?? 0));
        const recentList = list.slice(0, 50);

        recentList.forEach((req) => {
          if (
            req.employeeId === user.employeeId &&
            !req.notified &&
            (req.status === 'approved' || req.status === 'rejected') &&
            !seenNotifIdsRef.current.has(req.id)
          ) {
            seenNotifIdsRef.current.add(req.id);
            if (req.status === 'approved') {
              playNotificationChime();
              void showBrowserNotification({
                title: 'تمت الموافقة على طلب البريك',
                body: `وافق المدير (${req.reviewedBy ?? 'الإدارة'}) على استراحتك — بدأ وقت البريك الآن.`,
                tag: `break-${req.id}`,
              });
            } else {
              void showBrowserNotification({
                title: 'تم رفض طلب البريك',
                body: `قام المدير (${req.reviewedBy ?? 'الإدارة'}) برفض طلب البريك في هذا الوقت.`,
                tag: `break-${req.id}`,
              });
            }
          }
        });

        setBreakRequests(recentList);
      },
      (err) => {
        try {
          handleDatabaseError(err, OperationType.LIST, 'break_requests');
        } catch (wrapped) {
          setAsyncError(
            wrapped instanceof Error ? wrapped : new Error(String(wrapped))
          );
        }
      }
    );

    return () => unsub();
  }, [user, isAdmin]);

  // Real-time missed punch, permission & leave requests listener (onValue)
  useEffect(() => {
    if (!user) return;

    const reqRef = ref(db, 'attendance_requests');
    const unsub = onValue(
      reqRef,
      (snapshot) => {
        const all = mapRtdbRecord(snapshot.val(), normalizeAttendanceRequest);
        const list = isAdmin
          ? all
          : all.filter((r) => r.employeeId === user.employeeId);
        list.sort((a, b) => (b.requestedAt ?? 0) - (a.requestedAt ?? 0));
        const recentList = list.slice(0, 50);

        recentList.forEach((req) => {
          const key = `att_${req.id}`;
          if (
            req.employeeId === user.employeeId &&
            !req.notified &&
            (req.status === 'approved' || req.status === 'rejected') &&
            !seenNotifIdsRef.current.has(key)
          ) {
            seenNotifIdsRef.current.add(key);
            const typeLabel = getAttendanceRequestTypeLabelAr(req.type);
            if (req.status === 'approved') {
              playNotificationChime();
              void showBrowserNotification({
                title: `تمت الموافقة: ${typeLabel}`,
                body: `وافق المدير (${req.reviewedBy ?? 'الإدارة'}) على طلبك بتاريخ ${req.targetDate}.`,
                tag: key,
              });
            } else {
              void showBrowserNotification({
                title: `تم رفض الطلب: ${typeLabel}`,
                body: `قام المدير (${req.reviewedBy ?? 'الإدارة'}) برفض طلبك بتاريخ ${req.targetDate}.`,
                tag: key,
              });
            }
          }
        });

        setAttendanceRequests(recentList);
      },
      (err) => {
        try {
          handleDatabaseError(err, OperationType.LIST, 'attendance_requests');
        } catch (wrapped) {
          setAsyncError(
            wrapped instanceof Error ? wrapped : new Error(String(wrapped))
          );
        }
      }
    );

    return () => unsub();
  }, [user, isAdmin]);

  const unreadNotifications = useMemo(() => {
    if (!user) return [];
    return breakRequests.filter(
      (r) =>
        r.employeeId === user.employeeId &&
        !r.notified &&
        (r.status === 'approved' || r.status === 'rejected')
    );
  }, [breakRequests, user]);

  const unreadAttendanceNotifications = useMemo(() => {
    if (!user) return [];
    return attendanceRequests.filter(
      (r) =>
        r.employeeId === user.employeeId &&
        !r.notified &&
        (r.status === 'approved' || r.status === 'rejected')
    );
  }, [attendanceRequests, user]);

  const pendingBreakCount = useMemo(
    () =>
      breakRequests.filter((r) => r.status === 'pending').length +
      attendanceRequests.filter((r) => r.status === 'pending').length,
    [breakRequests, attendanceRequests]
  );

  const handleAcknowledgeNotification = async (reqId: string) => {
    try {
      await update(ref(db, `break_requests/${reqId}`), {
        notified: true,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      try {
        handleDatabaseError(err, OperationType.UPDATE, `break_requests/${reqId}`);
      } catch (wrapped) {
        setAsyncError(
          wrapped instanceof Error ? wrapped : new Error(String(wrapped))
        );
      }
    }
  };

  const handleAcknowledgeAttendanceNotification = async (reqId: string) => {
    try {
      await update(ref(db, `attendance_requests/${reqId}`), {
        notified: true,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      try {
        handleDatabaseError(err, OperationType.UPDATE, `attendance_requests/${reqId}`);
      } catch (wrapped) {
        setAsyncError(
          wrapped instanceof Error ? wrapped : new Error(String(wrapped))
        );
      }
    }
  };

  if (!user) return null;

  const effectiveTab: AppTab = isAdmin
    ? 'admin'
    : activeTab === 'admin'
      ? 'employee'
      : activeTab;

  const hasBanners =
    (notificationPermission === 'default' && !notifBannerDismissed) ||
    unreadNotifications.length > 0 ||
    unreadAttendanceNotifications.length > 0;

  return (
    <div className="min-h-screen bg-[#f4f6f9] dark:bg-[#0c0c0e] text-slate-900 dark:text-[#edeff2] flex flex-col pb-safe transition-colors">
      <TopBar
        activeTab={effectiveTab}
        onTabChange={setActiveTab}
        isAdmin={isAdmin}
        username={user.username}
        pendingBreakCount={pendingBreakCount}
        onSignOut={signOutUser}
      />

      {hasBanners && (
        <div className="w-full px-4 sm:px-6 lg:px-10 pt-3 space-y-2">
          {notificationPermission === 'default' && !notifBannerDismissed && (
            <div className="bg-white dark:bg-[#16161a] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[4px] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-[#edeff2]/80">
                <Bell className="w-4 h-4 text-[#2563eb] dark:text-[#3b82f6] shrink-0" />
                <span>
                  فعّل إشعارات المتصفح لتصلك تنبيهات الموافقة على طلب البريك فوراً على سطح المكتب أو الجوال.
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void requestNotificationPermission()}
                  className="px-3 py-1.5 bg-[#3b82f6] hover:bg-[#2563eb] text-white text-xs font-semibold rounded-[2px] transition-colors whitespace-nowrap"
                >
                  تفعيل الإشعارات
                </button>
                <button
                  type="button"
                  onClick={() => setNotifBannerDismissed(true)}
                  aria-label="إغلاق تنبيه الإشعارات"
                  className="p-1.5 text-slate-400 hover:text-slate-700 dark:text-[#edeff2]/45 dark:hover:text-[#edeff2] rounded-[2px] transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {unreadNotifications.map((notif) => {
            const isApproved = notif.status === 'approved';
            return (
              <div
                key={notif.id}
                role="alert"
                className={`rounded-[4px] border p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-4 ${
                  isApproved
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-950 dark:bg-[#10b981]/10 dark:border-[#10b981]/30 dark:text-[#edeff2]'
                    : 'bg-red-50 border-red-200 text-red-950 dark:bg-red-500/10 dark:border-red-500/30 dark:text-[#edeff2]'
                }`}
              >
                <div className="flex items-start gap-3">
                  {isApproved ? (
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-[#10b981] mt-0.5 shrink-0" />
                  ) : (
                    <XCircle className="w-5 h-5 text-red-600 dark:text-red-400 mt-0.5 shrink-0" />
                  )}
                  <div>
                    <div className="flex items-center gap-2 text-sm font-bold">
                      <BellRing className="w-4 h-4 shrink-0" />
                      <span>
                        {isApproved
                          ? 'إشعار موافقة: تم التصديق على طلب البريك'
                          : 'إشعار: تم رفض طلب البريك'}
                      </span>
                    </div>
                    <p className="text-xs mt-1 text-slate-600 dark:text-[#edeff2]/75">
                      {isApproved
                        ? `وافق المدير (${notif.reviewedBy ?? 'الإدارة'}) على استراحتك — بدأ وقت البريك الآن (${
                            notif.reviewedAt
                              ? formatTimestampAr(notif.reviewedAt)
                              : ''
                          }).`
                        : `قام المدير (${notif.reviewedBy ?? 'الإدارة'}) برفض طلب البريك في هذا الوقت.`}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => void handleAcknowledgeNotification(notif.id)}
                  className={`px-4 py-1.5 text-xs font-semibold rounded-[2px] transition-colors whitespace-nowrap shrink-0 ${
                    isApproved
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white dark:bg-[#10b981] dark:hover:bg-emerald-600 dark:text-[#0c0c0e]'
                      : 'bg-red-600 hover:bg-red-700 text-white'
                  }`}
                >
                  تم الاطلاع
                </button>
              </div>
            );
          })}

          {unreadAttendanceNotifications.map((notif) => {
            const isApproved = notif.status === 'approved';
            const typeLabel = getAttendanceRequestTypeLabelAr(notif.type);
            return (
              <div
                key={`att_${notif.id}`}
                role="alert"
                className={`rounded-[4px] border p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-4 ${
                  isApproved
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-950 dark:bg-[#10b981]/10 dark:border-[#10b981]/30 dark:text-[#edeff2]'
                    : 'bg-red-50 border-red-200 text-red-950 dark:bg-red-500/10 dark:border-red-500/30 dark:text-[#edeff2]'
                }`}
              >
                <div className="flex items-start gap-3">
                  {isApproved ? (
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-[#10b981] mt-0.5 shrink-0" />
                  ) : (
                    <XCircle className="w-5 h-5 text-red-600 dark:text-red-400 mt-0.5 shrink-0" />
                  )}
                  <div>
                    <div className="flex items-center gap-2 text-sm font-bold">
                      <BellRing className="w-4 h-4 shrink-0" />
                      <span>
                        {isApproved
                          ? `تمت الموافقة: ${typeLabel}`
                          : `تم رفض الطلب: ${typeLabel}`}
                      </span>
                    </div>
                    <p className="text-xs mt-1 text-slate-600 dark:text-[#edeff2]/75">
                      {isApproved
                        ? `وافق المدير (${notif.reviewedBy ?? 'الإدارة'}) على طلبك ليوم ${notif.targetDate}${
                            notif.targetTime ? ` الساعة ${notif.targetTime}` : ''
                          }.`
                        : `قام المدير (${notif.reviewedBy ?? 'الإدارة'}) برفض الطلب المقدم ليوم ${notif.targetDate}.`}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => void handleAcknowledgeAttendanceNotification(notif.id)}
                  className={`px-4 py-1.5 text-xs font-semibold rounded-[2px] transition-colors whitespace-nowrap shrink-0 ${
                    isApproved
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white dark:bg-[#10b981] dark:hover:bg-emerald-600 dark:text-[#0c0c0e]'
                      : 'bg-red-600 hover:bg-red-700 text-white'
                  }`}
                >
                  تم الاطلاع
                </button>
              </div>
            );
          })}
        </div>
      )}

      {effectiveTab === 'admin' && isAdmin ? (
        <main className="flex-1 w-full flex flex-col">
          <AdminDashboard
            currentUser={user}
            employees={employees}
            employeesLoading={employeesLoading}
            branchSettings={branchSettings}
            branches={branches}
            currentIp={currentIp}
            breakRequests={breakRequests}
            attendanceRequests={attendanceRequests}
            logs={logs}
            logsLoading={logsLoading}
          />
        </main>
      ) : (
        <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
          {effectiveTab === 'employee' && !isAdmin && (
            <EmployeeTerminal
              currentUser={user}
              employees={employees}
              employeesLoading={employeesLoading}
              branchSettings={branchSettings}
              branches={branches}
              currentIp={currentIp}
              ipLoading={ipLoading}
              ipError={ipError}
              onRefreshIp={() => void detectIp()}
              deviceId={deviceId}
              recentLogs={logs}
              logsLoading={logsLoading}
              breakRequests={breakRequests}
              attendanceRequests={attendanceRequests}
            />
          )}

          {effectiveTab === 'logs' && !isAdmin && (
            <LogsView logs={logs} logsLoading={logsLoading} isAdmin={isAdmin} />
          )}
        </main>
      )}

      <footer className="px-4 sm:px-10 py-3.5 border-t border-slate-200 dark:border-[#edeff2]/[0.08] bg-white dark:bg-[#0c0c0e] flex items-center justify-between font-mono text-[11px] text-slate-500 dark:text-[#edeff2]/50 transition-colors">
        <span>نظام البصمة السحابي © 2026</span>
        <span>بوابة الحضور والانصراف</span>
      </footer>
    </div>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <ErrorBoundary>
        <FirebaseProvider>
          <AttendanceWorkspace />
        </FirebaseProvider>
        <OfflineIndicator />
      </ErrorBoundary>
    </ThemeProvider>
  );
}
