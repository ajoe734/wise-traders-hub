/**
 * K 線截圖重畫（純邏輯）：AI 只負責「讀圖」，數字一律用資料庫日線重算後與截圖逐項核對，
 * 任何一項對不上就回傳原因、退回相框版。Edge Function、前台與 Vitest 共用，不含 Deno／DOM API。
 */

const str = { type: 'string' } as const;
const num = { type: 'number' } as const;
const obj = (p: Record<string, unknown>) => ({ type: 'object', additionalProperties: false, required: Object.keys(p), properties: p });
const arr = (items: unknown) => ({ type: 'array', items });
const dir = { type: 'string', enum: ['up', 'down', 'none'] } as const;
const maItem = obj({ label: str, value: str, dir });

export const CHART_SCHEMA = obj({
  is_candlestick_chart: { type: 'boolean' },
  market: { type: 'string', enum: ['TW', 'US', 'other'] },
  period: { type: 'string', enum: ['day', 'week', 'month', 'intraday', 'unknown'] },
  symbol: str, name: str, title_suffix: str, date: str, first_axis_date: str,
  open: str, high: str, low: str, close: str, volume: str, volume_unit: str, change_text: str,
  price_ma: arr(maItem), volume_dir: dir, volume_ma: arr(maItem),
  sub_panels: arr({ type: 'string', enum: ['volume', 'KD', 'MACD', 'RSI', 'other'] }),
  kd: obj({ k_label: str, k: str, k_dir: dir, d_label: str, d: str, d_dir: dir }),
  high_label: obj({ text: str, x: num, y: num }), low_label: obj({ text: str, x: num, y: num }),
  price_axis: arr(obj({ text: str, y: num })),
  month_ticks: arr(obj({ text: str, x: num })),
  note: str,
  marks: arr(obj({
    type: { type: 'string', enum: ['hline', 'line', 'zone', 'box', 'circle', 'arrow_up', 'arrow_down'] },
    panel: { type: 'string', enum: ['price', 'volume', 'price_and_volume'] },
    x1: num, y1: num, x2: num, y2: num, label: str,
  })),
});

export const CHART_INSTRUCTIONS = `你是券商看盤軟體截圖的讀圖員。只照圖上看得到的內容填寫，看不清楚就填空字串，絕不猜測或補字。
座標一律用原圖像素（左上角為 0,0），圖片尺寸會在訊息中給你。
- symbol/name：標題的股票代號與名稱。title_suffix：標題中代號之後的圖種文字（例如「還原日線圖」）。date：標題日期，照圖上格式。first_axis_date：橫軸最左邊的完整日期標籤。
- open/high/low/close/volume/change_text：標題列的開高低收量與漲跌文字，數字字串照圖上一字不改（保留小數位）。volume_unit 如「張」。
- price_ma：K 線區上方每條均線的標籤、數值字串與箭頭方向。volume_ma、volume_dir 同理（成交量區）。sub_panels：K 線區下方有哪些副圖。kd：若有 KD 副圖填標籤與數值（不含 % 號），沒有就全填空字串與 none。
- high_label / low_label：K 線區內標示區間最高價、最低價的數字標籤文字，以及該文字的中心點座標。
- price_axis：K 線區右側價格軸每一個刻度文字與其文字垂直中心的 y。month_ticks：橫軸每個日期／月份標籤文字與該標籤對應刻度線的 x（刻度線在文字左緣）。
- note：使用者自己打在圖上的大段說明文字，把多行依序接成一段，一字不改；沒有就空字串。圖上的短標籤（緊鄰箭頭或框的幾個字）不要放進 note，放到對應 mark 的 label。
- marks：使用者自己加畫的標記（不是軟體原本的 K 線、均線、成交量、指標）。
  hline 水平線：x1,x2 為左右端點，y1=y2 為線的 y。line 斜線：兩端點。zone 細長水平帶：左上與右下角。box 方框：左上與右下角。circle 圓圈：外接方框左上與右下角。arrow_up/arrow_down 單獨指著 K 棒的箭頭：x1,y1 為箭頭尖端，x2,y2 為尾端。
  只是把文字指向某個標記的小箭頭不要單獨列出。panel 填標記所在區；若方框同時跨 K 線區與成交量區填 price_and_volume。label：緊鄰該標記的短文字，沒有就空字串。`;

