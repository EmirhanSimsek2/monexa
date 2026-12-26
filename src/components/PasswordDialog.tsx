import React, { useState } from 'react';
import { X } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { useT, type TranslationKey } from '../i18n/translations';
import { changePassword } from '../lib/api';
import { MIN_PASSWORD_LENGTH, isAllowedPassword, normalizePassword } from '../utils/password';
import { LOGIN_ERRORS } from './AuthAndLock';
import { Dialog } from './Dialog';

/** Changes the password of the cloud account. The 4-digit screen lock is something else and stays as it is. */
export const PasswordDialog: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { data, expireSession } = useFinance();
  const t = useT(data.settings.language);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeated, setRepeated] = useState('');
  const [disconnects, setDisconnects] = useState(false);
  const [error, setError] = useState<TranslationKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAllowedPassword(next)) return setError('passwordTooShort');
    if (normalizePassword(next) !== normalizePassword(repeated)) return setError('passwordMismatch');
    setBusy(true);
    setError(null);
    const result = await changePassword(current, next, disconnects);
    setBusy(false);
    if (result === 'ok') setDone(true);
    else if (result === 'signed_out') expireSession();
    else setError(LOGIN_ERRORS[result]);
  };

  const field = (label: string, value: string, onChange: (value: string) => void, autoComplete: string) => (
    <label className="block space-y-1">
      <span className="text-xs text-muted">{label}</span>
      <input
        type="password"
        required
        autoComplete={autoComplete}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full px-3.5 py-2.5 rounded-xl input-bg text-sm outline-none"
      />
    </label>
  );

  return (
    <Dialog
      label={t('changePassword')}
      onClose={onClose}
      overlayClassName="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
      className="w-full max-w-sm surface-bg rounded-2xl p-5 space-y-4 border subtle-border shadow-2xl"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold">{t('changePassword')}</h2>
        <button type="button" aria-label={t('close')} onClick={onClose} className="p-1 text-secondary cursor-pointer">
          <X className="w-5 h-5" />
        </button>
      </div>
      {done ? (
        <p role="status" className="text-sm">
          {t(disconnects ? 'passwordChangedClaude' : 'passwordChanged')}
        </p>
      ) : (
        <form onSubmit={save} className="space-y-3">
          {field(t('passwordCurrent'), current, setCurrent, 'current-password')}
          {field(t('passwordNew').replace('{n}', String(MIN_PASSWORD_LENGTH)), next, setNext, 'new-password')}
          {field(t('passwordRepeat'), repeated, setRepeated, 'new-password')}
          <label className="flex items-start gap-2.5 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={disconnects}
              onChange={(e) => setDisconnects(e.target.checked)}
              className="mt-0.5 w-4 h-4 accent-expense"
            />
            <span>{t('passwordDisconnectClaude')}</span>
          </label>
          {error && (
            <p role="alert" className="text-xs text-expense">
              {t(error).replace('{n}', String(MIN_PASSWORD_LENGTH))}
            </p>
          )}
          <button
            type="submit"
            disabled={busy}
            className="w-full py-2.5 rounded-xl bg-expense-fill text-white font-semibold text-sm cursor-pointer disabled:opacity-50"
          >
            {t('save')}
          </button>
          <p className="text-xs text-muted">{t('passwordForgot')}</p>
        </form>
      )}
    </Dialog>
  );
};
