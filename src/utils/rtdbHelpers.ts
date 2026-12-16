import {
  DEFAULT_HR_POLICY,
  type AttendanceLog,
  type AttendanceRequest,
  type Branch,
  type BranchSettings,
  type BranchShift,
  type BreakRequest,
  type Employee,
  type SessionUser,
} from '../types/attendance';
import { normalizeUsername } from './crypto';

export function toEpochMs(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (
    val &&
    typeof val === 'object' &&
    'toMillis' in val &&
    typeof (val as { toMillis?: unknown }).toMillis === 'function'
  ) {
    return (val as { toMillis: () => number }).toMillis();
  }
  return null;
}

export function mapRtdbRecord<T>(
  val: unknown,
  normalizer: (id: string, raw: Record<string, unknown>) => T
): T[] {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return [];
  return Object.entries(val as Record<string, unknown>)
    .filter(
      ([, item]) =>
        Boolean(item && typeof item === 'object' && !Array.isArray(item))
    )
    .map(([id, item]) => normalizer(id, item as Record<string, unknown>));
}

export function normalizeAppUser(
  id: string,
  raw: Record<string, unknown>
): SessionUser {
  const rawEmail =
    typeof raw.email === 'string' ? raw.email.trim().toLowerCase() : '';
  const fallbackName = rawEmail ? rawEmail.split('@')[0] : 'مستخدم';
  const cleanName =
    normalizeUsername(typeof raw.username === 'string' ? raw.username : '') ||
    fallbackName;
  const rawRole =
    typeof raw.role === 'string' ? raw.role.trim().toLowerCase() : '';
  const role: SessionUser['role'] =
    rawRole === 'admin' ? 'admin' : 'employee';
  return {
    id,
    email: rawEmail,
    username: cleanName,
    role,
    roleTitle:
      typeof raw.roleTitle === 'string' && raw.roleTitle.trim()
        ? raw.roleTitle
        : role === 'admin'
          ? 'مدير'
          : 'موظف',
    employeeId:
      typeof raw.employeeId === 'string' && raw.employeeId.trim()
        ? raw.employeeId
        : id,
    isActive: raw.isActive !== false,
    createdAt: toEpochMs(raw.createdAt) ?? 0,
    updatedAt: toEpochMs(raw.updatedAt) ?? 0,
  };
}

export function normalizeBranchSettings(
  raw: Record<string, unknown> | null | undefined
): BranchSettings {
  if (!raw) {
    return {
      allowedIp: '',
      branchName: 'الفرع الرئيسي',
      shiftStart: DEFAULT_HR_POLICY.SHIFT_START,
      graceMinutes: DEFAULT_HR_POLICY.GRACE_MINUTES,
      maxBreakMinutes: DEFAULT_HR_POLICY.MAX_BREAK_MINUTES,
      targetDailyHours: DEFAULT_HR_POLICY.TARGET_DAILY_HOURS,
      updatedAt: null,
    };
  }
  return {
    allowedIp: typeof raw.allowedIp === 'string' ? raw.allowedIp : '',
    branchName:
      typeof raw.branchName === 'string' && raw.branchName.trim()
        ? raw.branchName
        : 'الفرع الرئيسي',
    shiftStart:
      typeof raw.shiftStart === 'string'
        ? raw.shiftStart
        : DEFAULT_HR_POLICY.SHIFT_START,
    graceMinutes:
      typeof raw.graceMinutes === 'number'
        ? raw.graceMinutes
        : DEFAULT_HR_POLICY.GRACE_MINUTES,
    maxBreakMinutes:
      typeof raw.maxBreakMinutes === 'number'
        ? raw.maxBreakMinutes
        : DEFAULT_HR_POLICY.MAX_BREAK_MINUTES,
    targetDailyHours:
      typeof raw.targetDailyHours === 'number'
        ? raw.targetDailyHours
        : DEFAULT_HR_POLICY.TARGET_DAILY_HOURS,
    updatedAt: toEpochMs(raw.updatedAt),
    updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy : undefined,
  };
}

