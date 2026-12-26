import { Suspense, createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { TabLoadError, lazyTab } from '../components/lazyTab';

const Hello = ({ name }: { name: string }) => createElement('p', null, `Hello ${name}`);
const show = (Tab: ReturnType<typeof lazyTab<{ name: string }>>) =>
  renderToString(createElement(Suspense, { fallback: 'loading' }, createElement(Tab, { name: 'Ada' })));

describe('lazyTab', () => {
  it('shows the fallback until the file is there, and then the tab at once', async () => {
    const Tab = lazyTab(async () => Hello);
    expect(show(Tab)).toContain('loading');
    await Tab.preload();
    expect(show(Tab)).toContain('Hello Ada');
    expect(show(Tab)).not.toContain('loading');
  });

  it('names a failed load, and works when a later one succeeds', async () => {
    let isOnline = false;
    const Tab = lazyTab(async () => {
      if (!isOnline) throw new TypeError('Failed to fetch');
      return Hello;
    });
    await expect(Tab.preload()).rejects.toBeInstanceOf(TabLoadError);
    isOnline = true;
    await Tab.preload();
    expect(show(Tab)).toContain('Hello Ada');
  });
});
