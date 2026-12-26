import { describe, expect, it } from 'vitest';
import { readAnswer, readItems, withoutIncludedTax } from '../../worker/receipt';

const CATEGORIES = [
  { id: 'c-food', name: 'Food' },
  { id: 'c-care', name: 'Personal care' },
];
const item = (name: string, amount: number) => ({ name, amount, categoryId: 'c-food' });

describe('readAnswer', () => {
  const answer = { is_receipt: true, items: [] };

  it.each([
    ['a ready object', { response: answer }],
    ['text', { response: JSON.stringify(answer) }],
    ['text in a code block', { response: `Here it is:\n\`\`\`json\n${JSON.stringify(answer)}\n\`\`\`` }],
    ['the OpenAI form', { choices: [{ message: { content: JSON.stringify(answer) } }] }],
  ])('reads %s', (_case, output) => {
    expect(readAnswer(output)).toEqual(answer);
  });

  it.each([
    ['nothing', undefined],
    ['an empty answer', {}],
    ['no choices', { choices: [] }],
    ['text without JSON', { response: 'I cannot read this photo.' }],
    ['JSON that was cut off', { response: '{"is_receipt": true, "items": ["12.5|1|Mi' }],
  ])('gives null for %s', (_case, output) => {
    expect(readAnswer(output)).toBeNull();
  });
});

describe('readItems', () => {
  it('reads amount, category and name of each line', () => {
    expect(readItems(['12.50|1|SUT  1L', ' 30 | 2 | DIS MACUNU ', '-5|1|INDIRIM', '1|1|A|B'], CATEGORIES)).toEqual([
      { name: 'SUT 1L', amount: 12.5, categoryId: 'c-food' },
      { name: 'DIS MACUNU', amount: 30, categoryId: 'c-care' },
      { name: 'INDIRIM', amount: -5, categoryId: 'c-food' },
      { name: 'A|B', amount: 1, categoryId: 'c-food' },
    ]);
  });

  it('leaves the category open when its number is not in the list', () => {
    expect(readItems(['10|0|A', '10|3|B'], CATEGORIES).map((i) => i.categoryId)).toEqual([null, null]);
  });

  it('drops free lines, unreadable lines and impossible amounts', () => {
    expect(readItems(['0|1|POSET', '0.004|1|A', '1,50|1|A', 'abc', '10|A', null, 5, '9999999999|1|A'], CATEGORIES)).toEqual([]);
  });

  it('takes no more than 150 lines, with short names', () => {
    const items = readItems(Array(200).fill(`1|1|${'x'.repeat(200)}`), CATEGORIES);
    expect(items).toHaveLength(150);
    expect(items[0].name).toHaveLength(80);
  });

  it.each([undefined, null, 'text', {}])('gives an empty list for %j', (lines) => {
    expect(readItems(lines, CATEGORIES)).toEqual([]);
  });
});

describe('withoutIncludedTax', () => {
  const goods = [item('SUT', 10.1), item('EKMEK', 20.2)];

  it.each(['KDV', 'TOPKDV', 'TOPLAM KDV', 'Top Kdv %10', 'VAT', 'tax 8%'])('drops the line %j when the rest is the total', (name) => {
    expect(withoutIncludedTax([...goods, item(name, 3)], 30.3)).toEqual(goods);
  });

  it('keeps the tax when the total contains it', () => {
    const items = [...goods, item('KDV', 3)];
    expect(withoutIncludedTax(items, 33.3)).toBe(items);
  });

  it('keeps every line when the total fits neither, or is not known', () => {
    const items = [...goods, item('KDV', 3)];
    expect(withoutIncludedTax(items, 50)).toBe(items);
    expect(withoutIncludedTax(items, null)).toBe(items);
  });

  it('does not take a product for the tax', () => {
    const items = [...goods, item('TAXI', 3), item('KDVLI URUN', 1)];
    expect(withoutIncludedTax(items, 30.3)).toBe(items);
  });
});
