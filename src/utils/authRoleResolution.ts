import type { User as FirebaseAuthUser } from 'firebase/auth';
import { SCHEMA_LIMITS, type SessionUser, type UserRole } from '../types/attendance';
import { normalizeUsername } from './crypto';
import { normalizeAppUser } from './rtdbHelpers';

export const OWNER_ADMIN_EMAIL = 'mohamed.mr4631@gmail.com';

export type RoleResolutionSource =
  | 'uid'
  | 'email fallback'
  | 'admin email override'
  | 'default';

export interface RoleResolutionResult {
  user: SessionUser;
  source: RoleResolutionSource;
  matchedRecordId: string | null;
}

export function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val));
}

export function normalizeEmail(val: unknown): string {
  return typeof val === 'string' ? val.trim().toLowerCase() : '';
}

export function parseExplicitRole(val: unknown): UserRole | null {
  if (typeof val !== 'string') return null;
  const cleaned = val.trim().toLowerCase();
  if (cleaned === 'admin') return 'admin';
  if (cleaned === 'employee' || cleaned === 'user') return 'employee';
  return null;
}

function buildDisplayName(fbUser: FirebaseAuthUser, fallbackLabel: string): string {
  const cleanEmail = normalizeEmail(fbUser.email);
  const emailPrefix = cleanEmail ? cleanEmail.split('@')[0] : fallbackLabel;
  const displayName = normalizeUsername(
    fbUser.displayName || emailPrefix
  ).slice(0, SCHEMA_LIMITS.USERNAME_MAX);
  return displayName.length >= SCHEMA_LIMITS.USERNAME_MIN
    ? displayName
    : fallbackLabel;
}

export function buildOwnerAdminOverrideUser(
  fbUser: FirebaseAuthUser,
  existing?: SessionUser | null
): SessionUser {
  const cleanEmail = normalizeEmail(fbUser.email) || OWNER_ADMIN_EMAIL;
  return {
    id: existing?.id || fbUser.uid,
    email: cleanEmail,
    username: existing?.username || buildDisplayName(fbUser, 'مدير النظام'),
    role: 'admin',
    roleTitle: 'مدير النظام',
    employeeId: existing?.employeeId || fbUser.uid,
    isActive: true,
    createdAt: existing?.createdAt ?? 0,
    updatedAt: existing?.updatedAt ?? 0,
  };
}

export function buildLimitedEmployeeFallback(fbUser: FirebaseAuthUser): SessionUser {
  const cleanEmail = normalizeEmail(fbUser.email);
  return {
    id: fbUser.uid,
    email: cleanEmail,
    username: buildDisplayName(fbUser, 'موظف'),
    role: 'employee',
    roleTitle: 'موظف',
    employeeId: fbUser.uid,
    isActive: true,
    createdAt: 0,
    updatedAt: 0,
  };
}

export function hasClearUidRoleRecord(uidVal: unknown): boolean {
  return isPlainObject(uidVal) && parseExplicitRole(uidVal.role) !== null;
}

function hydrateNormalizedRecord(
  id: string,
  raw: Record<string, unknown>,
  fbUser: FirebaseAuthUser
): SessionUser {
  const cleanEmail = normalizeEmail(fbUser.email);
  const explicitRole = parseExplicitRole(raw.role);
  return normalizeAppUser(id, {
    ...raw,
    role: explicitRole ?? raw.role,
    email: normalizeEmail(raw.email) || cleanEmail,
    username:
      typeof raw.username === 'string' && raw.username.trim()
        ? raw.username
        : fbUser.displayName || '',
  });
}

