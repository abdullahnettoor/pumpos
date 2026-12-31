import { describe, expect, it } from 'vite-plus/test';
import {
  isValidVehicleRegistration,
  isVehicleEligibleCustomer,
  normalizeVehicleRegistration,
  vehicleEligibilityError,
} from './vehicle-registration.js';

describe('vehicle registration normalization', () => {
  it('strips spaces, hyphens, dots, and slashes and uppercases', () => {
    expect(normalizeVehicleRegistration('  kl-07 ab 1234  ')).toBe('KL07AB1234');
    expect(normalizeVehicleRegistration('KL.07/AB-1234')).toBe('KL07AB1234');
    expect(normalizeVehicleRegistration('22 bh 1234 aa')).toBe('22BH1234AA');
  });

  it('accepts alphanumeric plates of 3 to 50 characters', () => {
    expect(isValidVehicleRegistration('KL07AB1234')).toBe(true);
    expect(isValidVehicleRegistration('ABC')).toBe(true);
    expect(isValidVehicleRegistration('A'.repeat(50))).toBe(true);
  });

  it('rejects too-short, too-long, or non-alphanumeric values after normalization', () => {
    expect(isValidVehicleRegistration('')).toBe(false);
    expect(isValidVehicleRegistration('AB')).toBe(false);
    expect(isValidVehicleRegistration('A'.repeat(51))).toBe(false);
    expect(isValidVehicleRegistration('KL@07#1234')).toBe(false);
    expect(isValidVehicleRegistration('KL-07')).toBe(false);
  });

  it('treats only active Credit and Fleet customers as eligible to own vehicles', () => {
    expect(isVehicleEligibleCustomer({ customerType: 'Credit', isActive: true })).toBe(true);
    expect(isVehicleEligibleCustomer({ customerType: 'Fleet', isActive: true })).toBe(true);
    expect(isVehicleEligibleCustomer({ customerType: 'Credit' })).toBe(true);
    expect(isVehicleEligibleCustomer({ customerType: 'Fleet', isActive: false })).toBe(false);
    expect(isVehicleEligibleCustomer({ customerType: 'Regular', isActive: true })).toBe(false);
    expect(
      vehicleEligibilityError({ name: 'RTC', customerType: 'Fleet', isActive: true }),
    ).toBeNull();
    expect(vehicleEligibilityError({ name: 'Old', customerType: 'Fleet', isActive: false })).toBe(
      'customer "Old" is inactive',
    );
    expect(vehicleEligibilityError({ name: 'Walk', customerType: 'Regular', isActive: true })).toBe(
      'only Credit or Fleet customers can own vehicles ("Walk" is Regular)',
    );
  });
});