export type Dir = 'up' | 'down' | 'none';
export interface MaText { label: string; value: string; dir: Dir }
export interface SourceMark { type: 'hline' | 'line' | 'zone' | 'box' | 'circle' | 'arrow_up' | 'arrow_down'; panel: 'price' | 'volume' | 'price_and_volume'; x1: number; y1: number; x2: number; y2: number; label: string }
export interface ChartExtraction {
  is_candlestick_chart: boolean; market: string; period: string;
  symbol: string; name: string; title_suffix: string; date: string; first_axis_date: string;
  open: string; high: string; low: string; close: string; volume: string; volume_unit: string; change_text: string;
  price_ma: MaText[]; volume_dir: Dir; volume_ma: MaText[]; sub_panels: string[];
  kd: { k_label: string; k: string; k_dir: Dir; d_label: string; d: string; d_dir: Dir };
  high_label: { text: string; x: number; y: number }; low_label: { text: string; x: number; y: number };
  price_axis: Array<{ text: string; y: number }>; month_ticks: Array<{ text: string; x: number }>;
  note: string; marks: SourceMark[];
}
export interface PriceRow { trade_date: string; open: number; high: number; low: number; close: number; volume: number }
/** [日期, 開, 高, 低, 收, 量(張)] */
export type Bar = [string, number, number, number, number, number];
export interface Linear { a: number; b: number }
export interface ChartSpec {
  v: 1; symbol: string; name: string; subtitle: string; date: string;
  header: { open: string; high: string; low: string; close: string; volume: string; unit: string; change: string; up: boolean };
  ma: Array<MaText & { n: number }>; volDir: Dir; volMa: Array<MaText & { n: number }>;
  kd: ChartExtraction['kd'] | null;
  hiText: string; loText: string; note: string;
  bars: Bar[]; start: number;
  marks: SourceMark[];
  /** 原圖像素 → 資料座標：x = a + b·棒序、y = a + b·價格；沒有標記時為 null */
  calib: { x: Linear; y: Linear } | null;
}
export type RedrawResult = { ok: true; spec: ChartSpec } | { ok: false; reason: string };

export const parseNum = (s: string): number => {
  const t = (s ?? '').replace(/[,\s%]/g, '');
  return /^[-+]?\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
};
const decimals = (s: string) => { const m = /\.(\d+)/.exec((s ?? '').replace(/[,\s%]/g, '')); return m ? m[1].length : 0; };
/** 重算值與截圖顯示值在「顯示位數的四捨五入」內一致 */
export const matchesShown = (calc: number, shown: string): boolean => {
  const v = parseNum(shown);
  return Number.isFinite(v) && Number.isFinite(calc) && Math.abs(calc - v) <= 0.6 * 10 ** -decimals(shown);
};
export const isoDate = (s: string): string | null => {
  const m = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/.exec((s ?? '').trim());
  return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : null;
};

export function sma(values: number[], n: number): Array<number | null> {
  const out: Array<number | null> = []; let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i]; if (i >= n) sum -= values[i - n];
    out.push(i >= n - 1 ? sum / n : null);
  }
  return out;
}
/** 台股慣用 KD(9,3)：RSV 9 日、K/D 以 1/3 平滑、起始 50 */
export function kd93(bars: Bar[]): { k: Array<number | null>; d: Array<number | null> } {
  const k: Array<number | null> = []; const d: Array<number | null> = []; let pk = 50, pd = 50;
  for (let i = 0; i < bars.length; i++) {
    if (i < 8) { k.push(null); d.push(null); continue; }
    let hh = -Infinity, ll = Infinity;
    for (let j = i - 8; j <= i; j++) { hh = Math.max(hh, bars[j][2]); ll = Math.min(ll, bars[j][3]); }
    const rsv = hh > ll ? ((bars[i][4] - ll) / (hh - ll)) * 100 : 50;
    pk = (pk * 2) / 3 + rsv / 3; pd = (pd * 2) / 3 + pk / 3; k.push(pk); d.push(pd);
  }
  return { k, d };
}
const dirOf = (s: Array<number | null>): Dir => {
  const a = s[s.length - 1], b = s[s.length - 2];
  return a == null || b == null ? 'none' : a > b ? 'up' : a < b ? 'down' : 'none';
};
const dirOk = (shown: Dir, calc: Dir) => shown === 'none' || calc === 'none' || shown === calc;

