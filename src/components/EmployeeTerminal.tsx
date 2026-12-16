import { useEffect, useMemo, useState } from 'react';
import {
  push,
  ref,
  serverTimestamp,
  set,
  update,
} from 'firebase/database';
import {
  AlertCircle,
  CalendarPlus,
  CheckCircle2,
  Clock,
  Coffee,
  Eye,
  EyeOff,
  FileCheck2,
  Hourglass,
  LogIn,
  LogOut,
  UserCheck,
  X,
} from 'lucide-react';
import { db, handleDatabaseError, OperationType } from '../firebase';
import {
  DEFAULT_HR_POLICY,
  SCHEMA_LIMITS,
  type AttendanceAction,
  type AttendanceLog,
  type AttendanceRequest,
  type AttendanceRequestType,
  type Branch,
  type BranchSettings,
  type BreakRequest,
  type Employee,
  type SessionUser,
} from '../types/attendance';
import {
  computeLiveEmployeeInsights,
  getAttendanceRequestStatusLabelAr,
  getAttendanceRequestTypeLabelAr,
  toLocalDateInput,
} from '../utils/attendanceMetrics';
import {
  formatDurationAr,
  formatTimestampAr,
  getActionLabelAr,
  hashEmployeePin,
} from '../utils/crypto';
import {
  verifyEmployeeLocation,
  type LocationVerificationResult,
} from '../utils/location';
import { StatusText } from './StatusText';

interface EmployeeTerminalProps {
  currentUser: SessionUser;
  employees: Employee[];
  employeesLoading: boolean;
  branchSettings: BranchSettings;
  branches: Branch[];
  currentIp: string;
  ipLoading: boolean;
  ipError: boolean;
  onRefreshIp: () => void;
  deviceId: string;
  recentLogs: AttendanceLog[];
  logsLoading: boolean;
  breakRequests: BreakRequest[];
  attendanceRequests: AttendanceRequest[];
}

