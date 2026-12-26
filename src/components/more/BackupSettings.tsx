import React, { useRef } from 'react';
import { Database, Trash2, Upload } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext';
import { TABLE_LABELS, describePlace } from '../../i18n/dataLabels';
import { useT } from '../../i18n/translations';
import { parseBackup } from '../../utils/backup';
import { exportJsonBackup, exportSpreadsheet, parseMoneyManagerSpreadsheet } from '../../utils/importExport';
import type { SettingsStatus } from './types';

/** Backup, import, export and reset. */
export const BackupSettings: React.FC<{
  status: SettingsStatus | null;
  onStatus: (status: SettingsStatus | null) => void;
}> = ({ status, onStatus }) => {
  const { data, importFullSnapshot, mergeImportedData, completeReset, localCopies, deleteLocalCopy } = useFinance();
  const t = useT(data.settings.language);
  const fileImportRef = useRef<HTMLInputElement | null>(null);

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      if (file.name.toLowerCase().endsWith('.json')) {
        const res = parseBackup(await file.text(), data.settings);
        if (!res.ok) {
          onStatus({ text: t('importInvalid').replace('{problem}', () => describePlace(res.problem, t)), failed: true });
        } else {
          const missing = res.missing.length
            ? `\n\n${t('importMissing').replace('{lists}', res.missing.map((list) => t(TABLE_LABELS[list])).join(', '))}`
            : '';
          if (window.confirm(t('importConfirm') + missing)) {
            importFullSnapshot(res.data);
            onStatus({ text: `${t('importSuccess')} (${res.data.transactions.length})` });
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
        const rateless = Object.entries(res.missingRates).map(([code, n]) => `${code} (${n})`);
        const missingRates = rateless.length
          ? `\n\n${t('importMissingRates').replace('{codes}', rateless.join(', '))}`
          : '';
        if (!res.transactions.length) {
          onStatus({ text: `${t('importNothing')} ${summary}`, failed: true });
        } else if (window.confirm(`${summary}${unknownTypes}${missingRates}\n\n${t('importSheetConfirm')}`)) {
          mergeImportedData(res);
          onStatus({ text: `${t('importSuccess')} (${res.transactions.length})` });
        }
      }
    } catch (err) {
      console.error('Import failed', err);
      onStatus({ text: t('fileFailed'), failed: true });
    }
    e.target.value = '';
  };

  const handleSpreadsheetExport = async () => {
    try {
      await exportSpreadsheet(data, 'xlsx');
    } catch (err) {
      console.error('Export failed', err);
      onStatus({ text: t('fileFailed'), failed: true });
    }
  };

  return (
    <div className="p-4 space-y-3">
      {status && (
        <div
          role="status"
          className={`p-3 rounded-xl text-xs ${
            status.failed ? 'bg-expense/15 text-expense' : 'bg-emerald-500/15 text-emerald-400 light:text-emerald-700'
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
                  className="text-income font-medium cursor-pointer"
                >
                  {t('download')}
                </button>
                <button
                  type="button"
                  aria-label={t('delete')}
                  onClick={() => {
                    if (window.confirm(t('localCopyDeleteConfirm'))) deleteLocalCopy(copy.savedAt);
                  }}
                  className="text-muted hover:text-expense cursor-pointer"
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
        className="w-full flex items-center justify-between p-4 rounded-2xl surface-bg border border-income/40 hover:bg-income/10 cursor-pointer text-sm font-medium text-income"
      >
        <span>{t('importFile')}</span>
        <Upload className="w-4 h-4" />
      </button>
      <button
        type="button"
        onClick={() => {
          if (window.confirm(t('resetConfirm'))) {
            completeReset();
            onStatus({ text: t('resetDone') });
          }
        }}
        className="w-full flex items-center justify-between p-4 rounded-2xl surface-bg border border-expense/40 hover:bg-expense/10 cursor-pointer text-sm font-medium text-expense"
      >
        <span>{t('completeReset')}</span>
        <Trash2 className="w-4 h-4" />
      </button>
    </div>
  );
};
