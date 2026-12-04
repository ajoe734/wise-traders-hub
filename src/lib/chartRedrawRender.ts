/**
 * K 線截圖重畫的繪圖器：只吃已核對過的 ChartSpec，畫成 legendflow 統一樣式。
 * K 線與成交量維持台股紅漲綠跌；均線與指標用灰階；老師的標記一律品牌橘。
 * 顯示的數字全部來自截圖原字串，繪圖器不自行產生任何數值標籤（座標軸刻度除外）。
 */
import { kd93, marksToData, sma, type ChartSpec, type DataMark, type Dir, type SourceMark } from '../../supabase/functions/_shared/chartRedrawCore';
import { verifyMarks, type Pixels } from './chartMarkVerify';

export const REDRAW = { ink: '#292520', muted: '#6E6961', line: '#D9D4CB', base: '#A8A297', paper: '#F5F3EF', orange: '#EC662D', orangeText: '#C4501D', up: '#C0392B', down: '#2E7D5B' } as const;
const SERIF = '"Source Serif 4", "Noto Sans TC", serif';
const TC = '"Noto Sans TC", sans-serif';
const MA_STYLE: Array<{ color: string; width: number; dash: number[] }> = [
  { color: REDRAW.ink, width: 1.5, dash: [] }, { color: '#6E6961', width: 1.3, dash: [] },
  { color: '#8F897F', width: 1.4, dash: [5, 3] }, { color: '#B9B2A6', width: 2.6, dash: [] },
  { color: '#8F897F', width: 1.2, dash: [2, 3] }, { color: '#B9B2A6', width: 1.6, dash: [7, 3] },
];
export const REDRAW_WIDTH = 780;
const PAD = 26, PW = 672, PH = 372, VH = 104, KH = 96, GAP = 44;

type Ctx = CanvasRenderingContext2D;
export function wrapText(ctx: Pick<Ctx, 'measureText'>, text: string, maxWidth: number): string[] {
  const lines: string[] = []; let cur = '';
  for (const ch of Array.from(text)) {
    if (ch === '\n') { lines.push(cur); cur = ''; continue; }
    if (cur && ctx.measureText(cur + ch).width > maxWidth) {
      // 行首不放標點：把標點留在上一行
      if (/[，。；、：！？）」』,.;:!?)]/.test(ch)) { lines.push(cur + ch); cur = ''; continue; }
      lines.push(cur); cur = ch;
    } else cur += ch;
  }
  if (cur) lines.push(cur);
  return lines;
}
function niceTicks(lo: number, hi: number, n: number): number[] {
  const raw = (hi - lo) / n; const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => raw <= s) as number;
  const out: number[] = []; for (let t = Math.ceil(lo / step) * step; t <= hi + 1e-9; t += step) out.push(Number(t.toFixed(6)));
  return out;
}

/** 預先算出版面高度（需要 ctx 量字寬） */
export function measureChart(ctx: Ctx, spec: ChartSpec): { height: number; noteLines: string[] } {
  ctx.font = `400 19px ${TC}`;
  const noteLines = spec.note ? wrapText(ctx, spec.note, REDRAW_WIDTH - PAD * 2 - 19) : [];
  const note = noteLines.length ? 20 + 30 + noteLines.length * 34 : 0;
  const height = 28 + 100 + note + 44 + (8 + PH) + GAP + VH + (spec.kd ? GAP + KH : 0) + 30 + 56;
  return { height, noteLines };
}

