import React, { useState } from 'react';
import { useFinance } from '../context/FinanceContext';
import { useT } from '../i18n/translations';
import { EntriesTable } from './EntriesTable';
import { Segments } from './planUi';
import { StatementPanel } from './StatementPanel';

/** Work on many entries at once: the table, and the comparison with a bank file. */
export const TableTab: React.FC = () => {
  const { data } = useFinance();
  const t = useT(data.settings.language);
  const [view, setView] = useState<'entries' | 'statement'>('entries');
  return (
    <div className="h-full overflow-y-auto p-6 max-[420px]:p-4 flex flex-col gap-4 w-full max-w-7xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold">{t('navTable')}</h1>
        <Segments
          label={t('navTable')}
          value={view}
          onChange={setView}
          options={[
            { value: 'entries', text: t('tableEntries') },
            { value: 'statement', text: t('tableStatement') },
          ]}
        />
      </div>
      {view === 'entries' && <EntriesTable />}
      {/* Kept while the entries are shown: the opened file and the choices are only in it */}
      <div className={view === 'statement' ? 'contents' : 'hidden'}>
        <StatementPanel />
      </div>
    </div>
  );
};
