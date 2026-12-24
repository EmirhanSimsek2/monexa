import React from 'react';
import { Image as ImageIcon } from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import { useT } from '../i18n/translations';

/** Photo of an old entry. New photos are not stored; those kept inside the entry (data URL) can still be seen. */
export const ReceiptImage: React.FC<{ photoUrl: string; className?: string }> = ({ photoUrl, className = '' }) => {
  const { data } = useFinance();
  const t = useT(data.settings.language);

  if (!photoUrl.startsWith('data:image/')) {
    return (
      <span role="img" aria-label={t('receiptPhoto')} className={`flex items-center justify-center input-bg ${className}`}>
        <ImageIcon className="w-5 h-5 text-muted" />
      </span>
    );
  }
  return <img src={photoUrl} alt={t('receiptPhoto')} className={`object-cover ${className}`} />;
};