/** 最小平方直線 y = a + b·x，回傳最大殘差 */
export function fitLinear(pts: Array<[number, number]>): (Linear & { maxResidual: number }) | null {
  if (pts.length < 2) return null;
  const n = pts.length; const mx = pts.reduce((s, p) => s + p[0], 0) / n; const my = pts.reduce((s, p) => s + p[1], 0) / n;
  let sxx = 0, sxy = 0; for (const [x, y] of pts) { sxx += (x - mx) ** 2; sxy += (x - mx) * (y - my); }
  if (sxx < 1e-9) return null;
  const b = sxy / sxx; const a = my - b * mx;
  return { a, b, maxResidual: Math.max(...pts.map(([x, y]) => Math.abs(a + b * x - y))) };
}

const maN = (label: string) => { const m = /^S?MA\s*(\d{1,3})$/i.exec((label ?? '').trim()); return m ? Number(m[1]) : NaN; };

/** 橫軸標籤 → 視窗內棒序：完整日期取該日；只有月份則取該月第一個交易日（依序往後找） */
function tickIndex(text: string, win: Bar[], from: number): number {
  const iso = isoDate(text);
  if (iso) return win.findIndex((b) => b[0] === iso);
  const m = /(\d{1,2})$/.exec((text ?? '').trim()); if (!m) return -1;
  const mm = m[1].padStart(2, '0');
  for (let i = from; i < win.length; i++) if (win[i][0].slice(5, 7) === mm && (i === 0 || win[i - 1][0].slice(5, 7) !== mm)) return i;
  return -1;
}

