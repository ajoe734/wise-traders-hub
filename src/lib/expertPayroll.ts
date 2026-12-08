/**
 * 老師月結薪資（純函式，無 IO）。
 *
 * 口徑：
 * - 歸月：服務期滿月。期滿日 = 付款日（paid_at，缺漏退回 created_at）+ 週期，
 *   不看訂閱紀錄上被手動延長的到期日。月繳 1 期；年繳拆 12 期，每期 = 分潤/12（尾差放最後一期），
 *   每期計入其滿期日的台北月份。
 * - 金額：沿用 revenue_splits 比例；指定價位以薪資扣費基數計價，不改金流紀錄。
 * - 退款：還沒滿期的期數不計入（金流商部分退款依比例縮減未滿期期數）；已滿期的不扣回。
 * - 已標記發放的月份使用快照，數字不再變動。
 * - 應發為負數時，延續到下個月（carry）。
 */

export interface PayrollSplit {
  transaction_id: string;
  expert_id: string | null;
  expert_amount: number;
  net: number;
  platform_amount: number;
}
export interface PayrollTx {
  id: string;
  status: string;
  paid_at: string | null;
  created_at: string;
  subscription_id: string | null;
  /** 金額；退款紀錄為負值（金流商退款會另插一筆負額 refunded 交易）。 */
  amount?: number | null;
  /** 薪資專用扣費基數（整筆）；不修改實際收款或分潤紀錄。 */
  payroll_net?: number;
}
export interface PayoutLock {
  expert_id: string;
  period_month: string;
  status: string; // 'paid' | 'unmarked'
  paid_at: string | null;
  earnings: number;
  clawback: number;
  carry_in: number;
  amount: number;
  net: number;
  platform_amount: number;
  tx_count: number;
  student_count: number;
  clawback_items?: ClawbackItem[] | null;
  recognition_items?: RecognitionItem[] | null;
}
export interface ClawbackItem { transaction_id: string; amount: number; fromMonth: string; refundMonth?: string }
export interface PayrollRow {
  expert_id: string;
  month: string;
  earnings: number;
  net: number;
  platform_amount: number;
  tx_count: number;
  student_count: number;
  clawback: number;
  clawbackItems: ClawbackItem[];
  carry_in: number;
  amount: number;
  locked: boolean;
  paid_at: string | null;
  items: RecognitionItem[];
}
export interface RecognitionItem {
  transaction_id: string; subscription_id: string | null; paid_at: string; end_at: string; k: number; n: number; amount: number; cycleUnknown: boolean;
  /** 本月前 N 筆不抽成：amount 已改為該期淨收全額，base_amount 為原比例分潤。 */
  free?: boolean; base_amount?: number;
}
/** 每月薪資前 N 筆不抽成。excludedTx：不佔名額的交易（測試帳號、健檢）。 */
export interface MonthlyPromo { limit: number; excludedTx: Set<string> }
export const MONTHLY_FREE_LIMIT = 20;

