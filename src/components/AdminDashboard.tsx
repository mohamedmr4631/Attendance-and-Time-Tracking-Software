import { useCallback, useEffect, useMemo, useState } from 'react';
import { sendPasswordResetEmail } from 'firebase/auth';
import {
  get,
  push,
  ref,
  remove,
  serverTimestamp,
  set,
  update,
} from 'firebase/database';
import {
  AlertTriangle,
  Building2,
  CalendarRange,
  Check,
  CheckCircle2,
  Clock,
  Coffee,
  Crosshair,
  Download,
  FileCheck2,
  FileSpreadsheet,
  History,
  KeyRound,
  MapPin,
  Pencil,
  Plus,
  Search,
  Shield,
  SlidersHorizontal,
  Trash2,
  Unlink,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  auth,
  db,
  handleDatabaseError,
  OperationType,
  provisionFirebaseAuthUser,
} from '../firebase';
import {
  DEFAULT_HR_POLICY,
  SCHEMA_LIMITS,
  type AttendanceLog,
  type AttendanceRequest,
  type Branch,
  type BranchSettings,
  type BranchShift,
  type BreakRequest,
  type Employee,
  type EmployeeStatus,
  type SessionUser,
  type UserRole,
} from '../types/attendance';
import {
  computeBreakOverageMinutes,
  computeLateMinutes,
  computeLiveEmployeeInsights,
  formatSignedHoursDiff,
  getAttendanceRequestTypeLabelAr,
  getEmployeePolicy,
  toLocalDateInput,
} from '../utils/attendanceMetrics';
import { mapFirebaseAuthError } from '../utils/authErrors';
import {
  exportLogsToCsv,
  exportPeriodDailyCsv,
  exportPeriodDetailedCsv,
  exportPeriodReportCsv,
  exportSummaryCsv,
  formatDateTimeAr,
  formatDurationAr,
  formatTimestampAr,
  generateSafeId,
  getActionLabelAr,
  hashEmployeePin,
  normalizeUsername,
  type PeriodDailyRow,
  type PeriodDetailedRow,
  type PeriodReportRow,
} from '../utils/crypto';
import { getCurrentBranchLocation } from '../utils/location';
import {
  mapRtdbRecord,
  normalizeAttendanceLog,
} from '../utils/rtdbHelpers';
import { useFirebaseAuth } from './FirebaseProvider';
import { StatusText } from './StatusText';

type PeriodReportMode = 'summary' | 'daily' | 'detailed';

interface AdminDashboardProps {
  currentUser: SessionUser;
  employees: Employee[];
  employeesLoading: boolean;
  branchSettings: BranchSettings;
  branches: Branch[];
  currentIp: string;
  breakRequests: BreakRequest[];
  attendanceRequests: AttendanceRequest[];
  logs: AttendanceLog[];
  logsLoading: boolean;
}

