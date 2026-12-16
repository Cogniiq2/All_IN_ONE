import { describe, expect, it } from 'vitest';
import { termsHref } from '@/lib/atelier/terms';

describe('ticket conditions link', () => {
  it('accepts a site path or an https URL', () => {
    expect(termsHref('/atelier/ticketbedingungen')).toBe('/atelier/ticketbedingungen');
    expect(termsHref('  /agb ')).toBe('/agb');
    expect(termsHref('https://bolagio-residences.de/atelier/ticketbedingungen')).toBe('https://bolagio-residences.de/atelier/ticketbedingungen');
  });

  it('refuses anything that could lead elsewhere or render nothing', () => {
    for (const bad of [null, undefined, 42, '', '   ', '//evil.example/terms', '/\\evil.example', 'http://bolagio-residences.de/agb',
      'javascript:alert(1)', 'https://user:pw@bolagio-residences.de/agb', '/a b', 'agb', `/${'x'.repeat(300)}`]) {
      expect(termsHref(bad), String(bad)).toBeNull();
    }
  });
});
