import { describe, expect, it } from 'vitest';
import {
  OCR_MAX_IMAGE_BYTES, OCR_SCHEMA, checkImageDataUrl, cleanOcrRows, parseOcrNumber, rateLimitHit,
} from '../../../supabase/functions/_shared/holdingsOcrCore';

describe('holdings OCR core', () => {
  it('exposes only symbol, quantity, unit cost and confidence to the model', () => {
    expect(Object.keys(OCR_SCHEMA.properties.rows.items.properties)).toEqual(['symbol', 'quantity', 'unit_cost', 'confidence']);
  });

  it('parses broker-formatted numbers', () => {
    expect(parseOcrNumber('1,500 shares')).toBe(1500);
    expect(parseOcrNumber('$138.88')).toBe(138.88);
    expect(parseOcrNumber('n/a')).toBeNull();
  });

  it('keeps confident rows checked and flags low-confidence or unreadable ones', () => {
    const r = cleanOcrRows([
      { symbol: 'aehr', quantity: 800, unit_cost: 34.38, confidence: 0.97 },
      { symbol: 'FORM', quantity: 400, unit_cost: 138.88, confidence: 0.5 },
      { symbol: 'NVTS', quantity: null, unit_cost: 8.66, confidence: 0.95 },
      { symbol: '87882116', quantity: 1, unit_cost: 1, confidence: 0.99 },
    ]);
    expect(r.map((x) => [x.symbol, x.needsReview])).toEqual([['AEHR', false], ['FORM', true], ['NVTS', true], ['87882116', true]]);
  });

  it('collapses an identical repeat and flags a conflicting one without summing', () => {
    const same = cleanOcrRows([
      { symbol: 'NVDL', quantity: 1500, unit_cost: 24.55, confidence: 0.9 },
      { symbol: 'NVDL', quantity: 1500, unit_cost: 24.55, confidence: 0.9 },
    ]);
    expect(same).toHaveLength(1);
    expect(same[0].needsReview).toBe(false);
    const diff = cleanOcrRows([
      { symbol: 'NVDL', quantity: 1500, unit_cost: 24.55, confidence: 0.9 },
      { symbol: 'NVDL', quantity: 1800, unit_cost: 24.55, confidence: 0.9 },
    ]);
    expect([diff.length, diff[0].quantity, diff[0].needsReview]).toEqual([1, 1500, true]);
  });

  it('accepts only jpeg/png/webp data URLs within the size limit', () => {
    expect(checkImageDataUrl('data:image/jpeg;base64,AAAA')).toEqual({ ok: true, bytes: 3 });
    expect(checkImageDataUrl('data:image/gif;base64,AAAA')).toEqual({ ok: false, error: 'bad_image' });
    expect(checkImageDataUrl('https://example.com/a.jpg')).toEqual({ ok: false, error: 'bad_image' });
    const big = 'data:image/png;base64,' + 'A'.repeat(Math.ceil((OCR_MAX_IMAGE_BYTES + 3) / 3) * 4);
    expect(checkImageDataUrl(big)).toEqual({ ok: false, error: 'image_too_large' });
  });

  it('blocks the 11th request inside one minute and allows it after the window', () => {
    let hits: number[] = [];
    for (let i = 0; i < 10; i++) { const r = rateLimitHit(hits, 1000 + i); expect(r.blocked).toBe(false); hits = r.hits; }
    expect(rateLimitHit(hits, 2000).blocked).toBe(true);
    expect(rateLimitHit(hits, 62_000).blocked).toBe(false);
  });
});
