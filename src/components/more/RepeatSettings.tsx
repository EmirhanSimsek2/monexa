import React, { useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext';
import { FREQUENCY_LABELS } from '../../i18n/dataLabels';
import { useT } from '../../i18n/translations';
import type { RepeatRule } from '../../types/finance';
import { formatMoney } from '../../utils/format';
import { RepeatRuleDialog } from '../RepeatRuleDialog';

/** The repeat rules: pause, edit and delete. */
export const RepeatSettings: React.FC = () => {
  const { data, toggleRepeatRule, deleteRepeatRule } = useFinance();
  const t = useT(data.settings.language);
  const [editingRule, setEditingRule] = useState<RepeatRule | null>(null);

  return (
    <div className="p-4 space-y-2">
      {data.repeatRules.length === 0 ? (
        <div className="py-12 text-center text-sm text-muted">{t('noData')}</div>
      ) : (
        data.repeatRules.map((rule) => (
          <div
            key={rule.id}
            className="surface-bg p-3.5 rounded-2xl border subtle-border flex items-center justify-between gap-2"
          >
            <div className="min-w-0">
              <div className="text-sm font-medium">{rule.template.note || t(FREQUENCY_LABELS[rule.frequency])}</div>
              <div className="text-xs text-muted">
                {t(FREQUENCY_LABELS[rule.frequency])} · {t('nextDate')}: {rule.nextDate} ·{' '}
                {formatMoney(rule.template.amount, rule.template.currency, data.settings.subCurrencies)}
                {rule.endDate && ` · ${t('repeatEndDate')}: ${rule.endDate}`}
              </div>
            </div>
            <div className="shrink-0 flex items-center">
              <label className="p-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={rule.active}
                  onChange={() => toggleRepeatRule(rule.id)}
                  aria-label={`${t('active')}: ${rule.template.note || t(FREQUENCY_LABELS[rule.frequency])}`}
                  className="block w-5 h-5 accent-income"
                />
              </label>
              <button
                type="button"
                aria-label={`${t('edit')}: ${rule.template.note || t(FREQUENCY_LABELS[rule.frequency])}`}
                onClick={() => setEditingRule(rule)}
                className="p-2.5 text-secondary cursor-pointer"
              >
                <Pencil className="w-4 h-4" />
              </button>
              <button
                type="button"
                aria-label={`${t('delete')}: ${rule.template.note || t(FREQUENCY_LABELS[rule.frequency])}`}
                onClick={() => {
                  const name = rule.template.note || t(FREQUENCY_LABELS[rule.frequency]);
                  if (window.confirm(t('deleteConfirm').replace('{name}', () => name))) deleteRepeatRule(rule.id);
                }}
                className="p-2.5 text-expense cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          </div>
        ))
      )}
      {editingRule && <RepeatRuleDialog rule={editingRule} onClose={() => setEditingRule(null)} />}
    </div>
  );
};
