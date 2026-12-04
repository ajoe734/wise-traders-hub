// Pure rules for bringing teacher-checked screenshot readings into the journal editor.
// Ledger comparison and dedupe reuse the Plaid import rules; the only difference is that a position the
// ledger does not hold yet is pre-filled as a buy at the screenshot's unit cost. A quantity difference on an
// existing position keeps action and price empty: an average cost is not the price of that trade.
import type { AssetClass } from '@/lib/asset';
import { buildImportCandidates, candidateToTrade, isImportable, type ImportCandidate } from '@/lib/plaid/journalImport';
import type { TradeDraft } from '@/pages/_signalEditor/types';

export interface ScreenshotRow { symbol: string; quantity: number | null; unitCost: number | null }
export interface ScreenshotCandidate extends ImportCandidate { unitCost: number | null }

const norm = (s: string) => (s || '').trim().toUpperCase();
export const screenshotKey = (symbol: string) => `ocr:${norm(symbol)}`;

export function buildScreenshotCandidates(
  rows: ScreenshotRow[],
  ledger: { symbol: string; quantity: number }[],
  editorTrades: Pick<TradeDraft, 'stockCode' | 'brokerageSourceKey'>[],
  assetClass: AssetClass,
): ScreenshotCandidate[] {
  const cost = new Map<string, number | null>();
  const bad: ScreenshotCandidate[] = [];
  const good = rows.filter((r) => {
    const sym = norm(r.symbol);
    const reason = !(Number(r.quantity) > 0) ? '股數不是正數' : !(Number(r.unitCost) > 0) ? '單位成本不是正數' : cost.has(sym) ? '代號重複' : null;
    if (reason) {
      bad.push({ key: `bad:${sym}:${bad.length}`, symbol: sym || '—', name: '', snapshotQty: Number(r.quantity || 0), ledgerQty: 0, gap: 0, status: 'unsupported', reason, unitCost: r.unitCost });
      return false;
    }
    cost.set(sym, r.unitCost);
    return true;
  });
  const base = buildImportCandidates(
    good.map((r) => ({ connection_id: 'ocr', symbol: r.symbol, name: null, security_type: 'equity', quantity: r.quantity, as_of: null, review_status: 'confirmed' })),
    ledger,
    // Rows brought in from a screenshot earlier in this edit count as already in the editor.
    editorTrades,
    assetClass,
  );
  return [
    ...base.map((c) => ({
      ...c,
      key: c.status === 'unsupported' || c.status === 'ledger_only' ? c.key : screenshotKey(c.symbol),
      unitCost: cost.get(c.symbol) ?? null,
    })),
    ...bad,
  ];
}

export function screenshotCandidateToTrade(c: ScreenshotCandidate, assetClass: AssetClass): TradeDraft {
  const t = candidateToTrade(c, assetClass);
  if (c.status === 'new' && Number(c.unitCost) > 0) return { ...t, action: 'buy', priceHint: String(c.unitCost) };
  return t;
}

/** Appends importable candidates; a symbol or source key already in the editor is never added twice. */
export function mergeScreenshotImport(trades: TradeDraft[], picks: ScreenshotCandidate[], assetClass: AssetClass): TradeDraft[] {
  const keys = new Set(trades.map((t) => t.brokerageSourceKey).filter(Boolean));
  const syms = new Set(trades.map((t) => norm(t.stockCode)).filter(Boolean));
  const add: TradeDraft[] = [];
  for (const c of picks) {
    if (!isImportable(c) || keys.has(c.key) || syms.has(c.symbol)) continue;
    keys.add(c.key); syms.add(c.symbol);
    add.push(screenshotCandidateToTrade(c, assetClass));
  }
  if (!add.length) return trades;
  const isBlank = (t: TradeDraft) => !t.stockCode && !t.quantity && !t.priceHint && !t.reasonSummary && !t.action;
  const base = trades.length === 1 && isBlank(trades[0]) ? [] : trades;
  return [...base, ...add];
}
