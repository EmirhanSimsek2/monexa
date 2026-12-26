import React, { Suspense, useEffect, useState } from 'react';
import { BarChart2, BookOpen, CloudOff, Coins, House, MoreHorizontal, Table2, TrendingUp } from 'lucide-react';
import { FinanceProvider, useFinance } from './context/FinanceContext';
import { useIsDesktop } from './hooks/useIsDesktop';
import { useT } from './i18n/translations';
import type { MainTab } from './types/finance';
import { formatMoney } from './utils/format';
import { exportJsonBackup } from './utils/importExport';
import { TransTab } from './components/TransTab';
import { AccountsTab } from './components/AccountsTab';
import { MoreTab } from './components/MoreTab';
import { LoginScreen, PasscodeLock } from './components/AuthAndLock';
import { ConflictDialog } from './components/ConflictDialog';
import { ErrorBoundary } from './components/ErrorBoundary';
import { TabBoundary, lazyTab } from './components/lazyTab';

/** Files of their own, so the first page is smaller. `public/sw.js` stores them for offline use too. */
const HomeTab = lazyTab(() => import('./components/HomeTab').then((m) => m.HomeTab));
const PlanTab = lazyTab(() => import('./components/PlanTab').then((m) => m.PlanTab));
const TableTab = lazyTab(() => import('./components/TableTab').then((m) => m.TableTab));
const StatsTab = lazyTab(() => import('./components/StatsTab').then((m) => m.StatsTab));

/** Screens for planning need the width; a phone keeps the four it has. */
const WIDE_TABS: MainTab[] = ['home', 'plan', 'table'];