const TPE_OFFSET = 8 * 3600 * 1000;
export function taipeiMonth(iso: string): string {
  return new Date(new Date(iso).getTime() + TPE_OFFSET).toISOString().slice(0, 7);
}
export function nextMonth(m: string): string {
  const [y, mo] = m.split('-').map(Number);
  return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
}
export function prevMonth(m: string): string {
  const [y, mo] = m.split('-').map(Number);
  return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, '0')}`;
}
/** 發放日：隔月 5 號。 */
export function payDate(m: string): string {
  return `${nextMonth(m).replace('-', '/')}/05`;
}

const r2 = (n: number) => Math.round(n * 100) / 100 || 0;

/** 同彥愷價位：月繳 799 扣費後 750；年繳 7990 扣費後 7500（每期 625）。 */
export function payrollIncomeBasis(amount: number | null | undefined, cycle: string | undefined): number | undefined {
  const { n, unknown } = cycleInstallments(cycle);
  if (unknown) return undefined;
  if (n === 1 && Number(amount) === 799) return 750;
  if (n === 12 && Number(amount) === 7990) return 625 * 12;
  return undefined;
}

function payrollAmounts(s: PayrollSplit, t: PayrollTx) {
  const originalNet = Number(s.net) || 0;
  const originalExpert = Number(s.expert_amount) || 0;
  if (t.payroll_net === undefined || originalNet <= 0) {
    return { net: originalNet, expert: originalExpert, platform: Number(s.platform_amount) || 0 };
  }
  const expert = r2(t.payroll_net * originalExpert / originalNet);
  return { net: t.payroll_net, expert, platform: r2(t.payroll_net - expert) };
}

/** 台北日期 + n 個月（月底夾住），回傳 ISO。 */
export function addMonthsTaipei(iso: string, n: number): string {
  const d = new Date(new Date(iso).getTime() + TPE_OFFSET);
  const y = d.getUTCFullYear(), m = d.getUTCMonth() + n, day = d.getUTCDate();
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const t = Date.UTC(y, m, Math.min(day, last), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds());
  return new Date(t - TPE_OFFSET).toISOString();
}

export function cycleInstallments(cycle: string | null | undefined): { n: number; unknown: boolean } {
  const c = String(cycle || '').toLowerCase();
  if (/year|annual/.test(c)) return { n: 12, unknown: false };
  if (/month/.test(c)) return { n: 1, unknown: false };
  return { n: 1, unknown: true };
}

/** 一筆分潤的認列排程。cutoff 之後滿期的期數乘上 keepRatio（0 = 全不計）。 */
export function recognitionSchedule(
  txId: string, subId: string | null, paidIso: string, amount: number, cycle: string | null | undefined,
  cutoffIso: string | null = null, keepRatio = 0,
): RecognitionItem[] {
  const { n, unknown } = cycleInstallments(cycle);
  const per = r2(amount / n);
  const out: RecognitionItem[] = [];
  for (let k = 1; k <= n; k++) {
    const end = addMonthsTaipei(paidIso, k);
    let amt = k === n ? r2(amount - per * (n - 1)) : per;
    if (cutoffIso && new Date(end) > new Date(cutoffIso)) amt = r2(amt * keepRatio);
    if (amt === 0) continue;
    out.push({ transaction_id: txId, subscription_id: subId, paid_at: paidIso, end_at: end, k, n, amount: amt, cycleUnknown: unknown });
  }
  return out;
}

export interface PayrollReconciliation {
  /** 本月收款（老師分潤額，依付款日台北月）。 */
  cashIn: number;
  /** 本月收款中，期滿在之後月份的部分。 */
  deferred: number;
  /** 之前月份收款、本月期滿轉入。 */
  carriedIn: number;
  /** 退款使本月少認列的部分。 */
  refundDropped: number;
  /** 本月前 N 筆不抽成多給老師的部分。 */
  promoBonus: number;
  deferredItems: RecognitionItem[];
  carriedItems: RecognitionItem[];
}

/**
 * 薪資 ↔ 金流對帳：本月收款 − 遞延 + 前期轉入 − 退款 = 本月認列（row.earnings）。
 * 只用 recognitionSchedule 推導，不另立計價規則。
 */
export function payrollReconciliation(
  splits: PayrollSplit[], txs: PayrollTx[], subCycle: Record<string, string>,
  expertId: string, month: string, earnings: number, promoBonus = 0,
): PayrollReconciliation {
  const txMap = new Map(txs.map((t) => [t.id, t]));
  let cashIn = 0, deferred = 0, carriedIn = 0;
  const deferredItems: RecognitionItem[] = [], carriedItems: RecognitionItem[] = [];
  for (const s of splits) {
    if (s.expert_id !== expertId) continue;
    const t = txMap.get(s.transaction_id);
    if (!t) continue;
    const st = String(t.status);
    if (st !== 'paid' && st !== 'refunded') continue;
    const paidIso = t.paid_at || t.created_at;
    const exp = payrollAmounts(s, t).expert;
    const paidMonth = taipeiMonth(paidIso);
    const cycle = t.subscription_id ? subCycle[t.subscription_id] : undefined;
    const full = recognitionSchedule(t.id, t.subscription_id, paidIso, exp, cycle);
    if (paidMonth === month) {
      cashIn += exp;
      for (const it of full) if (taipeiMonth(it.end_at) > month) { deferred += it.amount; deferredItems.push(it); }
    } else if (paidMonth < month) {
      for (const it of full) if (taipeiMonth(it.end_at) === month) { carriedIn += it.amount; carriedItems.push(it); }
    }
  }
  cashIn = r2(cashIn); deferred = r2(deferred); carriedIn = r2(carriedIn);
  return { cashIn, deferred, carriedIn, promoBonus: r2(promoBonus), refundDropped: r2(cashIn - deferred + carriedIn + promoBonus - earnings), deferredItems, carriedItems };
}

export function computePayroll(
  splits: PayrollSplit[],
  txs: PayrollTx[],
  refundAt: Record<string, string>,
  subUser: Record<string, string>,
  locks: PayoutLock[],
  upToMonth: string,
  subCycle: Record<string, string> = {},
  promo: MonthlyPromo | null = null,
): Record<string, Record<string, PayrollRow>> {
  const lockMap = new Map<string, PayoutLock>();
  for (const l of locks) if (l.status === 'paid') lockMap.set(`${l.expert_id}|${l.period_month}`, l);

  type Acc = { earnings: number; net: number; platform: number; tx: Set<string>; users: Set<string>; items: RecognitionItem[] };
  const acc = new Map<string, Map<string, Acc>>();
  const get = (e: string, m: string) => {
    let em = acc.get(e); if (!em) acc.set(e, (em = new Map()));
    let a = em.get(m); if (!a) em.set(m, (a = { earnings: 0, net: 0, platform: 0, tx: new Set(), users: new Set(), items: [] }));
    return a;
  };

  // 金流商負額退款：依同訂閱最近一筆已付款原交易。
  const splitTx = new Set(splits.filter((s) => s.expert_id).map((s) => s.transaction_id));
  const providerRefund = new Map<string, { at: string; amount: number }>();
  for (const t of txs) {
    if (String(t.status) !== 'refunded' || !(Number(t.amount) < 0) || !t.subscription_id || splitTx.has(t.id)) continue;
    const rAt = t.paid_at || t.created_at;
    const orig = txs
      .filter((o) => o.subscription_id === t.subscription_id && String(o.status) === 'paid' && splitTx.has(o.id)
        && new Date(o.paid_at || o.created_at) <= new Date(rAt))
      .sort((a, b) => (b.paid_at || b.created_at).localeCompare(a.paid_at || a.created_at))[0];
    if (!orig) continue;
    const prev = providerRefund.get(orig.id);
    providerRefund.set(orig.id, { at: prev && prev.at < rAt ? prev.at : rAt, amount: (prev?.amount ?? 0) + Math.abs(Number(t.amount)) });
  }
  const txMap = new Map(txs.map((t) => [t.id, t]));
  const itemNet = new Map<RecognitionItem, number>();

  for (const s of splits) {
    if (!s.expert_id) continue;
    const t = txMap.get(s.transaction_id);
    if (!t) continue;
    const st = String(t.status);
    if (st !== 'paid' && st !== 'refunded') continue;
    const paidIso = t.paid_at || t.created_at;
    const amounts = payrollAmounts(s, t);
    const exp = amounts.expert;
    const cycle = t.subscription_id ? subCycle[t.subscription_id] : undefined;
    const { n } = cycleInstallments(cycle);
    let cutoff: string | null = null, keep = 0;
    if (st === 'refunded') {
      cutoff = refundAt[t.id] || paidIso;
    } else {
      const pr = providerRefund.get(t.id);
      if (pr) {
        cutoff = pr.at;
        const base = Math.abs(Number(t.amount) || 0);
        const matured = Array.from({ length: n }, (_, i) => addMonthsTaipei(paidIso, i + 1)).filter((e) => new Date(e) <= new Date(pr.at)).length;
        const unmaturedBase = base * (n - matured) / n;
        keep = unmaturedBase > 0 ? Math.max(0, 1 - pr.amount / unmaturedBase) : 0;
      }
    }
    const items = recognitionSchedule(t.id, t.subscription_id, paidIso, exp, cycle, cutoff, keep);
    const ratio = exp ? 1 / exp : 0;
    const netSchedule = t.payroll_net === undefined ? null : new Map(
      recognitionSchedule(t.id, t.subscription_id, paidIso, amounts.net, cycle, cutoff, keep).map((it) => [it.k, it.amount]),
    );
    for (const it of items) {
      const month = taipeiMonth(it.end_at);
      if (lockMap.has(`${s.expert_id}|${month}`)) { get(s.expert_id, month); continue; }
      const a = get(s.expert_id, month);
      a.earnings += it.amount;
      const net = netSchedule?.get(it.k) ?? amounts.net * it.amount * ratio;
      a.net += net;
      a.platform += netSchedule ? net - it.amount : amounts.platform * it.amount * ratio;
      a.tx.add(t.id);
      const u = t.subscription_id ? subUser[t.subscription_id] : undefined;
      a.users.add(u || t.id);
      a.items.push(it);
      if (promo) itemNet.set(it, net);
    }
  }

  // 每月薪資前 N 筆不抽成：依付款時間排序，該期老師拿淨收全額。
  if (promo) {
    for (const months of acc.values()) for (const a of months.values()) {
      const elig = a.items.filter((it) => !promo.excludedTx.has(it.transaction_id))
        .sort((x, y) => x.paid_at.localeCompare(y.paid_at) || x.transaction_id.localeCompare(y.transaction_id) || x.k - y.k)
        .slice(0, promo.limit);
      for (const it of elig) {
        const full = r2(itemNet.get(it) ?? it.amount);
        const delta = full - it.amount;
        it.base_amount = it.amount; it.amount = full; it.free = true;
        a.earnings += delta; a.platform -= delta;
      }
    }
  }

  for (const l of lockMap.values()) get(l.expert_id, l.period_month);

  const out: Record<string, Record<string, PayrollRow>> = {};
  for (const [expert, months] of acc) {
    const keys = [...months.keys()].sort();
    if (!keys.length) continue;
    out[expert] = {};
    let carry = 0;
    let m = keys[0];
    const end = upToMonth > keys[keys.length - 1] ? upToMonth : keys[keys.length - 1];
    while (m <= end) {
      const a = months.get(m);
      const lock = lockMap.get(`${expert}|${m}`);
      let row: PayrollRow;
      if (lock) {
        row = {
          expert_id: expert, month: m, earnings: Number(lock.earnings), net: Number(lock.net),
          platform_amount: Number(lock.platform_amount), tx_count: lock.tx_count, student_count: lock.student_count,
          clawback: Number(lock.clawback), clawbackItems: lock.clawback_items ?? [], carry_in: Number(lock.carry_in),
          amount: Number(lock.amount), locked: true, paid_at: lock.paid_at, items: lock.recognition_items ?? [],
        };
      } else {
        const earnings = r2(a?.earnings ?? 0);
        row = {
          expert_id: expert, month: m, earnings, net: r2(a?.net ?? 0), platform_amount: r2(a?.platform ?? 0),
          tx_count: a?.tx.size ?? 0, student_count: a?.users.size ?? 0, clawback: 0,
          clawbackItems: [], carry_in: r2(carry), amount: r2(earnings + carry),
          locked: false, paid_at: null, items: (a?.items ?? []).sort((x, y) => x.end_at.localeCompare(y.end_at)),
        };
      }
      out[expert][m] = row;
      carry = row.amount < 0 ? row.amount : 0;
      m = nextMonth(m);
    }
  }
  return out;
}
