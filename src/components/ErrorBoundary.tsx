import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
  details: string | null;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '', details: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let readable = 'حدث خطأ غير متوقع أثناء تشغيل النظام.';
    let details: string | null = error.message;

    try {
      const parsed = JSON.parse(error.message) as {
        error?: string;
        operationType?: string;
        path?: string;
      };
      if (parsed.error && parsed.operationType) {
        readable = 'تعذر إتمام العملية بسبب قيود الصلاحيات أو الاتصال بقاعدة البيانات.';
        details = `${parsed.operationType.toUpperCase()} (${parsed.path ?? '—'}): ${parsed.error}`;
      }
    } catch {
      // Non-JSON runtime error
    }

    return {
      hasError: true,
      message: readable,
      details,
    };
  }

  handleReset = () => {
    this.setState({ hasError: false, message: '', details: null });
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#f4f6f9] dark:bg-[#0c0c0e] text-slate-900 dark:text-[#edeff2] flex items-center justify-center p-6" dir="rtl">
          <div className="w-full max-w-lg bg-white dark:bg-[#16161a] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[4px] p-8">
            <div className="flex items-center gap-3 text-red-600 dark:text-red-400 mb-4">
              <AlertTriangle className="w-6 h-6 shrink-0" />
              <h1 className="text-lg font-bold">تعذر متابعة الجلسة</h1>
            </div>
            <p className="text-sm text-slate-600 dark:text-[#edeff2]/80 leading-relaxed mb-4">{this.state.message}</p>
            {this.state.details && (
              <pre className="bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] p-3 text-xs font-mono text-slate-600 dark:text-[#edeff2]/70 overflow-x-auto mb-6 text-left" dir="ltr">
                {this.state.details}
              </pre>
            )}
            <button
              type="button"
              onClick={this.handleReset}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#3b82f6] hover:bg-[#2563eb] text-white text-sm font-semibold rounded-[2px] transition-colors"
            >
              <RotateCcw className="w-4 h-4" />
              <span>إعادة تحميل النظام</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