export function paintChart(ctx: Ctx, spec: ChartSpec, marks: DataMark[]): void {
  const C = REDRAW; const { height, noteLines } = measureChart(ctx, spec);
  const W = REDRAW_WIDTH; const win = spec.bars.slice(spec.start); const n = win.length; const s0 = spec.start;
  const text = (t: string, x: number, y: number, font: string, color: string, align: CanvasTextAlign = 'left') => {
    ctx.font = font; ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'alphabetic'; ctx.fillText(t, x, y); return ctx.measureText(t).width;
  };
  const seg = (x1: number, y1: number, x2: number, y2: number, color: string, width = 1, dash: number[] = []) => {
    ctx.beginPath(); ctx.setLineDash(dash); ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineCap = 'round'; ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); ctx.setLineDash([]);
  };
  const tri = (x: number, y: number, d: Dir) => {
    if (d === 'none') return; ctx.beginPath(); ctx.fillStyle = d === 'up' ? C.up : C.down;
    if (d === 'up') { ctx.moveTo(x, y); ctx.lineTo(x + 8, y); ctx.lineTo(x + 4, y - 8); } else { ctx.moveTo(x, y - 7); ctx.lineTo(x + 8, y - 7); ctx.lineTo(x + 4, y); }
    ctx.closePath(); ctx.fill();
  };
  ctx.fillStyle = C.paper; ctx.fillRect(0, 0, W, height);

  // ── 標題與報價 ──
  let y = 28; const hc = spec.header.up ? C.up : C.down;
  const nw = text(spec.name, PAD, y + 22, `700 22px ${TC}`, C.ink);
  text(spec.symbol, PAD + nw + 10, y + 22, `600 17px ${SERIF}`, C.muted);
  text(`${spec.subtitle}　${spec.date}`.trim(), PAD, y + 46, `400 13px ${TC}`, C.muted);
  text(spec.header.close, W - PAD, y + 22, `700 22px ${SERIF}`, hc, 'right');
  const cw = text(spec.header.change, W - PAD, y + 45, `600 14px ${SERIF}`, hc, 'right');
  tri(W - PAD - cw - 14, y + 45, spec.header.up ? 'up' : 'down');
  seg(PAD, y + 62, W - PAD, y + 62, C.line);
  let x = PAD;
  for (const [k, v] of [['開', spec.header.open], ['高', spec.header.high], ['低', spec.header.low], ['收', spec.header.close], ['量', `${spec.header.volume} ${spec.header.unit}`]]) {
    x += text(k, x, y + 87, `400 12px ${TC}`, C.muted) + 8;
    x += text(v, x, y + 87, `600 15px ${SERIF}`, C.ink) + 22;
  }
  seg(PAD, y + 100, W - PAD, y + 100, C.line);
  y += 100;

  // ── 老師註解（原文） ──
  if (noteLines.length) {
    const top = y + 20; const bottom = top + 30 + noteLines.length * 34 - 12;
    ctx.fillStyle = C.orange; ctx.fillRect(PAD, top - 2, 3, bottom - top + 4);
    text('老師註解', PAD + 19, top + 13, `700 12px ${TC}`, C.orangeText);
    noteLines.forEach((ln, i) => text(ln, PAD + 19, top + 44 + i * 34, `400 19px ${TC}`, C.ink));
    y = bottom + 8;
  }

  // ── 圖例 ──
  const legend = (items: Array<{ label: string; value: string; dir: Dir; style?: (typeof MA_STYLE)[number] }>, ox: number, baseline: number) => {
    let lx = ox;
    for (const it of items) {
      if (it.style) { seg(lx, baseline - 5, lx + 22, baseline - 5, it.style.color, it.style.width, it.style.dash); lx += 28; }
      lx += text(it.label, lx, baseline, `600 13px ${SERIF}`, C.muted) + 6;
      lx += text(it.value, lx, baseline, `700 13px ${SERIF}`, C.ink) + 5;
      tri(lx, baseline - 1, it.dir); lx += 24;
    }
  };
  legend(spec.ma.map((m, i) => ({ label: m.label, value: m.value, dir: m.dir, style: MA_STYLE[i % MA_STYLE.length] })), PAD, y + 28);
  y += 44;

  // ── 座標 ──
  const ox = PAD; const P0 = y + 8; const V0 = P0 + PH + GAP; const K0 = V0 + VH + GAP; const axisY = (spec.kd ? K0 + KH : V0 + VH);
  const step = PW / (n + 1); const X = (i: number) => ox + (i + 0.75) * step;
  const closes = spec.bars.map((b) => b[4]); const vols = spec.bars.map((b) => b[5]);
  const smas = spec.ma.map((m) => sma(closes, m.n)); const vmas = spec.volMa.map((m) => sma(vols, m.n));
  const vals: number[] = []; win.forEach((b) => vals.push(b[2], b[3]));
  smas.forEach((s) => { for (let i = s0; i < s.length; i++) if (s[i] != null) vals.push(s[i] as number); });
  marks.forEach((m) => { if (m.type === 'line') vals.push(m.p1, m.p2); if (m.type === 'hline') vals.push(m.price); if (m.type === 'box' || m.type === 'zone') vals.push(m.top, m.bottom); if (m.type === 'arrow') vals.push(m.price); });
  let pmin = Math.min(...vals), pmax = Math.max(...vals); const pad = (pmax - pmin) * 0.07; pmin -= pad; pmax += pad * 1.3;
  const PY = (p: number) => P0 + PH - ((p - pmin) / (pmax - pmin)) * PH;
  const vmax = Math.max(...win.map((b) => b[5])) * 1.12 || 1; const VY = (q: number) => V0 + VH - (q / vmax) * VH;
  const KY = (q: number) => K0 + KH - (q / 100) * KH;
  const AX = `600 12.5px ${SERIF}`;
  for (const t of niceTicks(pmin, pmax, 6)) {
    if (PY(t) < P0 + 10 || PY(t) > P0 + PH - 4) continue;
    seg(ox, PY(t), ox + PW, PY(t), C.line);
    text(t.toLocaleString('en-US', pmax < 200 ? { minimumFractionDigits: 1, maximumFractionDigits: 1 } : { maximumFractionDigits: 0 }), ox + PW + 10, PY(t) + 4.5, AX, C.muted);
  }
  for (const t of niceTicks(0, vmax, 3)) {
    if (t <= 0 || VY(t) < V0 + 8) continue;
    seg(ox, VY(t), ox + PW, VY(t), C.line);
    text(t >= 10000 ? `${Number((t / 1000).toFixed(1))}K` : t.toLocaleString('en-US'), ox + PW + 10, VY(t) + 4.5, AX, C.muted);
  }
  if (spec.kd) for (const t of [20, 50, 80]) { seg(ox, KY(t), ox + PW, KY(t), C.line, 1, t === 50 ? [] : [2, 4]); text(String(t), ox + PW + 10, KY(t) + 4.5, AX, C.muted); }
  seg(ox, P0 + PH, ox + PW, P0 + PH, C.base); seg(ox, V0 + VH, ox + PW, V0 + VH, C.base); if (spec.kd) seg(ox, K0 + KH, ox + PW, K0 + KH, C.base);
  let seen = '';
  win.forEach((b, i) => {
    const mm = b[0].slice(5, 7); if (mm === seen) return; seen = mm;
    seg(X(i), axisY, X(i), axisY + 5, C.base);
    text(i === 0 ? b[0].replace(/-/g, '/') : mm, i === 0 ? X(i) - 3 : X(i), axisY + 21, AX, C.muted, i === 0 ? 'left' : 'center');
    if (i) seg(X(i), P0, X(i), axisY, C.line, 1, [1, 5]);
  });

  // ── KD ──
  const poly = (series: Array<number | null>, Y: (v: number) => number, st: { color: string; width: number; dash: number[] }) => {
    ctx.beginPath(); ctx.setLineDash(st.dash); ctx.strokeStyle = st.color; ctx.lineWidth = st.width; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; let on = false;
    for (let i = 0; i < n; i++) { const v = series[s0 + i]; if (v == null) continue; if (on) ctx.lineTo(X(i), Y(v)); else { ctx.moveTo(X(i), Y(v)); on = true; } }
    ctx.stroke(); ctx.setLineDash([]);
  };
  if (spec.kd) {
    const kd = kd93(spec.bars);
    for (const [th, above] of [[80, true], [20, false]] as const) {
      ctx.fillStyle = C.ink; ctx.globalAlpha = 0.13; let run: number[] = [];
      const flush = () => { if (!run.length) return; ctx.beginPath(); ctx.moveTo(X(run[0]), KY(th)); run.forEach((i) => ctx.lineTo(X(i), KY(kd.k[s0 + i] as number))); ctx.lineTo(X(run[run.length - 1]), KY(th)); ctx.closePath(); ctx.fill(); run = []; };
      for (let i = 0; i < n; i++) { const q = kd.k[s0 + i]; if (q != null && (above ? q > th : q < th)) run.push(i); else flush(); }
      flush(); ctx.globalAlpha = 1;
    }
    poly(kd.k, KY, MA_STYLE[0]); poly(kd.d, KY, MA_STYLE[2]);
    legend([{ label: spec.kd.k_label, value: `${spec.kd.k}%`, dir: spec.kd.k_dir, style: MA_STYLE[0] }, { label: spec.kd.d_label, value: `${spec.kd.d}%`, dir: spec.kd.d_dir, style: MA_STYLE[2] }], ox, K0 - 14);
  }

  // ── 成交量與 K 線（紅漲綠跌） ──
  const bw = step * 0.62;
  win.forEach((b, i) => {
    const [, o, h, l, c, v] = b; const prev = spec.bars[s0 + i - 1]?.[4] ?? o;
    const col = c > o ? C.up : c < o ? C.down : c >= prev ? C.up : C.down;
    ctx.globalAlpha = 0.5; ctx.fillStyle = c >= prev ? C.up : C.down; ctx.fillRect(X(i) - bw / 2, VY(v), bw, V0 + VH - VY(v)); ctx.globalAlpha = 1;
    seg(X(i), PY(h), X(i), PY(l), col, 1);
    const top = PY(Math.max(o, c)); ctx.fillStyle = col; ctx.fillRect(X(i) - bw / 2, top, bw, Math.max(1.2, PY(Math.min(o, c)) - top));
  });
  [...smas].map((s, i) => [s, MA_STYLE[i % MA_STYLE.length]] as const).reverse().forEach(([s, st]) => poly(s, PY, st));
  vmas.forEach((s, i) => poly(s, VY, i === 0 ? MA_STYLE[0] : MA_STYLE[2]));
  legend([{ label: '成交量', value: `${spec.header.volume} ${spec.header.unit}`, dir: spec.volDir }, ...spec.volMa.map((m, i) => ({ label: m.label, value: `${m.value} ${spec.header.unit}`, dir: m.dir, style: i === 0 ? MA_STYLE[0] : MA_STYLE[2] }))], ox, V0 - 14);

  // ── 區間高低點（截圖原字串） ──
  const hi = Math.max(...win.map((b) => b[2])); const lo = Math.min(...win.map((b) => b[3]));
  const clampX = (cx: number) => Math.max(ox + 30, Math.min(ox + PW - 30, cx));
  if (spec.hiText) { const i = win.findIndex((b) => b[2] === hi); text(spec.hiText, clampX(X(i)), PY(hi) - 11, `700 13.5px ${SERIF}`, C.ink, 'center'); }
  if (spec.loText) { const i = win.findIndex((b) => b[3] === lo); text(spec.loText, clampX(X(i)), PY(lo) + 19, `700 13.5px ${SERIF}`, C.ink, 'center'); }

  // ── 老師的標記（品牌橘） ──
  const right = ox + PW; const cx = (i: number) => Math.max(ox, Math.min(right, X(i)));
  const boxed = (xa: number, ya: number, w: number, h: number, alpha: number, lw = 1.8) => {
    ctx.globalAlpha = alpha; ctx.fillStyle = C.orange; ctx.fillRect(xa, ya, w, h); ctx.globalAlpha = 1;
    ctx.strokeStyle = C.orange; ctx.lineWidth = lw; ctx.setLineDash([]); ctx.strokeRect(xa, ya, w, h);
  };
  const tag = (label: string, xa: number, xb: number, ym: number) => {
    if (!label) return; ctx.font = `700 16px ${TC}`; const tw = ctx.measureText(label).width;
    const left = xa - 42 - tw >= ox; ctx.beginPath(); ctx.strokeStyle = C.orange; ctx.lineWidth = 1.8; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (left) { ctx.moveTo(xa - 34, ym); ctx.lineTo(xa - 8, ym); ctx.moveTo(xa - 15, ym - 5); ctx.lineTo(xa - 7, ym); ctx.lineTo(xa - 15, ym + 5); }
    else { ctx.moveTo(xb + 34, ym); ctx.lineTo(xb + 8, ym); ctx.moveTo(xb + 15, ym - 5); ctx.lineTo(xb + 7, ym); ctx.lineTo(xb + 15, ym + 5); }
    ctx.stroke(); text(label, left ? xa - 42 : xb + 42, ym + 6, `700 16px ${TC}`, C.orangeText, left ? 'right' : 'left');
  };
  for (const m of marks) {
    if (m.type === 'hline') seg(cx(m.i1), PY(m.price), m.toEdge ? right : cx(m.i2), PY(m.price), C.orange, 2.6);
    else if (m.type === 'line') {
      // 超出繪圖區右緣的部分沿原斜率截斷
      let [xa, ya, xb, yb] = [X(m.i1), PY(m.p1), X(m.i2), PY(m.p2)];
      if (xb > right && xb !== xa) { yb = ya + ((yb - ya) * (right - xa)) / (xb - xa); xb = right; }
      seg(xa, ya, xb, yb, C.orange, 2.6);
    } else if (m.type === 'box' || m.type === 'zone') {
      const xa = cx(m.i1) - 1; const xb = m.toEdge ? right : cx(m.i2) + 1;
      boxed(xa, PY(m.top), xb - xa, PY(m.bottom) - PY(m.top), m.type === 'zone' ? 0.14 : 0.08, m.type === 'zone' ? 1.4 : 1.8);
      tag(m.label, xa, xb, (PY(m.top) + PY(m.bottom)) / 2);
    } else if (m.type === 'tallbox') boxed(cx(m.i1), PY(m.top), cx(m.i2) - cx(m.i1), V0 + VH - PY(m.top), 0.07);
    else if (m.type === 'volbox') {
      const i1 = Math.max(0, m.i1), i2 = Math.min(n - 1, m.i2); if (i2 < i1) continue;
      const top = VY(Math.max(...win.slice(i1, i2 + 1).map((b) => b[5]))) - 7; const xa = X(i1) - step / 2 - 1; const xb = i2 >= n - 1 ? right - 1 : X(i2) + step / 2 + 1;
      boxed(xa, top, xb - xa, V0 + VH - top, 0.07);
    } else if (m.type === 'circle') {
      const r = 17; const cyy = m.panel === 'volume' ? VY(win[m.i][5]) + 6 : PY(m.price);
      ctx.beginPath(); ctx.strokeStyle = C.orange; ctx.lineWidth = 1.8; ctx.arc(X(m.i), cyy, r, 0, Math.PI * 2); ctx.stroke();
      tag(m.label, X(m.i) - r, X(m.i) + r, cyy);
    } else {
      const a = m as Extract<DataMark, { type: 'arrow' }>;
      const ax = cx(a.i); const ay = PY(a.price); const d = a.up ? 1 : -1;
      ctx.beginPath(); ctx.fillStyle = C.orange; ctx.moveTo(ax, ay); ctx.lineTo(ax - 9, ay + 13 * d); ctx.lineTo(ax - 3.5, ay + 13 * d); ctx.lineTo(ax - 3.5, ay + 40 * d);
      ctx.lineTo(ax + 3.5, ay + 40 * d); ctx.lineTo(ax + 3.5, ay + 13 * d); ctx.lineTo(ax + 9, ay + 13 * d); ctx.closePath(); ctx.fill();
    }
  }

  // ── 頁尾 ──
  const fy = axisY + 30 + 14; seg(PAD, fy, W - PAD, fy, C.line);
  const bwid = text('legendflow', PAD, fy + 26, `600 15px ${SERIF}`, C.ink);
  ctx.beginPath(); ctx.fillStyle = C.orange; ctx.arc(PAD + bwid + 4, fy + 24, 2, 0, Math.PI * 2); ctx.fill();
}