export function EmployeeTerminal({
  currentUser,
  employees,
  employeesLoading,
  branchSettings,
  branches,
  currentIp,
  deviceId,
  recentLogs,
  logsLoading,
  breakRequests,
  attendanceRequests,
}: EmployeeTerminalProps) {
  const isAdmin = currentUser.role === 'admin';
  const [selectedEmpId, setSelectedEmpId] = useState(currentUser.employeeId);
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [breakReason, setBreakReason] = useState('');
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [submittingAction, setSubmittingAction] = useState<
    AttendanceAction | 'request_break' | null
  >(null);
  const [geoChecking, setGeoChecking] = useState(false);
  const [selectedBranchId, setSelectedBranchId] = useState('');
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [asyncError, setAsyncError] = useState<Error | null>(null);

  // Secondary modal for missed punch / permission / leave requests
  const [requestsModalOpen, setRequestsModalOpen] = useState(false);
  const [reqType, setReqType] = useState<AttendanceRequestType>('missed_check_out');
  const [reqDate, setReqDate] = useState(() => toLocalDateInput(new Date()));
  const [reqTime, setReqTime] = useState('17:00');
  const [reqReason, setReqReason] = useState('');
  const [reqSubmitting, setReqSubmitting] = useState(false);
  const [reqFeedback, setReqFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  if (asyncError) {
    throw asyncError;
  }

  useEffect(() => {
    const timer = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const activeEmployees = useMemo(
    () =>
      employees
        .filter((e) => e.isActive)
        .sort((a, b) => a.name.localeCompare(b.name, 'ar')),
    [employees]
  );

  const effectiveEmpId = isAdmin ? selectedEmpId : currentUser.employeeId;

  const selectedEmp = useMemo(
    () => activeEmployees.find((e) => e.id === effectiveEmpId) ?? null,
    [activeEmployees, effectiveEmpId]
  );

  const pendingBreakReq = useMemo(
    () =>
      selectedEmp
        ? breakRequests.find(
            (r) => r.employeeId === selectedEmp.id && r.status === 'pending'
          ) ?? null
        : null,
    [breakRequests, selectedEmp]
  );

  const activeApprovedBreakReqs = useMemo(
    () =>
      selectedEmp
        ? breakRequests.filter(
            (r) => r.employeeId === selectedEmp.id && r.status === 'approved'
          )
        : [],
    [breakRequests, selectedEmp]
  );

  const needsKioskPin =
    isAdmin && selectedEmp !== null && selectedEmp.id !== currentUser.employeeId;

  const activeBranches = useMemo(
    () => branches.filter((b) => b.isActive !== false),
    [branches]
  );

  useEffect(() => {
    if (activeBranches.length === 0) {
      setSelectedBranchId('');
      return;
    }
    const assignedBranchId = selectedEmp?.branchId;
    if (assignedBranchId && activeBranches.some((b) => b.id === assignedBranchId)) {
      setSelectedBranchId(assignedBranchId);
    } else if (
      !selectedBranchId ||
      !activeBranches.some((b) => b.id === selectedBranchId)
    ) {
      setSelectedBranchId(activeBranches[0].id);
    }
  }, [selectedEmp?.id, selectedEmp?.branchId, activeBranches, selectedBranchId]);

  const selectedBranch = useMemo(
    () =>
      activeBranches.find((b) => b.id === selectedBranchId) ??
      activeBranches[0] ??
      null,
    [activeBranches, selectedBranchId]
  );

  const liveInsights = useMemo(() => {
    if (!selectedEmp) return null;
    return computeLiveEmployeeInsights(
      selectedEmp,
      branchSettings,
      recentLogs,
      attendanceRequests,
      nowTick,
      branches
    );
  }, [selectedEmp, branchSettings, recentLogs, attendanceRequests, nowTick, branches]);

  const effectiveAllowedIp = (
    selectedBranch
      ? selectedBranch.allowedIp
      : (liveInsights?.policy.allowedIp ?? branchSettings.allowedIp)
  ).trim();
  const effectiveBranchId =
    selectedBranch?.id ?? liveInsights?.policy.branchId ?? null;
  const effectiveBranchName =
    selectedBranch?.name ??
    liveInsights?.policy.branchName ??
    branchSettings.branchName;
  const effectiveGeoLat =
    selectedBranch ? selectedBranch.lat : (liveInsights?.policy.lat ?? null);
  const effectiveGeoLng =
    selectedBranch ? selectedBranch.lng : (liveInsights?.policy.lng ?? null);
  const effectiveRadiusMeters =
    selectedBranch?.radiusMeters ??
    liveInsights?.policy.radiusMeters ??
    DEFAULT_HR_POLICY.RADIUS_METERS;
  const isGeoRequired = Boolean(
    (selectedBranch ? selectedBranch.geoEnabled : liveInsights?.policy.geoEnabled) &&
      effectiveGeoLat !== null &&
      effectiveGeoLng !== null
  );

  const isIpLockConfigured = Boolean(effectiveAllowedIp);
  const isNetworkAllowed =
    !isIpLockConfigured ||
    (Boolean(currentIp) && currentIp.trim() === effectiveAllowedIp);

  const empAttendanceRequests = useMemo(() => {
    if (!selectedEmp) return [];
    return attendanceRequests.filter((r) => r.employeeId === selectedEmp.id);
  }, [attendanceRequests, selectedEmp]);

  const pendingAttendanceReqCount = useMemo(
    () => empAttendanceRequests.filter((r) => r.status === 'pending').length,
    [empAttendanceRequests]
  );

  const liveBreakMs = liveInsights?.liveBreakMs ?? 0;
  const liveShiftMs = liveInsights?.netWorkMs ?? 0;

  const verifyKioskAndDevice = async (): Promise<{
    ok: boolean;
    geoCheck: LocationVerificationResult | null;
  }> => {
    if (!isNetworkAllowed) {
      setFeedback({
        ok: false,
        text: `غير مسموح بالتسجيل إلا من شبكة الوايفاي المعتمدة للفرع (${effectiveBranchName}).`,
      });
      return { ok: false, geoCheck: null };
    }

    if (!selectedEmp) {
      setFeedback({ ok: false, text: 'جاري تجهيز سجل الموظف، يرجى الانتظار لحظة.' });
      return { ok: false, geoCheck: null };
    }

    if (needsKioskPin) {
      const trimmedPin = pin.trim();
      if (!trimmedPin) {
        setFeedback({ ok: false, text: 'يرجى إدخال الرقم السري (PIN) للموظف المختار.' });
        return { ok: false, geoCheck: null };
      }
      const enteredHash = await hashEmployeePin(selectedEmp.id, trimmedPin);
      if (enteredHash !== selectedEmp.pinHash) {
        setFeedback({ ok: false, text: 'الرقم السري (PIN) غير صحيح.' });
        return { ok: false, geoCheck: null };
      }
    }

    if (!isAdmin && selectedEmp.deviceId && selectedEmp.deviceId !== deviceId) {
      setFeedback({
        ok: false,
        text: 'هذا الحساب مرتبط بجوال آخر. راجع الإدارة لفك ربط الجهاز.',
      });
      return { ok: false, geoCheck: null };
    }

    if (
      isGeoRequired &&
      effectiveGeoLat !== null &&
      effectiveGeoLng !== null
    ) {
      setGeoChecking(true);
      setFeedback({
        ok: true,
        text: 'جاري التحقق من تواجدك داخل النطاق الجغرافي للفرع (GPS)...',
      });
      try {
        const geoRes = await verifyEmployeeLocation({
          branchId: effectiveBranchId ?? undefined,
          branchName: effectiveBranchName,
          lat: effectiveGeoLat,
          lng: effectiveGeoLng,
          radiusMeters: effectiveRadiusMeters,
        });
        if (!geoRes.allowed) {
          setFeedback({ ok: false, text: geoRes.message });
          return { ok: false, geoCheck: geoRes };
        }
        return { ok: true, geoCheck: geoRes };
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'تعذر التحقق من موقع GPS الخاص بالفرع.';
        setFeedback({ ok: false, text: msg });
        return { ok: false, geoCheck: null };
      } finally {
        setGeoChecking(false);
      }
    }

    return { ok: true, geoCheck: null };
  };

  const handleRequestBreak = async () => {
    setFeedback(null);
    const verification = await verifyKioskAndDevice();
    if (!verification.ok || !selectedEmp) return;

    if (selectedEmp.status !== 'working') {
      setFeedback({
        ok: false,
        text: 'يجب أن تكون مسجل دخول وعلى رأس العمل قبل طلب البريك.',
      });
      return;
    }

    if (pendingBreakReq) {
      setFeedback({
        ok: false,
        text: 'لديك طلب بريك معلق بالفعل بانتظار موافقة المدير.',
      });
      return;
    }

    setSubmittingAction('request_break');
    try {
      const reqRef = push(ref(db, 'break_requests'));
      const cleanReason = breakReason
        .trim()
        .slice(0, SCHEMA_LIMITS.BREAK_REASON_MAX);

      await set(reqRef, {
        employeeId: selectedEmp.id,
        employeeName: selectedEmp.name.slice(0, SCHEMA_LIMITS.EMP_NAME_MAX),
        reason: cleanReason,
        status: 'pending',
        requestedAt: serverTimestamp(),
        reviewedAt: null,
        reviewedBy: null,
        notified: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      setBreakReason('');
      setFeedback({
        ok: true,
        text: `تم إرسال طلب استئذان البريك إلى المدير — ${formatTimestampAr(Date.now())}`,
      });
    } catch (err) {
      try {
        handleDatabaseError(err, OperationType.CREATE, 'break_requests');
      } catch (wrapped) {
        setAsyncError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    } finally {
      setSubmittingAction(null);
    }
  };

  const handleAction = async (action: 'check_in' | 'break_end' | 'check_out') => {
    setFeedback(null);
    const verification = await verifyKioskAndDevice();
    if (!verification.ok || !selectedEmp) return;
    const geoCheck = verification.geoCheck;

    setSubmittingAction(action);
    try {
      const nowMs = Date.now();
      const nextUpdates: {
        status: Employee['status'];
        deviceId: string;
        lastCheckIn: number | null;
        lastCheckOut?: number | null;
        lastBreakStart: number | null;
        totalBreakMs: number;
      } = {
        status: selectedEmp.status,
        deviceId: selectedEmp.deviceId || deviceId,
        lastCheckIn: selectedEmp.lastCheckIn ?? null,
        lastBreakStart: selectedEmp.lastBreakStart ?? null,
        totalBreakMs: selectedEmp.totalBreakMs || 0,
      };

      if (action === 'check_in') {
        if (selectedEmp.status === 'working' || selectedEmp.status === 'break') {
          setFeedback({ ok: false, text: 'أنت مسجل دخول بالفعل مسبقاً.' });
          setSubmittingAction(null);
          return;
        }
        nextUpdates.status = 'working';
        nextUpdates.lastCheckIn = nowMs;
        nextUpdates.lastCheckOut = null;
        nextUpdates.lastBreakStart = null;
        nextUpdates.totalBreakMs = 0;
      } else if (action === 'break_end') {
        if (selectedEmp.status !== 'break') {
          setFeedback({ ok: false, text: 'أنت لست في وضع بريك حالياً.' });
          setSubmittingAction(null);
          return;
        }
        const addedBreak = selectedEmp.lastBreakStart
          ? Math.max(0, nowMs - selectedEmp.lastBreakStart)
          : 0;
        nextUpdates.status = 'working';
        nextUpdates.totalBreakMs = (selectedEmp.totalBreakMs || 0) + addedBreak;
        nextUpdates.lastBreakStart = null;
      } else if (action === 'check_out') {
        if (selectedEmp.status === 'out') {
          setFeedback({ ok: false, text: 'أنت مسجل خروج بالفعل.' });
          setSubmittingAction(null);
          return;
        }
        if (selectedEmp.status === 'break' && selectedEmp.lastBreakStart) {
          nextUpdates.totalBreakMs =
            (selectedEmp.totalBreakMs || 0) +
            Math.max(0, nowMs - selectedEmp.lastBreakStart);
        }
        nextUpdates.status = 'out';
        nextUpdates.lastCheckOut = nowMs;
        nextUpdates.lastBreakStart = null;
      }

      const logRef = push(ref(db, 'attendance_logs'));
      const logKey = logRef.key;
      if (!logKey) {
        throw new Error('Failed to generate attendance log key');
      }

      const safeIp = SCHEMA_LIMITS.IP_PATTERN.test(currentIp)
        ? currentIp.slice(0, SCHEMA_LIMITS.IP_MAX)
        : '';

      const updates: Record<string, unknown> = {
        [`employees/${selectedEmp.id}/status`]: nextUpdates.status,
        [`employees/${selectedEmp.id}/deviceId`]: nextUpdates.deviceId,
        [`employees/${selectedEmp.id}/lastCheckIn`]: nextUpdates.lastCheckIn,
        [`employees/${selectedEmp.id}/lastBreakStart`]: nextUpdates.lastBreakStart,
        [`employees/${selectedEmp.id}/totalBreakMs`]: nextUpdates.totalBreakMs,
        [`employees/${selectedEmp.id}/updatedAt`]: serverTimestamp(),
        [`attendance_logs/${logKey}`]: {
          employeeId: selectedEmp.id,
          employeeName: selectedEmp.name.slice(0, SCHEMA_LIMITS.EMP_NAME_MAX),
          action,
          ip: safeIp,
          deviceId: deviceId.slice(0, SCHEMA_LIMITS.DEVICE_ID_MAX),
          createdByUid: currentUser.id,
          branchId: effectiveBranchId,
          branchName: effectiveBranchName.slice(0, SCHEMA_LIMITS.BRANCH_NAME_MAX),
          distanceMeters: geoCheck ? geoCheck.distanceMeters : null,
          allowedRadiusMeters: geoCheck ? geoCheck.radiusMeters : null,
          geoAccuracyMeters: geoCheck ? geoCheck.accuracyMeters : null,
          employeeCoords: geoCheck
            ? { lat: geoCheck.fix.lat, lng: geoCheck.fix.lng }
            : null,
          timestamp: serverTimestamp(),
        },
      };

      if (nextUpdates.lastCheckOut !== undefined) {
        updates[`employees/${selectedEmp.id}/lastCheckOut`] =
          nextUpdates.lastCheckOut;
      }

      if (action === 'break_end' || action === 'check_out') {
        activeApprovedBreakReqs.forEach((req) => {
          updates[`break_requests/${req.id}/status`] = 'completed';
          updates[`break_requests/${req.id}/notified`] = true;
          updates[`break_requests/${req.id}/updatedAt`] = serverTimestamp();
        });
      }

      await update(ref(db), updates);

      const successLabels: Record<'check_in' | 'break_end' | 'check_out', string> = {
        check_in: 'تم تسجيل الدخول بنجاح',
        break_end: 'تم تسجيل العودة من البريك',
        check_out: 'تم تسجيل الخروج بنجاح',
      };

      const distanceSuffix = geoCheck
        ? ` في "${effectiveBranchName}" (المسافة: ${geoCheck.distanceMeters} متر)`
        : '';

      setFeedback({
        ok: true,
        text: `${successLabels[action]}${distanceSuffix} — ${formatTimestampAr(nowMs)}`,
      });
      setPin('');
    } catch (err) {
      try {
        handleDatabaseError(err, OperationType.WRITE, `employees/${selectedEmp.id}`);
      } catch (wrapped) {
        setAsyncError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    } finally {
      setSubmittingAction(null);
    }
  };

  const handleSubmitAttendanceRequest = async () => {
    setReqFeedback(null);
    if (!selectedEmp) {
      setReqFeedback({ ok: false, text: 'يرجى تحديد الموظف أولاً.' });
      return;
    }

    if (!SCHEMA_LIMITS.DATE_YYYYMMDD_PATTERN.test(reqDate)) {
      setReqFeedback({ ok: false, text: 'يرجى اختيار تاريخ صحيح.' });
      return;
    }

    const isMissedPunch =
      reqType === 'missed_check_in' || reqType === 'missed_check_out';
    const requiresTime = reqType !== 'leave';

    if (requiresTime && !SCHEMA_LIMITS.TIME_HHMM_PATTERN.test(reqTime)) {
      setReqFeedback({ ok: false, text: 'يرجى تحديد الوقت المطلوب بشكل صحيح.' });
      return;
    }

    const cleanReason = reqReason
      .trim()
      .slice(0, SCHEMA_LIMITS.ATTENDANCE_REQ_REASON_MAX);
    if (!cleanReason) {
      setReqFeedback({ ok: false, text: 'يرجى كتابة سبب الطلب.' });
      return;
    }

    let targetTimestampMs: number | null = null;
    if (isMissedPunch) {
      const parsed = new Date(`${reqDate}T${reqTime}:00`).getTime();
      if (Number.isNaN(parsed)) {
        setReqFeedback({ ok: false, text: 'التاريخ أو الوقت المدخل غير صالح.' });
        return;
      }
      if (parsed > Date.now()) {
        setReqFeedback({
          ok: false,
          text: 'لا يمكن طلب إضافة بصمة منسية لوقت في المستقبل.',
        });
        return;
      }
      targetTimestampMs = parsed;
    }

    setReqSubmitting(true);
    try {
      const reqRef = push(ref(db, 'attendance_requests'));
      await set(reqRef, {
        employeeId: selectedEmp.id,
        employeeName: selectedEmp.name.slice(0, SCHEMA_LIMITS.EMP_NAME_MAX),
        type: reqType,
        targetDate: reqDate,
        targetTime: reqType === 'leave' ? '' : reqTime,
        targetTimestampMs,
        reason: cleanReason,
        status: 'pending',
        requestedAt: serverTimestamp(),
        reviewedAt: null,
        reviewedBy: null,
        notified: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      setReqReason('');
      setReqFeedback({
        ok: true,
        text: 'تم إرسال الطلب إلى المدير للمراجعة بنجاح.',
      });
    } catch (err) {
      try {
        handleDatabaseError(err, OperationType.CREATE, 'attendance_requests');
      } catch (wrapped) {
        setAsyncError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    } finally {
      setReqSubmitting(false);
    }
  };

  const formattedClock = new Date(nowTick).toLocaleTimeString('ar-SA', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const formattedDate = new Date(nowTick).toLocaleDateString('ar-SA', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Primary Column: Attendance Terminal */}
        <section className="lg:col-span-7 bg-white dark:bg-[#16161a] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[4px] p-6 sm:p-8 flex flex-col justify-between shadow-xs dark:shadow-none transition-colors">
          <div>
            <div className="flex flex-wrap items-baseline justify-between gap-4 pb-5 border-b border-slate-200 dark:border-[#edeff2]/[0.08]">
              <div>
                <h1 className="font-display text-xl sm:text-2xl font-bold text-[#2563eb] dark:text-[#3b82f6]">
                  تسجيل الحضور والبريك والانصراف
                </h1>
                <p className="text-xs text-slate-500 dark:text-[#edeff2]/60 mt-1">
                  {effectiveBranchName}
                  {liveInsights?.policy.shiftName
                    ? ` · ${liveInsights.policy.shiftName} (${liveInsights.policy.shiftStart}${
                        liveInsights.policy.shiftEnd
                          ? `–${liveInsights.policy.shiftEnd}`
                          : ''
                      })`
                    : ''}
                  {' · '}
                  {formattedDate}
                </p>
              </div>
              <div
                className="font-display text-2xl sm:text-3xl font-bold tabular-nums text-slate-900 dark:text-[#edeff2]"
                dir="ltr"
              >
                {formattedClock}
              </div>
            </div>

            <div className="space-y-5 mt-6">
              {isAdmin ? (
                <div>
                  <label
                    htmlFor="empSelect"
                    className="block font-mono text-[11px] text-slate-600 dark:text-[#edeff2]/65 mb-2"
                  >
                    الموظف المسجّل
                  </label>
                  {employeesLoading ? (
                    <div className="h-11 w-full bg-slate-100 dark:bg-[#1e1e24] rounded-[2px] animate-pulse" />
                  ) : (
                    <select
                      id="empSelect"
                      value={selectedEmpId}
                      onChange={(e) => {
                        setSelectedEmpId(e.target.value);
                        setFeedback(null);
                      }}
                      className="w-full h-11 px-3.5 bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] text-sm text-slate-900 dark:text-[#edeff2] focus:border-[#3b82f6] focus:outline-none"
                    >
                      <option value="">-- اختر الموظف --</option>
                      {activeEmployees.map((emp) => (
                        <option key={emp.id} value={emp.id}>
                          {emp.name}
                          {emp.roleTitle ? ` — ${emp.roleTitle}` : ''}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              ) : (
                <div className="flex items-center justify-between gap-3 py-3 px-4 bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px]">
                  <div className="flex items-center gap-2.5">
                    <UserCheck className="w-4 h-4 text-[#2563eb] dark:text-[#3b82f6] shrink-0" />
                    <div>
                      <div className="text-sm font-bold text-slate-900 dark:text-[#edeff2]">
                        {currentUser.username}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-[#edeff2]/55">
                        {currentUser.roleTitle || 'موظف'}
                      </div>
                    </div>
                  </div>
                  <span className="font-mono text-[11px] font-medium text-emerald-600 dark:text-[#10b981]">
                    حساب موثّق
                  </span>
                </div>
              )}

              {activeBranches.length > 0 && (
                <div>
                  <label
                    htmlFor="terminalBranchSelect"
                    className="block font-mono text-[11px] text-slate-600 dark:text-[#edeff2]/65 mb-1.5"
                  >
                    الفرع المسجّل عليه البصمة
                  </label>
                  <select
                    id="terminalBranchSelect"
                    value={selectedBranch?.id ?? ''}
                    onChange={(e) => {
                      setSelectedBranchId(e.target.value);
                      setFeedback(null);
                    }}
                    className="w-full h-11 px-3.5 bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] text-sm text-slate-900 dark:text-[#edeff2] focus:border-[#3b82f6] focus:outline-none"
                  >
                    {activeBranches.map((br) => (
                      <option key={br.id} value={br.id}>
                        {br.name}
                        {br.geoEnabled ? ` (GPS ${br.radiusMeters}م)` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Employee Live Status Strip */}
              <div className="py-3.5 px-4 bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] space-y-2 text-xs text-slate-600 dark:text-[#edeff2]/70">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <span className="text-slate-500 dark:text-[#edeff2]/55">الحالة الحالية:</span>
                    {selectedEmp ? (
                      <StatusText status={selectedEmp.status} />
                    ) : (
                      <span className="font-medium text-slate-500 dark:text-[#edeff2]/55">جاري التجهيز...</span>
                    )}
                  </div>

                  {selectedEmp && (
                    <div className="flex flex-wrap items-center gap-3 tabular-nums">
                      {selectedEmp.status !== 'out' && selectedEmp.lastCheckIn && (
                        <span>
                          صافي العمل:{' '}
                          <strong className="font-mono text-slate-900 dark:text-[#edeff2]">
                            {formatDurationAr(liveShiftMs)}
                          </strong>
                        </span>
                      )}
                      <span aria-hidden="true" className="text-slate-300 dark:text-[#edeff2]/20">
                        ·
                      </span>
                      <span>
                        البريك:{' '}
                        <strong
                          className={`font-mono ${
                            liveInsights?.isBreakExceeded
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-slate-900 dark:text-[#edeff2]'
                          }`}
                        >
                          {formatDurationAr(liveBreakMs)}
                        </strong>
                      </span>
                    </div>
                  )}
                </div>

                {liveInsights &&
                  (liveInsights.lateMinutes > 0 ||
                    liveInsights.isBreakExceeded ||
                    liveInsights.hasApprovedLeaveToday) && (
                    <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-200 dark:border-[#edeff2]/[0.08]">
                      {liveInsights.lateMinutes > 0 && (
                        <span className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                          تأخير عن الدوام ({liveInsights.policy.shiftStart}): {liveInsights.lateMinutes} د
                        </span>
                      )}
                      {liveInsights.isBreakExceeded && (
                        <span className="text-[11px] font-semibold text-red-600 dark:text-red-400">
                          تجاوز مدة البريك المسموحة ({liveInsights.policy.maxBreakMinutes} د) بـ +{liveInsights.breakOverageMinutes} د
                        </span>
                      )}
                      {liveInsights.hasApprovedLeaveToday && (
                        <span className="text-[11px] font-semibold text-emerald-600 dark:text-[#10b981]">
                          إجازة معتمدة اليوم
                        </span>
                      )}
                    </div>
                  )}
              </div>

              {pendingBreakReq && (
                <div className="flex items-center justify-between gap-3 p-3.5 bg-amber-50 border border-amber-200 text-amber-800 dark:bg-amber-500/10 dark:border-amber-500/30 rounded-[2px] text-xs dark:text-amber-300">
                  <div className="flex items-center gap-2 font-semibold">
                    <Hourglass className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span>
                      طلب البريك قيد المراجعة — بانتظار موافقة المدير ليبدأ البريك
                    </span>
                  </div>
                  <span className="font-mono tabular-nums text-amber-700 dark:text-amber-300 shrink-0">
                    {pendingBreakReq.requestedAt
                      ? formatTimestampAr(pendingBreakReq.requestedAt)
                      : 'الآن'}
                  </span>
                </div>
              )}

              {selectedEmp?.status === 'working' && !pendingBreakReq && (
                <div>
                  <label
                    htmlFor="breakReason"
                    className="block font-mono text-[11px] text-slate-600 dark:text-[#edeff2]/65 mb-1.5"
                  >
                    سبب الاستئذان للبريك (اختياري)
                  </label>
                  <input
                    id="breakReason"
                    type="text"
                    value={breakReason}
                    onChange={(e) => setBreakReason(e.target.value)}
                    maxLength={SCHEMA_LIMITS.BREAK_REASON_MAX}
                    placeholder="مثال: استراحة غداء / صلاة / ظرف طارئ"
                    className="w-full h-10 px-3.5 bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] text-sm text-slate-900 dark:text-[#edeff2] placeholder:text-slate-400 dark:placeholder:text-[#edeff2]/35 focus:border-[#3b82f6] focus:outline-none"
                  />
                </div>
              )}

              {needsKioskPin && (
                <div>
                  <label
                    htmlFor="empPin"
                    className="block font-mono text-[11px] text-slate-600 dark:text-[#edeff2]/65 mb-2"
                  >
                    الرقم السري للموظف المختار (PIN)
                  </label>
                  <div className="relative">
                    <input
                      id="empPin"
                      type={showPin ? 'text' : 'password'}
                      value={pin}
                      onChange={(e) => setPin(e.target.value)}
                      placeholder="أدخل الرقم السري الخاص بالموظف"
                      inputMode="numeric"
                      maxLength={SCHEMA_LIMITS.PIN_MAX}
                      autoComplete="off"
                      className="w-full h-11 pl-11 pr-3.5 bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] text-sm font-mono tabular-nums text-slate-900 dark:text-[#edeff2] focus:border-[#3b82f6] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPin((prev) => !prev)}
                      aria-label={showPin ? 'إخفاء الرقم السري' : 'إظهار الرقم السري'}
                      className="absolute left-2.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700 dark:text-[#edeff2]/50 dark:hover:text-[#edeff2] rounded-[2px]"
                    >
                      {showPin ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Action Buttons & Feedback */}
          <div className="mt-7 pt-6 border-t border-slate-200 dark:border-[#edeff2]/[0.08] space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <button
                type="button"
                disabled={
                  submittingAction !== null ||
                  geoChecking ||
                  !isNetworkAllowed ||
                  !selectedEmp ||
                  selectedEmp.status !== 'out'
                }
                onClick={() => void handleAction('check_in')}
                className="inline-flex items-center justify-center gap-2 min-h-[48px] px-4 bg-[#3b82f6] hover:bg-[#2563eb] disabled:bg-slate-100 disabled:text-slate-400 disabled:border disabled:border-slate-200 dark:disabled:bg-[#1e1e24] dark:disabled:text-[#edeff2]/30 dark:disabled:border-[#edeff2]/[0.06] text-white text-sm font-semibold rounded-[2px] transition-colors whitespace-nowrap"
              >
                <LogIn className="w-4 h-4 shrink-0" />
                <span>
                  {geoChecking
                    ? 'جاري تحديد الموقع...'
                    : submittingAction === 'check_in'
                      ? 'جاري التسجيل...'
                      : 'تسجيل دخول'}
                </span>
              </button>

              {selectedEmp?.status === 'break' ? (
                <button
                  type="button"
                  disabled={submittingAction !== null || geoChecking || !isNetworkAllowed}
                  onClick={() => void handleAction('break_end')}
                  className="inline-flex items-center justify-center gap-2 min-h-[48px] px-4 bg-amber-600 hover:bg-amber-700 disabled:bg-slate-100 disabled:text-slate-400 disabled:border disabled:border-slate-200 dark:disabled:bg-[#1e1e24] dark:disabled:text-[#edeff2]/30 dark:disabled:border-[#edeff2]/[0.06] text-white text-sm font-semibold rounded-[2px] transition-colors whitespace-nowrap"
                >
                  <Coffee className="w-4 h-4 shrink-0" />
                  <span>
                    {geoChecking
                      ? 'جاري تحديد الموقع...'
                      : submittingAction === 'break_end'
                        ? 'جاري التحديث...'
                        : 'العودة من البريك'}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={
                    submittingAction !== null ||
                    geoChecking ||
                    !isNetworkAllowed ||
                    !selectedEmp ||
                    selectedEmp.status !== 'working' ||
                    Boolean(pendingBreakReq)
                  }
                  onClick={() => void handleRequestBreak()}
                  className="inline-flex items-center justify-center gap-2 min-h-[48px] px-4 bg-amber-600 hover:bg-amber-700 disabled:bg-slate-100 disabled:text-slate-400 disabled:border disabled:border-slate-200 dark:disabled:bg-[#1e1e24] dark:disabled:text-[#edeff2]/30 dark:disabled:border-[#edeff2]/[0.06] text-white text-sm font-semibold rounded-[2px] transition-colors whitespace-nowrap"
                >
                  <Coffee className="w-4 h-4 shrink-0" />
                  <span>
                    {geoChecking
                      ? 'جاري تحديد الموقع...'
                      : submittingAction === 'request_break'
                        ? 'جاري الإرسال...'
                        : pendingBreakReq
                          ? 'بانتظار موافقة المدير'
                          : 'استئذان بريك'}
                  </span>
                </button>
              )}

              <button
                type="button"
                disabled={
                  submittingAction !== null ||
                  geoChecking ||
                  !isNetworkAllowed ||
                  !selectedEmp ||
                  selectedEmp.status === 'out'
                }
                onClick={() => void handleAction('check_out')}
                className="inline-flex items-center justify-center gap-2 min-h-[48px] px-4 bg-red-600 hover:bg-red-700 disabled:bg-slate-100 disabled:text-slate-400 disabled:border disabled:border-slate-200 dark:disabled:bg-[#1e1e24] dark:disabled:text-[#edeff2]/30 dark:disabled:border-[#edeff2]/[0.06] text-white text-sm font-semibold rounded-[2px] transition-colors whitespace-nowrap"
              >
                <LogOut className="w-4 h-4 shrink-0" />
                <span>
                  {geoChecking
                    ? 'جاري تحديد الموقع...'
                    : submittingAction === 'check_out'
                      ? 'جاري التسجيل...'
                      : 'تسجيل خروج'}
                </span>
              </button>
            </div>

            {feedback && (
              <div
                role="status"
                className={`flex items-center gap-2.5 p-3.5 rounded-[2px] border text-sm font-medium ${
                  feedback.ok
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-[#10b981]/10 dark:border-[#10b981]/30 dark:text-[#10b981]'
                    : 'bg-red-50 border-red-200 text-red-700 dark:bg-red-500/10 dark:border-red-500/30 dark:text-red-300'
                }`}
              >
                {feedback.ok ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-[#10b981] shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
                )}
                <span>{feedback.text}</span>
              </div>
            )}

            <div className="pt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 dark:border-[#edeff2]/[0.08]">
              <button
                type="button"
                onClick={() => {
                  setReqFeedback(null);
                  setRequestsModalOpen(true);
                }}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-[#2563eb] dark:text-[#3b82f6] bg-transparent border border-[#2563eb] dark:border-[#3b82f6] hover:bg-[#3b82f6]/10 rounded-[2px] transition-colors"
              >
                <CalendarPlus className="w-4 h-4 shrink-0" />
                <span>طلب تعديل سجل منسي / استئذان أو إجازة</span>
                {pendingAttendanceReqCount > 0 && (
                  <span className="font-mono text-[11px] font-bold text-amber-600 dark:text-amber-400">
                    ({pendingAttendanceReqCount})
                  </span>
                )}
              </button>
              <span className="font-mono text-[11px] text-slate-500 dark:text-[#edeff2]/50 tabular-nums">
                الشيفت: {liveInsights?.policy.shiftStart ?? '09:00'}
                {liveInsights?.policy.shiftEnd ? ` - ${liveInsights.policy.shiftEnd}` : ''}
              </span>
            </div>
          </div>
        </section>

        {/* Secondary Column: Recent Session Activity */}
        <aside className="lg:col-span-5 bg-white dark:bg-[#16161a] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[4px] p-6 shadow-xs dark:shadow-none transition-colors">
          <div>
            <div className="flex items-center justify-between pb-3 mb-3 border-b border-slate-200 dark:border-[#edeff2]/[0.08]">
              <h3 className="font-display text-base font-bold text-[#2563eb] dark:text-[#3b82f6]">
                آخر الحركات المسجلة
              </h3>
              <Clock className="w-4 h-4 text-slate-400 dark:text-[#edeff2]/45" />
            </div>

            {logsLoading ? (
              <div className="space-y-2.5">
                {[1, 2, 3].map((idx) => (
                  <div key={idx} className="h-9 bg-slate-100 dark:bg-[#1e1e24] rounded-[2px] animate-pulse" />
                ))}
              </div>
            ) : recentLogs.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-[#edeff2]/50 py-6 text-center border border-dashed border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px]">
                لم تُسجّل حركات بعد.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-[#edeff2]/[0.06] text-xs">
                {recentLogs.slice(0, 5).map((log) => (
                  <li
                    key={log.id}
                    className="py-3 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <span className="font-semibold text-slate-900 dark:text-[#edeff2] block truncate">
                        {log.employeeName}
                      </span>
                      <span className="text-slate-500 dark:text-[#edeff2]/55">
                        {getActionLabelAr(log.action)}
                      </span>
                    </div>
                    <div className="text-left shrink-0 font-mono tabular-nums text-slate-600 dark:text-[#edeff2]/65" dir="ltr">
                      {log.timestamp ? formatTimestampAr(log.timestamp) : '—'}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>
      </div>

      {/* Modal for Missed Punch / Permission / Leave Requests */}
      {requestsModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 dark:bg-black/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="reqModalTitle"
        >
          <div className="bg-white dark:bg-[#16161a] text-slate-900 dark:text-[#edeff2] border border-slate-200 dark:border-[#edeff2]/[0.12] rounded-[4px] max-w-lg w-full max-h-[90vh] overflow-y-auto p-5 sm:p-6 space-y-5">
            <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-[#edeff2]/[0.08]">
              <div className="flex items-center gap-2">
                <FileCheck2 className="w-5 h-5 text-[#2563eb] dark:text-[#3b82f6]" />
                <h2 id="reqModalTitle" className="text-base font-bold text-slate-900 dark:text-[#edeff2]">
                  الطلبات الإضافية وتعديل السجل المنسي
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setRequestsModalOpen(false)}
                aria-label="إغلاق النافذة"
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:text-[#edeff2]/50 dark:hover:text-[#edeff2] rounded-[2px]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3.5">
              <div>
                <label className="block font-mono text-[11px] text-slate-600 dark:text-[#edeff2]/65 mb-1">
                  نوع الطلب
                </label>
                <select
                  value={reqType}
                  onChange={(e) => setReqType(e.target.value as AttendanceRequestType)}
                  className="w-full h-10 px-3 bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] text-sm text-slate-900 dark:text-[#edeff2] focus:border-[#3b82f6] focus:outline-none"
                >
                  <option value="missed_check_in">بصمة دخول منسية</option>
                  <option value="missed_check_out">بصمة خروج منسية</option>
                  <option value="early_leave">استئذان خروج مبكر</option>
                  <option value="late_excuse">استئذان تأخير</option>
                  <option value="leave">طلب إجازة يوم كامل</option>
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-mono text-[11px] text-slate-600 dark:text-[#edeff2]/65 mb-1">
                    التاريخ
                  </label>
                  <input
                    type="date"
                    value={reqDate}
                    onChange={(e) => setReqDate(e.target.value)}
                    className="w-full h-10 px-3 bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] text-sm text-slate-900 dark:text-[#edeff2] focus:border-[#3b82f6] focus:outline-none"
                  />
                </div>

                {reqType !== 'leave' && (
                  <div>
                    <label className="block font-mono text-[11px] text-slate-600 dark:text-[#edeff2]/65 mb-1">
                      الوقت المطلوب
                    </label>
                    <input
                      type="time"
                      value={reqTime}
                      onChange={(e) => setReqTime(e.target.value)}
                      className="w-full h-10 px-3 bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] text-sm text-slate-900 dark:text-[#edeff2] focus:border-[#3b82f6] focus:outline-none"
                    />
                  </div>
                )}
              </div>

              <div>
                <label className="block font-mono text-[11px] text-slate-600 dark:text-[#edeff2]/65 mb-1">
                  السبب أو التوضيح للمدير
                </label>
                <textarea
                  rows={2}
                  value={reqReason}
                  onChange={(e) => setReqReason(e.target.value)}
                  maxLength={SCHEMA_LIMITS.ATTENDANCE_REQ_REASON_MAX}
                  placeholder="مثال: نسيت تسجيل الخروج بعد انتهاء الدوام / ظرف عائلي طارئ..."
                  className="w-full p-3 bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] text-sm text-slate-900 dark:text-[#edeff2] placeholder:text-slate-400 dark:placeholder:text-[#edeff2]/35 focus:border-[#3b82f6] focus:outline-none"
                />
              </div>

              {reqFeedback && (
                <div
                  className={`p-3 rounded-[2px] text-xs font-semibold ${
                    reqFeedback.ok
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-[#10b981]/10 dark:text-[#10b981] dark:border-[#10b981]/30'
                      : 'bg-red-50 text-red-700 border border-red-200 dark:bg-red-500/10 dark:text-red-300 dark:border-red-500/30'
                  }`}
                >
                  {reqFeedback.text}
                </div>
              )}

              <button
                type="button"
                disabled={reqSubmitting}
                onClick={() => void handleSubmitAttendanceRequest()}
                className="w-full h-10 bg-[#3b82f6] hover:bg-[#2563eb] disabled:opacity-50 text-white text-sm font-semibold rounded-[2px] transition-colors"
              >
                {reqSubmitting ? 'جاري الإرسال...' : 'إرسال الطلب للمدير'}
              </button>
            </div>

            <div className="pt-4 border-t border-slate-200 dark:border-[#edeff2]/[0.08]">
              <h3 className="text-xs font-bold text-slate-700 dark:text-[#edeff2]/75 mb-2.5">
                سجل طلباتك الأخيرة ({empAttendanceRequests.length})
              </h3>
              {empAttendanceRequests.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-[#edeff2]/50 text-center py-3">
                  لا توجد طلبات مقدمة بعد.
                </p>
              ) : (
                <ul className="space-y-2 max-h-48 overflow-y-auto">
                  {empAttendanceRequests.slice(0, 10).map((req) => (
                    <li
                      key={req.id}
                      className="p-2.5 rounded-[2px] border border-slate-200 dark:border-[#edeff2]/[0.08] bg-slate-50 dark:bg-[#1e1e24] flex items-start justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 dark:text-[#edeff2]">
                          {getAttendanceRequestTypeLabelAr(req.type)} · {req.targetDate}
                          {req.targetTime ? ` (${req.targetTime})` : ''}
                        </div>
                        <div className="text-slate-500 dark:text-[#edeff2]/60 truncate mt-0.5">{req.reason}</div>
                      </div>
                      <span
                        className={`shrink-0 font-semibold ${
                          req.status === 'approved'
                            ? 'text-emerald-600 dark:text-[#10b981]'
                            : req.status === 'rejected'
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {getAttendanceRequestStatusLabelAr(req.status)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
