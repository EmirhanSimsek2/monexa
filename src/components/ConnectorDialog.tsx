import React, { useEffect, useState } from 'react';
import { Check, Copy, X } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { useT, type TranslationKey } from '../i18n/translations';
import {
  disconnectClaude,
  fetchConnector,
  isSignedOutError,
  setConnectorLevel,
  type ConnectorLevel,
  type ConnectorState,
} from '../lib/api';
import { Dialog } from './Dialog';

const LEVELS: Array<{ level: ConnectorLevel; label: TranslationKey; info: TranslationKey }> = [
  { level: 'full', label: 'connectorFull', info: 'connectorFullInfo' },
  { level: 'write', label: 'connectorWrite', info: 'connectorWriteInfo' },
  { level: 'read', label: 'connectorRead', info: 'connectorReadInfo' },
  { level: 'off', label: 'connectorOff', info: 'connectorOffInfo' },
];

/** What Claude may do in Monexa. It is kept in the cloud, so every device shows and changes the same setting. */
export const ConnectorDialog: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { data, expireSession } = useFinance();
  const lang = data.settings.language;
  const t = useT(lang);
  const [state, setState] = useState<ConnectorState | null>(null);
  const [error, setError] = useState<TranslationKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const run = async (action: () => Promise<ConnectorState>) => {
    setBusy(true);
    try {
      setState(await action());
      setError(null);
    } catch (err) {
      if (isSignedOutError(err)) expireSession();
      setError(isSignedOutError(err) ? 'sessionExpired' : 'connectorFailed');
    }
    setBusy(false);
  };

  useEffect(() => {
    void run(fetchConnector);
  }, []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(state?.url ?? '');
      setCopied(true);
    } catch {
      // not allowed here: the address can still be selected
    }
  };

  const format = (time: number) =>
    new Date(time).toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US', { dateStyle: 'medium', timeStyle: 'short' });

  return (
    <Dialog
      label={t('connectorTitle')}
      onClose={onClose}
      closeOnOverlay
      overlayClassName="safe-top fixed inset-0 z-50 bg-black/70 flex items-end sm:items-center justify-center"
      className="w-full max-w-md max-h-full overflow-y-auto surface-bg rounded-t-2xl sm:rounded-2xl p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] space-y-4 border subtle-border"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-base font-bold">{t('connectorTitle')}</h2>
        <button type="button" aria-label={t('close')} onClick={onClose} className="p-1.5 text-secondary cursor-pointer">
          <X className="w-5 h-5" />
        </button>
      </div>

      {error && (
        <p role="alert" className="text-sm text-[#ef5350]">
          {t(error)}
        </p>
      )}
      {!state && !error && <p className="py-6 text-center text-sm text-muted">{t('syncing')}</p>}

      {state && (
        <>
          <fieldset disabled={busy} className="space-y-2">
            <legend className="mb-2 text-xs text-muted font-medium">{t('connectorAccess')}</legend>
            {LEVELS.map(({ level, label, info }) => (
              <label
                key={level}
                className={`block p-3 rounded-xl border cursor-pointer has-[:focus-visible]:outline-2 ${
                  state.level === level ? 'border-[#ef5350] bg-[#ef5350]/10' : 'elevated-bg subtle-border'
                }`}
              >
                <input
                  type="radio"
                  name="connector-level"
                  checked={state.level === level}
                  onChange={() => void run(() => setConnectorLevel(level))}
                  className="sr-only"
                />
                <span className="block text-sm font-medium">{t(label)}</span>
                <span className="block text-xs text-secondary">{t(info)}</span>
              </label>
            ))}
          </fieldset>

          <div className="space-y-1.5">
            <div className="text-xs text-muted font-medium">{t('connectorAddress')}</div>
            <div className="flex items-center gap-2 px-3 py-2 rounded-xl input-bg">
              <span className="flex-1 min-w-0 text-xs break-all select-all">{state.url}</span>
              <button type="button" aria-label={t('connectorCopy')} onClick={() => void copy()} className="p-1.5 text-secondary cursor-pointer">
                {copied ? <Check className="w-4 h-4 text-emerald-400 light:text-emerald-700" /> : <Copy className="w-4 h-4" />}
              </button>
            </div>
            <p className="text-xs text-muted">{t('connectorHowTo')}</p>
          </div>

          <div className="space-y-2">
            <div className="text-xs text-muted font-medium">{t('connectorConnections')}</div>
            {state.connections.length === 0 && <p className="text-sm text-secondary">{t('connectorNone')}</p>}
            {state.connections.map((c) => (
              <p key={c.createdAt} className="text-sm text-secondary">
                {t('connectorSince').replace('{since}', format(c.createdAt)).replace('{used}', format(c.lastUsedAt))}
              </p>
            ))}
            {state.connections.length > 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void run(disconnectClaude)}
                className="w-full py-2.5 rounded-xl border border-[#ef5350]/40 text-sm font-medium text-[#ef5350] cursor-pointer disabled:opacity-50"
              >
                {t('connectorDisconnect')}
              </button>
            )}
          </div>
        </>
      )}
    </Dialog>
  );
};
