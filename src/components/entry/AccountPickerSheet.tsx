import React from 'react';
import { X } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext';
import { useT } from '../../i18n/translations';
import { Dialog } from '../Dialog';

interface AccountPickerSheetProps {
  label: string;
  onChoose: (accountId: string) => void;
  onClose: () => void;
}

/** Chooses an account of an entry, listed by group. */
export const AccountPickerSheet: React.FC<AccountPickerSheetProps> = ({ label, onChoose, onClose }) => {
  const { data } = useFinance();
  const t = useT(data.settings.language);
  return (
    <Dialog
      label={label}
      onClose={onClose}
      overlayClassName="absolute inset-0 z-50 bg-black/60 flex items-end"
      className="w-full max-h-[75%] surface-bg rounded-t-2xl pb-[env(safe-area-inset-bottom)] flex flex-col border-t subtle-border"
    >
      <div className="flex items-center justify-between px-4 py-3 border-b subtle-border">
        <span className="text-sm font-semibold">{label}</span>
        <button
          type="button"
          aria-label={t('close')}
          onClick={onClose}
          className="p-1 text-secondary cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>
      </div>
      <div className="overflow-y-auto divide-y divide-line">
        {data.accountGroups.map((grp) => {
          const accs = data.accounts.filter((a) => a.groupId === grp.id);
          if (accs.length === 0) return null;
          return (
            <div key={grp.id}>
              <div className="px-4 py-1.5 text-xs font-medium text-muted bg-strip">
                {grp.name}
              </div>
              {accs.map((acc) => (
                <button
                  key={acc.id}
                  type="button"
                  onClick={() => {
                    onChoose(acc.id);
                    onClose();
                  }}
                  className="w-full text-left px-4 py-3 text-sm hover:bg-tint flex items-center justify-between cursor-pointer"
                >
                  <span>{acc.name}</span>
                  <span className="text-xs text-muted">{acc.currency}</span>
                </button>
              ))}
            </div>
          );
        })}
      </div>
    </Dialog>
  );
};