const loadImage = (src: string) => new Promise<HTMLImageElement>((ok, bad) => {
  const im = new Image(); im.crossOrigin = 'anonymous'; im.onload = () => ok(im); im.onerror = () => bad(new Error('圖片讀取失敗')); im.src = src;
});

export const imageSize = async (src: string) => { const im = await loadImage(src); return { w: im.naturalWidth, h: im.naturalHeight }; };

/** 瀏覽器端：以原圖像素核對老師標記 → 依已核對的資料重畫 → PNG。標記對不上回傳 null（改走相框版）。 */
export async function redrawChart(spec: ChartSpec, src: string): Promise<Blob | null> {
  let marks: SourceMark[] = spec.marks;
  if (marks.length) {
    const img = await loadImage(src); const probe = document.createElement('canvas'); probe.width = img.naturalWidth; probe.height = img.naturalHeight;
    const pctx = probe.getContext('2d')!; pctx.drawImage(img, 0, 0);
    const px: Pixels = { data: pctx.getImageData(0, 0, probe.width, probe.height).data, w: probe.width, h: probe.height };
    const verified = verifyMarks(px, marks); if (!verified) return null; marks = verified;
  }
  const data = marksToData(spec, marks); if (!data) return null;
  const all = [spec.name, spec.subtitle, spec.note, '老師註解成交量開高低收量張', ...spec.marks.map((m) => m.label)].join('');
  await Promise.all([`400 19px ${TC}`, `700 22px ${TC}`, `600 15px "Source Serif 4"`, `700 22px "Source Serif 4"`].map((f) => document.fonts.load(f, all + '0123456789.,%()+-SMAKDlegendflow').catch(() => undefined)));
  const c = document.createElement('canvas'); const ctx = c.getContext('2d')!; const SCALE = 2;
  const { height } = measureChart(ctx, spec);
  c.width = REDRAW_WIDTH * SCALE; c.height = Math.ceil(height) * SCALE;
  const ctx2 = c.getContext('2d')!; ctx2.scale(SCALE, SCALE); paintChart(ctx2, spec, data);
  return new Promise<Blob>((ok, bad) => c.toBlob((b) => (b ? ok(b) : bad(new Error('輸出失敗'))), 'image/png'));
}
