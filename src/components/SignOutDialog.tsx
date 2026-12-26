import React, { useState } from 'react';
import { useFinance } from '../context/FinanceContext';
import { useT } from '../i18n/translations';
import { Dialog } from './Dialog';

/** Asks whether the data stays on this device. Removing it warns first when changes could not be sent to the cloud. */
export const SignOutDialog: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { data, localCopies, signOut, signOutAndRemove } = useFinance();
  const t = useT(data.settings.language);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [unsent, setUnsent] = useState(0);

  const run = async (action: () => Promise<number | void>) => {
    setBusy(true);
    setFailed(false);
    try {
      const left = await action();
      if (!left) {
        onClose();
        return;
      }
      setUnsent(left);
    } catch (err) {
      console.error('Sign-out failed', err);
      setFailed(true);
    }
    setBusy(false);
  };

  return (
    <Dialog
      label={t('signOut')}
      onClose={() => {
        if (!busy) onClose();
      }}
      overlayClassName="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
      className="w-full max-w-sm surface-bg rounded-2xl p-4 space-y-3 border subtle-border"
    >
      <h3 className="text-sm font-semibold">{t('signOut')}</h3>
      <p className="text-sm text-secondary">{t('signOutInfo')}</p>
      {localCopies.length > 0 && (
        <div className="text-xs text-muted">
          {t('signOutCopies')}
          <ul className="mt-1 list-disc pl-4">
            {localCopies.map((copy) => (
              <li key={copy.savedAt}>
                {new Date(copy.savedAt).toLocaleString(data.settings.language === 'tr' ? 'tr-TR' : 'en-US')} (
                {copy.data.transactions.length})
              </li>
            ))}
          </ul>
        </div>
      )}
      <div role="alert" className="text-xs text-expense">
        {unsent > 0 && <p>{t('signOutUnsent').replace('{n}', String(unsent))}</p>}
        {failed && <p>{t('authFailed')}</p>}
      </div>
      {busy && (
        <p role="status" className="text-xs text-muted">
          {t('syncing')}
        </p>
      )}
      <div className="flex flex-col gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => run(signOut)}
          className="py-2.5 rounded-xl elevated-bg border subtle-border text-sm font-medium cursor-pointer disabled:opacity-50"
        >
          {t('signOutKeep')}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => run(() => signOutAndRemove(unsent > 0))}
          className="py-2.5 rounded-xl bg-expense-fill text-white text-sm font-semibold cursor-pointer disabled:opacity-50"
        >
          {t(unsent > 0 ? 'signOutRemoveAnyway' : 'signOutRemove')}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onClose}
          className="py-2.5 rounded-xl text-sm text-secondary cursor-pointer disabled:opacity-50"
        >
          {t('cancel')}
        </button>
      </div>
    </Dialog>
  );
};
