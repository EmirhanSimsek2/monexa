import React, { useRef, useState } from 'react';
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
  Pencil,
  PiggyBank,
  Plus,
  Repeat,
  Sliders,
  Tag,
  Trash2,
  Upload,
  Wallet,
  X,
} from 'lucide-react';
import { useFinance, useIsSyncing } from '../context/FinanceContext';
import { TABLE_LABELS, describePlace } from '../i18n/dataLabels';
import { useT, type TranslationKey } from '../i18n/translations';
import type { Category, RepeatFrequency } from '../types/finance';
import { CURRENCY_SYMBOLS, parseWholeInRange, uid } from '../utils/format';
import { parseBackup } from '../utils/backup';
import {
  exportJsonBackup,
  exportSpreadsheet,
  parseMoneyManagerSpreadsheet,
} from '../utils/importExport';
import { CategoryDeleteDialog } from './CategoryDeleteDialog';
import { CategoryDialog } from './CategoryDialog';
import { ConnectorDialog } from './ConnectorDialog';
import { PasswordDialog } from './PasswordDialog';
import { SignOutDialog } from './SignOutDialog';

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

const FREQUENCY_LABELS = {
  daily: 'freqDaily',
  weekly: 'freqWeekly',
  biweekly: 'freqBiweekly',
  monthly: 'freqMonthly',
  yearly: 'freqYearly',
} as const satisfies Record<RepeatFrequency, TranslationKey>;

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
  const {
    data,
    syncError,
    unsyncedCount,
    updateSettings,
    setPasscode,
    changeMainCurrency,
    upsertTag,
    deleteTag,
    toggleRepeatRule,
    deleteRepeatRule,
    importFullSnapshot,
    mergeImportedData,
    completeReset,
    localCopies,
    deleteLocalCopy,
  } = useFinance();
  const isSyncing = useIsSyncing();
  const t = useT(data.settings.language);

  const [signingOut, setSigningOut] = useState(false);
  const [showConnector, setShowConnector] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [subView, setSubView] = useState<SettingsSubView>(null);
  const [status, setStatus] = useState<{ text: string; failed?: boolean } | null>(null);

  // Category / Tag settings
  const [addingCat, setAddingCat] = useState(false);
  const [editingCat, setEditingCat] = useState<Category | null>(null);
  const [deletingCat, setDeletingCat] = useState<Category | null>(null);

  const [tagInput, setTagInput] = useState('');
  const [pinInput, setPinInput] = useState('');
  const [subCode, setSubCode] = useState('USD');
  const [subRate, setSubRate] = useState('35.5');
  const [newMainCode, setNewMainCode] = useState<string | null>(null);
  const [newMainRate, setNewMainRate] = useState('');
  /** Text of the month start field while it is edited; null otherwise. */
  const [startDayText, setStartDayText] = useState<string | null>(null);

  const fileImportRef = useRef<HTMLInputElement | null>(null);

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      if (file.name.toLowerCase().endsWith('.json')) {
        const res = parseBackup(await file.text(), data.settings);
        if (!res.ok) {
          setStatus({ text: t('importInvalid').replace('{problem}', () => describePlace(res.problem, t)), failed: true });
        } else {
          const missing = res.missing.length
            ? `\n\n${t('importMissing').replace('{lists}', res.missing.map((list) => t(TABLE_LABELS[list])).join(', '))}`
            : '';
          if (window.confirm(t('importConfirm') + missing)) {
            importFullSnapshot(res.data);
            setStatus({ text: `${t('importSuccess')} (${res.data.transactions.length})` });
          }
        }
      } else {
        const res = await parseMoneyManagerSpreadsheet(file, data);
        const summary = t('importSheetSummary')
          .replace('{rows}', String(res.transactions.length))
          .replace('{accounts}', String(res.newAccounts.length))
          .replace('{categories}', String(res.newCategories.length))
          .replace('{skipped}', String(res.skipped))
          .replace('{duplicates}', String(res.duplicates));
        const unknownTypes = res.unknownTypes
          ? `\n\n${t('importUnknownTypes').replace('{n}', String(res.unknownTypes))}`
          : '';
        if (!res.transactions.length) {
          setStatus({ text: `${t('importNothing')} ${summary}`, failed: true });
        } else if (window.confirm(`${summary}${unknownTypes}\n\n${t('importSheetConfirm')}`)) {
          mergeImportedData(res.newAccounts, res.newCategories, res.transactions);
          setStatus({ text: `${t('importSuccess')} (${res.transactions.length})` });
        }
      }
    } catch (err) {
      console.error('Import failed', err);
      setStatus({ text: t('fileFailed'), failed: true });
    }
    e.target.value = '';
  };

  const saveStartDay = () => {
    const day = parseWholeInRange(startDayText ?? '', 1, 28);
    if (day !== null && day !== data.settings.monthlyStartDay) updateSettings({ monthlyStartDay: day });
    setStartDayText(null);
  };

  const pickMainCurrency = (code: string) => {
    if (code === data.settings.mainCurrency) {
      setNewMainCode(null);
      return;
    }
    const known = data.settings.subCurrencies.find((s) => s.code === code)?.rateToMain;
    setNewMainCode(code);
    setNewMainRate(known ? String(Number(known.toPrecision(8))) : '');
  };

  const applyMainCurrency = () => {
    const rate = Number.parseFloat(newMainRate);
    if (!newMainCode || !Number.isFinite(rate) || rate <= 0) return;
    const message = t('mainCurrencyConfirm')
      .replace('{code}', newMainCode)
      .replace('{rate}', String(rate))
      .replace('{old}', data.settings.mainCurrency);
    if (!window.confirm(message)) return;
    changeMainCurrency(newMainCode, rate);
    setNewMainCode(null);
    setSubView(null);
  };

  const handleSpreadsheetExport = async () => {
    try {
      await exportSpreadsheet(data, 'xlsx');
    } catch (err) {
      console.error('Export failed', err);
      setStatus({ text: t('fileFailed'), failed: true });
    }
  };

  const renderCategoryEditor = (catType: 'income' | 'expense') => {
    const parents = data.categories.filter((c) => c.type === catType && !c.parentId);
    return (
      <div className="p-4 space-y-4">
        <button
          type="button"
          onClick={() => setAddingCat(true)}
          className="w-full py-3 rounded-2xl border border-dashed border-line-strong text-sm font-medium text-secondary hover:bg-tint flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <Plus className="w-4 h-4" /> {t('newCategory')}
        </button>

        <div className="divide-y divide-line surface-bg rounded-2xl border subtle-border overflow-hidden">
          {parents.map((cat) => {
            const subs = data.categories.filter((c) => c.parentId === cat.id);
            return (
              <div key={cat.id}>
                <div className="flex items-center justify-between px-4 py-3">
                  <button
                    type="button"
                    aria-label={`${t('edit')}: ${cat.name}`}
                    onClick={() => setEditingCat(cat)}
                    className="flex-1 min-w-0 flex items-center gap-2.5 text-left cursor-pointer"
                  >
                    <span>{cat.icon}</span>
                    <span className="text-sm font-medium truncate">{cat.name}</span>
                    <Pencil className="w-3.5 h-3.5 shrink-0 text-muted" />
                  </button>
                  <button
                    type="button"
                    aria-label={`${t('delete')}: ${cat.name}`}
                    onClick={() => setDeletingCat(cat)}
                    className="p-1.5 text-muted hover:text-[#ef5350] cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
                {subs.map((sub) => (
                  <div
                    key={sub.id}
                    className="flex items-center justify-between pl-10 pr-4 py-2 bg-strip text-xs text-secondary"
                  >
                    <button
                      type="button"
                      aria-label={`${t('edit')}: ${sub.name}`}
                      onClick={() => setEditingCat(sub)}
                      className="flex-1 min-w-0 flex items-center gap-2 py-1 text-left cursor-pointer"
                    >
                      <span className="truncate">↳ {sub.icon} {sub.name}</span>
                      <Pencil className="w-3 h-3 shrink-0 text-muted" />
                    </button>
                    <button
                      type="button"
                      aria-label={`${t('delete')}: ${sub.name}`}
                      onClick={() => setDeletingCat(sub)}
                      className="p-1 text-muted hover:text-[#ef5350] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            );
          })}
        </div>
        {addingCat && <CategoryDialog type={catType} onClose={() => setAddingCat(false)} />}
        {editingCat && <CategoryDialog type={catType} category={editingCat} onClose={() => setEditingCat(null)} />}
        {deletingCat && <CategoryDeleteDialog category={deletingCat} onClose={() => setDeletingCat(null)} />}
      </div>
    );
  };

  if (subView) {
    return (
      <div className="flex flex-col h-full">
        <div className="surface-bg px-4 py-3.5 border-b subtle-border flex items-center justify-between">
          <button
            type="button"
            onClick={() => {
              setSubView(null);
              setStatus(null);
              setNewMainCode(null);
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
          {subView === 'incomeCats' && renderCategoryEditor('income')}
          {subView === 'expenseCats' && renderCategoryEditor('expense')}

          {subView === 'tags' && (
            <div className="p-4 space-y-4">
              <div className="flex gap-2">
                <input
                  type="text"
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  placeholder={t('tags')}
                  className="flex-1 px-3 py-2 rounded-xl input-bg text-sm outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!tagInput.trim()) return;
                    upsertTag({ id: uid(), name: tagInput.trim(), color: '#4a90e2' });
                    setTagInput('');
                  }}
                  className="px-4 py-2 rounded-xl bg-[#4a90e2] text-white text-sm font-medium cursor-pointer"
                >
                  {t('add')}
                </button>
              </div>
              <div className="divide-y divide-line surface-bg rounded-2xl border subtle-border">
                {data.tags.map((tg) => (
                  <div key={tg.id} className="flex items-center justify-between px-4 py-3 text-sm">
                    <span>#{tg.name}</span>
                    <button
                      type="button"
                      aria-label={`${t('delete')}: ${tg.name}`}
                      onClick={() => deleteTag(tg.id)}
                      className="text-muted hover:text-[#ef5350] cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {subView === 'backup' && (
            <div className="p-4 space-y-3">
              {status && (
                <div
                  role="status"
                  className={`p-3 rounded-xl text-xs ${
                    status.failed ? 'bg-[#ef5350]/15 text-[#ef5350]' : 'bg-emerald-500/15 text-emerald-400 light:text-emerald-700'
                  }`}
                >
                  {status.text}
                </div>
              )}
              {localCopies.length > 0 && (
                <div className="p-4 rounded-2xl surface-bg border border-amber-400/40 space-y-2">
                  <div className="text-xs text-secondary">{t('localCopiesInfo')}</div>
                  {localCopies.map((copy) => (
                    <div key={copy.savedAt} className="flex items-center justify-between gap-3 text-sm">
                      <span className="truncate">
                        {new Date(copy.savedAt).toLocaleString(data.settings.language === 'tr' ? 'tr-TR' : 'en-US')} (
                        {copy.data.transactions.length})
                      </span>
                      <span className="flex items-center gap-3 shrink-0">
                        <button
                          type="button"
                          onClick={() => exportJsonBackup(copy.data)}
                          className="text-[#4a90e2] font-medium cursor-pointer"
                        >
                          {t('download')}
                        </button>
                        <button
                          type="button"
                          aria-label={t('delete')}
                          onClick={() => {
                            if (window.confirm(t('localCopyDeleteConfirm'))) deleteLocalCopy(copy.savedAt);
                          }}
                          className="text-muted hover:text-[#ef5350] cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </span>
                    </div>
                  ))}
                </div>
              )}
              <button
                type="button"
                onClick={() => exportJsonBackup(data)}
                className="w-full flex items-center justify-between p-4 rounded-2xl surface-bg border subtle-border hover:bg-tint cursor-pointer text-sm font-medium"
              >
                <span>{t('exportJson')}</span>
                <Database className="w-4 h-4 text-secondary" />
              </button>
              <button
                type="button"
                onClick={handleSpreadsheetExport}
                className="w-full flex items-center justify-between p-4 rounded-2xl surface-bg border subtle-border hover:bg-tint cursor-pointer text-sm font-medium"
              >
                <span>{t('exportCsv')}</span>
                <Database className="w-4 h-4 text-secondary" />
              </button>
              <input
                ref={fileImportRef}
                type="file"
                accept=".json,.xlsx,.xls,.csv"
                onChange={handleImportFile}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileImportRef.current?.click()}
                className="w-full flex items-center justify-between p-4 rounded-2xl surface-bg border border-[#4a90e2]/40 hover:bg-[#4a90e2]/10 cursor-pointer text-sm font-medium text-[#4a90e2]"
              >
                <span>{t('importFile')}</span>
                <Upload className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  if (window.confirm(t('resetConfirm'))) {
                    completeReset();
                    setStatus({ text: t('resetDone') });
                  }
                }}
                className="w-full flex items-center justify-between p-4 rounded-2xl surface-bg border border-[#ef5350]/40 hover:bg-[#ef5350]/10 cursor-pointer text-sm font-medium text-[#ef5350]"
              >
                <span>{t('completeReset')}</span>
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          )}

          {subView === 'passcode' && (
            <div className="p-4 space-y-4">
              <div className="surface-bg p-4 rounded-2xl border subtle-border space-y-3">
                <div className="text-sm font-medium">{t('setPasscode')}</div>
                {status?.failed && (
                  <div role="alert" className="text-xs text-[#ef5350]">
                    {status.text}
                  </div>
                )}
                <input
                  type="password"
                  maxLength={4}
                  inputMode="numeric"
                  value={pinInput}
                  onChange={(e) => setPinInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  placeholder="••••"
                  className="w-full px-4 py-3 rounded-xl input-bg text-center text-xl tracking-[0.5em] outline-none"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      if (pinInput.length !== 4) return;
                      try {
                        await setPasscode(pinInput);
                      } catch (err) {
                        console.error('Setting the passcode failed', err);
                        setStatus({ text: t('passcodeUnavailable'), failed: true });
                        return;
                      }
                      setPinInput('');
                      setStatus(null);
                      setSubView(null);
                    }}
                    className="flex-1 py-2.5 rounded-xl bg-[#ef5350] text-white text-sm font-semibold cursor-pointer"
                  >
                    {t('save')}
                  </button>
                  {data.settings.passcodeHash && (
                    <button
                      type="button"
                      onClick={() => {
                        void setPasscode(null);
                        setSubView(null);
                      }}
                      className="px-4 py-2.5 rounded-xl elevated-bg text-sm text-[#ef5350] cursor-pointer"
                    >
                      {t('passcodeOff')}
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {subView === 'mainCurrency' && (
            <div className="p-4 space-y-2">
              {Object.entries(CURRENCY_SYMBOLS).map(([code, sym]) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => pickMainCurrency(code)}
                  className={`w-full flex items-center justify-between px-4 py-3 rounded-xl surface-bg border cursor-pointer ${
                    (newMainCode ?? data.settings.mainCurrency) === code
                      ? 'border-[#ef5350] text-[#ef5350]'
                      : 'subtle-border'
                  }`}
                >
                  <span className="font-medium">{code}</span>
                  <span>{sym}</span>
                </button>
              ))}
              {newMainCode && (
                <div className="surface-bg p-4 rounded-2xl border subtle-border space-y-3">
                  <div className="text-xs text-secondary">{t('mainCurrencyInfo')}</div>
                  <label className="flex items-center gap-2 text-sm">
                    <span>1 {newMainCode} =</span>
                    <input
                      type="number"
                      min={0}
                      step="any"
                      value={newMainRate}
                      onChange={(e) => setNewMainRate(e.target.value)}
                      className="flex-1 min-w-0 px-3 py-2 rounded-xl input-bg text-sm outline-none"
                    />
                    <span>{data.settings.mainCurrency}</span>
                  </label>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => exportJsonBackup(data)}
                      className="flex-1 py-2.5 rounded-xl elevated-bg border subtle-border text-sm font-medium cursor-pointer"
                    >
                      {t('downloadBackup')}
                    </button>
                    <button
                      type="button"
                      onClick={applyMainCurrency}
                      disabled={!(Number.parseFloat(newMainRate) > 0)}
                      className="flex-1 py-2.5 rounded-xl bg-[#ef5350] text-white text-sm font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {t('convert')}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {subView === 'subCurrency' && (
            <div className="p-4 space-y-4">
              <div className="surface-bg p-3 rounded-2xl border subtle-border flex gap-2">
                <select
                  value={subCode}
                  onChange={(e) => setSubCode(e.target.value)}
                  className="px-3 py-2 rounded-xl input-bg text-sm outline-none"
                >
                  {Object.keys(CURRENCY_SYMBOLS)
                    .filter((c) => c !== data.settings.mainCurrency)
                    .map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                </select>
                <input
                  type="number"
                  step="0.01"
                  value={subRate}
                  onChange={(e) => setSubRate(e.target.value)}
                  className="flex-1 px-3 py-2 rounded-xl input-bg text-sm outline-none"
                  placeholder={t('rate')}
                />
                <button
                  type="button"
                  onClick={() => {
                    const rate = Number.parseFloat(subRate) || 1;
                    const sym = CURRENCY_SYMBOLS[subCode] ?? subCode;
                    const filtered = data.settings.subCurrencies.filter((s) => s.code !== subCode);
                    updateSettings({
                      subCurrencies: [...filtered, { code: subCode, symbol: sym, rateToMain: rate }],
                    });
                  }}
                  className="px-4 py-2 rounded-xl bg-[#4a90e2] text-white text-sm font-medium cursor-pointer"
                >
                  {t('save')}
                </button>
              </div>
              <div className="divide-y divide-line surface-bg rounded-2xl border subtle-border">
                {data.settings.subCurrencies.map((sc) => (
                  <div key={sc.code} className="flex items-center justify-between px-4 py-3 text-sm">
                    <span>
                      1 {sc.code} ({sc.symbol}) = {Number(sc.rateToMain.toPrecision(6))} {data.settings.mainCurrency}
                    </span>
                    <button
                      type="button"
                      aria-label={`${t('delete')}: ${sc.code}`}
                      onClick={() =>
                        updateSettings({
                          subCurrencies: data.settings.subCurrencies.filter((s) => s.code !== sc.code),
                        })
                      }
                      className="text-muted hover:text-[#ef5350] cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {subView === 'style' && (
            <div className="p-4 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                {(['dark', 'light'] as const).map((theme) => (
                  <button
                    key={theme}
                    type="button"
                    onClick={() => updateSettings({ theme })}
                    className={`p-4 rounded-2xl border text-sm font-semibold cursor-pointer ${
                      data.settings.theme === theme
                        ? 'border-[#ef5350] bg-[#ef5350]/10 text-[#ef5350]'
                        : 'surface-bg subtle-border'
                    }`}
                  >
                    {t(theme === 'dark' ? 'themeDark' : 'themeLight')}
                  </button>
                ))}
              </div>
            </div>
          )}

          {subView === 'transSettings' && (
            <div className="p-4 space-y-3">
              <label className="surface-bg p-4 rounded-2xl border subtle-border flex items-center justify-between">
                <span className="text-sm font-medium">{t('monthlyStartDate')}</span>
                <input
                  type="number"
                  min={1}
                  max={28}
                  value={startDayText ?? data.settings.monthlyStartDay}
                  onChange={(e) => setStartDayText(e.target.value)}
                  onBlur={saveStartDay}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                  }}
                  className="w-16 px-3 py-1.5 rounded-xl input-bg text-center text-sm outline-none"
                />
              </label>
            </div>
          )}

          {subView === 'repeat' && (
            <div className="p-4 space-y-2">
              {data.repeatRules.length === 0 ? (
                <div className="py-12 text-center text-sm text-muted">{t('noData')}</div>
              ) : (
                data.repeatRules.map((rule) => (
                  <div
                    key={rule.id}
                    className="surface-bg p-3.5 rounded-2xl border subtle-border flex items-center justify-between"
                  >
                    <div>
                      <div className="text-sm font-medium">{rule.template.note || t(FREQUENCY_LABELS[rule.frequency])}</div>
                      <div className="text-xs text-muted">
                        {t(FREQUENCY_LABELS[rule.frequency])} · {t('nextDate')}: {rule.nextDate} · {rule.template.amount} {rule.template.currency}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={rule.active}
                        onChange={() => toggleRepeatRule(rule.id)}
                        aria-label={`${t('active')}: ${rule.template.note || t(FREQUENCY_LABELS[rule.frequency])}`}
                        className="accent-[#4a90e2]"
                      />
                      <button
                        type="button"
                        aria-label={`${t('delete')}: ${rule.template.note || t(FREQUENCY_LABELS[rule.frequency])}`}
                        onClick={() => deleteRepeatRule(rule.id)}
                        className="p-1 text-[#ef5350] cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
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
        <span className="text-xs text-muted">v1.0</span>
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
            className="shrink-0 px-3 py-1.5 rounded-xl elevated-bg text-xs font-medium text-[#ef5350] cursor-pointer"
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
              <span className={data.settings.passcodeHash ? 'text-emerald-400 light:text-emerald-700 font-semibold' : 'text-[#ef5350] font-semibold'}>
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
      </div>
      {showPassword && <PasswordDialog onClose={() => setShowPassword(false)} />}
      {showConnector && <ConnectorDialog onClose={() => setShowConnector(false)} />}
      {signingOut && <SignOutDialog onClose={() => setSigningOut(false)} />}
    </div>
  );
};
