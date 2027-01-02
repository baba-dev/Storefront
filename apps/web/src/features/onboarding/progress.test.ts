import { describe, expect, it } from 'vitest';
import { deriveStartStep, isOnboardingDone, parseSettingsTab, readFlag, settingsHref, writeFlag } from './progress';

describe('isOnboardingDone', () => {
  it('is false for a brand-new owner', () => {
    expect(isOnboardingDone({ flag: null, hasProducts: false, hasOrders: false })).toBe(false);
  });
  it('is true when a flag, a product or an order exists', () => {
    expect(isOnboardingDone({ flag: 'skipped', hasProducts: false, hasOrders: false })).toBe(true);
    expect(isOnboardingDone({ flag: null, hasProducts: true, hasOrders: false })).toBe(true);
    expect(isOnboardingDone({ flag: null, hasProducts: false, hasOrders: true })).toBe(true);
  });
});

describe('flag storage', () => {
  it('is per organization', () => {
    expect(readFlag('o1')).toBeNull();
    writeFlag('o1', 'skipped');
    expect(readFlag('o1')).toBe('skipped');
    expect(readFlag('o2')).toBeNull();
  });
  it('ignores unknown stored values', () => {
    localStorage.setItem('storefront-onboarding:o3', 'garbage');
    expect(readFlag('o3')).toBeNull();
  });
});

describe('deriveStartStep', () => {
  it('resumes at the first incomplete stage', () => {
    expect(deriveStartStep({ hasProducts: false, hasActiveShift: false })).toBe('business');
    expect(deriveStartStep({ hasProducts: true, hasActiveShift: false })).toBe('register');
    expect(deriveStartStep({ hasProducts: false, hasActiveShift: true })).toBe('ready');
    expect(deriveStartStep({ hasProducts: true, hasActiveShift: true })).toBe('ready');
  });
});

describe('settings links', () => {
  it('builds and parses tab links', () => {
    expect(settingsHref('tax')).toBe('/settings?tab=tax');
    expect(parseSettingsTab('receipt')).toBe('receipt');
    expect(parseSettingsTab('nope')).toBeNull();
    expect(parseSettingsTab(null)).toBeNull();
  });
});