export function buildChartSpec(ex: ChartExtraction, rows: PriceRow[]): RedrawResult {
  const fail = (reason: string): RedrawResult => ({ ok: false, reason });
  if (!ex?.is_candlestick_chart) return fail('not_candlestick');
  if (ex.market !== 'TW' || !/^\d{4,6}[A-Z]?$/.test(ex.symbol ?? '')) return fail('unsupported_market');
  if (ex.period !== 'day') return fail('unsupported_period');
  if ((ex.volume_unit ?? '').trim() !== '張') return fail('unsupported_volume_unit');
  const panels = ex.sub_panels ?? [];
  if (!panels.includes('volume') || panels.some((p) => p !== 'volume' && p !== 'KD')) return fail('unsupported_panels');
  const date = isoDate(ex.date); const first = isoDate(ex.first_axis_date);
  if (!date || !first || first >= date) return fail('date_unreadable');
  const [o, h, l, c, v] = [ex.open, ex.high, ex.low, ex.close, ex.volume].map(parseNum);
  if (![o, h, l, c, v].every(Number.isFinite) || h < Math.max(o, c) || l > Math.min(o, c) || v < 0) return fail('header_unreadable');

  // 截圖當天一律用截圖上的數字（盤中截圖與收盤資料不同時，以老師看到的為準）
  const bars: Bar[] = rows.filter((r) => r.trade_date < date)
    .sort((a, b) => (a.trade_date < b.trade_date ? -1 : 1))
    .map((r) => [r.trade_date, Number(r.open), Number(r.high), Number(r.low), Number(r.close), Number(r.volume) / 1000]);
  bars.push([date, o, h, l, c, v]);
  const start = bars.findIndex((b) => b[0] === first);
  if (start < 0) return fail('history_missing');
  const win = bars.slice(start); const n = win.length;
  if (n < 20 || n > 260) return fail('unsupported_range');

  const ma = (ex.price_ma ?? []).map((m) => ({ ...m, n: maN(m.label) }));
  const volMa = (ex.volume_ma ?? []).map((m) => ({ ...m, n: maN(m.label) }));
  if (!ma.length || ma.length > 4 || volMa.length > 2 || [...ma, ...volMa].some((m) => !Number.isFinite(m.n) || m.n < 2)) return fail('unsupported_average');
  const hasKd = panels.includes('KD');
  if (start < Math.max(60, ...ma.map((m) => m.n), ...volMa.map((m) => m.n))) return fail('history_short');

  const closes = bars.map((b) => b[4]); const vols = bars.map((b) => b[5]);
  const change = parseNum((ex.change_text ?? '').trim().split(/[\s(]/)[0]);
  if (!Number.isFinite(change) || !matchesShown(c - closes[closes.length - 2], (ex.change_text ?? '').trim().split(/[\s(]/)[0])) return fail('numbers_mismatch:change');
  for (const m of ma) { const s = sma(closes, m.n); if (!matchesShown(s[s.length - 1] as number, m.value) || !dirOk(m.dir, dirOf(s))) return fail(`numbers_mismatch:${m.label}`); }
  for (const m of volMa) { const s = sma(vols, m.n); if (!matchesShown(s[s.length - 1] as number, m.value) || !dirOk(m.dir, dirOf(s))) return fail(`numbers_mismatch:vol_${m.label}`); }
  if (!dirOk(ex.volume_dir, dirOf(vols))) return fail('numbers_mismatch:volume_dir');
  if (hasKd) {
    if (!/\(\s*9\s*,\s*3\s*\)/.test(ex.kd.k_label) || !/\(\s*9\s*,\s*3\s*\)/.test(ex.kd.d_label)) return fail('unsupported_kd');
    const kd = kd93(bars);
    if (!matchesShown(kd.k[kd.k.length - 1] as number, ex.kd.k) || !matchesShown(kd.d[kd.d.length - 1] as number, ex.kd.d)
      || !dirOk(ex.kd.k_dir, dirOf(kd.k)) || !dirOk(ex.kd.d_dir, dirOf(kd.d))) return fail('numbers_mismatch:kd');
  }
  const hi = Math.max(...win.map((b) => b[2])); const lo = Math.min(...win.map((b) => b[3]));
  const hiText = (ex.high_label?.text ?? '').trim(); const loText = (ex.low_label?.text ?? '').trim();
  if (hiText && Math.abs(parseNum(hiText) - hi) > 1e-6) return fail('numbers_mismatch:high');
  if (loText && Math.abs(parseNum(loText) - lo) > 1e-6) return fail('numbers_mismatch:low');

  const marks = (ex.marks ?? []).filter((m) => [m.x1, m.y1, m.x2, m.y2].every(Number.isFinite));
  if (marks.length !== (ex.marks ?? []).length) return fail('marks_unplaceable');
  let calib: ChartSpec['calib'] = null;
  if (marks.length) {
    const xp: Array<[number, number]> = []; let from = 0;
    for (const t of ex.month_ticks ?? []) { const i = tickIndex(t.text, win, from); if (i >= 0 && Number.isFinite(t.x)) { xp.push([i, t.x]); from = i + 1; } }
    const hiIdx = win.map((b, i) => (b[2] === hi ? i : -1)).filter((i) => i >= 0);
    const loIdx = win.map((b, i) => (b[3] === lo ? i : -1)).filter((i) => i >= 0);
    if (hiText && hiIdx.length === 1) xp.push([hiIdx[0], ex.high_label.x]);
    if (loText && loIdx.length === 1) xp.push([loIdx[0], ex.low_label.x]);
    const fx = fitLinear(xp);
    if (!fx || xp.length < 3 || fx.b < 1.5 || fx.maxResidual > fx.b * 0.8) return fail('marks_unplaceable:x_axis');
    const yp = (ex.price_axis ?? []).map((t): [number, number] => [parseNum(t.text), t.y]).filter((p) => p.every(Number.isFinite));
    const fy = fitLinear(yp);
    if (!fy || yp.length < 2 || fy.b >= 0 || fy.maxResidual > 3) return fail('marks_unplaceable:y_axis');
    // 高低點標籤必須貼在重算出的高低點旁邊，否則座標軸讀錯
    if (hiText) { const d = fy.a + fy.b * hi - ex.high_label.y; if (d < -4 || d > 45) return fail('marks_unplaceable:y_check'); }
    if (loText) { const d = ex.low_label.y - (fy.a + fy.b * lo); if (d < -4 || d > 45) return fail('marks_unplaceable:y_check'); }
    calib = { x: { a: fx.a, b: fx.b }, y: { a: fy.a, b: fy.b } };
  }
  return {
    ok: true,
    spec: {
      v: 1, symbol: ex.symbol, name: (ex.name ?? '').trim(), subtitle: (ex.title_suffix ?? '').trim(), date: date.replace(/-/g, '/'),
      header: { open: ex.open.trim(), high: ex.high.trim(), low: ex.low.trim(), close: ex.close.trim(), volume: ex.volume.trim(), unit: '張', change: ex.change_text.trim(), up: change >= 0 },
      ma, volDir: ex.volume_dir, volMa, kd: hasKd ? ex.kd : null,
      hiText, loText, note: (ex.note ?? '').trim(), bars, start, marks, calib,
    },
  };
}

export type DataMark =
  | { type: 'hline'; i1: number; price: number; toEdge: boolean; i2: number }
  | { type: 'line'; i1: number; p1: number; i2: number; p2: number }
  | { type: 'box' | 'zone'; i1: number; i2: number; top: number; bottom: number; toEdge: boolean; label: string }
  | { type: 'tallbox'; i1: number; i2: number; top: number }
  | { type: 'volbox'; i1: number; i2: number }
  | { type: 'circle'; panel: 'price' | 'volume'; i: number; price: number; label: string }
  | { type: 'arrow'; up: boolean; i: number; price: number };

/** 原圖像素標記 → 資料座標；放不進圖表範圍就回傳 null（整張退回相框版） */
export function marksToData(spec: ChartSpec, marks: SourceMark[]): DataMark[] | null {
  if (!marks.length) return [];
  if (!spec.calib) return null;
  const n = spec.bars.length - spec.start; const { x, y } = spec.calib;
  const win = spec.bars.slice(spec.start);
  const hi = Math.max(...win.map((b) => b[2])); const lo = Math.min(...win.map((b) => b[3])); const span = hi - lo;
  const idx = (px: number) => (px - x.a) / x.b; const price = (py: number) => (py - y.a) / y.b;
  // 像素校正後的端點可能略超出最後一根 K 棒（線畫進座標軸區）；繪圖時截在圖右緣
  const okI = (i: number) => i >= -3 && i <= n + 8; const okP = (p: number) => p >= lo - span && p <= hi + span;
  const edge = (i: number) => i >= n - 1 + 0.4;
  const out: DataMark[] = [];
  for (const m of marks) {
    const [ia, ib] = [idx(Math.min(m.x1, m.x2)), idx(Math.max(m.x1, m.x2))];
    if (!okI(ia) || !okI(ib)) return null;
    const top = price(Math.min(m.y1, m.y2)); const bottom = price(Math.max(m.y1, m.y2));
    if (m.type === 'hline') {
      if (m.panel !== 'price' || !okP(top)) return null;
      out.push({ type: 'hline', i1: ia, i2: ib, price: price((m.y1 + m.y2) / 2), toEdge: edge(ib) });
    } else if (m.type === 'line') {
      const [p1, p2] = [price(m.y1), price(m.y2)];
      if (m.panel !== 'price' || !okP(p1) || !okP(p2)) return null;
      out.push({ type: 'line', i1: idx(m.x1), p1, i2: idx(m.x2), p2 });
    } else if (m.type === 'box' || m.type === 'zone') {
      if (m.panel === 'volume') out.push({ type: 'volbox', i1: Math.ceil(ia - 0.05), i2: Math.min(n - 1, Math.floor(ib + 0.4)) });
      else if (m.panel === 'price_and_volume') { if (!okP(top)) return null; out.push({ type: 'tallbox', i1: ia, i2: ib, top }); }
      else { if (!okP(top) || !okP(bottom)) return null; out.push({ type: m.type, i1: ia, i2: ib, top, bottom, toEdge: edge(ib), label: (m.label ?? '').trim() }); }
    } else if (m.type === 'circle') {
      if (m.panel === 'price_and_volume') return null;
      const i = Math.round((ia + ib) / 2); if (i < 0 || i > n - 1) return null;
      out.push({ type: 'circle', panel: m.panel, i, price: (top + bottom) / 2, label: (m.label ?? '').trim() });
    } else {
      const tip = price(m.y1); if (m.panel !== 'price' || !okP(tip)) return null;
      out.push({ type: 'arrow', up: m.type === 'arrow_up', i: idx(m.x1), price: tip });
    }
  }
  return out;
}
