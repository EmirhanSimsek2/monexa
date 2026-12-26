import React, { useState } from 'react';
import {
  Bot,
  ChevronLeft,
  Cloud,
  Coins,
  Database,
  Globe,
  KeyRound,
  Languages,
  Lock,
  Palette,
  PiggyBank,
  Repeat,
  Sliders,
  Tag,
  Wallet,
} from 'lucide-react';
import { useFinance, useIsSyncing } from '../context/FinanceContext';
import { useT } from '../i18n/translations';
import { CURRENCY_SYMBOLS } from '../utils/format';
import { ConnectorDialog } from './ConnectorDialog';
import { PasswordDialog } from './PasswordDialog';
import { SignOutDialog } from './SignOutDialog';
import { BackupSettings } from './more/BackupSettings';
import { CategorySettings } from './more/CategorySettings';
import { MainCurrencySettings, SubCurrencySettings } from './more/CurrencySettings';
import { StyleSettings, TransactionSettings } from './more/GeneralSettings';
import { PasscodeSettings } from './more/PasscodeSettings';
import { RepeatSettings } from './more/RepeatSettings';
import { TagSettings } from './more/TagSettings';
import type { SettingsStatus } from './more/types';

type SettingsSubView =
  | null
  | 'incomeCats'
  | 'expenseCats'
  | 'tags'
  | 'backup'
  | 'passcode'
  | 'mainCurrency'
  | 'subCurrency'
  | 'style'
  | 'transSettings'
  | 'repeat';

