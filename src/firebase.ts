import { getAnalytics, isSupported, type Analytics } from 'firebase/analytics';
import { initializeApp, type FirebaseOptions } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { get, getDatabase, ref } from 'firebase/database';

const env = import.meta.env;

const firebaseConfig: FirebaseOptions = {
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
export const db = getDatabase(app);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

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

export function handleDatabaseError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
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
  throw new Error(JSON.stringify(errInfo));
}

export const handleFirestoreError = handleDatabaseError;

export async function testConnection(): Promise<void> {
  try {
    await get(ref(db, '.info/connected'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('offline')) {
      console.error(
        'Please check your Firebase Realtime Database configuration: client is offline.'
      );
    }
  }
}

void testConnection();