export function normalizeBranch(
  id: string,
  raw: Record<string, unknown>
): Branch {
  let shifts: BranchShift[] = [];
  if (Array.isArray(raw.shifts)) {
    shifts = raw.shifts.filter(Boolean) as BranchShift[];
  } else if (raw.shifts && typeof raw.shifts === 'object') {
    shifts = Object.values(raw.shifts as Record<string, BranchShift>).filter(
      Boolean
    );
  }
  return {
    id,
    name: typeof raw.name === 'string' ? raw.name : 'فرع',
    allowedIp: typeof raw.allowedIp === 'string' ? raw.allowedIp : '',
    geoEnabled: Boolean(raw.geoEnabled),
    lat: typeof raw.lat === 'number' ? raw.lat : null,
    lng: typeof raw.lng === 'number' ? raw.lng : null,
    radiusMeters:
      typeof raw.radiusMeters === 'number'
        ? raw.radiusMeters
        : DEFAULT_HR_POLICY.RADIUS_METERS,
    shiftStart:
      typeof raw.shiftStart === 'string'
        ? raw.shiftStart
        : DEFAULT_HR_POLICY.SHIFT_START,
    graceMinutes:
      typeof raw.graceMinutes === 'number'
        ? raw.graceMinutes
        : DEFAULT_HR_POLICY.GRACE_MINUTES,
    maxBreakMinutes:
      typeof raw.maxBreakMinutes === 'number'
        ? raw.maxBreakMinutes
        : DEFAULT_HR_POLICY.MAX_BREAK_MINUTES,
    targetDailyHours:
      typeof raw.targetDailyHours === 'number'
        ? raw.targetDailyHours
        : DEFAULT_HR_POLICY.TARGET_DAILY_HOURS,
    shifts,
    isActive: raw.isActive !== false,
    createdAt: toEpochMs(raw.createdAt),
    updatedAt: toEpochMs(raw.updatedAt),
    updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy : undefined,
  };
}

export function normalizeEmployee(
  id: string,
  raw: Record<string, unknown>
): Employee {
  const status =
    raw.status === 'working' || raw.status === 'break' || raw.status === 'out'
      ? raw.status
      : 'out';
  return {
    id,
    name: typeof raw.name === 'string' ? raw.name : '',
    roleTitle: typeof raw.roleTitle === 'string' ? raw.roleTitle : '',
    pinHash: typeof raw.pinHash === 'string' ? raw.pinHash : '',
    status,
    deviceId: typeof raw.deviceId === 'string' ? raw.deviceId : null,
    branchId: typeof raw.branchId === 'string' ? raw.branchId : null,
    branchName: typeof raw.branchName === 'string' ? raw.branchName : null,
    shiftId: typeof raw.shiftId === 'string' ? raw.shiftId : null,
    shiftName: typeof raw.shiftName === 'string' ? raw.shiftName : null,
    lastCheckIn: toEpochMs(raw.lastCheckIn),
    lastCheckOut: toEpochMs(raw.lastCheckOut),
    lastBreakStart: toEpochMs(raw.lastBreakStart),
    totalBreakMs: typeof raw.totalBreakMs === 'number' ? raw.totalBreakMs : 0,
    shiftStart: typeof raw.shiftStart === 'string' ? raw.shiftStart : null,
    shiftEnd: typeof raw.shiftEnd === 'string' ? raw.shiftEnd : null,
    graceMinutes: typeof raw.graceMinutes === 'number' ? raw.graceMinutes : null,
    maxBreakMinutes:
      typeof raw.maxBreakMinutes === 'number' ? raw.maxBreakMinutes : null,
    targetDailyHours:
      typeof raw.targetDailyHours === 'number' ? raw.targetDailyHours : null,
    hourlyRate: typeof raw.hourlyRate === 'number' ? raw.hourlyRate : null,
    isActive: raw.isActive !== false,
    createdAt: toEpochMs(raw.createdAt),
    updatedAt: toEpochMs(raw.updatedAt),
  };
}

