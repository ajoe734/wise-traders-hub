import { describe, expect, it } from 'vitest';
import fx from '../fixtures/chartRedraw.json';
import { buildChartSpec, marksToData, matchesShown, type ChartExtraction, type PriceRow, type SourceMark } from '../../../supabase/functions/_shared/chartRedrawCore';
import { refineLine, verifyMarks, type Pixels } from '@/lib/chartMarkVerify';
import { measureChart, paintChart, wrapText } from '@/lib/chartRedrawRender';

const reasonOf = (r: unknown) => (r as { reason?: string }).reason;
type Fx = Record<string, { rows: PriceRow[]; extraction: ChartExtraction }>;
const F = fx as unknown as Fx;
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
const build = (sym: string, edit?: (ex: ChartExtraction, rows: PriceRow[]) => void) => {
  const ex = clone(F[sym].extraction), rows = clone(F[sym].rows); edit?.(ex, rows); return buildChartSpec(ex, rows);
};

describe('K 線截圖重畫：數字必須與資料庫日線重算一致', () => {
  it.each(['2426', '4526', '3189'])('%s 真實截圖讀數全數通過核對', (sym) => {
    const r = build(sym); expect(r.ok).toBe(true); if (!r.ok) return;
    expect(r.spec.bars.length - r.spec.start).toBe(125);
    expect(r.spec.bars.at(-1)?.[0]).toBe('2026-12-04');
    // 顯示用字串一律是截圖原字串
    expect(r.spec.ma.map((m) => m.value)).toEqual(F[sym].extraction.price_ma.map((m) => m.value));
    expect(r.spec.header.close).toBe(F[sym].extraction.close);
    expect(r.spec.note).toBe(F[sym].extraction.note);
  });
  it('截圖當天用截圖上的開高低收量，不用資料庫的收盤值', () => {
    const r = build('2426', (_ex, rows) => rows.push({ trade_date: '2026-12-04', open: 1, high: 2, low: 1, close: 2, volume: 1000 }));
    expect(r.ok && r.spec.bars.at(-1)).toEqual(['2026-12-04', 70.6, 71.7, 68.4, 70.6, 4594]);
  });
  it('資料庫缺交易日（3162 實例）→ 均線對不上 → 不重畫', () => {
    const r = build('3162'); expect(r.ok).toBe(false); expect(reasonOf(r)).toMatch(/^numbers_mismatch/);
  });
  it('AI 把均線數字讀錯一位 → 不重畫', () => {
    const r = build('2426', (ex) => { ex.price_ma[0].value = '67.68'; }); expect(reasonOf(r)).toBe('numbers_mismatch:SMA5');
  });
  it('KD、均量、漲跌、最高最低任一不符 → 不重畫', () => {
    expect(build('2426', (ex) => { ex.kd.k = '78.68'; })).toMatchObject({ ok: false, reason: 'numbers_mismatch:kd' });
    expect(build('2426', (ex) => { ex.volume_ma[0].value = '7361'; })).toMatchObject({ ok: false, reason: 'numbers_mismatch:vol_MA5' });
    expect(build('2426', (ex) => { ex.change_text = '+1.70 (+2.32%)'; })).toMatchObject({ ok: false, reason: 'numbers_mismatch:change' });
    expect(build('2426', (ex) => { ex.high_label.text = '119.00'; })).toMatchObject({ ok: false, reason: 'numbers_mismatch:high' });
    expect(build('2426', (ex) => { ex.price_ma[3].dir = 'up'; })).toMatchObject({ ok: false, reason: 'numbers_mismatch:SMA60' });
  });
  it('非台股、非日線、非 KD 副圖、看不到日期 → 不重畫', () => {
    expect(build('2426', (ex) => { ex.market = 'US'; })).toMatchObject({ ok: false, reason: 'unsupported_market' });
    expect(build('2426', (ex) => { ex.period = 'week'; })).toMatchObject({ ok: false, reason: 'unsupported_period' });
    expect(build('2426', (ex) => { ex.sub_panels = ['volume', 'MACD']; })).toMatchObject({ ok: false, reason: 'unsupported_panels' });
    expect(build('2426', (ex) => { ex.date = ''; })).toMatchObject({ ok: false, reason: 'date_unreadable' });
    expect(build('2426', (ex) => { ex.is_candlestick_chart = false; })).toMatchObject({ ok: false, reason: 'not_candlestick' });
  });
  it('座標軸讀錯（價格軸位移）→ 標記無法定位 → 不重畫', () => {
    expect(build('2426', (ex) => { ex.price_axis.forEach((t) => { t.y += 60; }); })).toMatchObject({ ok: false, reason: 'marks_unplaceable:y_check' });
    expect(build('2426', (ex) => { ex.month_ticks[3].x += 80; })).toMatchObject({ ok: false, reason: 'marks_unplaceable:x_axis' });
  });
  it('四捨五入容許值只到顯示位數', () => {
    expect(matchesShown(85.613, '85.61')).toBe(true); expect(matchesShown(85.62, '85.61')).toBe(false);
    expect(matchesShown(7351.16, '7351')).toBe(true); expect(matchesShown(7352, '7351')).toBe(false);
  });
});

