import { describe, expect, it } from 'vitest';
import { computePayroll, payrollIncomeBasis, payrollReconciliation } from './expertPayroll';
import { preparePayrollData } from './payrollStatement';
import { buildPayrollExportRows } from './payrollExport';

function input(cycle = 'monthly', amount = 799, count = 1) {
  return preparePayrollData({
    splits: Array.from({ length: count }, (_, i) => ({ transaction_id: `t${String(i).padStart(2, '0')}`, expert_id: 'E', expert_amount: amount / 2, net: amount, platform_amount: amount / 2 })),
    txs: Array.from({ length: count }, (_, i) => ({ id: `t${String(i).padStart(2, '0')}`, status: 'paid', paid_at: '2026-09-01T00:00:00Z', created_at: '2026-09-01T00:00:00Z', subscription_id: 's', amount })),
    subs: [{ id: 's', user_id: 'u', billing_cycle: cycle, plan_id: 'p' }], experts: [], locks: [], refundLogs: [], profiles: [], plans: [],
  });
}
function calculate(d: ReturnType<typeof input>) {
  return computePayroll(d.splits, d.txs, d.refundAt, d.subUser, d.locks, '2027-09', d.subCycle, { limit: 20, excludedTx: d.excludedTx });
}
describe('薪資扣費收入基準', () => {
  it('月繳799收入基数750，前20筆不抽成拿750', () => {
    expect(payrollIncomeBasis(799, 'monthly')).toBe(750);
    const r = calculate(input()).E['2026-10'];
    expect(r.net).toBe(750); expect(r.amount).toBe(750); expect(r.platform_amount).toBe(0);
  });
  it('年繳7990每期625、12期合計7500', () => {
    const rows = Object.values(calculate(input('yearly', 7990)).E);
    expect(rows).toHaveLength(12);
    for (const r of rows) { expect(r.net).toBe(625); expect(r.amount).toBe(625); }
    expect(rows.reduce((sum, r) => sum + r.amount, 0)).toBe(7500);
  });
  it('第21筆依原50%分潤，基數750、老師375', () => {
    const r = calculate(input('monthly', 799, 21)).E['2026-10'];
    expect(r.items[20].amount).toBe(375); expect(r.items[20].free).toBeUndefined();
    expect(r.amount).toBe(20 * 750 + 375);
  });
  it('其他價位、優惠實收及未知週期不套用', () => {
    expect(payrollIncomeBasis(1980, 'monthly')).toBeUndefined();
    expect(payrollIncomeBasis(19800, 'yearly')).toBeUndefined();
    expect(payrollIncomeBasis(750, 'monthly')).toBeUndefined();
    expect(payrollIncomeBasis(799, undefined)).toBeUndefined();
    expect(calculate(input('monthly', 1980)).E['2026-10'].amount).toBe(1980);
  });
  it('年繳退款只取消未成熟期，成熟期保持625', () => {
    const d = input('yearly', 7990);
    d.txs[0].status = 'refunded'; d.refundAt.t00 = '2026-11-15T00:00:00Z';
    expect(Object.values(calculate(d).E).reduce((sum, r) => sum + r.amount, 0)).toBe(1250);
  });
  it('年繳原分潤有尾差仍全部12期625，平台為正零', () => {
    const d = input('yearly', 7990);
    d.splits[0].expert_amount = 3600; d.splits[0].platform_amount = 4390;
    const rows = Object.values(calculate(d).E);
    expect(rows).toHaveLength(12);
    for (const r of rows) { expect(r.amount).toBe(625); expect(r.net).toBe(625); expect(Object.is(r.platform_amount, -0)).toBe(false); }
  });
  it('獨立部分退款只縮減未成熟基數，成熟期625不變', () => {
    const d = input('yearly', 7990);
    d.txs.push({ ...d.txs[0], id: 'refund', status: 'refunded', paid_at: '2026-11-15T00:00:00Z', created_at: '2026-11-15T00:00:00Z', amount: -3995, payroll_net: undefined });
    const r = calculate(d).E;
    expect(r['2026-10'].amount).toBe(625); expect(r['2026-11'].amount).toBe(625);
    expect(r['2026-12'].amount).toBe(250);
  });
  it('薪資對帳用相同扣費基数，不把費用誤算退款', () => {
    const d = input(); const r = calculate(d).E['2026-10'];
    const rc = payrollReconciliation(d.splits, d.txs, d.subCycle, 'E', r.month, r.earnings, 375);
    expect(rc.carriedIn).toBe(375); expect(rc.refundDropped).toBe(0);
  });
  it('管理員與老師共用匯出讀同一金額625', () => {
    const r = calculate(input('yearly', 7990)).E['2026-10'];
    const ctx = { expertName: () => '彥愷', memberName: () => '會員', memberKey: () => 'u', planName: () => '修煉派', cycle: () => 'yearly', fmtDate: (s: string) => s };
    expect(buildPayrollExportRows([r], ctx)[1][7]).toBe(625);
    expect(buildPayrollExportRows([r], ctx).at(-1)?.[7]).toBe(625);
  });
  it('已發放金額與已保存明細不重算，舊快照無明細保持空', () => {
    const d = input();
    const saved = { transaction_id: 'old', subscription_id: 's', paid_at: '2026-09-01T00:00:00Z', end_at: '2026-10-01T00:00:00Z', k: 1, n: 1, amount: 799, cycleUnknown: false };
    d.locks.push({ expert_id: 'E', period_month: '2026-10', status: 'paid', paid_at: '2026-11-05T00:00:00Z', earnings: 799, amount: 799, net: 799, platform_amount: 0, clawback: 0, carry_in: 0, tx_count: 1, student_count: 1, recognition_items: [saved] });
    expect(calculate(d).E['2026-10'].amount).toBe(799);
    expect(calculate(d).E['2026-10'].items).toEqual([saved]);
    delete d.locks[0].recognition_items;
    expect(calculate(d).E['2026-10'].items).toEqual([]);
  });
});