export function normalizeAttendanceLog(
  id: string,
  raw: Record<string, unknown>
): AttendanceLog {
  const action =
    raw.action === 'check_in' ||
    raw.action === 'break_start' ||
    raw.action === 'break_end' ||
    raw.action === 'check_out'
      ? raw.action
      : 'check_in';
  const coordsRaw = raw.employeeCoords as
    | { lat?: unknown; lng?: unknown }
    | null
    | undefined;
  const employeeCoords =
    coordsRaw &&
    typeof coordsRaw.lat === 'number' &&
    typeof coordsRaw.lng === 'number'
      ? { lat: coordsRaw.lat, lng: coordsRaw.lng }
      : null;

  return {
    id,
    employeeId: typeof raw.employeeId === 'string' ? raw.employeeId : '',
    employeeName: typeof raw.employeeName === 'string' ? raw.employeeName : '',
    action,
    ip: typeof raw.ip === 'string' ? raw.ip : '',
    deviceId: typeof raw.deviceId === 'string' ? raw.deviceId : '',
    createdByUid: typeof raw.createdByUid === 'string' ? raw.createdByUid : '',
    manualRequestId:
      typeof raw.manualRequestId === 'string' ? raw.manualRequestId : null,
    branchId: typeof raw.branchId === 'string' ? raw.branchId : null,
    branchName: typeof raw.branchName === 'string' ? raw.branchName : null,
    distanceMeters:
      typeof raw.distanceMeters === 'number' ? raw.distanceMeters : null,
    allowedRadiusMeters:
      typeof raw.allowedRadiusMeters === 'number'
        ? raw.allowedRadiusMeters
        : null,
    geoAccuracyMeters:
      typeof raw.geoAccuracyMeters === 'number' ? raw.geoAccuracyMeters : null,
    employeeCoords,
    timestamp: toEpochMs(raw.timestamp),
  };
}

export function normalizeBreakRequest(
  id: string,
  raw: Record<string, unknown>
): BreakRequest {
  const status =
    raw.status === 'pending' ||
    raw.status === 'approved' ||
    raw.status === 'rejected' ||
    raw.status === 'completed'
      ? raw.status
      : 'pending';
  return {
    id,
    employeeId: typeof raw.employeeId === 'string' ? raw.employeeId : '',
    employeeName: typeof raw.employeeName === 'string' ? raw.employeeName : '',
    reason: typeof raw.reason === 'string' ? raw.reason : '',
    status,
    requestedAt: toEpochMs(raw.requestedAt),
    reviewedAt: toEpochMs(raw.reviewedAt),
    reviewedBy: typeof raw.reviewedBy === 'string' ? raw.reviewedBy : null,
    notified: Boolean(raw.notified),
    createdAt: toEpochMs(raw.createdAt),
    updatedAt: toEpochMs(raw.updatedAt),
  };
}

export function normalizeAttendanceRequest(
  id: string,
  raw: Record<string, unknown>
): AttendanceRequest {
  const type =
    raw.type === 'missed_check_in' ||
    raw.type === 'missed_check_out' ||
    raw.type === 'late_excuse' ||
    raw.type === 'early_leave' ||
    raw.type === 'leave'
      ? raw.type
      : 'missed_check_out';
  const status =
    raw.status === 'pending' ||
    raw.status === 'approved' ||
    raw.status === 'rejected'
      ? raw.status
      : 'pending';
  return {
    id,
    employeeId: typeof raw.employeeId === 'string' ? raw.employeeId : '',
    employeeName: typeof raw.employeeName === 'string' ? raw.employeeName : '',
    type,
    targetDate: typeof raw.targetDate === 'string' ? raw.targetDate : '',
    targetTime: typeof raw.targetTime === 'string' ? raw.targetTime : '',
    targetTimestampMs: toEpochMs(raw.targetTimestampMs),
    reason: typeof raw.reason === 'string' ? raw.reason : '',
    status,
    requestedAt: toEpochMs(raw.requestedAt),
    reviewedAt: toEpochMs(raw.reviewedAt),
    reviewedBy: typeof raw.reviewedBy === 'string' ? raw.reviewedBy : null,
    notified: Boolean(raw.notified),
    createdAt: toEpochMs(raw.createdAt),
    updatedAt: toEpochMs(raw.updatedAt),
  };
}
