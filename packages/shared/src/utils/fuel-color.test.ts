import { describe, expect, it } from 'vite-plus/test';
import { resolveFuelColorKey } from './fuel-color.js';

describe('resolveFuelColorKey', () => {
  it('resolves Petrol / MS grades regardless of prefix or list position', () => {
    expect(resolveFuelColorKey('MS', 'Petrol')).toBe('petrol');
    expect(resolveFuelColorKey('DEMO-MS-a753c7', 'Petrol', 2)).toBe('petrol');
    expect(resolveFuelColorKey('', 'Motor Spirit')).toBe('petrol');
    expect(resolveFuelColorKey('PET', 'Petrol')).toBe('petrol');
  });

  it('resolves Diesel / HSD grades including High Speed Diesel', () => {
    expect(resolveFuelColorKey('HSD', 'Diesel')).toBe('diesel');
    expect(resolveFuelColorKey('DEMO-HSD-1', 'High Speed Diesel')).toBe('diesel');
    expect(resolveFuelColorKey('', 'Diesel')).toBe('diesel');
  });

  it('resolves Indian premium fuel grades ahead of generic Petrol/Diesel', () => {
    expect(resolveFuelColorKey('XP95', 'XP95 Petrol')).toBe('premium');
    expect(resolveFuelColorKey('XP-95', 'XtraPremium')).toBe('premium');
    expect(resolveFuelColorKey('XP100', 'XP 100')).toBe('premium');
    expect(resolveFuelColorKey('PWR', 'Power Petrol')).toBe('premium');
    expect(resolveFuelColorKey('SPD', 'Speed')).toBe('premium');
    expect(resolveFuelColorKey('SPD97', 'Speed 97')).toBe('premium');
    expect(resolveFuelColorKey('XM', 'XtraMile Diesel')).toBe('premium');
    expect(resolveFuelColorKey('PRM', 'Premium')).toBe('premium');
  });

  it('resolves CNG', () => {
    expect(resolveFuelColorKey('CNG', 'CNG')).toBe('cng');
    expect(resolveFuelColorKey('GAS', 'Compressed Natural Gas')).toBe('cng');
  });

  it('falls back deterministically for custom fuel grades', () => {
    expect(resolveFuelColorKey('LPG', 'Auto LPG')).toBe('other-1');
    expect(resolveFuelColorKey('LPG', 'Auto LPG', 0)).toBe('other-1');
    expect(resolveFuelColorKey('DEF', 'AdBlue', 1)).toBe('other-2');
    expect(resolveFuelColorKey('ETH', 'E20 Blend', 2)).toBe('other-1');
    expect(resolveFuelColorKey(null, undefined, -1)).toBe('other-2');
  });
});