// Outside MoreTab: a component made on every render is remounted each time, which loses the keyboard focus.
const Row: React.FC<{
  icon: React.ReactNode;
  label: string;
  sub?: string;
  right?: React.ReactNode;
  onClick: () => void;
}> = ({ icon, label, sub, right, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className="w-full flex items-center justify-between px-4 py-3.5 hover:bg-tint text-left transition cursor-pointer"
  >
    <div className="flex items-center gap-3.5 min-w-0">
      <span className="text-secondary shrink-0">{icon}</span>
      <div className="min-w-0">
        <div className="text-sm font-medium text-primary">{label}</div>
        {sub && <div className="text-xs text-muted truncate">{sub}</div>}
      </div>
    </div>
    {right && <div className="text-xs text-secondary shrink-0 ml-2">{right}</div>}
  </button>
);

export const MoreTab: React.FC = () => {
  const { data, syncError, unsyncedCount, updateSettings, localCopies } = useFinance();
  const isSyncing = useIsSyncing();
  const t = useT(data.settings.language);

  const [signingOut, setSigningOut] = useState(false);
  const [showConnector, setShowConnector] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [subView, setSubView] = useState<SettingsSubView>(null);
  const [status, setStatus] = useState<SettingsStatus | null>(null);

  // Typed but not saved yet: kept here, so it is still there when the screen is opened again
  const [tagInput, setTagInput] = useState('');
  const [pinInput, setPinInput] = useState('');
  const [subCode, setSubCode] = useState('USD');
  const [subRate, setSubRate] = useState('');
  const [isSavingRate, setIsSavingRate] = useState(false);

  if (subView) {
    return (
      <div className="flex flex-col h-full">
        <div className="surface-bg px-4 py-3.5 border-b subtle-border flex items-center justify-between">
          <button
            type="button"
            onClick={() => {
              setSubView(null);
              setStatus(null);
            }}
            className="flex items-center gap-1 text-sm text-secondary hover:text-primary cursor-pointer"
          >
            <ChevronLeft className="w-5 h-5" />
            <span>{t('settingsTitle')}</span>
          </button>
          <span className="text-sm font-semibold">
            {subView === 'incomeCats' && t('incomeCatSetting')}
            {subView === 'expenseCats' && t('expenseCatSetting')}
            {subView === 'tags' && t('tagSettings')}
            {subView === 'backup' && t('backup')}
            {subView === 'passcode' && t('passcode')}
            {subView === 'mainCurrency' && t('mainCurrencySetting')}
            {subView === 'subCurrency' && t('subCurrencySetting')}
            {subView === 'style' && t('styleSetting')}
            {subView === 'transSettings' && t('transactionSettings')}
            {subView === 'repeat' && t('repeatSetting')}
          </span>
          <div className="w-10" />
        </div>

        <div className="flex-1 overflow-y-auto pb-[calc(5rem+env(safe-area-inset-bottom))]">
          {subView === 'incomeCats' && <CategorySettings type="income" />}
          {subView === 'expenseCats' && <CategorySettings type="expense" />}
          {subView === 'tags' && <TagSettings draft={tagInput} onDraftChange={setTagInput} />}
          {subView === 'backup' && <BackupSettings status={status} onStatus={setStatus} />}
          {subView === 'passcode' && (
            <PasscodeSettings
              draft={pinInput}
              onDraftChange={setPinInput}
              status={status}
              onStatus={setStatus}
              onClose={() => setSubView(null)}
            />
          )}
          {subView === 'mainCurrency' && <MainCurrencySettings onClose={() => setSubView(null)} />}
          {subView === 'subCurrency' && (
            <SubCurrencySettings
              newCode={subCode}
              onNewCodeChange={setSubCode}
              rateText={subRate}
              onRateTextChange={setSubRate}
              isSaving={isSavingRate}
              onSavingChange={setIsSavingRate}
            />
          )}
          {subView === 'style' && <StyleSettings />}
          {subView === 'transSettings' && <TransactionSettings />}
          {subView === 'repeat' && <RepeatSettings />}

        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="surface-bg px-4 py-3.5 border-b subtle-border flex items-center justify-between">
        <div className="w-12" />
        <h1 className="text-base font-semibold">{t('settingsTitle')}</h1>
        <div className="w-12" />
      </div>

      <div className="flex-1 overflow-y-auto pb-[calc(5rem+env(safe-area-inset-bottom))]">
        {/* Cloud Sync Banner */}
        <div className="m-4 p-3.5 rounded-2xl surface-bg border subtle-border flex items-center justify-between">
          <div className="flex items-center gap-3 min-w-0">
            <Cloud className={`w-5 h-5 shrink-0 ${!syncError && !unsyncedCount ? 'text-emerald-400 light:text-emerald-700' : 'text-amber-400 light:text-amber-700'}`} />
            <div className="min-w-0">
              <div className="text-sm font-medium truncate">
                Monexa Cloud
              </div>
              <div className={`text-xs ${syncError || unsyncedCount ? 'text-amber-400 light:text-amber-700' : 'text-muted'}`}>
                {isSyncing
                  ? t('syncing')
                  : syncError
                    ? t('syncFailed')
                    : unsyncedCount
                      ? t('syncPartial').replace('{n}', String(unsyncedCount))
                      : t('cloudConnected')}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSigningOut(true)}
            className="shrink-0 px-3 py-1.5 rounded-xl elevated-bg text-xs font-medium text-expense cursor-pointer"
          >
            {t('signOut')}
          </button>
        </div>

        {/* Category / Accounts */}
        <div className="px-4 py-1.5 text-xs text-muted font-medium">
          {t('catAccountsSection')}
        </div>
        <div className="divide-y divide-line surface-bg border-y subtle-border">
          <Row
            icon={<PiggyBank className="w-5 h-5" />}
            label={t('incomeCatSetting')}
            onClick={() => setSubView('incomeCats')}
          />
          <Row
            icon={<Wallet className="w-5 h-5" />}
            label={t('expenseCatSetting')}
            onClick={() => setSubView('expenseCats')}
          />
          <Row
            icon={<Tag className="w-5 h-5" />}
            label={t('tagSettings')}
            onClick={() => setSubView('tags')}
          />
        </div>

        {/* Settings */}
        <div className="px-4 pt-5 pb-1.5 text-xs text-muted font-medium">
          {t('settingsSection')}
        </div>
        <div className="divide-y divide-line surface-bg border-y subtle-border">
          <Row
            icon={<Database className="w-5 h-5" />}
            label={t('backup')}
            sub={t('backupSub')}
            right={localCopies.length > 0 ? <span className="text-amber-400 light:text-amber-700">{t('localCopiesBadge')}</span> : undefined}
            onClick={() => setSubView('backup')}
          />
          <Row
            icon={<Lock className="w-5 h-5" />}
            label={t('passcode')}
            right={
              <span className={data.settings.passcodeHash ? 'text-emerald-400 light:text-emerald-700 font-semibold' : 'text-expense font-semibold'}>
                {data.settings.passcodeHash ? t('passcodeOn') : t('passcodeOff')}
              </span>
            }
            onClick={() => setSubView('passcode')}
          />
          <Row
            icon={<KeyRound className="w-5 h-5" />}
            label={t('changePassword')}
            sub={t('changePasswordSub')}
            onClick={() => setShowPassword(true)}
          />
          <Row
            icon={<Bot className="w-5 h-5" />}
            label={t('connectorTitle')}
            sub={t('connectorSub')}
            onClick={() => setShowConnector(true)}
          />
          <Row
            icon={<Coins className="w-5 h-5" />}
            label={t('mainCurrencySetting')}
            sub={`${data.settings.mainCurrency} (${CURRENCY_SYMBOLS[data.settings.mainCurrency] ?? ''})`}
            onClick={() => setSubView('mainCurrency')}
          />
          <Row
            icon={<Globe className="w-5 h-5" />}
            label={t('subCurrencySetting')}
            sub={data.settings.subCurrencies.map((s) => s.code).join(', ')}
            onClick={() => setSubView('subCurrency')}
          />
          <Row
            icon={<Palette className="w-5 h-5" />}
            label={t('styleSetting')}
            right={t(data.settings.theme === 'dark' ? 'themeDark' : 'themeLight')}
            onClick={() => setSubView('style')}
          />
          <Row
            icon={<Languages className="w-5 h-5" />}
            label={t('languageSetting')}
            right={data.settings.language.toUpperCase()}
            onClick={() =>
              updateSettings({
                language: data.settings.language === 'tr' ? 'en' : 'tr',
              })
            }
          />
        </div>

        {/* Trans. */}
        <div className="px-4 pt-5 pb-1.5 text-xs text-muted font-medium">
          {t('transSection')}
        </div>
        <div className="divide-y divide-line surface-bg border-y subtle-border">
          <Row
            icon={<Sliders className="w-5 h-5" />}
            label={t('transactionSettings')}
            sub={t('transactionSettingsSub')}
            onClick={() => setSubView('transSettings')}
          />
          <Row
            icon={<Repeat className="w-5 h-5" />}
            label={t('repeatSetting')}
            right={String(data.repeatRules.length)}
            onClick={() => setSubView('repeat')}
          />
        </div>

        <p className="py-5 text-center text-[11px] text-muted">
          Monexa v{__APP_VERSION__} ·{' '}
          {new Date(__BUILD_DATE__).toLocaleDateString(data.settings.language === 'tr' ? 'tr-TR' : 'en-GB')}
        </p>
      </div>
      {showPassword && <PasswordDialog onClose={() => setShowPassword(false)} />}
      {showConnector && <ConnectorDialog onClose={() => setShowConnector(false)} />}
      {signingOut && <SignOutDialog onClose={() => setSigningOut(false)} />}
    </div>
  );
};
