import { describe, expect, it } from 'vitest';
import { networkOf } from './network';

describe('networkOf', () => {
  it('keeps an IPv4 address', () => {
    expect(networkOf('203.0.113.7')).toBe('203.0.113.7');
    expect(networkOf('local')).toBe('local');
  });

  it('puts the addresses of one IPv6 network together', () => {
    const network = '2001:db8:1:2::/64';
    expect(networkOf('2001:db8:1:2:aaaa:bbbb:cccc:dddd')).toBe(network);
    expect(networkOf('2001:db8:1:2::1')).toBe(network);
    expect(networkOf('2001:0DB8:0001:0002::ffff')).toBe(network);
  });

  it('keeps different IPv6 networks apart', () => {
    expect(networkOf('2001:db8:1:3::1')).toBe('2001:db8:1:3::/64');
    expect(networkOf('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(networkOf('::1')).toBe('0:0:0:0::/64');
  });
});
