import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { RepeatSettings } from '../components/more/RepeatSettings';
import { rule, snapshot } from './planning.fixtures';

vi.mock('../context/FinanceContext', () => ({
  useFinance: () => ({
    data: {
      ...snapshot(),
      repeatRules: [rule('2027-01-15', 1234.5, { note: 'Gym' }), rule('2027-01-20', 20, { note: 'Music', currency: 'USD' })],
    },
  }),
}));

it('lists the amounts of repeat rules like the rest of the app', () => {
  const html = renderToStaticMarkup(createElement(RepeatSettings));
  expect(html).toContain('₺ 1.234,50');
  expect(html).toContain('$ 20,00');
  expect(html).not.toContain('1234.5');
});
