import React, { useEffect, useState } from 'react';
import { Delete, Lock } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { useDialog } from '../hooks/useDialog';
import { useKeys } from '../hooks/useKeys';
import { useT, type TranslationKey } from '../i18n/translations';
import type { LoginResult } from '../lib/api';
import { getPasscodeWaitMs } from '../utils/passcode';

export const PasscodeLock: React.FC = () => {
  const { data, unlockWithPasscode } = useFinance();
  const t = useT(data.settings.language);
  const [digits, setDigits] = useState('');
  const [error, setError] = useState<'wrongPasscode' | 'passcodeUnavailable' | null>(null);
  const [checking, setChecking] = useState(false);
  const [waitMs, setWaitMs] = useState(() => getPasscodeWaitMs());
  // No onClose: Escape must not close the lock, nor a form below it
  const panelRef = useDialog<HTMLDivElement>();

  const isWaiting = waitMs > 0;
  useEffect(() => {
    if (!isWaiting) return;
    const timer = window.setInterval(() => setWaitMs(getPasscodeWaitMs()), 500);
    return () => window.clearInterval(timer);
  }, [isWaiting]);

  const pressDigit = async (d: string) => {
    if (checking || isWaiting) return;
    const next = digits + d;
    setError(null);
    setDigits(next);
    if (next.length < 4) return;

    setChecking(true);
    try {
      if (await unlockWithPasscode(next)) return;
      setError('wrongPasscode');
    } catch (err) {
      console.error('Passcode check failed', err);
      setError('passcodeUnavailable');
    }
    setChecking(false);
    setDigits('');
    setWaitMs(getPasscodeWaitMs());
  };

  const removeDigit = () => {
    if (!checking) setDigits((d) => d.slice(0, -1));
  };

  useKeys(panelRef, (key) => {
    if (/^[0-9]$/.test(key)) void pressDigit(key);
    else if (key === 'Backspace') removeDigit();
    else return false;
    return true;
  });

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-modal="true"
      aria-label={t('enterPasscode')}
      tabIndex={-1}
      className="fixed inset-0 z-[100] app-bg text-primary flex flex-col items-center justify-center-safe overflow-y-auto p-6 outline-none"
    >
      <Lock className="w-10 h-10 text-expense mb-3" />
      <h2 className="text-base font-semibold mb-1">{t('enterPasscode')}</h2>
      <div role="alert" className="min-h-5 text-xs text-expense">
        {error && <p>{t(error)}</p>}
      </div>
      {isWaiting && (
        <p className="text-xs text-secondary">
          {t('passcodeWait').replace('{s}', String(Math.ceil(waitMs / 1000)))}
        </p>
      )}

      <div className="flex gap-4 my-6">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className={`w-3.5 h-3.5 rounded-full border ${
              i < digits.length
                ? 'bg-expense border-expense'
                : 'border-line-strong'
            }`}
          />
        ))}
      </div>

      <div className={`grid grid-cols-3 gap-4 max-w-[240px] w-full ${isWaiting ? 'opacity-40' : ''}`}>
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((n) => (
          <button
            key={n}
            type="button"
            onClick={() => pressDigit(n)}
            className="h-16 rounded-full surface-bg border subtle-border text-xl font-semibold hover:bg-tint active:scale-95 transition cursor-pointer"
          >
            {n}
          </button>
        ))}
        <div />
        <button
          type="button"
          onClick={() => pressDigit('0')}
          className="h-16 rounded-full surface-bg border subtle-border text-xl font-semibold hover:bg-tint active:scale-95 transition cursor-pointer"
        >
          0
        </button>
        <button
          type="button"
          onClick={removeDigit}
          aria-label={t('backspace')}
          className="h-16 rounded-full flex items-center justify-center text-secondary hover:text-primary cursor-pointer"
        >
          <Delete className="w-6 h-6" />
        </button>
      </div>
    </div>
  );
};

export const LOGIN_ERRORS: Record<Exclude<LoginResult, 'ok'>, TranslationKey> = {
  wrong_password: 'authWrongPassword',
  too_many: 'authRateLimit',
  no_password: 'authNoPassword',
  not_set_up: 'cloudNotConfigured',
  offline: 'authOffline',
  failed: 'authFailed',
};

/** Covers everything until this device is signed in and has the data of the cloud. */
export const LoginScreen: React.FC = () => {
  const { data, user, sessionExpired, syncError, signIn } = useFinance();
  const t = useT(data.settings.language);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<TranslationKey | null>(null);
  const [loading, setLoading] = useState(false);
  // No onClose: Escape must not close a form below it
  const panelRef = useDialog<HTMLDivElement>();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const result = await signIn(password);
    setLoading(false);
    if (result !== 'ok') setError(LOGIN_ERRORS[result]);
  };

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-modal="true"
      aria-label={t('signIn')}
      tabIndex={-1}
      className="safe-top fixed inset-0 z-[100] app-bg text-primary overflow-y-auto outline-none"
    >
      {/* In the upper part, so the keyboard of a phone does not push the page up */}
      <div className="w-full max-w-sm mx-auto px-6 pt-[12vh] pb-8 space-y-6">
        <div className="flex flex-col items-center gap-3">
          <img src="/icon.svg" alt="" className="w-16 h-16 rounded-2xl" />
          <h1 className="text-2xl font-bold tracking-tight">Monexa</h1>
        </div>

        {user ? (
          <p role="status" className="text-sm text-secondary text-center">
            {t(syncError ? 'loadFailed' : 'loadingData')}
          </p>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3">
            <p className="text-sm text-secondary text-center">{t(sessionExpired ? 'sessionExpired' : 'loginPasswordInfo')}</p>
            <input
              type="password"
              required
              autoFocus
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={t('loginPassword')}
              aria-label={t('loginPassword')}
              className="w-full px-4 py-3 rounded-xl input-bg text-sm outline-none"
            />
            {error && <p role="alert" className="text-xs text-expense">{t(error)}</p>}
            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 rounded-xl bg-expense-fill text-white font-semibold text-sm cursor-pointer disabled:opacity-50"
            >
              {t('signIn')}
            </button>
            <p className="text-xs text-muted text-center">{t('passwordForgot')}</p>
          </form>
        )}
      </div>
    </div>
  );
};