export function AdminDashboard({
  currentUser,
  employees,
  employeesLoading,
  branchSettings,
  branches,
  currentIp,
  breakRequests,
  attendanceRequests,
  logs,
  logsLoading,
}: AdminDashboardProps) {
  // حسابات الدخول المتزامنة لحظياً عبر Firebase Auth + Realtime Database (app_users/{uid})
  const { accounts, accountsLoading } = useFirebaseAuth();
  const [newUsername, setNewUsername] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('employee');
  const [newRoleTitle, setNewRoleTitle] = useState('');
  const [newUserBranchId, setNewUserBranchId] = useState('');
  const [newUserShiftId, setNewUserShiftId] = useState('');
  const [creatingAccount, setCreatingAccount] = useState(false);
  const [accountFeedback, setAccountFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [confirmDeleteUserId, setConfirmDeleteUserId] = useState<string | null>(null);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);

  // إدارة الفروع والشيفتات والموقع الجغرافي (GPS)
  const [editingBranch, setEditingBranch] = useState<Branch | null>(null);
  const [brName, setBrName] = useState('');
  const [brAllowedIp, setBrAllowedIp] = useState('');
  const [brGeoEnabled, setBrGeoEnabled] = useState(false);
  const [brLat, setBrLat] = useState('');
  const [brLng, setBrLng] = useState('');
  const [brRadiusMeters, setBrRadiusMeters] = useState(
    String(DEFAULT_HR_POLICY.RADIUS_METERS)
  );
  const [brShiftStart, setBrShiftStart] = useState<string>(DEFAULT_HR_POLICY.SHIFT_START);
  const [brGraceMinutes, setBrGraceMinutes] = useState(
    String(DEFAULT_HR_POLICY.GRACE_MINUTES)
  );
  const [brMaxBreakMinutes, setBrMaxBreakMinutes] = useState(
    String(DEFAULT_HR_POLICY.MAX_BREAK_MINUTES)
  );
  const [brTargetDailyHours, setBrTargetDailyHours] = useState(
    String(DEFAULT_HR_POLICY.TARGET_DAILY_HOURS)
  );
  const [brShifts, setBrShifts] = useState<BranchShift[]>([
    {
      id: 'shift_morning',
      name: 'الشيفت الصباحي',
      startTime: '09:00',
      endTime: '17:00',
    },
  ]);
  const [draftShiftName, setDraftShiftName] = useState('');
  const [draftShiftStart, setDraftShiftStart] = useState('16:00');
  const [draftShiftEnd, setDraftShiftEnd] = useState('00:00');
  const [capturingBranchGps, setCapturingBranchGps] = useState(false);
  const [savingBranch, setSavingBranch] = useState(false);
  const [confirmDeleteBranchId, setConfirmDeleteBranchId] = useState<string | null>(null);
  const [busyBranchId, setBusyBranchId] = useState<string | null>(null);
  const [branchFeedback, setBranchFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  // مراجعة طلبات البريك
  const [busyRequestId, setBusyRequestId] = useState<string | null>(null);
  const [requestFeedback, setRequestFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  // مراجعة طلبات تعديل السجل والاستئذان والإجازات
  const [busyAttReqId, setBusyAttReqId] = useState<string | null>(null);
  const [attRequestFeedback, setAttRequestFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  // إعدادات الفرع الافتراضي وقفل الـ IP وسياسة الدوام
  const [branchNameInput, setBranchNameInput] = useState(branchSettings.branchName);
  const [allowedIpInput, setAllowedIpInput] = useState(branchSettings.allowedIp);
  const [shiftStartInput, setShiftStartInput] = useState(
    branchSettings.shiftStart ?? DEFAULT_HR_POLICY.SHIFT_START
  );
  const [graceMinutesInput, setGraceMinutesInput] = useState(
    String(branchSettings.graceMinutes ?? DEFAULT_HR_POLICY.GRACE_MINUTES)
  );
  const [maxBreakMinutesInput, setMaxBreakMinutesInput] = useState(
    String(branchSettings.maxBreakMinutes ?? DEFAULT_HR_POLICY.MAX_BREAK_MINUTES)
  );
  const [targetDailyHoursInput, setTargetDailyHoursInput] = useState(
    String(branchSettings.targetDailyHours ?? DEFAULT_HR_POLICY.TARGET_DAILY_HOURS)
  );
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsFeedback, setSettingsFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  // تعديل فرع وشيفت وسياسة وراتب موظف محدد
  const [editingHrEmp, setEditingHrEmp] = useState<Employee | null>(null);
  const [empBranchId, setEmpBranchId] = useState('');
  const [empShiftId, setEmpShiftId] = useState('');
  const [empShiftStart, setEmpShiftStart] = useState('');
  const [empGraceMinutes, setEmpGraceMinutes] = useState('');
  const [empMaxBreakMinutes, setEmpMaxBreakMinutes] = useState('');
  const [empTargetDailyHours, setEmpTargetDailyHours] = useState('');
  const [empHourlyRate, setEmpHourlyRate] = useState('');
  const [savingHrEmp, setSavingHrEmp] = useState(false);

  // فلاتر دليل الموظفين والإجراءات السريعة
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | EmployeeStatus>('all');
  const [editingPinEmpId, setEditingPinEmpId] = useState<string | null>(null);
  const [editingPinValue, setEditingPinValue] = useState('');
  const [confirmDeleteEmpId, setConfirmDeleteEmpId] = useState<string | null>(null);
  const [busyEmpId, setBusyEmpId] = useState<string | null>(null);
  const [asyncError, setAsyncError] = useState<Error | null>(null);

  // تقارير الفترات الزمنية (ملخص / يومي / تفصيلي)
  const [reportMode, setReportMode] = useState<PeriodReportMode>('summary');
  const [reportEmpSearch, setReportEmpSearch] = useState('');
  const [reportEmployeeId, setReportEmployeeId] = useState<string>('all');
  const [reportFromDate, setReportFromDate] = useState(() => {
    const now = new Date();
    return toLocalDateInput(new Date(now.getFullYear(), now.getMonth(), 1));
  });
  const [reportToDate, setReportToDate] = useState(() => toLocalDateInput(new Date()));
  const [periodReportLoading, setPeriodReportLoading] = useState(false);
  const [generatedReportMode, setGeneratedReportMode] =
    useState<PeriodReportMode>('summary');
  const [periodReportRows, setPeriodReportRows] = useState<PeriodReportRow[] | null>(
    null
  );
  const [periodDailyRows, setPeriodDailyRows] = useState<PeriodDailyRow[] | null>(null);
  const [periodDetailedRows, setPeriodDetailedRows] = useState<
    PeriodDetailedRow[] | null
  >(null);
  const [periodReportFeedback, setPeriodReportFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  if (asyncError) {
    throw asyncError;
  }

  useEffect(() => {
    setBranchNameInput(branchSettings.branchName);
    setAllowedIpInput(branchSettings.allowedIp);
    setShiftStartInput(branchSettings.shiftStart ?? DEFAULT_HR_POLICY.SHIFT_START);
    setGraceMinutesInput(
      String(branchSettings.graceMinutes ?? DEFAULT_HR_POLICY.GRACE_MINUTES)
    );
    setMaxBreakMinutesInput(
      String(branchSettings.maxBreakMinutes ?? DEFAULT_HR_POLICY.MAX_BREAK_MINUTES)
    );
    setTargetDailyHoursInput(
      String(branchSettings.targetDailyHours ?? DEFAULT_HR_POLICY.TARGET_DAILY_HOURS)
    );
  }, [
    branchSettings.branchName,
    branchSettings.allowedIp,
    branchSettings.shiftStart,
    branchSettings.graceMinutes,
    branchSettings.maxBreakMinutes,
    branchSettings.targetDailyHours,
  ]);

  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const employeeInsightsMap = useMemo(() => {
    const map = new Map<
      string,
      ReturnType<typeof computeLiveEmployeeInsights>
    >();
    employees.forEach((emp) => {
      map.set(
        emp.id,
        computeLiveEmployeeInsights(
          emp,
          branchSettings,
          logs,
          attendanceRequests,
          nowTick,
          branches
        )
      );
    });
    return map;
  }, [employees, branchSettings, logs, attendanceRequests, nowTick, branches]);

  const getEmployeeMetrics = useCallback(
    (emp: Employee) => {
      const insights = employeeInsightsMap.get(emp.id);
      if (insights) {
        return {
          liveBreakMs: insights.liveBreakMs,
          netWorkMs: insights.netWorkMs,
          insights,
        };
      }
      const fallback = computeLiveEmployeeInsights(
        emp,
        branchSettings,
        logs,
        attendanceRequests,
        nowTick,
        branches
      );
      return {
        liveBreakMs: fallback.liveBreakMs,
        netWorkMs: fallback.netWorkMs,
        insights: fallback,
      };
    },
    [employeeInsightsMap, branchSettings, logs, attendanceRequests, nowTick, branches]
  );

  const selectedNewUserBranch = useMemo(
    () => branches.find((b) => b.id === newUserBranchId) ?? null,
    [branches, newUserBranchId]
  );

  const selectedModalBranch = useMemo(
    () => branches.find((b) => b.id === empBranchId) ?? null,
    [branches, empBranchId]
  );

  const employeeByIdMap = useMemo(() => {
    const map = new Map<string, Employee>();
    employees.forEach((e) => map.set(e.id, e));
    return map;
  }, [employees]);

  const pendingBreakRequests = useMemo(
    () => breakRequests.filter((r) => r.status === 'pending'),
    [breakRequests]
  );

  const pendingAttendanceRequests = useMemo(
    () => attendanceRequests.filter((r) => r.status === 'pending'),
    [attendanceRequests]
  );

  const breakOverageEmployees = useMemo(
    () =>
      employees.filter((e) => {
        if (!e.isActive) return false;
        const ins = employeeInsightsMap.get(e.id);
        return Boolean(ins?.isBreakExceeded);
      }),
    [employees, employeeInsightsMap]
  );

  const absentEmployees = useMemo(
    () =>
      employees.filter((e) => {
        if (!e.isActive) return false;
        return Boolean(employeeInsightsMap.get(e.id)?.isAbsent);
      }),
    [employees, employeeInsightsMap]
  );

  const stats = useMemo(() => {
    const active = employees.filter((e) => e.isActive);
    return {
      total: active.length,
      working: active.filter((e) => e.status === 'working').length,
      onBreak: active.filter((e) => e.status === 'break').length,
      out: active.filter((e) => e.status === 'out').length,
    };
  }, [employees]);

  const filteredEmployees = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return employees
      .filter((emp) => {
        if (statusFilter !== 'all' && emp.status !== statusFilter) return false;
        if (
          q &&
          !emp.name.toLowerCase().includes(q) &&
          !emp.roleTitle.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  }, [employees, searchQuery, statusFilter]);

  const handleExportSummary = () => {
    const statusMap: Record<EmployeeStatus, string> = {
      working: 'على رأس العمل',
      break: 'في بريك',
      out: 'خارج الدوام',
    };
    const rows = filteredEmployees.map((emp) => {
      const { liveBreakMs, netWorkMs } = getEmployeeMetrics(emp);
      return {
        name: emp.name,
        roleTitle: emp.roleTitle,
        statusLabel: statusMap[emp.status],
        totalBreakFormatted: formatDurationAr(liveBreakMs),
        netWorkFormatted: formatDurationAr(netWorkMs),
        deviceStatus: emp.deviceId ? 'مرتبط بجوال' : 'غير مرتبط',
      };
    });
    exportSummaryCsv(rows);
  };

  const reportEmployeeOptions = useMemo(() => {
    const q = reportEmpSearch.trim().toLowerCase();
    return employees
      .filter((emp) => {
        if (!q) return true;
        return (
          emp.name.toLowerCase().includes(q) ||
          emp.roleTitle.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  }, [employees, reportEmpSearch]);

  const applyDatePreset = (preset: 'today' | 'week' | 'month') => {
    const today = new Date();
    const toStr = toLocalDateInput(today);
    if (preset === 'today') {
      setReportFromDate(toStr);
      setReportToDate(toStr);
    } else if (preset === 'week') {
      const start = new Date(today);
      start.setDate(today.getDate() - 6);
      setReportFromDate(toLocalDateInput(start));
      setReportToDate(toStr);
    } else {
      setReportFromDate(
        toLocalDateInput(new Date(today.getFullYear(), today.getMonth(), 1))
      );
      setReportToDate(toStr);
    }
    setPeriodReportFeedback(null);
  };

  const handleGeneratePeriodReport = async (downloadCsv: boolean) => {
    setPeriodReportFeedback(null);

    if (!reportFromDate || !reportToDate) {
      setPeriodReportFeedback({
        ok: false,
        text: 'يرجى تحديد تاريخ البداية وتاريخ النهاية.',
      });
      return;
    }

    const startDate = new Date(`${reportFromDate}T00:00:00`);
    const endDate = new Date(`${reportToDate}T23:59:59.999`);

    if (
      Number.isNaN(startDate.getTime()) ||
      Number.isNaN(endDate.getTime()) ||
      startDate.getTime() > endDate.getTime()
    ) {
      setPeriodReportFeedback({
        ok: false,
        text: 'تاريخ البداية يجب أن يكون قبل أو مساوياً لتاريخ النهاية.',
      });
      return;
    }

    const trimmedSearch = reportEmpSearch.trim().toLowerCase();
    let targetIds: Set<string> | null = null;
    let employeeFileSuffix: string | undefined;
    let scopeLabel = 'جميع الموظفين';

    if (reportEmployeeId !== 'all') {
      targetIds = new Set([reportEmployeeId]);
      const chosen = employees.find((e) => e.id === reportEmployeeId);
      if (chosen) {
        employeeFileSuffix = chosen.name;
        scopeLabel = chosen.name;
      }
    } else if (trimmedSearch.length > 0) {
      if (reportEmployeeOptions.length === 0) {
        setPeriodReportFeedback({
          ok: false,
          text: 'لا يوجد موظف مطابق لاسم البحث المحدد.',
        });
        return;
      }
      targetIds = new Set(reportEmployeeOptions.map((e) => e.id));
      if (reportEmployeeOptions.length === 1) {
        employeeFileSuffix = reportEmployeeOptions[0].name;
        scopeLabel = reportEmployeeOptions[0].name;
      } else {
        scopeLabel = `نتائج البحث (${reportEmployeeOptions.length} موظف)`;
      }
    }

    setPeriodReportLoading(true);
    try {
      const startMs = startDate.getTime();
      const endMs = endDate.getTime();
      const snap = await get(ref(db, 'attendance_logs'));
      const allLogs = mapRtdbRecord(snap.val(), normalizeAttendanceLog);
      const collectedLogs = allLogs
        .filter(
          (l) =>
            typeof l.timestamp === 'number' &&
            l.timestamp >= startMs &&
            l.timestamp <= endMs
        )
        .sort((a, b) => (a.timestamp ?? 0) - (b.timestamp ?? 0));

      const filteredLogs = targetIds
        ? collectedLogs.filter((l) => targetIds!.has(l.employeeId))
        : collectedLogs;

      const employeeMap = new Map<string, Employee>();
      employees.forEach((e) => employeeMap.set(e.id, e));

      setGeneratedReportMode(reportMode);
      const capWarning = '';

      if (reportMode === 'detailed') {
        const detailedRows: PeriodDetailedRow[] = filteredLogs
          .filter((l) => typeof l.timestamp === 'number')
          .map((log) => {
            const d = new Date(log.timestamp!);
            return {
              id: log.id,
              date: toLocalDateInput(d),
              timeFormatted: formatTimestampAr(d),
              dateTimeFormatted: formatDateTimeAr(d),
              employeeId: log.employeeId,
              employeeName: log.employeeName,
              action: log.action,
              actionLabel: getActionLabelAr(log.action),
              ip: log.ip || '—',
              deviceId: log.deviceId || '—',
            };
          });

        setPeriodDetailedRows(detailedRows);
        setPeriodDailyRows(null);
        setPeriodReportRows(null);

        if (downloadCsv) {
          exportPeriodDetailedCsv(
            detailedRows,
            reportFromDate,
            reportToDate,
            employeeFileSuffix
          );
        }

        setPeriodReportFeedback({
          ok: true,
          text: `${downloadCsv ? 'تم توليد وتصدير' : 'تم عرض'} الحركة التفصيلية (${scopeLabel}) من ${reportFromDate} إلى ${reportToDate} (${detailedRows.length} حركة)${capWarning}.`,
        });
        return;
      }

      if (reportMode === 'daily') {
        interface DailyBucket {
          date: string;
          employeeId: string;
          name: string;
          roleTitle: string;
          firstCheckInMs: number | null;
          lastCheckOutMs: number | null;
          completedShifts: number;
          breakCount: number;
          totalBreakMs: number;
          totalNetWorkMs: number;
        }
        interface EmpShiftState {
          activeCheckInMs: number | null;
          activeShiftDay: string | null;
          activeBreakStartMs: number | null;
          shiftBreakMs: number;
        }

        const dailyBuckets = new Map<string, DailyBucket>();
        const shiftStates = new Map<string, EmpShiftState>();

        const getBucket = (
          dateKey: string,
          empId: string,
          fallbackName: string
        ): DailyBucket => {
          const key = `${empId}__${dateKey}`;
          const existing = dailyBuckets.get(key);
          if (existing) return existing;
          const emp = employeeMap.get(empId);
          const created: DailyBucket = {
            date: dateKey,
            employeeId: empId,
            name: emp?.name || fallbackName,
            roleTitle: emp?.roleTitle || '',
            firstCheckInMs: null,
            lastCheckOutMs: null,
            completedShifts: 0,
            breakCount: 0,
            totalBreakMs: 0,
            totalNetWorkMs: 0,
          };
          dailyBuckets.set(key, created);
          return created;
        };

        const getShiftState = (empId: string): EmpShiftState => {
          const existing = shiftStates.get(empId);
          if (existing) return existing;
          const created: EmpShiftState = {
            activeCheckInMs: null,
            activeShiftDay: null,
            activeBreakStartMs: null,
            shiftBreakMs: 0,
          };
          shiftStates.set(empId, created);
          return created;
        };

        filteredLogs.forEach((log) => {
          if (typeof log.timestamp !== 'number') return;
          const t = log.timestamp;
          const logDay = toLocalDateInput(new Date(t));
          const state = getShiftState(log.employeeId);

          if (log.action === 'check_in') {
            state.activeCheckInMs = t;
            state.activeShiftDay = logDay;
            state.activeBreakStartMs = null;
            state.shiftBreakMs = 0;
            const bucket = getBucket(logDay, log.employeeId, log.employeeName);
            if (bucket.firstCheckInMs === null || t < bucket.firstCheckInMs) {
              bucket.firstCheckInMs = t;
            }
          } else if (log.action === 'break_start') {
            const targetDay = state.activeShiftDay ?? logDay;
            const bucket = getBucket(targetDay, log.employeeId, log.employeeName);
            if (state.activeBreakStartMs === null) {
              state.activeBreakStartMs = t;
              bucket.breakCount += 1;
            }
          } else if (log.action === 'break_end') {
            if (state.activeBreakStartMs !== null) {
              const breakDuration = Math.max(0, t - state.activeBreakStartMs);
              const targetDay =
                state.activeShiftDay ??
                toLocalDateInput(new Date(state.activeBreakStartMs));
              const bucket = getBucket(targetDay, log.employeeId, log.employeeName);
              bucket.totalBreakMs += breakDuration;
              state.shiftBreakMs += breakDuration;
              state.activeBreakStartMs = null;
            }
          } else if (log.action === 'check_out') {
            const targetDay = state.activeShiftDay ?? logDay;
            const bucket = getBucket(targetDay, log.employeeId, log.employeeName);
            if (bucket.lastCheckOutMs === null || t > bucket.lastCheckOutMs) {
              bucket.lastCheckOutMs = t;
            }
            if (state.activeBreakStartMs !== null) {
              const breakDuration = Math.max(0, t - state.activeBreakStartMs);
              bucket.totalBreakMs += breakDuration;
              state.shiftBreakMs += breakDuration;
              state.activeBreakStartMs = null;
            }
            if (state.activeCheckInMs !== null) {
              const gross = Math.max(0, t - state.activeCheckInMs);
              const net = Math.max(0, gross - state.shiftBreakMs);
              bucket.totalNetWorkMs += net;
              bucket.completedShifts += 1;
              state.activeCheckInMs = null;
              state.activeShiftDay = null;
              state.shiftBreakMs = 0;
            }
          }
        });

        const nowMs = Date.now();
        const rangeCoversNow = endDate.getTime() >= nowMs - 60_000;
        if (rangeCoversNow) {
          shiftStates.forEach((state, empId) => {
            const emp = employeeMap.get(empId);
            if (
              emp &&
              (emp.status === 'working' || emp.status === 'break') &&
              state.activeCheckInMs !== null &&
              state.activeShiftDay !== null
            ) {
              const bucket = getBucket(state.activeShiftDay, empId, emp.name);
              let openBreak = state.shiftBreakMs;
              if (state.activeBreakStartMs !== null) {
                const liveBreakSlice = Math.max(0, nowMs - state.activeBreakStartMs);
                bucket.totalBreakMs += liveBreakSlice;
                openBreak += liveBreakSlice;
              }
              const liveGross = Math.max(0, nowMs - state.activeCheckInMs);
              bucket.totalNetWorkMs += Math.max(0, liveGross - openBreak);
            }
          });
        }

        const approvedLateExcuseKeys = new Set(
          attendanceRequests
            .filter((r) => r.status === 'approved' && r.type === 'late_excuse')
            .map((r) => `${r.employeeId}__${r.targetDate}`)
        );

        const dailyRows: PeriodDailyRow[] = Array.from(dailyBuckets.values())
          .sort((a, b) => {
            const dateCmp = a.date.localeCompare(b.date);
            if (dateCmp !== 0) return dateCmp;
            return a.name.localeCompare(b.name, 'ar');
          })
          .map((b) => {
            const emp = employeeMap.get(b.employeeId);
            const policy = getEmployeePolicy(emp, branchSettings, branches);
            const isExcused = approvedLateExcuseKeys.has(
              `${b.employeeId}__${b.date}`
            );
            const lateMinutes =
              b.firstCheckInMs !== null && !isExcused
                ? computeLateMinutes(
                    b.firstCheckInMs,
                    policy.shiftStart,
                    policy.graceMinutes
                  )
                : 0;
            const breakOverageMinutes = computeBreakOverageMinutes(
              b.totalBreakMs,
              policy.maxBreakMinutes
            );
            const netHours = b.totalNetWorkMs / 3_600_000;
            const overtimeDiff = netHours - policy.targetDailyHours;
            const estimatedPayFormatted =
              policy.hourlyRate !== null
                ? (netHours * policy.hourlyRate).toFixed(2)
                : '—';

            return {
              rowKey: `${b.employeeId}__${b.date}`,
              date: b.date,
              employeeId: b.employeeId,
              name: b.name,
              roleTitle: b.roleTitle,
              firstCheckInFormatted: b.firstCheckInMs
                ? formatTimestampAr(b.firstCheckInMs)
                : '—',
              lastCheckOutFormatted: b.lastCheckOutMs
                ? formatTimestampAr(b.lastCheckOutMs)
                : 'مستمر',
              completedShifts: b.completedShifts,
              breakCount: b.breakCount,
              totalBreakMs: b.totalBreakMs,
              totalBreakFormatted: formatDurationAr(b.totalBreakMs),
              breakOverageMinutes,
              lateMinutes,
              totalNetWorkMs: b.totalNetWorkMs,
              netWorkFormatted: formatDurationAr(b.totalNetWorkMs),
              netWorkDecimalHours: netHours.toFixed(2),
              overtimeDiffFormatted: formatSignedHoursDiff(overtimeDiff),
              estimatedPayFormatted,
            };
          });

        setPeriodDailyRows(dailyRows);
        setPeriodReportRows(null);
        setPeriodDetailedRows(null);

        if (downloadCsv) {
          exportPeriodDailyCsv(
            dailyRows,
            reportFromDate,
            reportToDate,
            employeeFileSuffix
          );
        }

        setPeriodReportFeedback({
          ok: true,
          text: `${downloadCsv ? 'تم توليد وتصدير' : 'تم عرض'} الحركة التجميعية اليومية (${scopeLabel}) من ${reportFromDate} إلى ${reportToDate} (${dailyRows.length} يوم/سجل)${capWarning}.`,
        });
        return;
      }

      interface Accumulator {
        employeeId: string;
        name: string;
        roleTitle: string;
        activeCheckInMs: number | null;
        activeShiftDay: string | null;
        activeBreakStartMs: number | null;
        shiftBreakMs: number;
        totalBreakMs: number;
        totalNetWorkMs: number;
        completedShifts: number;
        breakCount: number;
        daysSet: Set<string>;
        dailyFirstCheckIn: Map<string, number>;
        dailyBreakMs: Map<string, number>;
      }

      const accumulators = new Map<string, Accumulator>();
      const getOrCreateAcc = (empId: string, fallbackName: string): Accumulator => {
        const existing = accumulators.get(empId);
        if (existing) return existing;
        const emp = employeeMap.get(empId);
        const created: Accumulator = {
          employeeId: empId,
          name: emp?.name || fallbackName,
          roleTitle: emp?.roleTitle || '',
          activeCheckInMs: null,
          activeShiftDay: null,
          activeBreakStartMs: null,
          shiftBreakMs: 0,
          totalBreakMs: 0,
          totalNetWorkMs: 0,
          completedShifts: 0,
          breakCount: 0,
          daysSet: new Set<string>(),
          dailyFirstCheckIn: new Map<string, number>(),
          dailyBreakMs: new Map<string, number>(),
        };
        accumulators.set(empId, created);
        return created;
      };

      employees
        .filter((e) => (targetIds ? targetIds.has(e.id) : e.isActive))
        .forEach((e) => {
          getOrCreateAcc(e.id, e.name);
        });

      filteredLogs.forEach((log) => {
        if (typeof log.timestamp !== 'number') return;
        const t = log.timestamp;
        const logDay = toLocalDateInput(new Date(t));
        const acc = getOrCreateAcc(log.employeeId, log.employeeName);

        if (log.action === 'check_in') {
          acc.activeCheckInMs = t;
          acc.activeShiftDay = logDay;
          acc.activeBreakStartMs = null;
          acc.shiftBreakMs = 0;
          acc.daysSet.add(logDay);
          const prevFirst = acc.dailyFirstCheckIn.get(logDay);
          if (prevFirst === undefined || t < prevFirst) {
            acc.dailyFirstCheckIn.set(logDay, t);
          }
        } else if (log.action === 'break_start') {
          if (acc.activeBreakStartMs === null) {
            acc.activeBreakStartMs = t;
            acc.breakCount += 1;
          }
        } else if (log.action === 'break_end') {
          if (acc.activeBreakStartMs !== null) {
            const breakDuration = Math.max(0, t - acc.activeBreakStartMs);
            const bDay =
              acc.activeShiftDay ??
              toLocalDateInput(new Date(acc.activeBreakStartMs));
            acc.totalBreakMs += breakDuration;
            acc.shiftBreakMs += breakDuration;
            acc.dailyBreakMs.set(bDay, (acc.dailyBreakMs.get(bDay) ?? 0) + breakDuration);
            acc.activeBreakStartMs = null;
          }
        } else if (log.action === 'check_out') {
          if (acc.activeBreakStartMs !== null) {
            const breakDuration = Math.max(0, t - acc.activeBreakStartMs);
            const bDay = acc.activeShiftDay ?? logDay;
            acc.totalBreakMs += breakDuration;
            acc.shiftBreakMs += breakDuration;
            acc.dailyBreakMs.set(bDay, (acc.dailyBreakMs.get(bDay) ?? 0) + breakDuration);
            acc.activeBreakStartMs = null;
          }
          if (acc.activeCheckInMs !== null) {
            const gross = Math.max(0, t - acc.activeCheckInMs);
            const net = Math.max(0, gross - acc.shiftBreakMs);
            acc.totalNetWorkMs += net;
            acc.completedShifts += 1;
            acc.activeCheckInMs = null;
            acc.activeShiftDay = null;
            acc.shiftBreakMs = 0;
          }
        }
      });

      const nowMs = Date.now();
      const rangeCoversNow = endDate.getTime() >= nowMs - 60_000;
      if (rangeCoversNow) {
        accumulators.forEach((acc) => {
          const emp = employeeMap.get(acc.employeeId);
          if (
            emp &&
            (emp.status === 'working' || emp.status === 'break') &&
            acc.activeCheckInMs !== null
          ) {
            let openBreak = acc.shiftBreakMs;
            if (acc.activeBreakStartMs !== null) {
              const liveBreakSlice = Math.max(0, nowMs - acc.activeBreakStartMs);
              const bDay = acc.activeShiftDay ?? toLocalDateInput(new Date(nowMs));
              acc.totalBreakMs += liveBreakSlice;
              acc.dailyBreakMs.set(
                bDay,
                (acc.dailyBreakMs.get(bDay) ?? 0) + liveBreakSlice
              );
              openBreak += liveBreakSlice;
            }
            const liveGross = Math.max(0, nowMs - acc.activeCheckInMs);
            acc.totalNetWorkMs += Math.max(0, liveGross - openBreak);
          }
        });
      }

      const approvedLateExcuseKeys = new Set(
        attendanceRequests
          .filter((r) => r.status === 'approved' && r.type === 'late_excuse')
          .map((r) => `${r.employeeId}__${r.targetDate}`)
      );

      const rows: PeriodReportRow[] = Array.from(accumulators.values())
        .sort((a, b) => a.name.localeCompare(b.name, 'ar'))
        .map((acc) => {
          const emp = employeeMap.get(acc.employeeId);
          const policy = getEmployeePolicy(emp, branchSettings, branches);

          let totalLateMinutes = 0;
          acc.dailyFirstCheckIn.forEach((firstMs, dateKey) => {
            if (!approvedLateExcuseKeys.has(`${acc.employeeId}__${dateKey}`)) {
              totalLateMinutes += computeLateMinutes(
                firstMs,
                policy.shiftStart,
                policy.graceMinutes
              );
            }
          });

          let breakOverageDays = 0;
          acc.dailyBreakMs.forEach((dayBreakMs) => {
            if (computeBreakOverageMinutes(dayBreakMs, policy.maxBreakMinutes) > 0) {
              breakOverageDays += 1;
            }
          });

          const netHours = acc.totalNetWorkMs / 3_600_000;
          const expectedHours = acc.daysSet.size * policy.targetDailyHours;
          const overtimeDiff = netHours - expectedHours;
          const estimatedPayFormatted =
            policy.hourlyRate !== null
              ? (netHours * policy.hourlyRate).toFixed(2)
              : '—';

          return {
            employeeId: acc.employeeId,
            name: acc.name,
            roleTitle: acc.roleTitle,
            attendanceDays: acc.daysSet.size,
            completedShifts: acc.completedShifts,
            breakCount: acc.breakCount,
            totalBreakMs: acc.totalBreakMs,
            totalBreakFormatted: formatDurationAr(acc.totalBreakMs),
            breakOverageDays,
            totalLateMinutes,
            totalNetWorkMs: acc.totalNetWorkMs,
            netWorkFormatted: formatDurationAr(acc.totalNetWorkMs),
            netWorkDecimalHours: netHours.toFixed(2),
            overtimeDiffFormatted: formatSignedHoursDiff(overtimeDiff),
            estimatedPayFormatted,
          };
        });

      setPeriodReportRows(rows);
      setPeriodDailyRows(null);
      setPeriodDetailedRows(null);

      if (downloadCsv) {
        exportPeriodReportCsv(
          rows,
          reportFromDate,
          reportToDate,
          employeeFileSuffix
        );
      }

      setPeriodReportFeedback({
        ok: true,
        text: `${downloadCsv ? 'تم توليد وتصدير' : 'تم عرض'} التقرير الشامل (${scopeLabel}) من ${reportFromDate} إلى ${reportToDate} (${rows.length} موظف، ${filteredLogs.length} حركة)${capWarning}.`,
      });
    } catch (err) {
      try {
        handleDatabaseError(err, OperationType.LIST, 'attendance_logs');
      } catch (wrapped) {
        setAsyncError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    } finally {
      setPeriodReportLoading(false);
    }
  };

  const handleReviewBreakRequest = async (
    req: BreakRequest,
    decision: 'approved' | 'rejected'
  ) => {
    setRequestFeedback(null);
    setBusyRequestId(req.id);

    try {
      const emp = employees.find((e) => e.id === req.employeeId);
      const reviewerName = currentUser.username.slice(0, 80);

      if (decision === 'approved') {
        if (!emp || emp.status !== 'working') {
          setRequestFeedback({
            ok: false,
            text: `تعذر الموافقة: الموظف "${req.employeeName}" ليس على رأس العمل حالياً.`,
          });
          return;
        }

        const logKey = push(ref(db, 'attendance_logs')).key;
        if (!logKey) {
          throw new Error('Failed to generate attendance log key');
        }

        const safeIp = SCHEMA_LIMITS.IP_PATTERN.test(currentIp)
          ? currentIp.slice(0, SCHEMA_LIMITS.IP_MAX)
          : '';

        const updates: Record<string, unknown> = {
          [`break_requests/${req.id}/status`]: 'approved',
          [`break_requests/${req.id}/reviewedAt`]: serverTimestamp(),
          [`break_requests/${req.id}/reviewedBy`]: reviewerName,
          [`break_requests/${req.id}/notified`]: false,
          [`break_requests/${req.id}/updatedAt`]: serverTimestamp(),
          [`employees/${emp.id}/status`]: 'break',
          [`employees/${emp.id}/lastBreakStart`]: Date.now(),
          [`employees/${emp.id}/updatedAt`]: serverTimestamp(),
          [`attendance_logs/${logKey}`]: {
            employeeId: emp.id,
            employeeName: emp.name.slice(0, SCHEMA_LIMITS.EMP_NAME_MAX),
            action: 'break_start',
            ip: safeIp,
            deviceId: (emp.deviceId || 'admin_approved').slice(
              0,
              SCHEMA_LIMITS.DEVICE_ID_MAX
            ),
            createdByUid: currentUser.id,
            timestamp: serverTimestamp(),
          },
        };

        await update(ref(db), updates);
        setRequestFeedback({
          ok: true,
          text: `تم التصديق على بريك "${req.employeeName}" وإرسال إشعار الموافقة فوراً.`,
        });
      } else {
        await update(ref(db, `break_requests/${req.id}`), {
          status: 'rejected',
          reviewedAt: serverTimestamp(),
          reviewedBy: reviewerName,
          notified: false,
          updatedAt: serverTimestamp(),
        });
        setRequestFeedback({
          ok: true,
          text: `تم رفض طلب البريك المقدم من "${req.employeeName}".`,
        });
      }
    } catch (err) {
      try {
        handleDatabaseError(err, OperationType.UPDATE, `break_requests/${req.id}`);
      } catch (wrapped) {
        setAsyncError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    } finally {
      setBusyRequestId(null);
    }
  };

  const handleReviewAttendanceRequest = async (
    req: AttendanceRequest,
    decision: 'approved' | 'rejected'
  ) => {
    setAttRequestFeedback(null);
    setBusyAttReqId(req.id);
    try {
      const reviewerName = currentUser.username.slice(0, 80);

      if (decision === 'rejected') {
        await update(ref(db, `attendance_requests/${req.id}`), {
          status: 'rejected',
          reviewedAt: serverTimestamp(),
          reviewedBy: reviewerName,
          notified: false,
          updatedAt: serverTimestamp(),
        });
        setAttRequestFeedback({
          ok: true,
          text: `تم رفض طلب "${req.employeeName}" (${getAttendanceRequestTypeLabelAr(req.type)}).`,
        });
        return;
      }

      const emp = employees.find((e) => e.id === req.employeeId);
      const updates: Record<string, unknown> = {
        [`attendance_requests/${req.id}/status`]: 'approved',
        [`attendance_requests/${req.id}/reviewedAt`]: serverTimestamp(),
        [`attendance_requests/${req.id}/reviewedBy`]: reviewerName,
        [`attendance_requests/${req.id}/notified`]: false,
        [`attendance_requests/${req.id}/updatedAt`]: serverTimestamp(),
      };

      if (
        (req.type === 'missed_check_in' || req.type === 'missed_check_out') &&
        typeof req.targetTimestampMs === 'number'
      ) {
        const logKey = push(ref(db, 'attendance_logs')).key;
        if (!logKey) {
          throw new Error('Failed to generate attendance log key');
        }
        const action = req.type === 'missed_check_in' ? 'check_in' : 'check_out';
        const safeIp = SCHEMA_LIMITS.IP_PATTERN.test(currentIp)
          ? currentIp.slice(0, SCHEMA_LIMITS.IP_MAX)
          : '';

        updates[`attendance_logs/${logKey}`] = {
          employeeId: req.employeeId,
          employeeName: (emp?.name || req.employeeName).slice(
            0,
            SCHEMA_LIMITS.EMP_NAME_MAX
          ),
          action,
          ip: safeIp,
          deviceId: 'manual_adjustment',
          createdByUid: currentUser.id,
          manualRequestId: req.id,
          timestamp: req.targetTimestampMs,
        };

        const todayStr = toLocalDateInput(new Date());
        if (emp) {
          if (
            req.type === 'missed_check_in' &&
            req.targetDate === todayStr &&
            emp.status === 'out' &&
            (!emp.lastCheckIn || emp.lastCheckIn < req.targetTimestampMs)
          ) {
            updates[`employees/${emp.id}/status`] = 'working';
            updates[`employees/${emp.id}/lastCheckIn`] = req.targetTimestampMs;
            updates[`employees/${emp.id}/lastCheckOut`] = null;
            updates[`employees/${emp.id}/lastBreakStart`] = null;
            updates[`employees/${emp.id}/totalBreakMs`] = 0;
            updates[`employees/${emp.id}/updatedAt`] = serverTimestamp();
          } else if (
            req.type === 'missed_check_out' &&
            (emp.status === 'working' || emp.status === 'break') &&
            emp.lastCheckIn !== null &&
            toLocalDateInput(new Date(emp.lastCheckIn)) === req.targetDate &&
            req.targetTimestampMs >= emp.lastCheckIn
          ) {
            updates[`employees/${emp.id}/status`] = 'out';
            updates[`employees/${emp.id}/lastCheckOut`] = req.targetTimestampMs;
            updates[`employees/${emp.id}/lastBreakStart`] = null;
            updates[`employees/${emp.id}/updatedAt`] = serverTimestamp();
          }
        }
      }

      await update(ref(db), updates);
      setAttRequestFeedback({
        ok: true,
        text: `تم اعتماد طلب "${req.employeeName}" (${getAttendanceRequestTypeLabelAr(req.type)}) وتحديث السجل بنجاح.`,
      });
    } catch (err) {
      try {
        handleDatabaseError(err, OperationType.UPDATE, `attendance_requests/${req.id}`);
      } catch (wrapped) {
        setAsyncError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    } finally {
      setBusyAttReqId(null);
    }
  };

  const handleCreateUserAccount = async () => {
    setAccountFeedback(null);
    const cleanUsername = normalizeUsername(newUsername).slice(
      0,
      SCHEMA_LIMITS.USERNAME_MAX
    );
    const cleanEmail = newEmail.trim().toLowerCase().slice(0, SCHEMA_LIMITS.EMAIL_MAX);
    const cleanRoleTitle = newRoleTitle.trim().slice(0, SCHEMA_LIMITS.ROLE_TITLE_MAX);

    if (cleanUsername.length < SCHEMA_LIMITS.USERNAME_MIN) {
      setAccountFeedback({
        ok: false,
        text: 'اسم المستخدم يجب أن يكون حرفين على الأقل.',
      });
      return;
    }

    if (!cleanEmail || !SCHEMA_LIMITS.EMAIL_PATTERN.test(cleanEmail)) {
      setAccountFeedback({
        ok: false,
        text: 'يرجى إدخال بريد إلكتروني صحيح للحساب.',
      });
      return;
    }

    if (
      newPassword.length < SCHEMA_LIMITS.PASSWORD_MIN ||
      newPassword.length > SCHEMA_LIMITS.PASSWORD_MAX
    ) {
      setAccountFeedback({
        ok: false,
        text: `كلمة المرور يجب أن تكون بين ${SCHEMA_LIMITS.PASSWORD_MIN} و ${SCHEMA_LIMITS.PASSWORD_MAX} أحرف (حسب متطلبات Firebase Auth).`,
      });
      return;
    }

    if (accounts.some((u) => u.email.toLowerCase() === cleanEmail)) {
      setAccountFeedback({
        ok: false,
        text: 'هذا البريد الإلكتروني مسجّل بالفعل في النظام.',
      });
      return;
    }

    setCreatingAccount(true);
    try {
      const { uid, email: createdEmail } = await provisionFirebaseAuthUser(
        cleanEmail,
        newPassword,
        cleanUsername
      );

      const now = Date.now();
      const employeeId = generateSafeId('emp');
      const effectiveRoleTitle =
        cleanRoleTitle || (newRole === 'admin' ? 'مدير' : 'موظف');

      await set(ref(db, `app_users/${uid}`), {
        email: createdEmail,
        username: cleanUsername,
        role: newRole,
        roleTitle: effectiveRoleTitle,
        employeeId,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });

      const selectedBranch =
        branches.find((b) => b.id === newUserBranchId) ?? null;
      const selectedShift =
        selectedBranch?.shifts.find((s) => s.id === newUserShiftId) ?? null;

      if (newRole === 'employee') {
        const pinSeed = newPassword.slice(0, SCHEMA_LIMITS.PIN_MAX).padEnd(4, '0');
        const pinHash = await hashEmployeePin(employeeId, pinSeed);

        await set(ref(db, `employees/${employeeId}`), {
          name: cleanUsername.slice(0, SCHEMA_LIMITS.EMP_NAME_MAX),
          roleTitle: effectiveRoleTitle.slice(0, SCHEMA_LIMITS.ROLE_TITLE_MAX),
          pinHash,
          deviceId: null,
          branchId: selectedBranch?.id ?? null,
          branchName: selectedBranch?.name ?? null,
          shiftId: selectedShift?.id ?? null,
          shiftName: selectedShift?.name ?? null,
          shiftStart: selectedShift?.startTime ?? null,
          shiftEnd: selectedShift?.endTime ?? null,
          graceMinutes: null,
          maxBreakMinutes: null,
          targetDailyHours: null,
          hourlyRate: null,
          status: 'out' satisfies EmployeeStatus,
          isActive: true,
          totalBreakMs: 0,
          lastCheckIn: null,
          lastBreakStart: null,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      setAccountFeedback({
        ok: true,
        text: `تم إنشاء حساب "${cleanUsername}" (${createdEmail}) بصلاحية ${
          newRole === 'admin' ? 'مدير (admin)' : 'موظف (employee)'
        }${
          selectedBranch && newRole === 'employee'
            ? ` وتعيينه في "${selectedBranch.name}"`
            : ''
        } وحفظه لحظياً في قاعدة البيانات.`,
      });

      setNewUsername('');
      setNewEmail('');
      setNewPassword('');
      setNewRoleTitle('');
      setNewUserBranchId('');
      setNewUserShiftId('');
    } catch (err) {
      setAccountFeedback({
        ok: false,
        text: mapFirebaseAuthError(err),
      });
    } finally {
      setCreatingAccount(false);
    }
  };

  // --- إدارة الفروع والشيفتات ---
  const resetBranchEditor = () => {
    setEditingBranch(null);
    setBrName('');
    setBrAllowedIp('');
    setBrGeoEnabled(false);
    setBrLat('');
    setBrLng('');
    setBrRadiusMeters(String(DEFAULT_HR_POLICY.RADIUS_METERS));
    setBrShiftStart(DEFAULT_HR_POLICY.SHIFT_START);
    setBrGraceMinutes(String(DEFAULT_HR_POLICY.GRACE_MINUTES));
    setBrMaxBreakMinutes(String(DEFAULT_HR_POLICY.MAX_BREAK_MINUTES));
    setBrTargetDailyHours(String(DEFAULT_HR_POLICY.TARGET_DAILY_HOURS));
    setBrShifts([
      {
        id: 'shift_morning',
        name: 'الشيفت الصباحي',
        startTime: '09:00',
        endTime: '17:00',
      },
    ]);
    setDraftShiftName('');
    setDraftShiftStart('16:00');
    setDraftShiftEnd('00:00');
  };

  const openEditBranch = (branch: Branch) => {
    setBranchFeedback(null);
    setEditingBranch(branch);
    setBrName(branch.name);
    setBrAllowedIp(branch.allowedIp ?? '');
    setBrGeoEnabled(Boolean(branch.geoEnabled));
    setBrLat(branch.lat !== null && branch.lat !== undefined ? String(branch.lat) : '');
    setBrLng(branch.lng !== null && branch.lng !== undefined ? String(branch.lng) : '');
    setBrRadiusMeters(String(branch.radiusMeters ?? DEFAULT_HR_POLICY.RADIUS_METERS));
    setBrShiftStart(branch.shiftStart || DEFAULT_HR_POLICY.SHIFT_START);
    setBrGraceMinutes(String(branch.graceMinutes ?? DEFAULT_HR_POLICY.GRACE_MINUTES));
    setBrMaxBreakMinutes(
      String(branch.maxBreakMinutes ?? DEFAULT_HR_POLICY.MAX_BREAK_MINUTES)
    );
    setBrTargetDailyHours(
      String(branch.targetDailyHours ?? DEFAULT_HR_POLICY.TARGET_DAILY_HOURS)
    );
    setBrShifts(Array.isArray(branch.shifts) ? [...branch.shifts] : []);
  };

  const handleCaptureBranchGps = async () => {
    setBranchFeedback(null);
    setCapturingBranchGps(true);
    try {
      const fix = await getCurrentBranchLocation();
      setBrLat(fix.lat.toFixed(6));
      setBrLng(fix.lng.toFixed(6));
      setBrGeoEnabled(true);
      setBranchFeedback({
        ok: true,
        text: `تم التقاط إحداثيات موقعك الحالي بنجاح (الدقة ±${fix.accuracyMeters} متر).`,
      });
    } catch (err) {
      setBranchFeedback({
        ok: false,
        text:
          err instanceof Error
            ? err.message
            : 'تعذر التقاط موقع GPS الحالي من المتصفح.',
      });
    } finally {
      setCapturingBranchGps(false);
    }
  };

  const handleAddDraftShift = () => {
    setBranchFeedback(null);
    if (brShifts.length >= SCHEMA_LIMITS.MAX_SHIFTS_PER_BRANCH) {
      setBranchFeedback({
        ok: false,
        text: `الحد الأقصى للشيفتات في الفرع الواحد هو ${SCHEMA_LIMITS.MAX_SHIFTS_PER_BRANCH}.`,
      });
      return;
    }
    const cleanName = draftShiftName.trim().slice(0, SCHEMA_LIMITS.SHIFT_NAME_MAX);
    if (!cleanName) {
      setBranchFeedback({ ok: false, text: 'أدخل اسم الشيفت (مثال: الشيفت المسائي).' });
      return;
    }
    if (
      !SCHEMA_LIMITS.TIME_HHMM_PATTERN.test(draftShiftStart) ||
      !SCHEMA_LIMITS.TIME_HHMM_PATTERN.test(draftShiftEnd)
    ) {
      setBranchFeedback({ ok: false, text: 'يرجى تحديد وقت البداية والنهاية للشيفت.' });
      return;
    }
    const id = `sh_${Date.now().toString(36)}_${Math.random()
      .toString(36)
      .slice(2, 6)}`;
    setBrShifts((prev) => [
      ...prev,
      {
        id,
        name: cleanName,
        startTime: draftShiftStart,
        endTime: draftShiftEnd,
      },
    ]);
    setDraftShiftName('');
  };

  const handleRemoveShift = (shiftId: string) => {
    setBrShifts((prev) => prev.filter((s) => s.id !== shiftId));
  };

  const handleSaveBranch = async () => {
    setBranchFeedback(null);
    const cleanName = brName.trim().slice(0, SCHEMA_LIMITS.BRANCH_NAME_MAX);
    if (!cleanName) {
      setBranchFeedback({ ok: false, text: 'يرجى إدخال اسم الفرع.' });
      return;
    }

    const cleanIp = brAllowedIp.trim().slice(0, SCHEMA_LIMITS.IP_MAX);
    if (cleanIp.length > 0 && !SCHEMA_LIMITS.IP_PATTERN.test(cleanIp)) {
      setBranchFeedback({ ok: false, text: 'صيغة عنوان IP للفرع غير صحيحة.' });
      return;
    }

    const parsedLat = brLat.trim() === '' ? null : Number(brLat);
    const parsedLng = brLng.trim() === '' ? null : Number(brLng);
    if (brGeoEnabled && (parsedLat === null || parsedLng === null)) {
      setBranchFeedback({
        ok: false,
        text: 'عند تفعيل التحقق الجغرافي يجب إدخال خطوط الطول والعرض أو التقاط موقعك.',
      });
      return;
    }
    if (
      parsedLat !== null &&
      (Number.isNaN(parsedLat) || parsedLat < -90 || parsedLat > 90)
    ) {
      setBranchFeedback({ ok: false, text: 'قيمة خط العرض (Latitude) غير صالحة.' });
      return;
    }
    if (
      parsedLng !== null &&
      (Number.isNaN(parsedLng) || parsedLng < -180 || parsedLng > 180)
    ) {
      setBranchFeedback({ ok: false, text: 'قيمة خط الطول (Longitude) غير صالحة.' });
      return;
    }

    const parsedRadius = Number(brRadiusMeters);
    if (Number.isNaN(parsedRadius) || parsedRadius < 10 || parsedRadius > 5000) {
      setBranchFeedback({
        ok: false,
        text: 'نطاق المسافة المسموح (GPS) يجب أن يكون بين 10 و 5000 متر.',
      });
      return;
    }

    if (!SCHEMA_LIMITS.TIME_HHMM_PATTERN.test(brShiftStart)) {
      setBranchFeedback({ ok: false, text: 'وقت بداية الدوام الافتراضي غير صحيح.' });
      return;
    }
    const parsedGrace = Number(brGraceMinutes);
    if (Number.isNaN(parsedGrace) || parsedGrace < 0 || parsedGrace > 240) {
      setBranchFeedback({ ok: false, text: 'فترة السماح يجب أن تكون بين 0 و 240.' });
      return;
    }
    const parsedBreak = Number(brMaxBreakMinutes);
    if (Number.isNaN(parsedBreak) || parsedBreak < 1 || parsedBreak > 240) {
      setBranchFeedback({ ok: false, text: 'مدة البريك المسموحة بين 1 و 240 دقيقة.' });
      return;
    }
    const parsedHours = Number(brTargetDailyHours);
    if (Number.isNaN(parsedHours) || parsedHours < 1 || parsedHours > 24) {
      setBranchFeedback({ ok: false, text: 'ساعات العمل اليومية بين 1 و 24 ساعة.' });
      return;
    }

    setSavingBranch(true);
    try {
      const targetRef = editingBranch
        ? ref(db, `branches/${editingBranch.id}`)
        : push(ref(db, 'branches'));

      await set(targetRef, {
        name: cleanName,
        allowedIp: cleanIp,
        geoEnabled: brGeoEnabled,
        lat: parsedLat,
        lng: parsedLng,
        radiusMeters: Math.round(parsedRadius),
        shiftStart: brShiftStart,
        graceMinutes: Math.round(parsedGrace),
        maxBreakMinutes: Math.round(parsedBreak),
        targetDailyHours: parsedHours,
        shifts: brShifts.slice(0, SCHEMA_LIMITS.MAX_SHIFTS_PER_BRANCH),
        isActive: true,
        createdAt: editingBranch?.createdAt ?? serverTimestamp(),
        updatedAt: serverTimestamp(),
        updatedBy: currentUser.id,
      });

      setBranchFeedback({
        ok: true,
        text: editingBranch
          ? `تم تحديث بيانات فرع "${cleanName}" وشيفتاته بنجاح.`
          : `تمت إضافة فرع "${cleanName}" وشيفتاته بنجاح.`,
      });
      resetBranchEditor();
    } catch (err) {
      try {
        handleDatabaseError(err, OperationType.WRITE, 'branches');
      } catch (wrapped) {
        setAsyncError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    } finally {
      setSavingBranch(false);
    }
  };

  const handleDeleteBranch = async (branchId: string) => {
    setBranchFeedback(null);
    setBusyBranchId(branchId);
    try {
      await remove(ref(db, `branches/${branchId}`));
      if (editingBranch?.id === branchId) {
        resetBranchEditor();
      }
      setConfirmDeleteBranchId(null);
      setBranchFeedback({ ok: true, text: 'تم حذف الفرع بنجاح.' });
    } catch (err) {
      try {
        handleDatabaseError(err, OperationType.DELETE, `branches/${branchId}`);
      } catch (wrapped) {
        setAsyncError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    } finally {
      setBusyBranchId(null);
    }
  };

  const handleSendPasswordReset = async (acc: SessionUser) => {
    setAccountFeedback(null);
    if (!acc.email) {
      setAccountFeedback({
        ok: false,
        text: 'لا يوجد بريد إلكتروني مرتبط بهذا الحساب.',
      });
      return;
    }

    setBusyUserId(acc.id);
    try {
      await sendPasswordResetEmail(auth, acc.email);
      setAccountFeedback({
        ok: true,
        text: `تم إرسال رابط إعادة تعيين كلمة المرور إلى ${acc.email}.`,
      });
    } catch (err) {
      setAccountFeedback({
        ok: false,
        text: mapFirebaseAuthError(err),
      });
    } finally {
      setBusyUserId(null);
    }
  };

  const handleUpdateUserRole = async (acc: SessionUser, nextRole: UserRole) => {
    setAccountFeedback(null);
    if (acc.id === currentUser.id) {
      setAccountFeedback({
        ok: false,
        text: 'لا يمكنك تغيير صلاحية حسابك المسجل حالياً.',
      });
      return;
    }
    if (acc.role === nextRole) return;

    setBusyUserId(acc.id);
    try {
      const nextRoleTitle =
        acc.roleTitle === 'مدير' || acc.roleTitle === 'مدير النظام' || acc.roleTitle === 'موظف'
          ? nextRole === 'admin'
            ? 'مدير'
            : 'موظف'
          : acc.roleTitle;

      await update(ref(db, `app_users/${acc.id}`), {
        role: nextRole,
        roleTitle: nextRoleTitle,
        updatedAt: Date.now(),
      });

      if (nextRole === 'employee') {
        const empSnap = await get(ref(db, `employees/${acc.employeeId}`));
        if (!empSnap.exists()) {
          const defaultPinHash = await hashEmployeePin(acc.employeeId, '0000');
          await set(ref(db, `employees/${acc.employeeId}`), {
            name: acc.username.slice(0, SCHEMA_LIMITS.EMP_NAME_MAX),
            roleTitle: nextRoleTitle.slice(0, SCHEMA_LIMITS.ROLE_TITLE_MAX),
            pinHash: defaultPinHash,
            deviceId: null,
            branchId: null,
            branchName: null,
            shiftId: null,
            shiftName: null,
            shiftStart: null,
            shiftEnd: null,
            graceMinutes: null,
            maxBreakMinutes: null,
            targetDailyHours: null,
            hourlyRate: null,
            status: 'out' satisfies EmployeeStatus,
            isActive: true,
            totalBreakMs: 0,
            lastCheckIn: null,
            lastBreakStart: null,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      }

      setAccountFeedback({
        ok: true,
        text: `تم تحديث دور "${acc.username}" إلى ${
          nextRole === 'admin' ? 'مدير (admin)' : 'موظف (employee)'
        } لحظياً.`,
      });
    } catch {
      setAccountFeedback({
        ok: false,
        text: 'تعذر تحديث دور الحساب في Firebase Realtime Database.',
      });
    } finally {
      setBusyUserId(null);
    }
  };

  const handleToggleAccountActive = async (acc: SessionUser) => {
    setAccountFeedback(null);
    if (acc.id === currentUser.id) {
      setAccountFeedback({
        ok: false,
        text: 'لا يمكنك تعطيل حسابك المسجل حالياً.',
      });
      return;
    }

    setBusyUserId(acc.id);
    try {
      const nextActive = !acc.isActive;
      await update(ref(db, `app_users/${acc.id}`), {
        isActive: nextActive,
        updatedAt: Date.now(),
      });
      setAccountFeedback({
        ok: true,
        text: nextActive
          ? `تم تفعيل حساب "${acc.username}" بنجاح.`
          : `تم تعطيل حساب "${acc.username}" وإغلاق جلسته لحظياً.`,
      });
    } catch {
      setAccountFeedback({
        ok: false,
        text: 'تعذر تحديث حالة الحساب في Firebase Realtime Database.',
      });
    } finally {
      setBusyUserId(null);
    }
  };

  const handleDeleteUserAccount = async (userId: string) => {
    setAccountFeedback(null);
    if (userId === currentUser.id) {
      setAccountFeedback({
        ok: false,
        text: 'لا يمكنك حذف حسابك المسجل حالياً.',
      });
      return;
    }
    setBusyUserId(userId);
    try {
      await remove(ref(db, `app_users/${userId}`));
      setConfirmDeleteUserId(null);
      setAccountFeedback({ ok: true, text: 'تم حذف الحساب لحظياً بنجاح.' });
    } catch {
      setAccountFeedback({
        ok: false,
        text: 'تعذر حذف الحساب من Firebase Realtime Database.',
      });
    } finally {
      setBusyUserId(null);
    }
  };

  const handleSaveBranchSettings = async () => {
    setSettingsFeedback(null);
    const cleanBranch = branchNameInput.trim().slice(0, 80);
    const cleanIp = allowedIpInput.trim().slice(0, SCHEMA_LIMITS.IP_MAX);
    const cleanShiftStart = shiftStartInput.trim();
    const parsedGrace = Number(graceMinutesInput);
    const parsedMaxBreak = Number(maxBreakMinutesInput);
    const parsedTargetHours = Number(targetDailyHoursInput);

    if (cleanIp.length > 0 && !SCHEMA_LIMITS.IP_PATTERN.test(cleanIp)) {
      setSettingsFeedback({
        ok: false,
        text: 'صيغة عنوان IP غير صحيحة.',
      });
      return;
    }

    if (!SCHEMA_LIMITS.TIME_HHMM_PATTERN.test(cleanShiftStart)) {
      setSettingsFeedback({
        ok: false,
        text: 'صيغة وقت بداية الدوام غير صحيحة (مثال: 09:00).',
      });
      return;
    }

    if (Number.isNaN(parsedGrace) || parsedGrace < 0 || parsedGrace > 240) {
      setSettingsFeedback({
        ok: false,
        text: 'فترة السماح يجب أن تكون بين 0 و 240 دقيقة.',
      });
      return;
    }

    if (Number.isNaN(parsedMaxBreak) || parsedMaxBreak < 1 || parsedMaxBreak > 240) {
      setSettingsFeedback({
        ok: false,
        text: 'مدة البريك المسموحة يجب أن تكون بين 1 و 240 دقيقة.',
      });
      return;
    }

    if (
      Number.isNaN(parsedTargetHours) ||
      parsedTargetHours < 1 ||
      parsedTargetHours > 24
    ) {
      setSettingsFeedback({
        ok: false,
        text: 'ساعات العمل المستهدفة يجب أن تكون بين 1 و 24 ساعة.',
      });
      return;
    }

    setSettingsSaving(true);
    try {
      await update(ref(db, 'settings/branch'), {
        branchName: cleanBranch || 'الفرع الرئيسي',
        allowedIp: cleanIp,
        shiftStart: cleanShiftStart,
        graceMinutes: Math.round(parsedGrace),
        maxBreakMinutes: Math.round(parsedMaxBreak),
        targetDailyHours: parsedTargetHours,
        updatedAt: serverTimestamp(),
        updatedBy: currentUser.id,
      });
      setSettingsFeedback({
        ok: true,
        text: 'تم حفظ إعدادات شبكة الفرع وسياسة الدوام والبريك بنجاح.',
      });
    } catch (err) {
      try {
        handleDatabaseError(err, OperationType.WRITE, 'settings/branch');
      } catch (wrapped) {
        setAsyncError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    } finally {
      setSettingsSaving(false);
    }
  };

  const openEmployeeHrModal = (emp: Employee) => {
    setEditingHrEmp(emp);
    setEmpBranchId(emp.branchId ?? '');
    setEmpShiftId(emp.shiftId ?? '');
    setEmpShiftStart(emp.shiftStart ?? '');
    setEmpGraceMinutes(
      typeof emp.graceMinutes === 'number' ? String(emp.graceMinutes) : ''
    );
    setEmpMaxBreakMinutes(
      typeof emp.maxBreakMinutes === 'number' ? String(emp.maxBreakMinutes) : ''
    );
    setEmpTargetDailyHours(
      typeof emp.targetDailyHours === 'number' ? String(emp.targetDailyHours) : ''
    );
    setEmpHourlyRate(
      typeof emp.hourlyRate === 'number' ? String(emp.hourlyRate) : ''
    );
  };

  const handleSaveEmployeeHr = async () => {
    if (!editingHrEmp) return;
    const cleanShift = empShiftStart.trim();
    if (cleanShift && !SCHEMA_LIMITS.TIME_HHMM_PATTERN.test(cleanShift)) {
      setAccountFeedback({ ok: false, text: 'وقت بداية الدوام غير صالح.' });
      return;
    }
    const graceVal = empGraceMinutes.trim() === '' ? null : Number(empGraceMinutes);
    if (graceVal !== null && (Number.isNaN(graceVal) || graceVal < 0 || graceVal > 240)) {
      setAccountFeedback({ ok: false, text: 'فترة السماح يجب أن تكون بين 0 و 240.' });
      return;
    }
    const maxBreakVal =
      empMaxBreakMinutes.trim() === '' ? null : Number(empMaxBreakMinutes);
    if (
      maxBreakVal !== null &&
      (Number.isNaN(maxBreakVal) || maxBreakVal < 1 || maxBreakVal > 240)
    ) {
      setAccountFeedback({ ok: false, text: 'مدة البريك يجب أن تكون بين 1 و 240.' });
      return;
    }
    const targetHoursVal =
      empTargetDailyHours.trim() === '' ? null : Number(empTargetDailyHours);
    if (
      targetHoursVal !== null &&
      (Number.isNaN(targetHoursVal) || targetHoursVal < 1 || targetHoursVal > 24)
    ) {
      setAccountFeedback({ ok: false, text: 'الساعات المستهدفة يجب أن تكون بين 1 و 24.' });
      return;
    }
    const rateVal = empHourlyRate.trim() === '' ? null : Number(empHourlyRate);
    if (rateVal !== null && (Number.isNaN(rateVal) || rateVal < 0 || rateVal > 100000)) {
      setAccountFeedback({ ok: false, text: 'قيمة أجر الساعة غير صالحة.' });
      return;
    }

    const chosenBranch = branches.find((b) => b.id === empBranchId) ?? null;
    const chosenShift =
      chosenBranch?.shifts.find((s) => s.id === empShiftId) ?? null;

    setSavingHrEmp(true);
    try {
      await update(ref(db, `employees/${editingHrEmp.id}`), {
        branchId: chosenBranch?.id ?? null,
        branchName: chosenBranch?.name ?? null,
        shiftId: chosenShift?.id ?? null,
        shiftName: chosenShift?.name ?? null,
        shiftStart: cleanShift || chosenShift?.startTime || null,
        shiftEnd: chosenShift?.endTime ?? null,
        graceMinutes: graceVal !== null ? Math.round(graceVal) : null,
        maxBreakMinutes: maxBreakVal !== null ? Math.round(maxBreakVal) : null,
        targetDailyHours: targetHoursVal,
        hourlyRate: rateVal,
        updatedAt: serverTimestamp(),
      });
      setAccountFeedback({
        ok: true,
        text: `تم حفظ الفرع والشيفت وإعدادات الأجر للموظف "${editingHrEmp.name}".`,
      });
      setEditingHrEmp(null);
    } catch (err) {
      try {
        handleDatabaseError(err, OperationType.UPDATE, `employees/${editingHrEmp.id}`);
      } catch (wrapped) {
        setAsyncError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    } finally {
      setSavingHrEmp(false);
    }
  };

  const handleUnbindDevice = async (emp: Employee) => {
    setBusyEmpId(emp.id);
    try {
      await update(ref(db, `employees/${emp.id}`), {
        deviceId: null,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      try {
        handleDatabaseError(err, OperationType.UPDATE, `employees/${emp.id}`);
      } catch (wrapped) {
        setAsyncError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    } finally {
      setBusyEmpId(null);
    }
  };

  const handleSaveEmployeePin = async (emp: Employee) => {
    const cleanPin = editingPinValue.trim();
    if (
      cleanPin.length < SCHEMA_LIMITS.PIN_MIN ||
      cleanPin.length > SCHEMA_LIMITS.PIN_MAX
    ) {
      setAccountFeedback({
        ok: false,
        text: `رمز PIN يجب أن يكون بين ${SCHEMA_LIMITS.PIN_MIN} و ${SCHEMA_LIMITS.PIN_MAX} أرقام/أحرف.`,
      });
      return;
    }

    setBusyEmpId(emp.id);
    try {
      const pinHash = await hashEmployeePin(emp.id, cleanPin);
      await update(ref(db, `employees/${emp.id}`), {
        pinHash,
        updatedAt: serverTimestamp(),
      });
      setEditingPinEmpId(null);
      setEditingPinValue('');
      setAccountFeedback({ ok: true, text: `تم تحديث رمز PIN للموظف "${emp.name}".` });
    } catch (err) {
      try {
        handleDatabaseError(err, OperationType.UPDATE, `employees/${emp.id}`);
      } catch (wrapped) {
        setAsyncError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    } finally {
      setBusyEmpId(null);
    }
  };

  const handleDeleteEmployee = async (empId: string) => {
    setBusyEmpId(empId);
    try {
      await remove(ref(db, `employees/${empId}`));
      setConfirmDeleteEmpId(null);
    } catch (err) {
      try {
        handleDatabaseError(err, OperationType.DELETE, `employees/${empId}`);
      } catch (wrapped) {
        setAsyncError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    } finally {
      setBusyEmpId(null);
    }
  };

  const ipMatchesBranch =
    !branchSettings.allowedIp ||
    (currentIp && currentIp.trim() === branchSettings.allowedIp.trim());

  const totalPendingCount =
    pendingBreakRequests.length + pendingAttendanceRequests.length;

  return (
    <div
      dir="rtl"
      className="flex-1 grid grid-cols-1 xl:grid-cols-[320px_1fr_340px] xl:h-[calc(100vh-4rem-2.75rem)] xl:overflow-hidden text-slate-900 dark:text-[#edeff2]"
    >
      {/* Right Pane (1st column in RTL): Setup & Config (إدارة النظام) */}
      <section className="overflow-y-auto border-b xl:border-b-0 xl:border-l border-slate-200 dark:border-[#edeff2]/[0.08] p-5 space-y-4">
        <h2 className="font-display text-base font-bold text-[#2563eb] dark:text-[#3b82f6] flex items-center gap-2">
          <Shield className="w-4 h-4 shrink-0" />
          <span>إدارة النظام</span>
        </h2>

        {/* Card 1: إدارة الفروع والشيفتات والنطاق الجغرافي */}
        <div className="bg-white dark:bg-[#16161a] border border-slate-200 dark:border-[#edeff2]/[0.08] hover:border-[#3b82f6]/50 rounded-[4px] p-4 space-y-3 shadow-xs dark:shadow-none transition-colors">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[11px] text-slate-500 dark:text-[#edeff2]/55 flex items-center gap-1.5">
              <Building2 className="w-3.5 h-3.5 text-[#2563eb] dark:text-[#3b82f6]" />
              <span>
                {editingBranch
                  ? `تعديل فرع: ${editingBranch.name}`
                  : `إضافة فرع جديد (${branches.length})`}
              </span>
            </span>
            {editingBranch && (
              <button
                type="button"
                onClick={resetBranchEditor}
                className="text-[11px] font-semibold text-[#2563eb] dark:text-[#3b82f6] hover:underline"
              >
                إلغاء التعديل
              </button>
            )}
          </div>

          <div className="space-y-2">
            <input
              type="text"
              value={brName}
              onChange={(e) => setBrName(e.target.value)}
              placeholder="اسم الفرع (مثال: الفرع الرئيسي)"
              className="w-full bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] px-2.5 py-2 text-xs text-slate-900 dark:text-[#edeff2] placeholder:text-slate-400 dark:placeholder:text-[#edeff2]/35 focus:border-[#3b82f6] focus:outline-none"
            />

            <div className="flex gap-1.5">
              <input
                type="text"
                value={brAllowedIp}
                onChange={(e) => setBrAllowedIp(e.target.value)}
                placeholder="IP الفرع (اختياري)"
                dir="ltr"
                className="w-full bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] px-2.5 py-2 text-xs font-mono text-slate-900 dark:text-[#edeff2] placeholder:text-slate-400 dark:placeholder:text-[#edeff2]/35 focus:border-[#3b82f6] focus:outline-none"
              />
              {currentIp && (
                <button
                  type="button"
                  onClick={() => setBrAllowedIp(currentIp)}
                  className="shrink-0 bg-transparent border border-[#2563eb] dark:border-[#3b82f6] text-[#2563eb] dark:text-[#3b82f6] hover:bg-[#3b82f6]/10 rounded-[2px] px-2.5 text-[11px] font-semibold whitespace-nowrap"
                >
                  IP الحالي
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-mono text-[10px] text-slate-500 dark:text-[#edeff2]/50 mb-1">
                  بداية الدوام
                </label>
                <input
                  type="time"
                  value={brShiftStart}
                  onChange={(e) => setBrShiftStart(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] px-2 py-1.5 text-xs font-mono text-slate-900 dark:text-[#edeff2] focus:border-[#3b82f6] focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-mono text-[10px] text-slate-500 dark:text-[#edeff2]/50 mb-1">
                  سماح التأخير (د)
                </label>
                <input
                  type="number"
                  min={0}
                  max={240}
                  value={brGraceMinutes}
                  onChange={(e) => setBrGraceMinutes(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] px-2 py-1.5 text-xs font-mono text-slate-900 dark:text-[#edeff2] focus:border-[#3b82f6] focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-mono text-[10px] text-slate-500 dark:text-[#edeff2]/50 mb-1">
                  حد البريك (د)
                </label>
                <input
                  type="number"
                  min={1}
                  max={240}
                  value={brMaxBreakMinutes}
                  onChange={(e) => setBrMaxBreakMinutes(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] px-2 py-1.5 text-xs font-mono text-slate-900 dark:text-[#edeff2] focus:border-[#3b82f6] focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-mono text-[10px] text-slate-500 dark:text-[#edeff2]/50 mb-1">
                  ساعات العمل
                </label>
                <input
                  type="number"
                  min={1}
                  max={24}
                  step={0.5}
                  value={brTargetDailyHours}
                  onChange={(e) => setBrTargetDailyHours(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] px-2 py-1.5 text-xs font-mono text-slate-900 dark:text-[#edeff2] focus:border-[#3b82f6] focus:outline-none"
                />
              </div>
            </div>

            {/* GPS Settings */}
            <div className="pt-2 border-t border-slate-200 dark:border-[#edeff2]/[0.08] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 dark:text-[#edeff2]/85 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={brGeoEnabled}
                    onChange={(e) => setBrGeoEnabled(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[#3b82f6]"
                  />
                  <MapPin className="w-3.5 h-3.5 text-[#2563eb] dark:text-[#3b82f6]" />
                  <span>قفل الموقع (GPS)</span>
                </label>
                <button
                  type="button"
                  disabled={capturingBranchGps}
                  onClick={() => void handleCaptureBranchGps()}
                  className="inline-flex items-center gap-1 bg-transparent border border-[#2563eb] dark:border-[#3b82f6] text-[#2563eb] dark:text-[#3b82f6] hover:bg-[#3b82f6]/10 rounded-[2px] px-2 py-1 text-[10px] font-semibold disabled:opacity-50"
                >
                  <Crosshair className="w-3 h-3" />
                  <span>{capturingBranchGps ? 'جاري التحديد...' : 'التقاط GPS'}</span>
                </button>
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                <input
                  type="number"
                  step="any"
                  value={brLat}
                  onChange={(e) => setBrLat(e.target.value)}
                  placeholder="Lat"
                  dir="ltr"
                  className="w-full bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] px-2 py-1.5 text-[11px] font-mono text-slate-900 dark:text-[#edeff2] placeholder:text-slate-400 dark:placeholder:text-[#edeff2]/35 focus:border-[#3b82f6] focus:outline-none"
                />
                <input
                  type="number"
                  step="any"
                  value={brLng}
                  onChange={(e) => setBrLng(e.target.value)}
                  placeholder="Lng"
                  dir="ltr"
                  className="w-full bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] px-2 py-1.5 text-[11px] font-mono text-slate-900 dark:text-[#edeff2] placeholder:text-slate-400 dark:placeholder:text-[#edeff2]/35 focus:border-[#3b82f6] focus:outline-none"
                />
                <input
                  type="number"
                  min={10}
                  max={5000}
                  value={brRadiusMeters}
                  onChange={(e) => setBrRadiusMeters(e.target.value)}
                  placeholder="النطاق م"
                  title="نصف قطر النطاق بالمتر"
                  className="w-full bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] px-2 py-1.5 text-[11px] font-mono text-slate-900 dark:text-[#edeff2] focus:border-[#3b82f6] focus:outline-none"
                />
              </div>
            </div>

            {/* Shifts Builder */}
            <div className="pt-2 border-t border-slate-200 dark:border-[#edeff2]/[0.08] space-y-2">
              <div className="font-mono text-[10px] text-slate-500 dark:text-[#edeff2]/55">
                الشيفتات ({brShifts.length})
              </div>
              {brShifts.length > 0 && (
                <div className="space-y-1">
                  {brShifts.map((sh) => (
                    <div
                      key={sh.id}
                      className="flex items-center justify-between gap-2 bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.06] rounded-[2px] px-2 py-1 text-[11px]"
                    >
                      <span className="truncate font-semibold text-slate-900 dark:text-[#edeff2]">
                        {sh.name}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="font-mono text-slate-500 dark:text-[#edeff2]/65" dir="ltr">
                          {sh.startTime}–{sh.endTime}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRemoveShift(sh.id)}
                          aria-label={`حذف ${sh.name}`}
                          className="text-red-600 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-12 gap-1.5 items-center">
                <input
                  type="text"
                  value={draftShiftName}
                  onChange={(e) => setDraftShiftName(e.target.value)}
                  placeholder="شيفت جديد"
                  className="col-span-5 bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] px-2 py-1.5 text-[11px] text-slate-900 dark:text-[#edeff2] placeholder:text-slate-400 dark:placeholder:text-[#edeff2]/35 focus:border-[#3b82f6] focus:outline-none"
                />
                <input
                  type="time"
                  value={draftShiftStart}
                  onChange={(e) => setDraftShiftStart(e.target.value)}
                  className="col-span-3 bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] px-1 py-1.5 text-[10px] font-mono text-slate-900 dark:text-[#edeff2] focus:border-[#3b82f6] focus:outline-none"
                />
                <input
                  type="time"
                  value={draftShiftEnd}
                  onChange={(e) => setDraftShiftEnd(e.target.value)}
                  className="col-span-3 bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] px-1 py-1.5 text-[10px] font-mono text-slate-900 dark:text-[#edeff2] focus:border-[#3b82f6] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleAddDraftShift}
                  aria-label="إضافة شيفت"
                  className="col-span-1 h-7 flex items-center justify-center bg-transparent border border-[#2563eb] dark:border-[#3b82f6] text-[#2563eb] dark:text-[#3b82f6] hover:bg-[#3b82f6]/10 rounded-[2px]"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <button
              type="button"
              disabled={savingBranch}
              onClick={() => void handleSaveBranch()}
              className="w-full bg-[#3b82f6] hover:bg-[#2563eb] disabled:opacity-50 text-white py-2 px-3 rounded-[2px] text-xs font-semibold transition-colors"
            >
              {savingBranch
                ? 'جاري الحفظ...'
                : editingBranch
                  ? 'حفظ تعديلات الفرع'
                  : 'حفظ إعدادات الفرع'}
            </button>

            {branchFeedback && (
              <div
                className={`p-2 rounded-[2px] text-[11px] font-semibold ${
                  branchFeedback.ok
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-[#10b981]/10 dark:text-[#10b981] dark:border-[#10b981]/30'
                    : 'bg-red-50 text-red-700 border border-red-200 dark:bg-red-500/10 dark:text-red-300 dark:border-red-500/30'
                }`}
              >
                {branchFeedback.text}
              </div>
            )}

            {branches.length > 0 && (
              <div className="pt-2 border-t border-slate-200 dark:border-[#edeff2]/[0.08] space-y-2">
                {branches.map((br) => (
                  <div
                    key={br.id}
                    className="bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.06] rounded-[2px] p-2.5 space-y-1.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900 dark:text-[#edeff2] truncate">
                        {br.name}
                      </span>
                      <span className="font-mono text-[10px] text-[#2563eb] dark:text-[#3b82f6] shrink-0">
                        {br.geoEnabled ? `GPS ${br.radiusMeters}م` : 'بدون GPS'}
                      </span>
                    </div>
                    <div className="font-mono text-[10px] text-slate-500 dark:text-[#edeff2]/55 flex flex-wrap gap-x-2">
                      <span>IP: {br.allowedIp || 'الكل'}</span>
                      <span>·</span>
                      <span>بريك: {br.maxBreakMinutes}د</span>
                      <span>·</span>
                      <span>دوام: {br.targetDailyHours}س</span>
                    </div>
                    <div className="flex items-center justify-end gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={() => openEditBranch(br)}
                        className="inline-flex items-center gap-1 px-2 py-1 border border-[#2563eb]/60 dark:border-[#3b82f6]/60 text-[#2563eb] dark:text-[#3b82f6] hover:bg-[#3b82f6]/10 rounded-[2px] text-[10px] font-semibold"
                      >
                        <Pencil className="w-3 h-3" />
                        <span>تعديل</span>
                      </button>
                      {confirmDeleteBranchId === br.id ? (
                        <button
                          type="button"
                          disabled={busyBranchId === br.id}
                          onClick={() => void handleDeleteBranch(br.id)}
                          className="px-2 py-1 bg-red-600 text-white rounded-[2px] text-[10px] font-semibold"
                        >
                          تأكيد الحذف
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteBranchId(br.id)}
                          className="inline-flex items-center gap-1 px-2 py-1 bg-red-50 text-red-600 hover:bg-red-100 dark:bg-red-500/10 dark:text-red-400 dark:hover:bg-red-500/20 rounded-[2px] text-[10px] font-semibold"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>حذف</span>
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Card 2: إعدادات الشبكة الافتراضية وسياسة الدوام */}
        <div className="bg-white dark:bg-[#16161a] border border-slate-200 dark:border-[#edeff2]/[0.08] hover:border-[#3b82f6]/50 rounded-[4px] p-4 space-y-2.5 shadow-xs dark:shadow-none transition-colors">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[11px] text-slate-500 dark:text-[#edeff2]/55">
              إعدادات الشبكة
            </span>
            <span
              className={`font-mono text-[10px] font-semibold ${
                ipMatchesBranch
                  ? 'text-emerald-600 dark:text-[#10b981]'
                  : 'text-amber-600 dark:text-amber-400'
              }`}
            >
              {ipMatchesBranch ? 'IP مطابق' : 'IP مختلف'}
            </span>
          </div>

          <div className="font-mono text-xs text-slate-900 dark:text-[#edeff2] tabular-nums" dir="ltr">
            IP: {currentIp || '—'}
          </div>

          <input
            type="text"
            value={branchNameInput}
            onChange={(e) => setBranchNameInput(e.target.value)}
            placeholder="اسم الفرع العام"
            className="w-full bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] px-2.5 py-2 text-xs text-slate-900 dark:text-[#edeff2] focus:border-[#3b82f6] focus:outline-none"
          />

          <input
            type="text"
            value={allowedIpInput}
            onChange={(e) => setAllowedIpInput(e.target.value)}
            placeholder="IP المسموح (فارغ = مفتوح)"
            dir="ltr"
            className="w-full bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] px-2.5 py-2 text-xs font-mono text-slate-900 dark:text-[#edeff2] focus:border-[#3b82f6] focus:outline-none"
          />

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block font-mono text-[10px] text-slate-500 dark:text-[#edeff2]/50 mb-1">
                بداية الدوام
              </label>
              <input
                type="time"
                value={shiftStartInput}
                onChange={(e) => setShiftStartInput(e.target.value)}
                className="w-full bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] px-2 py-1.5 text-xs font-mono text-slate-900 dark:text-[#edeff2] focus:border-[#3b82f6] focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-mono text-[10px] text-slate-500 dark:text-[#edeff2]/50 mb-1">
                فترة السماح (د)
              </label>
              <input
                type="number"
                min={0}
                max={240}
                value={graceMinutesInput}
                onChange={(e) => setGraceMinutesInput(e.target.value)}
                className="w-full bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] px-2 py-1.5 text-xs font-mono text-slate-900 dark:text-[#edeff2] focus:border-[#3b82f6] focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-mono text-[10px] text-slate-500 dark:text-[#edeff2]/50 mb-1">
                حد البريك (د)
              </label>
              <input
                type="number"
                min={1}
                max={240}
                value={maxBreakMinutesInput}
                onChange={(e) => setMaxBreakMinutesInput(e.target.value)}
                className="w-full bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] px-2 py-1.5 text-xs font-mono text-slate-900 dark:text-[#edeff2] focus:border-[#3b82f6] focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-mono text-[10px] text-slate-500 dark:text-[#edeff2]/50 mb-1">
                ساعات العمل
              </label>
              <input
                type="number"
                min={1}
                max={24}
                step={0.5}
                value={targetDailyHoursInput}
                onChange={(e) => setTargetDailyHoursInput(e.target.value)}
                className="w-full bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] px-2 py-1.5 text-xs font-mono text-slate-900 dark:text-[#edeff2] focus:border-[#3b82f6] focus:outline-none"
              />
            </div>
          </div>

          {currentIp && (
            <button
              type="button"
              onClick={() => setAllowedIpInput(currentIp)}
              className="w-full bg-transparent border border-[#2563eb] dark:border-[#3b82f6] text-[#2563eb] dark:text-[#3b82f6] hover:bg-[#3b82f6]/10 py-1.5 px-3 rounded-[2px] text-xs font-semibold transition-colors"
            >
              اعتماد IP الحالي
            </button>
          )}

          <button
            type="button"
            disabled={settingsSaving}
            onClick={() => void handleSaveBranchSettings()}
            className="w-full bg-[#3b82f6] hover:bg-[#2563eb] disabled:opacity-50 text-white py-2 px-3 rounded-[2px] text-xs font-semibold transition-colors"
          >
            {settingsSaving ? 'جاري الحفظ...' : 'حفظ إعدادات الشبكة'}
          </button>

          {settingsFeedback && (
            <div
              className={`p-2 rounded-[2px] text-[11px] font-semibold ${
                settingsFeedback.ok
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-[#10b981]/10 dark:text-[#10b981] dark:border-[#10b981]/30'
                  : 'bg-red-50 text-red-700 border border-red-200 dark:bg-red-500/10 dark:text-red-300 dark:border-red-500/30'
              }`}
            >
              {settingsFeedback.text}
            </div>
          )}
        </div>

        {/* Card 3: إضافة حساب وإدارة الحسابات */}
        <div className="bg-white dark:bg-[#16161a] border border-slate-200 dark:border-[#edeff2]/[0.08] hover:border-[#3b82f6]/50 rounded-[4px] p-4 space-y-2.5 shadow-xs dark:shadow-none transition-colors">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[11px] text-slate-500 dark:text-[#edeff2]/55 flex items-center gap-1.5">
              <UserPlus className="w-3.5 h-3.5 text-[#2563eb] dark:text-[#3b82f6]" />
              <span>إضافة حساب</span>
            </span>
          </div>

          <input
            type="text"
            value={newUsername}
            onChange={(e) => setNewUsername(e.target.value)}
            placeholder="الاسم الكامل للموظف أو المدير"
            className="w-full bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] px-2.5 py-2 text-xs text-slate-900 dark:text-[#edeff2] placeholder:text-slate-400 dark:placeholder:text-[#edeff2]/35 focus:border-[#3b82f6] focus:outline-none"
          />
          <input
            type="email"
            dir="ltr"
            value={newEmail}
            onChange={(e) => setNewEmail(e.target.value)}
            placeholder="البريد الإلكتروني (name@company.com)"
            className="w-full text-left bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] px-2.5 py-2 text-xs font-mono text-slate-900 dark:text-[#edeff2] placeholder:text-slate-400 dark:placeholder:text-[#edeff2]/35 focus:border-[#3b82f6] focus:outline-none"
          />
          <input
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="كلمة المرور (6 أحرف على الأقل)"
            className="w-full bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] px-2.5 py-2 text-xs font-mono text-slate-900 dark:text-[#edeff2] placeholder:text-slate-400 dark:placeholder:text-[#edeff2]/35 focus:border-[#3b82f6] focus:outline-none"
          />
          <input
            type="text"
            value={newRoleTitle}
            onChange={(e) => setNewRoleTitle(e.target.value)}
            placeholder="المسمى الوظيفي (اختياري)"
            className="w-full bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] px-2.5 py-2 text-xs text-slate-900 dark:text-[#edeff2] placeholder:text-slate-400 dark:placeholder:text-[#edeff2]/35 focus:border-[#3b82f6] focus:outline-none"
          />
          <select
            value={newRole}
            onChange={(e) => setNewRole(e.target.value as UserRole)}
            aria-label="دور الحساب"
            className="w-full bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] px-2.5 py-2 text-xs text-slate-900 dark:text-[#edeff2] focus:border-[#3b82f6] focus:outline-none"
          >
            <option value="employee">موظف (employee)</option>
            <option value="admin">مدير (admin)</option>
          </select>
          <select
            value={newUserBranchId}
            onChange={(e) => {
              setNewUserBranchId(e.target.value);
              setNewUserShiftId('');
            }}
            aria-label="الفرع التابع له الموظف"
            className="w-full bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] px-2.5 py-2 text-xs text-slate-900 dark:text-[#edeff2] focus:border-[#3b82f6] focus:outline-none"
          >
            <option value="">الفرع الافتراضي العام</option>
            {branches.map((br) => (
              <option key={br.id} value={br.id}>
                فرع: {br.name}
              </option>
            ))}
          </select>
          <select
            value={newUserShiftId}
            onChange={(e) => setNewUserShiftId(e.target.value)}
            disabled={!selectedNewUserBranch || selectedNewUserBranch.shifts.length === 0}
            aria-label="الشيفت التابع له الموظف"
            className="w-full bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] px-2.5 py-2 text-xs text-slate-900 dark:text-[#edeff2] focus:border-[#3b82f6] focus:outline-none disabled:opacity-50"
          >
            <option value="">
              {selectedNewUserBranch
                ? `افتراضي الفرع (${selectedNewUserBranch.shiftStart})`
                : 'اختر الفرع أولاً للشيفت'}
            </option>
            {selectedNewUserBranch?.shifts.map((sh) => (
              <option key={sh.id} value={sh.id}>
                {sh.name} ({sh.startTime} - {sh.endTime})
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={creatingAccount}
            onClick={() => void handleCreateUserAccount()}
            className="w-full bg-[#3b82f6] hover:bg-[#2563eb] disabled:opacity-50 text-white py-2 px-3 rounded-[2px] text-xs font-semibold transition-colors"
          >
            {creatingAccount ? 'جاري الإنشاء...' : 'إنشاء حساب'}
          </button>

          {accountFeedback && (
            <div
              className={`p-2 rounded-[2px] text-[11px] font-semibold leading-relaxed ${
                accountFeedback.ok
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-[#10b981]/10 dark:text-[#10b981] dark:border-[#10b981]/30'
                  : 'bg-red-50 text-red-700 border border-red-200 dark:bg-red-500/10 dark:text-red-300 dark:border-red-500/30'
              }`}
            >
              {accountFeedback.text}
            </div>
          )}

          {/* Compact Accounts Management List */}
          <div className="pt-2 border-t border-slate-200 dark:border-[#edeff2]/[0.08] space-y-1.5">
            <div className="font-mono text-[10px] text-slate-500 dark:text-[#edeff2]/50">
              الحسابات المسجلة ({accounts.length})
            </div>
            {accountsLoading ? (
              <p className="text-[11px] text-slate-500 dark:text-[#edeff2]/50">جاري تحميل الحسابات...</p>
            ) : (
              <div className="space-y-1.5 max-h-56 overflow-y-auto">
                {accounts.map((acc) => {
                  const linkedEmp = employeeByIdMap.get(acc.employeeId);
                  const policy = getEmployeePolicy(linkedEmp, branchSettings, branches);
                  return (
                    <div
                      key={acc.id}
                      className="bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.06] rounded-[2px] p-2 text-xs space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900 dark:text-[#edeff2] truncate">
                          {acc.username}
                        </span>
                        <span className="font-mono text-[10px] text-slate-500 dark:text-[#edeff2]/55 shrink-0">
                          {acc.role === 'admin' ? 'مدير' : 'موظف'}
                          {!acc.isActive ? ' · معطّل' : ''}
                        </span>
                      </div>
                      {acc.email && (
                        <div
                          dir="ltr"
                          className="text-left font-mono text-[10px] text-slate-500 dark:text-[#edeff2]/55 truncate"
                        >
                          {acc.email}
                        </div>
                      )}
                      <div className="text-[10px] text-slate-500 dark:text-[#edeff2]/50 truncate">
                        {policy.branchName}
                        {policy.shiftName ? ` · ${policy.shiftName}` : ''}
                      </div>
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        {acc.id !== currentUser.id && (
                          <select
                            value={acc.role}
                            disabled={busyUserId === acc.id}
                            aria-label={`دور ${acc.username}`}
                            onChange={(e) =>
                              void handleUpdateUserRole(
                                acc,
                                e.target.value as UserRole
                              )
                            }
                            className="bg-white dark:bg-[#16161a] border border-slate-300 dark:border-[#edeff2]/[0.12] rounded-[2px] px-1.5 py-0.5 text-[10px] text-slate-700 dark:text-[#edeff2]/85 focus:border-[#3b82f6] focus:outline-none disabled:opacity-50"
                          >
                            <option value="employee">موظف</option>
                            <option value="admin">مدير</option>
                          </select>
                        )}
                        {acc.email && (
                          <button
                            type="button"
                            disabled={busyUserId === acc.id}
                            onClick={() => void handleSendPasswordReset(acc)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 border border-slate-300 dark:border-[#edeff2]/[0.12] text-slate-600 dark:text-[#edeff2]/75 hover:text-[#2563eb] dark:hover:text-[#3b82f6] hover:border-[#2563eb] dark:hover:border-[#3b82f6] rounded-[2px] text-[10px] disabled:opacity-50"
                          >
                            <KeyRound className="w-3 h-3" />
                            <span>إعادة تعيين كلمة المرور</span>
                          </button>
                        )}
                        {acc.id !== currentUser.id && (
                          <button
                            type="button"
                            disabled={busyUserId === acc.id}
                            onClick={() => void handleToggleAccountActive(acc)}
                            className={`px-2 py-0.5 border rounded-[2px] text-[10px] disabled:opacity-50 ${
                              acc.isActive
                                ? 'border-amber-300 text-amber-700 hover:bg-amber-50 dark:border-amber-500/30 dark:text-amber-300 dark:hover:bg-amber-500/10'
                                : 'border-emerald-300 text-emerald-700 hover:bg-emerald-50 dark:border-[#10b981]/30 dark:text-[#10b981] dark:hover:bg-[#10b981]/10'
                            }`}
                          >
                            {acc.isActive ? 'تعطيل' : 'تفعيل'}
                          </button>
                        )}
                        {acc.id !== currentUser.id &&
                          (confirmDeleteUserId === acc.id ? (
                            <button
                              type="button"
                              disabled={busyUserId === acc.id}
                              onClick={() => void handleDeleteUserAccount(acc.id)}
                              className="bg-red-600 text-white px-2 py-0.5 rounded-[2px] text-[10px] font-semibold"
                            >
                              تأكيد
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteUserId(acc.id)}
                              aria-label={`حذف ${acc.username}`}
                              className="p-1 text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/15 rounded-[2px]"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Center Pane: Live Monitoring (الحالة اللحظية) */}
      <section className="overflow-y-auto border-b xl:border-b-0 xl:border-l border-slate-200 dark:border-[#edeff2]/[0.08] p-5 sm:p-6 bg-slate-50/70 dark:bg-[#edeff2]/[0.01] space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-base font-bold text-[#2563eb] dark:text-[#3b82f6] flex items-center gap-2">
            <Users className="w-4 h-4 shrink-0" />
            <span>الحالة اللحظية</span>
          </h2>
          <button
            type="button"
            onClick={handleExportSummary}
            className="inline-flex items-center gap-1.5 bg-transparent border border-[#2563eb] dark:border-[#3b82f6] text-[#2563eb] dark:text-[#3b82f6] hover:bg-[#3b82f6]/10 rounded-[2px] px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>تصدير الملخص (CSV)</span>
          </button>
        </div>

        {/* 4 KPI Stat Boxes matching Variation 3 */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="bg-white dark:bg-[#16161a] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] p-4 text-center shadow-xs dark:shadow-none">
            <div className="font-mono text-[10px] text-slate-500 dark:text-[#edeff2]/55">الإجمالي</div>
            <div className="font-display text-3xl font-bold tabular-nums mt-1 text-slate-900 dark:text-[#edeff2]">
              {String(stats.total).padStart(2, '0')}
            </div>
          </div>
          <div className="bg-white dark:bg-[#16161a] border border-slate-200 dark:border-[#edeff2]/[0.08] border-b-2 border-b-emerald-600 dark:border-b-[#10b981] rounded-[2px] p-4 text-center shadow-xs dark:shadow-none">
            <div className="font-mono text-[10px] text-emerald-600 dark:text-[#10b981]">نشط</div>
            <div className="font-display text-3xl font-bold tabular-nums mt-1 text-slate-900 dark:text-[#edeff2]">
              {String(stats.working).padStart(2, '0')}
            </div>
          </div>
          <div className="bg-white dark:bg-[#16161a] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] p-4 text-center shadow-xs dark:shadow-none">
            <div className="font-mono text-[10px] text-amber-600 dark:text-amber-400">بريك</div>
            <div className="font-display text-3xl font-bold tabular-nums mt-1 text-slate-900 dark:text-[#edeff2]">
              {String(stats.onBreak).padStart(2, '0')}
            </div>
          </div>
          <div className="bg-white dark:bg-[#16161a] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] p-4 text-center shadow-xs dark:shadow-none">
            <div className="font-mono text-[10px] text-slate-500 dark:text-[#edeff2]/55">خارج</div>
            <div className="font-display text-3xl font-bold tabular-nums mt-1 text-slate-900 dark:text-[#edeff2]">
              {String(stats.out).padStart(2, '0')}
            </div>
          </div>
        </div>

        {/* Break overage / absence alerts */}
        {(breakOverageEmployees.length > 0 || absentEmployees.length > 0) && (
          <div className="space-y-2">
            {breakOverageEmployees.length > 0 && (
              <div className="flex items-center gap-2 rounded-[2px] border border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 px-3.5 py-2.5 text-xs font-semibold dark:text-amber-300">
                <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>
                  تجاوز مدة البريك ({breakOverageEmployees.length}):{' '}
                  {breakOverageEmployees
                    .map((e) => {
                      const over = employeeInsightsMap.get(e.id)?.breakOverageMinutes ?? 0;
                      return `${e.name} (+${over} د)`;
                    })
                    .join('، ')}
                </span>
              </div>
            )}
            {absentEmployees.length > 0 && (
              <div className="flex items-center gap-2 rounded-[2px] border border-red-200 bg-red-50 text-red-800 dark:border-red-500/30 dark:bg-red-500/10 px-3.5 py-2.5 text-xs font-semibold dark:text-red-300">
                <Clock className="h-4 w-4 text-red-600 dark:text-red-400 shrink-0" />
                <span>
                  لم يسجلوا دخولاً بعد فترة السماح ({absentEmployees.length}):{' '}
                  {absentEmployees.map((e) => e.name).join('، ')}
                </span>
              </div>
            )}
          </div>
        )}

        {/* Filter & Search Bar */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400 dark:text-[#edeff2]/45" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="ابحث عن موظف..."
              className="w-full bg-white dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] py-2 pr-9 pl-3 text-xs text-slate-900 dark:text-[#edeff2] placeholder:text-slate-400 dark:placeholder:text-[#edeff2]/35 focus:border-[#3b82f6] focus:outline-none"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | EmployeeStatus)}
            className="bg-white dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] px-3 py-2 text-xs text-slate-900 dark:text-[#edeff2] focus:border-[#3b82f6] focus:outline-none"
          >
            <option value="all">جميع الحالات</option>
            <option value="working">على رأس العمل</option>
            <option value="break">في بريك</option>
            <option value="out">خارج الدوام</option>
          </select>
        </div>

        {/* Live Employees Table */}
        {employeesLoading ? (
          <div className="space-y-2">
            {[1, 2, 3].map((idx) => (
              <div key={idx} className="h-11 bg-white dark:bg-[#16161a] rounded-[2px] animate-pulse" />
            ))}
          </div>
        ) : filteredEmployees.length === 0 ? (
          <div className="bg-white dark:bg-[#16161a] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[4px] p-8 text-center text-xs text-slate-500 dark:text-[#edeff2]/55">
            لا يوجد موظفون مطابقون للبحث الحالي.
          </div>
        ) : (
          <div className="overflow-x-auto bg-white dark:bg-[#16161a] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[4px] shadow-xs dark:shadow-none">
            <table className="w-full border-collapse text-right text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-[#edeff2]/[0.08] text-slate-500 dark:text-[#edeff2]/45">
                  <th className="py-2.5 px-3 font-normal">الموظف</th>
                  <th className="py-2.5 px-3 font-normal">الحالة</th>
                  <th className="py-2.5 px-3 font-normal">البريك / الالتزام</th>
                  <th className="py-2.5 px-3 font-normal">صافي العمل</th>
                  <th className="py-2.5 px-3 font-normal">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#edeff2]/[0.04]">
                {filteredEmployees.map((emp) => {
                  const { liveBreakMs, netWorkMs, insights } =
                    getEmployeeMetrics(emp);
                  return (
                    <tr
                      key={emp.id}
                      className={`hover:bg-slate-50 dark:hover:bg-[#edeff2]/[0.02] transition-colors ${
                        insights.isBreakExceeded
                          ? 'bg-amber-50/70 dark:bg-amber-500/[0.06]'
                          : insights.isAbsent
                            ? 'bg-red-50/70 dark:bg-red-500/[0.06]'
                            : ''
                      }`}
                    >
                      <td className="py-3 px-3">
                        <div className="font-semibold text-slate-900 dark:text-[#edeff2]">{emp.name}</div>
                        <div className="font-mono text-[10px] text-slate-500 dark:text-[#edeff2]/50 mt-0.5">
                          {insights.policy.branchName}
                          {insights.policy.shiftName ? ` · ${insights.policy.shiftName}` : ''}
                          {insights.policy.hourlyRate !== null
                            ? ` · ${insights.policy.hourlyRate}/س`
                            : ''}
                          {emp.deviceId ? ' · جهاز مرتبط' : ''}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <StatusText status={emp.status} />
                        <div className="text-[10px] mt-0.5">
                          {insights.hasApprovedLeaveToday ? (
                            <span className="text-emerald-600 dark:text-[#10b981]">إجازة معتمدة</span>
                          ) : insights.isAbsent ? (
                            <span className="text-red-600 dark:text-red-400">
                              غائب ({insights.policy.shiftStart})
                            </span>
                          ) : insights.lateMinutes > 0 ? (
                            <span className="text-amber-600 dark:text-amber-400">
                              تأخير {insights.lateMinutes} د
                            </span>
                          ) : insights.hasCheckedInToday ? (
                            <span className="text-slate-500 dark:text-[#edeff2]/55">
                              في الموعد ({insights.policy.shiftStart})
                            </span>
                          ) : (
                            <span className="text-slate-400 dark:text-[#edeff2]/45">
                              الدوام {insights.policy.shiftStart}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-3 font-mono tabular-nums">
                        <span
                          className={
                            insights.isBreakExceeded
                              ? 'text-red-600 dark:text-red-400 font-semibold'
                              : 'text-slate-700 dark:text-[#edeff2]/80'
                          }
                        >
                          {formatDurationAr(liveBreakMs)}
                        </span>
                        {insights.isBreakExceeded && (
                          <div className="text-[10px] text-red-600 dark:text-red-400">
                            (+{insights.breakOverageMinutes} د)
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 font-mono tabular-nums font-semibold text-slate-900 dark:text-[#edeff2]">
                        {formatDurationAr(netWorkMs)}
                      </td>
                      <td className="py-3 px-3">
                        {editingPinEmpId === emp.id ? (
                          <div className="flex flex-wrap items-center gap-1">
                            <input
                              type="text"
                              value={editingPinValue}
                              onChange={(e) => setEditingPinValue(e.target.value)}
                              placeholder="PIN"
                              className="w-20 bg-slate-50 dark:bg-[#1e1e24] border border-slate-300 dark:border-[#edeff2]/[0.12] rounded-[2px] px-2 py-1 text-[11px] font-mono text-slate-900 dark:text-[#edeff2]"
                            />
                            <button
                              type="button"
                              disabled={busyEmpId === emp.id}
                              onClick={() => void handleSaveEmployeePin(emp)}
                              className="bg-[#3b82f6] text-white px-2 py-1 rounded-[2px] text-[10px] font-semibold"
                            >
                              حفظ
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingPinEmpId(null);
                                setEditingPinValue('');
                              }}
                              className="bg-slate-100 dark:bg-[#1e1e24] text-slate-600 dark:text-[#edeff2]/70 px-2 py-1 rounded-[2px] text-[10px]"
                            >
                              إلغاء
                            </button>
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEmployeeHrModal(emp)}
                              className="inline-flex items-center gap-1 border border-[#2563eb] dark:border-[#3b82f6] text-[#2563eb] dark:text-[#3b82f6] hover:bg-[#3b82f6]/10 rounded-[2px] px-2 py-1 text-[11px] font-semibold"
                            >
                              <SlidersHorizontal className="w-3 h-3" />
                              <span>الدوام</span>
                            </button>
                            {emp.deviceId && (
                              <button
                                type="button"
                                disabled={busyEmpId === emp.id}
                                onClick={() => void handleUnbindDevice(emp)}
                                title="فك ربط الجهاز"
                                className="inline-flex items-center gap-1 border border-slate-300 dark:border-[#edeff2]/[0.12] text-slate-600 dark:text-[#edeff2]/75 hover:border-[#2563eb] dark:hover:border-[#3b82f6] hover:text-[#2563eb] dark:hover:text-[#3b82f6] rounded-[2px] px-2 py-1 text-[11px]"
                              >
                                <Unlink className="w-3 h-3" />
                                <span>فك</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setEditingPinEmpId(emp.id);
                                setEditingPinValue('');
                              }}
                              className="inline-flex items-center gap-1 border border-slate-300 dark:border-[#edeff2]/[0.12] text-slate-600 dark:text-[#edeff2]/75 hover:border-[#2563eb] dark:hover:border-[#3b82f6] hover:text-[#2563eb] dark:hover:text-[#3b82f6] rounded-[2px] px-2 py-1 text-[11px]"
                            >
                              <KeyRound className="w-3 h-3" />
                              <span>PIN</span>
                            </button>
                            {confirmDeleteEmpId === emp.id ? (
                              <button
                                type="button"
                                disabled={busyEmpId === emp.id}
                                onClick={() => void handleDeleteEmployee(emp.id)}
                                className="bg-red-600 text-white rounded-[2px] px-2 py-1 text-[11px] font-semibold"
                              >
                                تأكيد
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteEmpId(emp.id)}
                                aria-label={`حذف ${emp.name}`}
                                className="p-1.5 bg-red-50 text-red-600 hover:bg-red-100 dark:bg-red-500/10 dark:text-red-400 dark:hover:bg-red-500/20 rounded-[2px]"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Report Preview Table (when user clicks معاينة التقرير in Left Pane) */}
        {(periodReportRows || periodDailyRows || periodDetailedRows) && (
          <div className="bg-white dark:bg-[#16161a] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[4px] p-4 space-y-3 shadow-xs dark:shadow-none">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-[#edeff2]/[0.08]">
              <div className="flex items-center gap-2 text-xs font-bold text-[#2563eb] dark:text-[#3b82f6]">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>معاينة نتائج التقرير ({reportFromDate} — {reportToDate})</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setPeriodReportRows(null);
                  setPeriodDailyRows(null);
                  setPeriodDetailedRows(null);
                }}
                className="text-xs text-slate-500 hover:text-slate-900 dark:text-[#edeff2]/55 dark:hover:text-[#edeff2]"
              >
                إغلاق المعاينة
              </button>
            </div>

            {generatedReportMode === 'summary' && periodReportRows && (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-right text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-[#edeff2]/[0.08] text-slate-500 dark:text-[#edeff2]/45">
                      <th className="py-2 px-2.5 font-normal">الموظف</th>
                      <th className="py-2 px-2.5 font-normal">أيام الحضور</th>
                      <th className="py-2 px-2.5 font-normal">التأخير</th>
                      <th className="py-2 px-2.5 font-normal">البريك</th>
                      <th className="py-2 px-2.5 font-normal">صافي العمل</th>
                      <th className="py-2 px-2.5 font-normal">إضافي / فرق</th>
                      <th className="py-2 px-2.5 font-normal">الراتب</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-[#edeff2]/[0.04]">
                    {periodReportRows.map((r) => (
                      <tr
                        key={r.employeeId}
                        className={r.breakOverageDays > 0 ? 'bg-amber-50/70 dark:bg-amber-500/[0.06]' : ''}
                      >
                        <td className="py-2 px-2.5 font-semibold">{r.name}</td>
                        <td className="py-2 px-2.5 font-mono tabular-nums">{r.attendanceDays}</td>
                        <td className="py-2 px-2.5 font-mono tabular-nums">
                          {r.totalLateMinutes > 0 ? (
                            <span className="text-amber-600 dark:text-amber-400">{r.totalLateMinutes} د</span>
                          ) : (
                            '0'
                          )}
                        </td>
                        <td className="py-2 px-2.5 font-mono tabular-nums">
                          <span>{r.totalBreakFormatted}</span>
                          {r.breakOverageDays > 0 && (
                            <span className="mr-1 text-[10px] text-red-600 dark:text-red-400">
                              (تجاوز {r.breakOverageDays})
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-2.5 font-mono tabular-nums text-[#2563eb] dark:text-[#3b82f6]">
                          {r.netWorkFormatted} ({r.netWorkDecimalHours}h)
                        </td>
                        <td className="py-2 px-2.5 font-mono tabular-nums" dir="ltr">
                          <span
                            className={
                              r.overtimeDiffFormatted.startsWith('+')
                                ? 'text-emerald-600 dark:text-[#10b981]'
                                : r.overtimeDiffFormatted.startsWith('-')
                                  ? 'text-red-600 dark:text-red-400'
                                  : 'text-slate-500 dark:text-[#edeff2]/60'
                            }
                          >
                            {r.overtimeDiffFormatted}h
                          </span>
                        </td>
                        <td className="py-2 px-2.5 font-mono tabular-nums">
                          {r.estimatedPayFormatted}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {generatedReportMode === 'daily' && periodDailyRows && (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-right text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-[#edeff2]/[0.08] text-slate-500 dark:text-[#edeff2]/45">
                      <th className="py-2 px-2 font-normal">التاريخ</th>
                      <th className="py-2 px-2 font-normal">الموظف</th>
                      <th className="py-2 px-2 font-normal">دخول</th>
                      <th className="py-2 px-2 font-normal">خروج</th>
                      <th className="py-2 px-2 font-normal">تأخير</th>
                      <th className="py-2 px-2 font-normal">البريك</th>
                      <th className="py-2 px-2 font-normal">صافي العمل</th>
                      <th className="py-2 px-2 font-normal">فرق</th>
                      <th className="py-2 px-2 font-normal">الراتب</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-[#edeff2]/[0.04]">
                    {periodDailyRows.map((d) => (
                      <tr
                        key={d.rowKey}
                        className={d.breakOverageMinutes > 0 ? 'bg-amber-50/70 dark:bg-amber-500/[0.06]' : ''}
                      >
                        <td className="py-2 px-2 font-mono tabular-nums">{d.date}</td>
                        <td className="py-2 px-2 font-semibold">{d.name}</td>
                        <td className="py-2 px-2 font-mono tabular-nums">{d.firstCheckInFormatted}</td>
                        <td className="py-2 px-2 font-mono tabular-nums">{d.lastCheckOutFormatted}</td>
                        <td className="py-2 px-2 font-mono tabular-nums">
                          {d.lateMinutes > 0 ? (
                            <span className="text-amber-600 dark:text-amber-400">{d.lateMinutes} د</span>
                          ) : (
                            '0'
                          )}
                        </td>
                        <td className="py-2 px-2 font-mono tabular-nums">
                          <span>{d.totalBreakFormatted}</span>
                          {d.breakOverageMinutes > 0 && (
                            <span className="mr-1 text-[10px] text-red-600 dark:text-red-400">
                              (+{d.breakOverageMinutes}د)
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-2 font-mono tabular-nums text-[#2563eb] dark:text-[#3b82f6]">
                          {d.netWorkFormatted}
                        </td>
                        <td className="py-2 px-2 font-mono tabular-nums" dir="ltr">
                          <span
                            className={
                              d.overtimeDiffFormatted.startsWith('+')
                                ? 'text-emerald-600 dark:text-[#10b981]'
                                : d.overtimeDiffFormatted.startsWith('-')
                                  ? 'text-red-600 dark:text-red-400'
                                  : 'text-slate-500 dark:text-[#edeff2]/60'
                            }
                          >
                            {d.overtimeDiffFormatted}h
                          </span>
                        </td>
                        <td className="py-2 px-2 font-mono tabular-nums">
                          {d.estimatedPayFormatted}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {generatedReportMode === 'detailed' && periodDetailedRows && (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-right text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-[#edeff2]/[0.08] text-slate-500 dark:text-[#edeff2]/45">
                      <th className="py-2 px-2.5 font-normal">الموظف</th>
                      <th className="py-2 px-2.5 font-normal">الحركة</th>
                      <th className="py-2 px-2.5 font-normal">الوقت</th>
                      <th className="py-2 px-2.5 font-normal">IP</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-[#edeff2]/[0.04]">
                    {periodDetailedRows.map((row) => (
                      <tr key={row.id}>
                        <td className="py-2 px-2.5 font-semibold">{row.employeeName}</td>
                        <td className="py-2 px-2.5">{row.actionLabel}</td>
                        <td className="py-2 px-2.5 font-mono tabular-nums">{row.dateTimeFormatted}</td>
                        <td className="py-2 px-2.5 font-mono tabular-nums" dir="ltr">{row.ip}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Left Pane (3rd column in RTL): Reports, Pending Requests & Logs (تقارير النظام) */}
      <section className="overflow-y-auto p-5 space-y-4">
        <h2 className="font-display text-base font-bold text-[#2563eb] dark:text-[#3b82f6] flex items-center gap-2">
          <CalendarRange className="w-4 h-4 shrink-0" />
          <span>تقارير النظام</span>
        </h2>

        {/* Card 1: فلترة التاريخ والتقارير (CSV) */}
        <div className="bg-white dark:bg-[#16161a] border border-slate-200 dark:border-[#edeff2]/[0.08] hover:border-[#3b82f6]/50 rounded-[4px] p-4 space-y-2.5 shadow-xs dark:shadow-none transition-colors">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[11px] text-slate-500 dark:text-[#edeff2]/55">
              فلترة التاريخ والتقارير
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => applyDatePreset('today')}
                className="px-1.5 py-0.5 text-[10px] bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] text-slate-600 dark:text-[#edeff2]/75 hover:border-[#3b82f6] rounded-[2px]"
              >
                اليوم
              </button>
              <button
                type="button"
                onClick={() => applyDatePreset('week')}
                className="px-1.5 py-0.5 text-[10px] bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] text-slate-600 dark:text-[#edeff2]/75 hover:border-[#3b82f6] rounded-[2px]"
              >
                7أيام
              </button>
              <button
                type="button"
                onClick={() => applyDatePreset('month')}
                className="px-1.5 py-0.5 text-[10px] bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] text-slate-600 dark:text-[#edeff2]/75 hover:border-[#3b82f6] rounded-[2px]"
              >
                الشهر
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <input
              type="date"
              value={reportFromDate}
              onChange={(e) => setReportFromDate(e.target.value)}
              aria-label="من تاريخ"
              className="w-full bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] px-2 py-1.5 text-[11px] font-mono text-slate-900 dark:text-[#edeff2] focus:border-[#3b82f6] focus:outline-none"
            />
            <input
              type="date"
              value={reportToDate}
              onChange={(e) => setReportToDate(e.target.value)}
              aria-label="إلى تاريخ"
              className="w-full bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] px-2 py-1.5 text-[11px] font-mono text-slate-900 dark:text-[#edeff2] focus:border-[#3b82f6] focus:outline-none"
            />
          </div>

          <select
            value={reportMode}
            onChange={(e) => setReportMode(e.target.value as PeriodReportMode)}
            aria-label="نوع التقرير"
            className="w-full bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] px-2.5 py-2 text-xs text-slate-900 dark:text-[#edeff2] focus:border-[#3b82f6] focus:outline-none"
          >
            <option value="summary">ملخص تراكمي للفترة</option>
            <option value="daily">تفصيل يومي لكل موظف</option>
            <option value="detailed">سجل الحركات التفصيلي</option>
          </select>

          <select
            value={reportEmployeeId}
            onChange={(e) => setReportEmployeeId(e.target.value)}
            aria-label="تحديد موظف للتقرير"
            className="w-full bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] px-2.5 py-2 text-xs text-slate-900 dark:text-[#edeff2] focus:border-[#3b82f6] focus:outline-none"
          >
            <option value="all">جميع الموظفين</option>
            {reportEmployeeOptions.map((emp) => (
              <option key={emp.id} value={emp.id}>
                {emp.name}
              </option>
            ))}
          </select>

          <input
            type="text"
            value={reportEmpSearch}
            onChange={(e) => setReportEmpSearch(e.target.value)}
            placeholder="بحث باسم الموظف في التقرير..."
            className="w-full bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] px-2.5 py-2 text-xs text-slate-900 dark:text-[#edeff2] placeholder:text-slate-400 dark:placeholder:text-[#edeff2]/35 focus:border-[#3b82f6] focus:outline-none"
          />

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={periodReportLoading}
              onClick={() => void handleGeneratePeriodReport(false)}
              className="inline-flex items-center justify-center gap-1 bg-transparent border border-[#2563eb] dark:border-[#3b82f6] text-[#2563eb] dark:text-[#3b82f6] hover:bg-[#3b82f6]/10 disabled:opacity-50 py-2 px-2 rounded-[2px] text-xs font-semibold transition-colors"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>{periodReportLoading ? 'جاري...' : 'معاينة'}</span>
            </button>
            <button
              type="button"
              disabled={periodReportLoading}
              onClick={() => void handleGeneratePeriodReport(true)}
              className="inline-flex items-center justify-center gap-1 bg-[#3b82f6] hover:bg-[#2563eb] disabled:opacity-50 text-white py-2 px-2 rounded-[2px] text-xs font-semibold transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>تصدير CSV</span>
            </button>
          </div>

          {periodReportFeedback && (
            <div
              className={`p-2 rounded-[2px] text-[11px] font-semibold ${
                periodReportFeedback.ok
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-[#10b981]/10 dark:text-[#10b981] dark:border-[#10b981]/30'
                  : 'bg-red-50 text-red-700 border border-red-200 dark:bg-red-500/10 dark:text-red-300 dark:border-red-500/30'
              }`}
            >
              {periodReportFeedback.text}
            </div>
          )}
        </div>

        {/* Card 2: طلبات معلقة (بريك + تعديل سجل / استئذان / إجازة) */}
        <div className="bg-white dark:bg-[#16161a] border border-slate-200 dark:border-[#edeff2]/[0.08] hover:border-[#3b82f6]/50 rounded-[4px] p-4 space-y-2.5 shadow-xs dark:shadow-none transition-colors">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[11px] text-slate-500 dark:text-[#edeff2]/55 flex items-center gap-1.5">
              <Coffee className="w-3.5 h-3.5 text-[#2563eb] dark:text-[#3b82f6]" />
              <span>طلبات معلقة ({totalPendingCount})</span>
            </span>
            {pendingAttendanceRequests.length > 0 && (
              <span className="inline-flex items-center gap-1 text-[10px] font-mono text-amber-600 dark:text-amber-400">
                <FileCheck2 className="w-3 h-3" />
                <span>{pendingAttendanceRequests.length} إداري</span>
              </span>
            )}
          </div>

          {requestFeedback && (
            <div
              className={`p-2 rounded-[2px] text-[11px] font-semibold ${
                requestFeedback.ok
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-[#10b981]/10 dark:text-[#10b981] dark:border-[#10b981]/30'
                  : 'bg-red-50 text-red-700 border border-red-200 dark:bg-red-500/10 dark:text-red-300 dark:border-red-500/30'
              }`}
            >
              {requestFeedback.text}
            </div>
          )}
          {attRequestFeedback && (
            <div
              className={`p-2 rounded-[2px] text-[11px] font-semibold ${
                attRequestFeedback.ok
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-[#10b981]/10 dark:text-[#10b981] dark:border-[#10b981]/30'
                  : 'bg-red-50 text-red-700 border border-red-200 dark:bg-red-500/10 dark:text-red-300 dark:border-red-500/30'
              }`}
            >
              {attRequestFeedback.text}
            </div>
          )}

          {totalPendingCount === 0 ? (
            <p className="text-[11px] text-slate-500 dark:text-[#edeff2]/50 py-1">
              لا توجد طلبات بريك أو تعديل حالياً.
            </p>
          ) : (
            <div className="space-y-2">
              {pendingBreakRequests.map((req) => (
                <div
                  key={req.id}
                  className="bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.06] rounded-[2px] p-2.5 space-y-2 text-xs"
                >
                  <div>
                    <div className="font-bold text-slate-900 dark:text-[#edeff2] flex items-center justify-between gap-2">
                      <span>{req.employeeName}</span>
                      <span className="font-mono text-[10px] text-amber-600 dark:text-amber-400">بريك</span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-[#edeff2]/60 mt-0.5">
                      {req.reason ? req.reason : 'طلب بريك اعتيادي'}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      disabled={busyRequestId === req.id}
                      onClick={() => void handleReviewBreakRequest(req, 'approved')}
                      className="inline-flex items-center justify-center gap-1 bg-[#3b82f6] hover:bg-[#2563eb] text-white py-1.5 rounded-[2px] text-[11px] font-semibold disabled:opacity-50"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>موافقة</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyRequestId === req.id}
                      onClick={() => void handleReviewBreakRequest(req, 'rejected')}
                      className="inline-flex items-center justify-center gap-1 bg-red-600/90 hover:bg-red-600 text-white py-1.5 rounded-[2px] text-[11px] font-semibold disabled:opacity-50"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>رفض</span>
                    </button>
                  </div>
                </div>
              ))}

              {pendingAttendanceRequests.map((req) => (
                <div
                  key={req.id}
                  className="bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.06] rounded-[2px] p-2.5 space-y-2 text-xs"
                >
                  <div>
                    <div className="font-bold text-slate-900 dark:text-[#edeff2] flex items-center justify-between gap-2">
                      <span>{req.employeeName}</span>
                      <span className="font-mono text-[10px] text-[#2563eb] dark:text-[#3b82f6]">
                        {getAttendanceRequestTypeLabelAr(req.type)}
                      </span>
                    </div>
                    <div className="font-mono text-[10px] text-slate-500 dark:text-[#edeff2]/55 mt-0.5" dir="ltr">
                      {req.targetDate} {req.targetTime || ''}
                    </div>
                    <div className="text-[11px] text-slate-600 dark:text-[#edeff2]/65 mt-0.5">
                      {req.reason}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      disabled={busyAttReqId === req.id}
                      onClick={() => void handleReviewAttendanceRequest(req, 'approved')}
                      className="inline-flex items-center justify-center gap-1 bg-[#3b82f6] hover:bg-[#2563eb] text-white py-1.5 rounded-[2px] text-[11px] font-semibold disabled:opacity-50"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>اعتماد</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyAttReqId === req.id}
                      onClick={() => void handleReviewAttendanceRequest(req, 'rejected')}
                      className="inline-flex items-center justify-center gap-1 bg-red-600/90 hover:bg-red-600 text-white py-1.5 rounded-[2px] text-[11px] font-semibold disabled:opacity-50"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>رفض</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Card 3: سجل الحركات الأخير */}
        <div className="bg-white dark:bg-[#16161a] border border-slate-200 dark:border-[#edeff2]/[0.08] hover:border-[#3b82f6]/50 rounded-[4px] p-4 space-y-2.5 shadow-xs dark:shadow-none transition-colors">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[11px] text-slate-500 dark:text-[#edeff2]/55 flex items-center gap-1.5">
              <History className="w-3.5 h-3.5 text-[#2563eb] dark:text-[#3b82f6]" />
              <span>سجل الحركات الأخير</span>
            </span>
            <button
              type="button"
              onClick={() => exportLogsToCsv(logs)}
              className="text-[10px] font-semibold text-[#2563eb] dark:text-[#3b82f6] hover:underline"
            >
              تصدير CSV
            </button>
          </div>

          {logsLoading ? (
            <p className="text-xs text-slate-500 dark:text-[#edeff2]/50">جاري تحميل سجل الحركات...</p>
          ) : logs.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-[#edeff2]/50">لا توجد حركات مسجلة بعد.</p>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-[#edeff2]/[0.08]">
              {logs.slice(0, 15).map((log) => (
                <div key={log.id} className="py-2 text-xs space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 dark:text-[#edeff2]">
                      {log.employeeName} — {getActionLabelAr(log.action)}
                    </span>
                  </div>
                  <div className="font-mono text-[10px] text-slate-500 dark:text-[#edeff2]/50 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      {log.timestamp ? formatDateTimeAr(log.timestamp) : '—'}
                    </span>
                    <span dir="ltr">
                      {log.branchName || ''}
                      {typeof log.distanceMeters === 'number'
                        ? ` (${log.distanceMeters}م)`
                        : ''}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* نافذة تخصيص دوام وأجر موظف */}
      {editingHrEmp && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 dark:bg-black/75 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md space-y-4 rounded-[4px] border border-slate-200 dark:border-[#edeff2]/[0.12] bg-white dark:bg-[#16161a] text-slate-900 dark:text-[#edeff2] p-5">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-[#edeff2]/[0.08] pb-3">
              <h3 className="font-display text-base font-bold text-[#2563eb] dark:text-[#3b82f6]">
                إعدادات الدوام والأجر: {editingHrEmp.name}
              </h3>
              <button
                type="button"
                onClick={() => setEditingHrEmp(null)}
                className="rounded-[2px] p-1 text-slate-400 hover:text-slate-700 dark:text-[#edeff2]/50 dark:hover:text-[#edeff2]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-xs text-slate-500 dark:text-[#edeff2]/60">
              اترك الحقل فارغاً لاستخدام الإعداد الافتراضي للفرع تلقائياً.
            </p>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block font-mono text-[10px] text-slate-500 dark:text-[#edeff2]/55">
                  الفرع التابع له
                </label>
                <select
                  value={empBranchId}
                  onChange={(e) => {
                    setEmpBranchId(e.target.value);
                    setEmpShiftId('');
                  }}
                  className="w-full rounded-[2px] border border-slate-200 dark:border-[#edeff2]/[0.08] bg-slate-50 dark:bg-[#1e1e24] px-3 py-2 text-xs text-slate-900 dark:text-[#edeff2] focus:border-[#3b82f6] focus:outline-none"
                >
                  <option value="">الفرع الافتراضي العام</option>
                  {branches.map((br) => (
                    <option key={br.id} value={br.id}>
                      {br.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block font-mono text-[10px] text-slate-500 dark:text-[#edeff2]/55">
                  الشيفت
                </label>
                <select
                  value={empShiftId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setEmpShiftId(id);
                    const sh = selectedModalBranch?.shifts.find((s) => s.id === id);
                    if (sh) {
                      setEmpShiftStart(sh.startTime);
                    }
                  }}
                  disabled={!selectedModalBranch || selectedModalBranch.shifts.length === 0}
                  className="w-full rounded-[2px] border border-slate-200 dark:border-[#edeff2]/[0.08] bg-slate-50 dark:bg-[#1e1e24] px-3 py-2 text-xs text-slate-900 dark:text-[#edeff2] focus:border-[#3b82f6] focus:outline-none disabled:opacity-50"
                >
                  <option value="">
                    {selectedModalBranch ? 'افتراضي الفرع' : 'اختر الفرع أولاً'}
                  </option>
                  {selectedModalBranch?.shifts.map((sh) => (
                    <option key={sh.id} value={sh.id}>
                      {sh.name} ({sh.startTime} - {sh.endTime})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block font-mono text-[10px] text-slate-500 dark:text-[#edeff2]/55">
                  بداية الدوام ({selectedModalBranch?.shiftStart ?? branchSettings.shiftStart ?? DEFAULT_HR_POLICY.SHIFT_START})
                </label>
                <input
                  type="time"
                  value={empShiftStart}
                  onChange={(e) => setEmpShiftStart(e.target.value)}
                  className="w-full rounded-[2px] border border-slate-200 dark:border-[#edeff2]/[0.08] bg-slate-50 dark:bg-[#1e1e24] px-3 py-2 text-xs font-mono text-slate-900 dark:text-[#edeff2] focus:border-[#3b82f6] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-mono text-[10px] text-slate-500 dark:text-[#edeff2]/55">
                  فترة السماح (دقائق)
                </label>
                <input
                  type="number"
                  min={0}
                  max={240}
                  value={empGraceMinutes}
                  onChange={(e) => setEmpGraceMinutes(e.target.value)}
                  placeholder={`افتراضي: ${branchSettings.graceMinutes ?? DEFAULT_HR_POLICY.GRACE_MINUTES}`}
                  className="w-full rounded-[2px] border border-slate-200 dark:border-[#edeff2]/[0.08] bg-slate-50 dark:bg-[#1e1e24] px-3 py-2 text-xs font-mono text-slate-900 dark:text-[#edeff2] focus:border-[#3b82f6] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-mono text-[10px] text-slate-500 dark:text-[#edeff2]/55">
                  حد البريك (دقائق)
                </label>
                <input
                  type="number"
                  min={1}
                  max={240}
                  value={empMaxBreakMinutes}
                  onChange={(e) => setEmpMaxBreakMinutes(e.target.value)}
                  placeholder={`افتراضي: ${branchSettings.maxBreakMinutes ?? DEFAULT_HR_POLICY.MAX_BREAK_MINUTES}`}
                  className="w-full rounded-[2px] border border-slate-200 dark:border-[#edeff2]/[0.08] bg-slate-50 dark:bg-[#1e1e24] px-3 py-2 text-xs font-mono text-slate-900 dark:text-[#edeff2] focus:border-[#3b82f6] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-mono text-[10px] text-slate-500 dark:text-[#edeff2]/55">
                  ساعات العمل المستهدفة
                </label>
                <input
                  type="number"
                  min={1}
                  max={24}
                  step={0.5}
                  value={empTargetDailyHours}
                  onChange={(e) => setEmpTargetDailyHours(e.target.value)}
                  placeholder={`افتراضي: ${branchSettings.targetDailyHours ?? DEFAULT_HR_POLICY.TARGET_DAILY_HOURS}`}
                  className="w-full rounded-[2px] border border-slate-200 dark:border-[#edeff2]/[0.08] bg-slate-50 dark:bg-[#1e1e24] px-3 py-2 text-xs font-mono text-slate-900 dark:text-[#edeff2] focus:border-[#3b82f6] focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block font-mono text-[10px] text-slate-500 dark:text-[#edeff2]/55">
                  أجر الساعة (hourlyRate) للراتب التقديري
                </label>
                <input
                  type="number"
                  min={0}
                  max={100000}
                  step={0.5}
                  value={empHourlyRate}
                  onChange={(e) => setEmpHourlyRate(e.target.value)}
                  placeholder="اختياري — مثال: 25"
                  className="w-full rounded-[2px] border border-slate-200 dark:border-[#edeff2]/[0.08] bg-slate-50 dark:bg-[#1e1e24] px-3 py-2 text-xs font-mono text-slate-900 dark:text-[#edeff2] focus:border-[#3b82f6] focus:outline-none"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-[#edeff2]/[0.08]">
              <button
                type="button"
                onClick={() => setEditingHrEmp(null)}
                className="rounded-[2px] border border-slate-300 dark:border-[#edeff2]/[0.12] bg-transparent px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900 dark:text-[#edeff2]/75 dark:hover:text-[#edeff2]"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={savingHrEmp}
                onClick={() => void handleSaveEmployeeHr()}
                className="rounded-[2px] bg-[#3b82f6] hover:bg-[#2563eb] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
              >
                {savingHrEmp ? 'جاري الحفظ...' : 'حفظ التخصيص'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}