function findFallbackRecordInAppUsers(
  allUsersVal: unknown,
  fbUser: FirebaseAuthUser
): { id: string; raw: Record<string, unknown> } | null {
  if (!isPlainObject(allUsersVal)) return null;

  const entries = Object.entries(allUsersVal).filter(([, value]) =>
    isPlainObject(value)
  ) as Array<[string, Record<string, unknown>]>;

  const fbEmail = normalizeEmail(fbUser.email);
  const fbDisplayNameLower = normalizeUsername(fbUser.displayName || '').toLowerCase();
  const fbEmailPrefixLower = fbEmail ? fbEmail.split('@')[0] : '';

  // 1. Exact normalized email match (highest priority)
  if (fbEmail) {
    const byEmail = entries.find(([, raw]) => normalizeEmail(raw.email) === fbEmail);
    if (byEmail) {
      return { id: byEmail[0], raw: byEmail[1] };
    }
  }

  // 2. Match by employeeId === firebaseUser.uid
  const byEmployeeId = entries.find(
    ([, raw]) => typeof raw.employeeId === 'string' && raw.employeeId.trim() === fbUser.uid
  );
  if (byEmployeeId) {
    return { id: byEmployeeId[0], raw: byEmployeeId[1] };
  }

  // 3. Match by username (normalized) against email, displayName, or email prefix
  const byUsername = entries.find(([, raw]) => {
    const candidate =
      typeof raw.username === 'string'
        ? normalizeUsername(raw.username).toLowerCase()
        : typeof raw.usernameLower === 'string'
          ? raw.usernameLower.trim().toLowerCase()
          : '';
    if (!candidate) return false;
    return (
      (fbEmail !== '' && candidate === fbEmail) ||
      (fbDisplayNameLower !== '' && candidate === fbDisplayNameLower) ||
      (fbEmailPrefixLower !== '' && candidate === fbEmailPrefixLower)
    );
  });
  if (byUsername) {
    return { id: byUsername[0], raw: byUsername[1] };
  }

  return null;
}

export function resolveAppUserRole(params: {
  firebaseUser: FirebaseAuthUser;
  uidSnapshotVal: unknown;
  allUsersSnapshotVal?: unknown;
}): RoleResolutionResult {
  const { firebaseUser, uidSnapshotVal, allUsersSnapshotVal } = params;
  const fbEmail = normalizeEmail(firebaseUser.email);
  const isOwnerAdminEmail = fbEmail === OWNER_ADMIN_EMAIL;

  // Step 1: Primary check under app_users/<uid>
  if (isPlainObject(uidSnapshotVal)) {
    const explicitRole = parseExplicitRole(uidSnapshotVal.role);
    if (explicitRole !== null) {
      const normalized = hydrateNormalizedRecord(
        firebaseUser.uid,
        uidSnapshotVal,
        firebaseUser
      );

      if (isOwnerAdminEmail && (normalized.role !== 'admin' || !normalized.isActive)) {
        return {
          user: buildOwnerAdminOverrideUser(firebaseUser, normalized),
          source: 'admin email override',
          matchedRecordId: firebaseUser.uid,
        };
      }

      return {
        user: normalized,
        source: 'uid',
        matchedRecordId: firebaseUser.uid,
      };
    }
  }

  // Step 2: Fallback search inside app_users (by email, employeeId, or username)
  const fallbackMatch = findFallbackRecordInAppUsers(
    allUsersSnapshotVal,
    firebaseUser
  );

  if (fallbackMatch) {
    const normalized = hydrateNormalizedRecord(
      fallbackMatch.id,
      fallbackMatch.raw,
      firebaseUser
    );
    const explicitRole = parseExplicitRole(fallbackMatch.raw.role);

    if (isOwnerAdminEmail) {
      if (explicitRole === 'admin' && normalized.isActive) {
        return {
          user: {
            ...normalized,
            role: 'admin',
            roleTitle: normalized.roleTitle || 'مدير النظام',
            isActive: true,
          },
          source: 'email fallback',
          matchedRecordId: fallbackMatch.id,
        };
      }
      return {
        user: buildOwnerAdminOverrideUser(firebaseUser, normalized),
        source: 'admin email override',
        matchedRecordId: fallbackMatch.id,
      };
    }

    return {
      user: normalized,
      source: 'email fallback',
      matchedRecordId: fallbackMatch.id,
    };
  }

  // Step 3: Owner admin email override (even if missing, boolean `true`, empty, or unreadable)
  if (isOwnerAdminEmail) {
    const partialUidRecord = isPlainObject(uidSnapshotVal)
      ? hydrateNormalizedRecord(firebaseUser.uid, uidSnapshotVal, firebaseUser)
      : null;
    return {
      user: buildOwnerAdminOverrideUser(firebaseUser, partialUidRecord),
      source: 'admin email override',
      matchedRecordId: partialUidRecord ? firebaseUser.uid : null,
    };
  }

  // Step 4: If app_users/<uid> was a valid object without an explicit role, keep its metadata with limited employee role
  if (isPlainObject(uidSnapshotVal)) {
    const partial = hydrateNormalizedRecord(
      firebaseUser.uid,
      uidSnapshotVal,
      firebaseUser
    );
    return {
      user: { ...partial, role: 'employee' },
      source: 'default',
      matchedRecordId: firebaseUser.uid,
    };
  }

  return {
    user: buildLimitedEmployeeFallback(firebaseUser),
    source: 'default',
    matchedRecordId: null,
  };
}
