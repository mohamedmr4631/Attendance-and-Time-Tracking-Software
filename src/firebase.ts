import { getAnalytics, isSupported, type Analytics } from 'firebase/analytics';
import { deleteApp, initializeApp, type FirebaseOptions } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  signOut,
  updateProfile,
} from 'firebase/auth';
import { getDatabase, onValue, ref } from 'firebase/database';

const env = import.meta.env;

export const firebaseConfig: FirebaseOptions = {
  apiKey:
    env.VITE_FIREBASE_API_KEY || 'AIzaSyA78hyJ9JEryRq93swjDHD74lPpaQ6SgiA',
  authDomain:
    env.VITE_FIREBASE_AUTH_DOMAIN || 'tracking-software-9b38c.firebaseapp.com',
  databaseURL:
    env.VITE_FIREBASE_DATABASE_URL ||
    'https://tracking-software-9b38c-default-rtdb.firebaseio.com',
  projectId: env.VITE_FIREBASE_PROJECT_ID || 'tracking-software-9b38c',
  storageBucket:
    env.VITE_FIREBASE_STORAGE_BUCKET ||
    'tracking-software-9b38c.firebasestorage.app',
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID || '417212260222',
  appId:
    env.VITE_FIREBASE_APP_ID || '1:417212260222:web:9102d513913cd89a811d2f',
  measurementId: env.VITE_FIREBASE_MEASUREMENT_ID || 'G-1MXGXGZ2DM',
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getDatabase(app);

export let analytics: Analytics | null = null;
if (typeof window !== 'undefined') {
  void isSupported()
    .then((supported) => {
      if (supported) {
        analytics = getAnalytics(app);
      }
    })
    .catch(() => {
      // Ignore analytics initialization failures in restricted environments
    });
}

/**
 * Provisions a new Email/Password user in Firebase Authentication using an
 * isolated secondary Firebase App instance so the currently signed-in admin's
 * primary Firebase Auth session is never interrupted.
 */
export async function provisionFirebaseAuthUser(
  email: string,
  password: string,
  displayName: string
): Promise<{ uid: string; email: string }> {
  const secondaryName = `provision_${Date.now()}_${Math.random()
    .toString(36)
    .slice(2, 8)}`;
  const secondaryApp = initializeApp(firebaseConfig, secondaryName);
  const secondaryAuth = getAuth(secondaryApp);

  try {
    const cred = await createUserWithEmailAndPassword(
      secondaryAuth,
      email.trim().toLowerCase(),
      password
    );
    if (displayName.trim()) {
      await updateProfile(cred.user, {
        displayName: displayName.trim(),
      }).catch(() => {
        // Non-fatal if displayName update fails
      });
    }
    const uid = cred.user.uid;
    const normalizedEmail = (cred.user.email || email).trim().toLowerCase();
    await signOut(secondaryAuth).catch(() => {});
    return { uid, email: normalizedEmail };
  } finally {
    await deleteApp(secondaryApp).catch(() => {});
  }
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface DatabaseErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function logDatabaseError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): DatabaseErrorInfo {
  const errInfo: DatabaseErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Realtime Database Error: ', JSON.stringify(errInfo));
  return errInfo;
}

export function formatDatabaseErrorAr(
  error: unknown,
  operationType: OperationType,
  path: string | null
): string {
  const info = logDatabaseError(error, operationType, path);
  const raw = info.error.toLowerCase();
  if (raw.includes('permission_denied') || raw.includes('permission denied')) {
    return `تم رفض الصلاحية في Firebase Realtime Database عند المسار (${path ?? '—'}). يرجى مراجعة قواعد قاعدة البيانات (database.rules.json) في لوحة Firebase.`;
  }
  if (raw.includes('offline') || raw.includes('network') || raw.includes('unavailable')) {
    return 'تعذر الاتصال بقاعدة بيانات Firebase Realtime Database. يرجى التحقق من اتصال الإنترنت ثم المحاولة مجدداً.';
  }
  return `تعذر تنفيذ العملية في قاعدة البيانات (${path ?? '—'}). يرجى المحاولة مجدداً.`;
}

export function handleDatabaseError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo = logDatabaseError(error, operationType, path);
  throw new Error(JSON.stringify(errInfo));
}

export const handleFirestoreError = handleDatabaseError;

export function testConnection(): void {
  if (typeof window === 'undefined') return;
  try {
    const connectedRef = ref(db, '.info/connected');
    let unsub: (() => void) | undefined;
    let shouldUnsubscribe = false;

    const cleanup = () => {
      if (unsub) {
        const fn = unsub;
        unsub = undefined;
        fn();
      } else {
        shouldUnsubscribe = true;
      }
    };

    unsub = onValue(
      connectedRef,
      () => {
        cleanup();
      },
      () => {
        cleanup();
      },
      { onlyOnce: true }
    );

    if (shouldUnsubscribe) {
      cleanup();
    }
  } catch {
    // Non-fatal startup probe
  }
}

testConnection();
