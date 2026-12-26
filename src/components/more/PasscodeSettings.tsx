import React from 'react';
import { useFinance } from '../../context/FinanceContext';
import { useT } from '../../i18n/translations';
import type { SettingsStatus } from './types';

/** Sets the PIN or turns it off. `draft` is the one being typed. */
export const PasscodeSettings: React.FC<{
  draft: string;
  onDraftChange: (text: string) => void;
  status: SettingsStatus | null;
  onStatus: (status: SettingsStatus | null) => void;
  onClose: () => void;
}> = ({ draft, onDraftChange, status, onStatus, onClose }) => {
  const { data, setPasscode } = useFinance();
  const t = useT(data.settings.language);

  return (
    <div className="p-4 space-y-4">
      <div className="surface-bg p-4 rounded-2xl border subtle-border space-y-3">
        <div className="text-sm font-medium">{t('setPasscode')}</div>
        {status?.failed && (
          <div role="alert" className="text-xs text-expense">
            {status.text}
          </div>
        )}
        <input
          type="password"
          maxLength={4}
          inputMode="numeric"
          value={draft}
          onChange={(e) => onDraftChange(e.target.value.replace(/\D/g, '').slice(0, 4))}
          placeholder="••••"
          className="w-full px-4 py-3 rounded-xl input-bg text-center text-xl tracking-[0.5em] outline-none"
        />
        <div className="flex gap-2">
          <button
            type="button"
            onClick={async () => {
              if (draft.length !== 4) return;
              try {
                await setPasscode(draft);
              } catch (err) {
                console.error('Setting the passcode failed', err);
                onStatus({ text: t('passcodeUnavailable'), failed: true });
                return;
              }
              onDraftChange('');
              onStatus(null);
              onClose();
            }}
            className="flex-1 py-2.5 rounded-xl bg-expense-fill text-white text-sm font-semibold cursor-pointer"
          >
            {t('save')}
          </button>
          {data.settings.passcodeHash && (
            <button
              type="button"
              onClick={() => {
                void setPasscode(null);
                onClose();
              }}
              className="px-4 py-2.5 rounded-xl elevated-bg text-sm text-expense cursor-pointer"
            >
              {t('passcodeOff')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
