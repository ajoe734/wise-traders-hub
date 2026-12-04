/**
 * 老師標記的像素核對：AI 讀出的線、框、圈必須在原圖上真的找得到，才允許重畫；
 * 斜線另以原圖像素重新定位（AI 常把趨勢線起點接到最近的高低點）。任何一個找不到就整張退回相框版。
 */
import type { SourceMark } from '../../supabase/functions/_shared/chartRedrawCore';

export interface Pixels { data: Uint8ClampedArray | number[]; w: number; h: number }

/** 「有墨」：深色，或彩度高（非白底、非淺灰格線） */
export function isInk(px: Pixels, x: number, y: number): boolean {
  x = Math.round(x); y = Math.round(y);
  if (x < 0 || y < 0 || x >= px.w || y >= px.h) return false;
  const i = (y * px.w + x) * 4; const r = px.data[i], g = px.data[i + 1], b = px.data[i + 2];
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  return mx < 120 || mx - mn > 80;
}
const thickV = (px: Pixels, x: number, y: number) => isInk(px, x, y) && (isInk(px, x, y - 1) || isInk(px, x, y + 1));
const thickH = (px: Pixels, x: number, y: number) => isInk(px, x, y) && (isInk(px, x - 1, y) || isInk(px, x + 1, y));

function bestRow(px: Pixels, y: number, x1: number, x2: number, slack = 4) {
  let best = { y, cov: 0 };
  for (let dy = -slack; dy <= slack; dy++) {
    let hit = 0, n = 0;
    for (let x = Math.round(x1) + 2; x <= Math.round(x2) - 2; x++) { n++; if (thickV(px, x, y + dy)) hit++; }
    const cov = n ? hit / n : 0;
    if (cov > best.cov + 1e-9) best = { y: Math.round(y + dy), cov };
  }
  return best;
}
function bestCol(px: Pixels, x: number, y1: number, y2: number, slack = 4) {
  let best = { x, cov: 0 };
  for (let dx = -slack; dx <= slack; dx++) {
    let hit = 0, n = 0;
    for (let y = Math.round(y1) + 2; y <= Math.round(y2) - 2; y++) { n++; if (thickH(px, x + dx, y)) hit++; }
    const cov = n ? hit / n : 0;
    if (cov > best.cov + 1e-9) best = { x: Math.round(x + dx), cov };
  }
  return best;
}
/** 沿水平線往外走到墨跡中斷為止，取得真正的左右端點 */
function rowExtent(px: Pixels, y: number, x1: number, x2: number) {
  const mid = Math.round((x1 + x2) / 2); const walk = (step: number) => {
    let x = mid, gap = 0, last = mid;
    while (x >= 0 && x < px.w && gap <= 4) { if (thickV(px, x, y)) { last = x; gap = 0; } else gap++; x += step; }
    return last;
  };
  return [walk(-1), walk(1)] as const;
}

/** 在 AI 給的斜線附近找出原圖上最長、最粗的直線段 */
export function refineLine(px: Pixels, m: { x1: number; y1: number; x2: number; y2: number }): { x1: number; y1: number; x2: number; y2: number } | null {
  const len = Math.hypot(m.x2 - m.x1, m.y2 - m.y1); if (len < 20) return null;
  const ux = (m.x2 - m.x1) / len, uy = (m.y2 - m.y1) / len; const BAND = 30, EXT = 20;
  const xs: number[] = [], ys: number[] = [];
  const minX = Math.max(0, Math.floor(Math.min(m.x1, m.x2) - BAND - EXT)), maxX = Math.min(px.w - 1, Math.ceil(Math.max(m.x1, m.x2) + BAND + EXT));
  const minY = Math.max(0, Math.floor(Math.min(m.y1, m.y2) - BAND - EXT)), maxY = Math.min(px.h - 1, Math.ceil(Math.max(m.y1, m.y2) + BAND + EXT));
  for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
    const dx = x - m.x1, dy = y - m.y1; const t = dx * ux + dy * uy; const d = Math.abs(-dx * uy + dy * ux);
    if (t < -EXT || t > len + EXT || d > BAND) continue;
    if (thickV(px, x, y) && thickH(px, x, y)) { xs.push(x); ys.push(y); }
  }
  if (xs.length < 40) return null;
  const theta0 = Math.atan2(uy, ux); let best = { score: 0, theta: theta0, rho: 0 };
  const bins = new Int32Array(2 * (px.w + px.h) + 4); const off = px.w + px.h + 2;
  for (let k = -48; k <= 48; k++) {
    const th = theta0 + (k * 0.25 * Math.PI) / 180; const s = Math.sin(th), c = Math.cos(th);
    bins.fill(0); let lo = bins.length, hi = 0;
    for (let i = 0; i < xs.length; i++) { const b = Math.round(-xs[i] * s + ys[i] * c) + off; bins[b]++; if (b < lo) lo = b; if (b > hi) hi = b; }
    for (let b = lo + 1; b < hi; b++) { const sc = bins[b - 1] + bins[b] + bins[b + 1]; if (sc > best.score) best = { score: sc, theta: th, rho: b - off }; }
  }
  const s = Math.sin(best.theta), c = Math.cos(best.theta);
  const ts: number[] = [];
  for (let i = 0; i < xs.length; i++) if (Math.abs(-xs[i] * s + ys[i] * c - best.rho) <= 2) ts.push(Math.round(xs[i] * c + ys[i] * s));
  ts.sort((a, b) => a - b);
  let runStart = ts[0], bestRun = [ts[0], ts[0]], prev = ts[0];
  for (const t of ts) { if (t - prev > 5) runStart = t; if (t - runStart > bestRun[1] - bestRun[0]) bestRun = [runStart, t]; prev = t; }
  const runLen = bestRun[1] - bestRun[0];
  if (runLen < Math.max(40, len * 0.4)) return null;
  const filled = new Set(ts.filter((t) => t >= bestRun[0] && t <= bestRun[1])).size / (runLen + 1);
  if (filled < 0.9) return null;
  const at = (t: number) => ({ x: t * c - best.rho * s, y: t * s + best.rho * c });
  const p1 = at(bestRun[0]), p2 = at(bestRun[1]);
  return { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y };
}