describe('老師標記換算成資料座標', () => {
  it('壓力線落在老師畫的價位；延伸到圖右緣', () => {
    const r = build('3189'); if (!r.ok) throw new Error(reasonOf(r));
    const d = marksToData(r.spec, r.spec.marks)!;
    expect(d[0]).toMatchObject({ type: 'hline', toEdge: true }); expect((d[0] as { price: number }).price).toBeGreaterThan(785); expect((d[0] as { price: number }).price).toBeLessThan(810);
    expect(d[1]).toMatchObject({ type: 'volbox', i2: 124 }); expect((d[1] as { i1: number }).i1).toBe(110);
  });
  it('標記落在圖表範圍外 → 整張不重畫', () => {
    const r = build('3189'); if (!r.ok) throw new Error(reasonOf(r));
    expect(marksToData(r.spec, [{ ...r.spec.marks[0], y1: 5000, y2: 5000 }])).toBeNull();
    expect(marksToData(r.spec, [{ ...r.spec.marks[0], panel: 'volume' }])).toBeNull();
    // 水平線畫進右側座標軸區（實測 x=1294）仍可定位，並延伸到圖右緣
    expect(marksToData(r.spec, [{ ...r.spec.marks[0], x2: 1294 }])?.[0]).toMatchObject({ type: 'hline', toEdge: true });
    expect(marksToData(r.spec, [{ ...r.spec.marks[0], x2: 1500 }])).toBeNull();
  });
});

// 合成原圖：白底，畫一條 4px 粗黑斜線與一條 3px 紅水平線
function canvasPixels(w: number, h: number, draw: (set: (x: number, y: number, rgb: [number, number, number]) => void) => void): Pixels {
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  draw((x, y, [r, g, b]) => { x = Math.round(x); y = Math.round(y); if (x < 0 || y < 0 || x >= w || y >= h) return; const i = (y * w + x) * 4; data[i] = r; data[i + 1] = g; data[i + 2] = b; });
  return { data, w, h };
}
const px = canvasPixels(400, 300, (set) => {
  for (let t = 0; t <= 200; t += 0.25) for (let k = -2; k <= 2; k++) set(150 + t, 60 + t * 0.4 + k, [0, 0, 0]);
  for (let x = 40; x <= 360; x++) for (let k = -1; k <= 1; k++) set(x, 250 + k, [230, 30, 30]);
});
const mark = (m: Partial<SourceMark>): SourceMark => ({ type: 'line', panel: 'price', x1: 0, y1: 0, x2: 0, y2: 0, label: '', ...m });

describe('老師標記必須在原圖上找得到', () => {
  it('AI 把趨勢線起點多接 70px、斜率偏掉 → 以原圖像素校正回真正的線', () => {
    const r = refineLine(px, { x1: 80, y1: 45, x2: 350, y2: 140 })!;
    expect(r).not.toBeNull();
    expect(Math.abs(r.x1 - 150)).toBeLessThan(6); expect(Math.abs(r.y1 - 60)).toBeLessThan(4);
    expect(Math.abs(r.x2 - 350)).toBeLessThan(6); expect(Math.abs(r.y2 - 140)).toBeLessThan(4);
  });
  it('原圖上不存在的線或框 → 整張退回相框版', () => {
    expect(verifyMarks(px, [mark({ x1: 40, y1: 20, x2: 300, y2: 30 })])).toBeNull();
    expect(verifyMarks(px, [mark({ type: 'hline', x1: 40, y1: 100, x2: 360, y2: 100 })])).toBeNull();
    expect(verifyMarks(px, [mark({ type: 'box', x1: 40, y1: 100, x2: 120, y2: 160 })])).toBeNull();
    expect(verifyMarks(px, [mark({ type: 'circle', x1: 40, y1: 100, x2: 80, y2: 140 })])).toBeNull();
  });
  it('水平線存在 → 通過，並取原圖上的實際 y 與端點', () => {
    const r = verifyMarks(px, [mark({ type: 'hline', x1: 60, y1: 252, x2: 340, y2: 252 })])!;
    expect(r[0].y1).toBeGreaterThanOrEqual(249); expect(r[0].y1).toBeLessThanOrEqual(251); expect(r[0].x1).toBe(40); expect(r[0].x2).toBe(360);
  });
});

describe('重畫輸出只使用截圖原字串', () => {
  const calls: string[] = [];
  const ctx = new Proxy({} as Record<string, unknown>, {
    get: (t, k: string) => k in t ? t[k] : k === 'measureText' ? (s: string) => ({ width: Array.from(s).length * 10 }) : k === 'fillText' ? (s: string) => { calls.push(s); } : () => undefined,
    set: (t, k: string, v) => { t[k] = v; return true; },
  }) as unknown as CanvasRenderingContext2D;
  it('標題、報價、均線、KD、最高最低與老師註解全部出現且一字不差', () => {
    const r = build('2426'); if (!r.ok) throw new Error(reasonOf(r));
    paintChart(ctx, r.spec, marksToData(r.spec, []) ?? []);
    for (const s of ['鼎元', '2426', '70.60', '+1.60 (+2.32%)', '71.70', '68.40', '4594 張', '67.58', '62.72', '67.37', '85.61', '7351 張', '6528 張', '77.68%', '62.72%', '118.00', '45.30', '2026/06/04']) expect(calls).toContain(s);
    const { noteLines } = measureChart(ctx, r.spec);
    expect(noteLines.join('')).toBe(F['2426'].extraction.note);
    noteLines.forEach((ln) => expect(calls).toContain(ln));
  });
  it('換行不吃字、標點不落在行首', () => {
    const lines = wrapText(ctx, '一二三四五，六七八九十。', 50);
    expect(lines.join('')).toBe('一二三四五，六七八九十。'); lines.forEach((l) => expect(l[0]).not.toMatch(/[，。]/));
  });
});
