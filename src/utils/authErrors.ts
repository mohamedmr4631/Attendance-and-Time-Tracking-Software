interface FirebaseErrorLike {
  code?: unknown;
  message?: unknown;
}

export function getFirebaseErrorCode(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err) {
    const code = (err as FirebaseErrorLike).code;
    if (typeof code === 'string') return code;
  }
  if (err instanceof Error) {
    const match = err.message.match(/\((auth\/[a-z-]+)\)/i);
    if (match?.[1]) return match[1].toLowerCase();
  }
  return '';
}

export function mapFirebaseAuthError(err: unknown): string {
  const code = getFirebaseErrorCode(err);

  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/invalid-login-credentials':
      return 'البريد الإلكتروني أو كلمة المرور غير صحيحة.';
    case 'auth/user-not-found':
      return 'لا يوجد حساب مسجّل بهذا البريد الإلكتروني.';
    case 'auth/invalid-email':
      return 'صيغة البريد الإلكتروني غير صحيحة. يرجى التحقق منه.';
    case 'auth/missing-email':
      return 'يرجى إدخال البريد الإلكتروني أولاً.';
    case 'auth/missing-password':
      return 'يرجى إدخال كلمة المرور.';
    case 'auth/user-disabled':
      return 'تم تعطيل هذا الحساب. يرجى التواصل مع المدير.';
    case 'auth/email-already-in-use':
      return 'هذا البريد الإلكتروني مسجّل بالفعل في النظام.';
    case 'auth/weak-password':
      return 'كلمة المرور ضعيفة؛ يجب أن تتكون من 6 أحرف على الأقل.';
    case 'auth/too-many-requests':
      return 'تم تجاوز عدد محاولات الدخول المسموحة مؤقتاً. يرجى الانتظار قليلاً ثم المحاولة مجدداً.';
    case 'auth/network-request-failed':
      return 'تعذر الاتصال بخدمة المصادقة. يرجى التحقق من اتصال الإنترنت ثم المحاولة مجدداً.';
    case 'auth/operation-not-allowed':
      return 'تسجيل الدخول بالبريد الإلكتروني وكلمة المرور غير مفعّل في إعدادات Firebase Authentication.';
    case 'auth/requires-recent-login':
      return 'يرجى إعادة تسجيل الدخول لتنفيذ هذا الإجراء.';
    default: {
      const msg = err instanceof Error ? err.message : '';
      if (
        msg.includes('permission_denied') ||
        msg.includes('PERMISSION_DENIED') ||
        msg.includes('Permission denied')
      ) {
        return 'تم رفض الوصول من قواعد Firebase Realtime Database. يرجى مراجعة قواعد الأمان في لوحة Firebase.';
      }
      return 'تعذر إتمام عملية تسجيل الدخول. يرجى التحقق من البيانات والمحاولة مجدداً.';
    }
  }
}