/** 回傳核對（並校正）後的標記；任何一個在原圖上找不到就回傳 null */
export function verifyMarks(px: Pixels, marks: SourceMark[]): SourceMark[] | null {
  const out: SourceMark[] = [];
  for (const m of marks) {
    const xa = Math.min(m.x1, m.x2), xb = Math.max(m.x1, m.x2), ya = Math.min(m.y1, m.y2), yb = Math.max(m.y1, m.y2);
    if (m.type === 'hline') {
      if (xb - xa < 20) return null;
      const r = bestRow(px, (m.y1 + m.y2) / 2, xa, xb); if (r.cov < 0.9) return null;
      const [l, rt] = rowExtent(px, r.y, xa, xb);
      if (rt - l < (xb - xa) * 0.8) return null;
      out.push({ ...m, x1: l, x2: rt, y1: r.y, y2: r.y });
    } else if (m.type === 'line') {
      const r = refineLine(px, m); if (!r) return null;
      // 保持 AI 給的方向（由左到右），端點改用原圖像素
      out.push({ ...m, ...(r.x1 <= r.x2 ? r : { x1: r.x2, y1: r.y2, x2: r.x1, y2: r.y1 }) });
    } else if (m.type === 'box' || m.type === 'zone') {
      if (xb - xa < 8 || yb - ya < 4) return null;
      const t = bestRow(px, ya, xa, xb), b = bestRow(px, yb, xa, xb), l = bestCol(px, xa, ya, yb), r = bestCol(px, xb, ya, yb);
      const tall = yb - ya >= 12;
      if (t.cov < 0.8 || b.cov < 0.8 || (tall && (l.cov < 0.8 || r.cov < 0.8))) return null;
      out.push({ ...m, x1: tall ? l.x : xa, x2: tall ? r.x : xb, y1: t.y, y2: b.y });
    } else if (m.type === 'circle') {
      const cx = (xa + xb) / 2, cy = (ya + yb) / 2, rx = (xb - xa) / 2, ry = (yb - ya) / 2; if (rx < 5 || ry < 5) return null;
      let hit = 0; const N = 72;
      for (let k = 0; k < N; k++) {
        const a = (k / N) * Math.PI * 2; const x = cx + rx * Math.cos(a), y = cy + ry * Math.sin(a); let ok = false;
        for (let dy = -3; dy <= 3 && !ok; dy++) for (let dx = -3; dx <= 3 && !ok; dx++) ok = isInk(px, x + dx, y + dy);
        if (ok) hit++;
      }
      if (hit / N < 0.8) return null;
      out.push(m);
    } else {
      let ink = 0;
      for (let y = Math.floor(ya) - 6; y <= yb + 6; y++) for (let x = Math.floor(xa) - 12; x <= xb + 12; x++) if (isInk(px, x, y)) ink++;
      if (ink < 30) return null;
      out.push(m);
    }
  }
  return out;
}