const AppShell: React.FC = () => {
  const {
    data,
    accountsSummary,
    isLocked,
    user,
    hasCloudData,
    saveError,
    unsavedCopy,
    syncError,
    unsyncedCount,
    sessionExpired,
    conflicts,
  } = useFinance();
  const t = useT(data.settings.language);

  const isDesktop = useIsDesktop();
  const startTab: MainTab = isDesktop ? 'home' : 'trans';
  // A wide screen stays open when the window becomes narrow, so an open form or bank file is not lost
  const [activeTab, setActiveTab] = useState<MainTab>(startTab);

  const todayBadge = `${String(new Date().getMonth() + 1).padStart(2, '0')}/${String(
    new Date().getDate()
  ).padStart(2, '0')}`;

  // Loaded before they are opened: a tap needs no wait, and an app left open still has them after a new version is out
  useEffect(() => {
    for (const tab of [HomeTab, PlanTab, TableTab, StatsTab]) tab.preload().catch(() => {}); // opening the tab tries again
  }, []);

  const hasConflicts = conflicts.length > 0;
  const [showConflicts, setShowConflicts] = useState(false);
  useEffect(() => setShowConflicts(hasConflicts), [hasConflicts]);

  const syncNotice: { text: string; action?: { label: string; run: () => void } } | null = hasConflicts
    ? {
        text: t('conflictNotice').replace('{n}', String(conflicts.length)),
        action: { label: t('conflictChoose'), run: () => setShowConflicts(true) },
      }
    : syncError
      ? { text: t('syncFailed') }
      : unsyncedCount
        ? { text: t('syncPartial').replace('{n}', String(unsyncedCount)) }
        : null;

  const isOpen = Boolean(user) && hasCloudData;
  // The session can end while a form is open: the login then covers the app, and the form survives
  const isLoginOnly = !isOpen && !(sessionExpired && hasCloudData);
  useEffect(() => {
    if (isLoginOnly) setActiveTab(startTab);
  }, [isLoginOnly, startTab]);
  if (isLoginOnly) return <LoginScreen />;

  const navItems: Array<{ id: MainTab; label: string; icon: React.ReactNode }> = [
    {
      id: 'home',
      label: t('navHome'),
      icon: <House className="w-5 h-5" />,
    },
    {
      id: 'trans',
      label: todayBadge,
      icon: <BookOpen className="w-5 h-5" />,
    },
    {
      id: 'table',
      label: t('navTable'),
      icon: <Table2 className="w-5 h-5" />,
    },
    {
      id: 'stats',
      label: t('navStats'),
      icon: <BarChart2 className="w-5 h-5" />,
    },
    {
      id: 'plan',
      label: t('navPlan'),
      icon: <TrendingUp className="w-5 h-5" />,
    },
    {
      id: 'accounts',
      label: t('navAccounts'),
      icon: <Coins className="w-5 h-5" />,
    },
    {
      id: 'more',
      label: t('navMore'),
      icon: <MoreHorizontal className="w-5 h-5" />,
    },
  ];

  return (
    <>
      {/* The lock covers the app instead of replacing it, so an open form survives */}
      <div
        inert={isLocked || !isOpen}
        className="safe-top app-height relative w-screen overflow-hidden app-bg text-primary flex flex-col md:flex-row"
      >
        {/* Left sidebar; only icons on a tablet held upright, where the screens need the width */}
        <aside className="hidden md:flex w-20 lg:w-64 xl:w-72 flex-col surface-bg border-r subtle-border shrink-0">
          <div className="px-5 py-3 lg:py-5 flex items-center justify-center lg:justify-start gap-3 border-b subtle-border">
            <img src="/icon.svg" alt="Monexa" className="w-9 h-9 rounded-xl" />
            <div className="hidden lg:block">
              <div className="font-bold text-base tracking-tight">Monexa</div>
              <div className="text-[11px] text-muted">Monexa Cloud</div>
            </div>
          </div>

          <nav className="flex-1 min-h-0 overflow-y-auto p-2 lg:p-3 space-y-1">
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full flex flex-col lg:flex-row items-center gap-1 lg:gap-3 px-1 lg:px-4 py-2 lg:py-3 rounded-xl text-[11px] lg:text-sm font-medium transition cursor-pointer ${
                    active
                      ? 'bg-expense/15 text-expense'
                      : 'text-secondary hover:bg-tint hover:text-primary'
                  }`}
                >
                  {item.icon}
                  {item.id === 'trans' ? (
                    <>
                      <span className="lg:hidden">{item.label}</span>
                      <span className="hidden lg:inline">{`${t('navTrans')} (${item.label})`}</span>
                    </>
                  ) : (
                    <span>{item.label}</span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Desktop Net Worth Card */}
          <div className="hidden lg:block m-3 p-4 rounded-2xl elevated-bg border subtle-border space-y-2 text-xs">
            <div className="flex justify-between">
              <span className="text-muted">{t('assets')}</span>
              <span className="text-income font-semibold">
                {formatMoney(accountsSummary.assets, data.settings.mainCurrency, data.settings.subCurrencies)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted">{t('liabilities')}</span>
              <span className="text-expense font-semibold">
                {formatMoney(accountsSummary.liabilities, data.settings.mainCurrency, data.settings.subCurrencies)}
              </span>
            </div>
            <div className="flex justify-between pt-2 border-t subtle-border text-sm">
              <span className="font-medium">{t('total')}</span>
              <span className="font-bold">
                {formatMoney(accountsSummary.total, data.settings.mainCurrency, data.settings.subCurrencies)}
              </span>
            </div>
          </div>
        </aside>

        {/* Main Content Stage */}
        <main className="flex-1 min-h-0 flex justify-center overflow-hidden">
          <div
            className={`w-full h-full flex flex-col relative ${
              WIDE_TABS.includes(activeTab)
                ? 'pb-[calc(3.5rem+env(safe-area-inset-bottom))] md:pb-0' // the bottom bar of a narrow window
                : 'max-w-3xl md:border-x subtle-border'
            }`}
          >
            {saveError && (
              <div
                role="alert"
                className="shrink-0 px-4 py-2.5 bg-expense-fill text-white text-xs flex items-center justify-between gap-3"
              >
                <span>{t(unsavedCopy ? 'copyNotSaved' : 'saveFailed')}</span>
                <button
                  type="button"
                  onClick={() => exportJsonBackup(unsavedCopy?.data ?? data)}
                  className="shrink-0 px-3 py-1.5 rounded-lg bg-white/20 hover:bg-white/30 font-semibold cursor-pointer"
                >
                  {t(unsavedCopy ? 'downloadCopy' : 'downloadBackup')}
                </button>
              </div>
            )}
            {syncNotice && (
              <div
                role="status"
                className="shrink-0 px-4 py-2 bg-amber-500/15 border-b subtle-border text-xs text-amber-300 light:text-amber-800 flex items-center gap-2"
              >
                <CloudOff className="w-4 h-4 shrink-0" />
                <span className="flex-1">{syncNotice.text}</span>
                {syncNotice.action && (
                  <button
                    type="button"
                    onClick={syncNotice.action.run}
                    className="shrink-0 px-3 py-1.5 rounded-lg bg-amber-500/20 font-semibold cursor-pointer"
                  >
                    {syncNotice.action.label}
                  </button>
                )}
              </div>
            )}
            <TabBoundary key={activeTab} language={data.settings.language}>
              <Suspense
                fallback={
                  <p role="status" className="py-16 text-center text-sm text-muted">
                    {t('loadingData')}
                  </p>
                }
              >
                {activeTab === 'home' && <HomeTab onOpen={setActiveTab} />}
                {activeTab === 'plan' && <PlanTab />}
                {activeTab === 'table' && <TableTab />}
                {activeTab === 'trans' && <TransTab />}
                {activeTab === 'stats' && <StatsTab />}
                {activeTab === 'accounts' && <AccountsTab />}
                {activeTab === 'more' && <MoreTab />}
              </Suspense>
            </TabBoundary>
          </div>
        </main>

        {/* Mobile Bottom Navigation */}
        <nav className="md:hidden absolute bottom-0 inset-x-0 z-30 surface-bg border-t subtle-border grid grid-flow-col auto-cols-fr pb-[env(safe-area-inset-bottom)]">
          {navItems.filter((item) => !WIDE_TABS.includes(item.id) || item.id === activeTab).map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => setActiveTab(item.id)}
                className={`flex flex-col items-center justify-center py-2 gap-0.5 text-[11px] font-medium transition cursor-pointer ${
                  active ? 'text-expense' : 'text-muted hover:text-secondary'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* After the PIN: a dialog opened below the lock would take its keyboard */}
        {showConflicts && hasConflicts && !isLocked && <ConflictDialog onLater={() => setShowConflicts(false)} />}
      </div>
      {!isOpen ? <LoginScreen /> : isLocked && <PasscodeLock />}
    </>
  );
};

export function App() {
  return (
    <ErrorBoundary>
      <FinanceProvider>
        <AppShell />
      </FinanceProvider>
    </ErrorBoundary>
  );
}

export default App;
