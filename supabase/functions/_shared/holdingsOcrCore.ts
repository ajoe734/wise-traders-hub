// Pure rules for reading a teacher's brokerage positions screenshot (shared with Vitest; no Deno APIs).
// The model may only return symbol / quantity / unit cost: account numbers and balances have no field to land in.

export const OCR_MAX_IMAGES = 4;
export const OCR_MAX_IMAGE_BYTES = 4 * 1024 * 1024;
export const OCR_CONFIDENCE_MIN = 0.8;
export const OCR_RATE_LIMIT = { max: 10, windowMs: 60_000 };
const IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const US_SYMBOL = /^[A-Z]{1,5}(\.[A-Z])?$/;

export const OCR_INSTRUCTIONS = [
  '你會收到一到多張美股券商 App 的「持倉 / Positions」畫面截圖或翻拍照片，可能有反光或傾斜。',
  '只擷取每一檔持倉的：股票代號（symbol）、持有股數（quantity）、單位成本／平均成本（unit_cost，美元）。',
  '嚴禁輸出帳號號碼、姓名、現金、購買力、總資產、損益金額或百分比；不要把損益或市值當成股數或成本。',
  '看不清楚或畫面上沒有的數值填 null，不可猜測或推算。confidence 為 0~1，代表該列三個欄位都讀對的把握。',
  '多張圖片若出現同一檔，每次出現都各輸出一列。若圖片不是持倉畫面，is_positions_screen=false 且 rows 為空陣列。',
].join('\n');

export const OCR_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['is_positions_screen', 'rows'],
  properties: {
    is_positions_screen: { type: 'boolean' },
    rows: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['symbol', 'quantity', 'unit_cost', 'confidence'],
        properties: {
          symbol: { type: 'string' },
          quantity: { type: ['number', 'null'] },
          unit_cost: { type: ['number', 'null'] },
          confidence: { type: 'number' },
        },
      },
    },
  },
} as const;

export interface OcrModelRow { symbol?: unknown; quantity?: unknown; unit_cost?: unknown; confidence?: unknown }
export interface OcrRow {
  symbol: string;
  quantity: number | null;
  unitCost: number | null;
  confidence: number;
  /** True when the teacher must check the row before it may be imported (unchecked by default). */
  needsReview: boolean;
  reason?: string;
}

/** Returns the decoded byte size, or an error code when the data URL is not an allowed image. */
export function checkImageDataUrl(s: unknown): { ok: true; bytes: number } | { ok: false; error: 'bad_image' | 'image_too_large' } {
  if (typeof s !== 'string') return { ok: false, error: 'bad_image' };
  const m = /^data:([a-z/+.-]+);base64,([A-Za-z0-9+/]+=*)$/.exec(s);
  if (!m || !IMAGE_MIMES.has(m[1])) return { ok: false, error: 'bad_image' };
  const pad = m[2].endsWith('==') ? 2 : m[2].endsWith('=') ? 1 : 0;
  const bytes = Math.floor((m[2].length * 3) / 4) - pad;
  if (bytes <= 0) return { ok: false, error: 'bad_image' };
  if (bytes > OCR_MAX_IMAGE_BYTES) return { ok: false, error: 'image_too_large' };
  return { ok: true, bytes };
}

/** "1,500 shares" / "$34.38" / 800 → number; anything else → null. */
export function parseOcrNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const m = /-?\d[\d,]*(\.\d+)?/.exec(v.replace(/\s/g, ''));
  if (!m) return null;
  const n = Number(m[0].replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

export function validateOcrRow(symbol: string, quantity: number | null, unitCost: number | null): string | null {
  if (!US_SYMBOL.test(symbol)) return '代號不符合美股格式';
  if (quantity == null || !(quantity > 0)) return '股數讀不到或不是正數';
  if (unitCost == null || !(unitCost > 0)) return '單位成本讀不到或不是正數';
  return null;
}

/**
 * Cleans model rows. The same symbol seen again with identical numbers (overlapping screenshots) collapses
 * into one row; conflicting repeats keep the first reading and are flagged, never summed.
 */
export function cleanOcrRows(raw: OcrModelRow[] | null | undefined): OcrRow[] {
  const out = new Map<string, OcrRow>();
  for (const r of raw || []) {
    const symbol = String(r?.symbol ?? '').trim().toUpperCase().replace(/^\$/, '');
    if (!symbol) continue;
    const quantity = parseOcrNumber(r.quantity);
    const unitCost = parseOcrNumber(r.unit_cost);
    const c = typeof r.confidence === 'number' && Number.isFinite(r.confidence) ? Math.min(1, Math.max(0, r.confidence)) : 0;
    const invalid = validateOcrRow(symbol, quantity, unitCost);
    const row: OcrRow = {
      symbol, quantity, unitCost, confidence: c,
      needsReview: !!invalid || c < OCR_CONFIDENCE_MIN,
      reason: invalid ?? (c < OCR_CONFIDENCE_MIN ? '辨識把握不足，請核對' : undefined),
    };
    const prev = out.get(symbol);
    if (!prev) { out.set(symbol, row); continue; }
    if (prev.quantity !== row.quantity || prev.unitCost !== row.unitCost) {
      prev.needsReview = true;
      prev.reason = '多張截圖的數字不一致，請核對';
    }
  }
  return [...out.values()];
}

/** Fixed-window limiter decision (state lives in the caller). */
export function rateLimitHit(hits: number[], now: number, limit = OCR_RATE_LIMIT): { blocked: boolean; hits: number[] } {
  const live = hits.filter((t) => now - t < limit.windowMs);
  if (live.length >= limit.max) return { blocked: true, hits: live };
  return { blocked: false, hits: [...live, now] };
}
