import { LogOut, Moon, Sun } from 'lucide-react';
import { useTheme } from '../hooks/useTheme';
import type { AppTab } from '../types/attendance';
import { PWAInstallButton } from './PWAInstallButton';

interface TopBarProps {
  activeTab: AppTab;
  onTabChange: (tab: AppTab) => void;
  isAdmin: boolean;
  username: string;
  pendingBreakCount: number;
  onSignOut: () => void;
}

export function TopBar({
  activeTab,
  onTabChange,
  isAdmin,
  username,
  pendingBreakCount,
  onSignOut,
}: TopBarProps) {
  const { theme, toggleTheme } = useTheme();
  const adminLabel =
    pendingBreakCount > 0 ? `لوحة المدير (${pendingBreakCount})` : 'لوحة المدير';

  const navItems: { id: AppTab; label: string; visible: boolean }[] = [
    { id: 'employee', label: 'بوابة الموظف', visible: !isAdmin },
    { id: 'logs', label: 'سجل الحركات', visible: !isAdmin },
    { id: 'admin', label: adminLabel, visible: isAdmin },
  ];

  const todayDisplay = new Date().toLocaleDateString('en-CA');

  return (
    <header className="bg-white dark:bg-[#0c0c0e] border-b border-slate-200 dark:border-[#edeff2]/[0.08] sticky top-0 z-30 pt-safe transition-colors">
      <div className="w-full px-4 sm:px-6 lg:px-10 h-16 flex items-center justify-between gap-4 sm:gap-8">
        {/* Zone 1: Single-element brand wordmark */}
        <button
          type="button"
          onClick={() => onTabChange(isAdmin ? 'admin' : 'employee')}
          className="font-display text-base sm:text-xl font-bold tracking-wider text-slate-900 dark:text-[#edeff2] whitespace-nowrap shrink-0 hover:text-[#2563eb] dark:hover:text-[#3b82f6] transition-colors min-h-[44px] flex items-center"
        >
          نظام البصمة السحابي
        </button>

        {/* Zone 2: Clean single-line navigation links */}
        <nav
          className="flex items-center gap-4 sm:gap-6 overflow-x-auto no-scrollbar"
          aria-label="التنقل الرئيسي"
        >
          {navItems
            .filter((item) => item.visible)
            .map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onTabChange(item.id)}
                  className={`min-h-[44px] py-2 text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 border-b-2 transition-colors tabular-nums flex items-center ${
                    isActive
                      ? 'border-[#2563eb] dark:border-[#3b82f6] text-[#2563eb] dark:text-[#3b82f6] font-semibold'
                      : 'border-transparent text-slate-500 dark:text-[#edeff2]/65 hover:text-slate-900 dark:hover:text-[#edeff2]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
        </nav>

        {/* Zone 3: Theme toggle, PWA, metadata & primary sign-out action */}
        <div className="flex items-center gap-2 sm:gap-4 shrink-0">
          <button
            type="button"
            onClick={toggleTheme}
            title={
              theme === 'dark'
                ? 'التبديل إلى الوضع العادي'
                : 'التبديل إلى الوضع المظلم'
            }
            aria-label={
              theme === 'dark'
                ? 'التبديل إلى الوضع العادي'
                : 'التبديل إلى الوضع المظلم'
            }
            className="inline-flex items-center justify-center min-h-[38px] min-w-[38px] p-2 bg-slate-100 hover:bg-slate-200 dark:bg-[#1e1e24] dark:hover:bg-[#272730] text-slate-700 dark:text-[#edeff2] border border-slate-200 dark:border-[#edeff2]/[0.08] rounded-[2px] transition-colors shrink-0"
          >
            {theme === 'dark' ? (
              <Sun className="w-4 h-4 text-amber-400" />
            ) : (
              <Moon className="w-4 h-4 text-[#2563eb]" />
            )}
          </button>
          <PWAInstallButton />
          <div className="hidden lg:flex items-center gap-4 font-mono text-[11px] text-slate-500 dark:text-[#edeff2]/60 whitespace-nowrap">
            <span>
              المستخدم:{' '}
              <strong className="text-slate-900 dark:text-[#edeff2] font-medium">
                {username}
              </strong>{' '}
              [{isAdmin ? 'مدير' : 'موظف'}]
            </span>
            <span className="tabular-nums" dir="ltr">
              {todayDisplay}
            </span>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3 sm:px-4 py-1.5 text-xs font-semibold text-[#2563eb] dark:text-[#3b82f6] bg-transparent border border-[#2563eb] dark:border-[#3b82f6] hover:bg-[#3b82f6]/10 rounded-[2px] transition-colors whitespace-nowrap shrink-0"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">خروج</span>
          </button>
        </div>
      </div>
    </header>
  );
}
