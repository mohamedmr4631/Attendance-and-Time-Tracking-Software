import { useMemo, useState } from 'react';
import { Download, History, Search } from 'lucide-react';
import type { AttendanceAction, AttendanceLog } from '../types/attendance';
import {
  exportLogsToCsv,
  formatDateTimeAr,
  getActionLabelAr,
} from '../utils/crypto';

interface LogsViewProps {
  logs: AttendanceLog[];
  logsLoading: boolean;
  isAdmin: boolean;
}

export function LogsView({ logs, logsLoading, isAdmin }: LogsViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [actionFilter, setActionFilter] = useState<'all' | AttendanceAction>('all');

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return logs.filter((log) => {
      if (actionFilter !== 'all' && log.action !== actionFilter) return false;
      if (q && !log.employeeName.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [logs, searchQuery, actionFilter]);

  return (
    <section className="bg-white dark:bg-[#16161a] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[4px] overflow-hidden shadow-xs dark:shadow-none transition-colors">
      <div className="p-5 border-b border-slate-200 dark:border-[#edeff2]/[0.08] flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-[#2563eb] dark:text-[#3b82f6]" />
            <h1 className="font-display text-lg font-bold text-[#2563eb] dark:text-[#3b82f6]">
              {isAdmin ? 'سجل الحركات الكامل' : 'سجل حركات هذه الجلسة'}
            </h1>
          </div>
          <p className="text-xs text-slate-500 dark:text-[#edeff2]/60 mt-1">
            {isAdmin
              ? 'آخر 50 حركة حضور وانصراف واستراحة على مستوى الفرع'
              : 'الحركات المسجلة من حسابك الحالي (آخر 50 حركة)'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 dark:text-[#edeff2]/45 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="بحث باسم الموظف..."
              className="h-9 pr-8 pl-3 bg-slate-50 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] text-xs text-slate-900 dark:text-[#edeff2] placeholder:text-slate-400 dark:placeholder:text-[#edeff2]/35 focus:border-[#3b82f6] focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-[#1e1e24] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px]">
            {(
              [
                { id: 'all', label: 'الكل' },
                { id: 'check_in', label: 'دخول' },
                { id: 'break_start', label: 'بدء بريك' },
                { id: 'break_end', label: 'عودة' },
                { id: 'check_out', label: 'خروج' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActionFilter(item.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-[2px] transition-colors whitespace-nowrap ${
                  actionFilter === item.id
                    ? 'bg-[#3b82f6] text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-[#edeff2]/65 dark:hover:text-[#edeff2]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={filteredLogs.length === 0}
            onClick={() => exportLogsToCsv(filteredLogs)}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 bg-transparent border border-[#2563eb] dark:border-[#3b82f6] text-[#2563eb] dark:text-[#3b82f6] hover:bg-[#3b82f6]/10 disabled:opacity-40 text-xs font-semibold rounded-[2px] transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>تصدير CSV</span>
          </button>
        </div>
      </div>

      {logsLoading ? (
        <div className="p-5 space-y-3">
          {[1, 2, 3, 4].map((idx) => (
            <div key={idx} className="h-10 bg-slate-100 dark:bg-[#1e1e24] rounded-[2px] animate-pulse" />
          ))}
        </div>
      ) : filteredLogs.length === 0 ? (
        <div className="p-12 text-center text-sm text-slate-500 dark:text-[#edeff2]/55">
          لا توجد حركات مسجلة مطابقة للبحث الحالي.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-right border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-[#edeff2]/[0.08] text-xs font-normal text-slate-500 dark:text-[#edeff2]/50">
                <th className="py-3 px-4 font-normal">الموظف</th>
                <th className="py-3 px-4 font-normal">الحركة</th>
                <th className="py-3 px-4 font-normal">الفرع / GPS</th>
                <th className="py-3 px-4 font-normal">الوقت والتاريخ</th>
                <th className="py-3 px-4 font-normal">عنوان IP</th>
                <th className="py-3 px-4 font-normal">الجهاز</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-[#edeff2]/[0.04]">
              {filteredLogs.map((log) => (
                <tr key={log.id} className="hover:bg-slate-50 dark:hover:bg-[#edeff2]/[0.02] transition-colors">
                  <td className="py-3 px-4 font-semibold text-slate-900 dark:text-[#edeff2]">
                    {log.employeeName}
                  </td>
                  <td className="py-3 px-4 text-xs font-semibold">
                    <span
                      className={
                        log.action === 'check_in'
                          ? 'text-emerald-600 dark:text-[#10b981]'
                          : log.action === 'check_out'
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-amber-600 dark:text-amber-400'
                      }
                    >
                      {getActionLabelAr(log.action)}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-600 dark:text-[#edeff2]/75 tabular-nums">
                    <div>{log.branchName || '—'}</div>
                    {typeof log.distanceMeters === 'number' && (
                      <div className="text-[11px] font-mono text-[#2563eb] dark:text-[#3b82f6]">
                        المسافة: {log.distanceMeters}م
                      </div>
                    )}
                  </td>
                  <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-600 dark:text-[#edeff2]/75">
                    {log.timestamp ? formatDateTimeAr(log.timestamp.toDate()) : '—'}
                  </td>
                  <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-500 dark:text-[#edeff2]/65" dir="ltr">
                    {log.ip || '—'}
                  </td>
                  <td
                    className="py-3 px-4 font-mono tabular-nums text-xs text-slate-500 dark:text-[#edeff2]/55 max-w-[140px] truncate"
                    dir="ltr"
                    title={log.deviceId}
                  >
                    {log.deviceId}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
