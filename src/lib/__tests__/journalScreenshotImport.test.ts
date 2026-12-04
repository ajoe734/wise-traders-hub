import { describe, expect, it } from 'vitest';
import { emptyTrade } from '@/pages/_signalEditor/types';
import { buildScreenshotCandidates, mergeScreenshotImport } from '@/lib/journalScreenshotImport';

const rows = [
  { symbol: 'AEHR', quantity: 800, unitCost: 34.38 },
  { symbol: 'NVDL', quantity: 1500, unitCost: 24.55 },
];

describe('screenshot holdings import', () => {
  it('pre-fills a position the ledger lacks as a buy at the screenshot unit cost', () => {
    const c = buildScreenshotCandidates(rows, [], [emptyTrade('us_stock')], 'us_stock');
    const out = mergeScreenshotImport([emptyTrade('us_stock')], c, 'us_stock');
    expect(out.map((t) => [t.stockCode, t.action, t.quantity, t.priceHint])).toEqual([
      ['AEHR', 'buy', '800', '34.38'], ['NVDL', 'buy', '1500', '24.55'],
    ]);
  });

  it('fills only the share gap, with no action or price, when the ledger already holds the symbol', () => {
    const c = buildScreenshotCandidates(rows, [{ symbol: 'AEHR', quantity: 500 }], [], 'us_stock');
    const [t] = mergeScreenshotImport([], c.filter((x) => x.symbol === 'AEHR'), 'us_stock');
    expect([t.quantity, t.action, t.priceHint]).toEqual(['300', '', '']);
  });

  it('skips a position whose shares equal the ledger', () => {
    const c = buildScreenshotCandidates(rows, [{ symbol: 'AEHR', quantity: 800 }], [], 'us_stock');
    expect(c.find((x) => x.symbol === 'AEHR')!.status).toBe('match');
    expect(mergeScreenshotImport([], c, 'us_stock').map((t) => t.stockCode)).toEqual(['NVDL']);
  });

  it('never creates an exit for a ledger position missing from the screenshot', () => {
    const c = buildScreenshotCandidates(rows, [{ symbol: 'TSLA', quantity: 10 }], [], 'us_stock');
    expect(c.find((x) => x.symbol === 'TSLA')!.status).toBe('ledger_only');
    expect(mergeScreenshotImport([], c, 'us_stock').some((t) => t.stockCode === 'TSLA')).toBe(false);
  });

  it('does not add rows twice when the same screenshot is applied again', () => {
    const first = mergeScreenshotImport([], buildScreenshotCandidates(rows, [], [], 'us_stock'), 'us_stock');
    const again = buildScreenshotCandidates(rows, [], first, 'us_stock');
    expect(again.every((x) => x.status === 'in_editor')).toBe(true);
    expect(mergeScreenshotImport(first, again, 'us_stock')).toHaveLength(2);
  });

  it('rejects bad symbols, non-positive shares and non-positive cost', () => {
    const c = buildScreenshotCandidates([
      { symbol: '87882116', quantity: 1, unitCost: 1 },
      { symbol: 'FORM', quantity: 0, unitCost: 138.88 },
      { symbol: 'GOOX', quantity: 400, unitCost: null },
    ], [], [], 'us_stock');
    expect(c.map((x) => x.status)).toEqual(['unsupported', 'unsupported', 'unsupported']);
    expect(mergeScreenshotImport([], c, 'us_stock')).toEqual([]);
  });
});
