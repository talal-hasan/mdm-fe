import { describe, expect, it } from 'vitest';
import { Item } from './inventory.types';
import { matchesModified, toEpochMs } from './item-list-tools';

const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime();
const item = (modifiedAt: number | null): Item => ({
  oid: 1, itemCode: 'A', description: 'd', itemStage: 'APPROVED', itemType: 't', uom: 'KG', isActive: true, modified: null, modifiedAt,
});

describe('matchesModified', () => {
  it('passes everything when no range is set', () => {
    expect(matchesModified(item(null), {})).toBe(true);
  });
  it('includes both end days, excludes outside', () => {
    const r = { modifiedFrom: '2026-12-10', modifiedTo: '2026-12-12' };
    expect(matchesModified(item(at(2026, 12, 10, 0)), r)).toBe(true);
    expect(matchesModified(item(at(2026, 12, 12, 23)), r)).toBe(true);
    expect(matchesModified(item(at(2026, 12, 9, 23)), r)).toBe(false);
    expect(matchesModified(item(at(2026, 12, 13, 0)), r)).toBe(false);
  });
  it('supports open-ended ranges and hides undated rows once bounded', () => {
    expect(matchesModified(item(at(2027, 1, 1)), { modifiedFrom: '2026-12-10' })).toBe(true);
    expect(matchesModified(item(null), { modifiedTo: '2026-12-10' })).toBe(false);
  });
});

describe('toEpochMs', () => {
  it('normalises seconds and milliseconds', () => {
    expect(toEpochMs(1797918884)).toBe(1797918884000);
    expect(toEpochMs(1797918884000)).toBe(1797918884000);
    expect(toEpochMs(null)).toBeNull();
  });
});
