import { useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { supabase } from '@/integrations/supabase/client';
import type { AssetClass } from '@/lib/asset';
import { isImportable } from '@/lib/plaid/journalImport';
import { buildScreenshotCandidates, mergeScreenshotImport } from '@/lib/journalScreenshotImport';
import type { TradeDraft } from './types';

interface Props {
  expertId?: string;
  assetClass: AssetClass;
  openPositions: { symbol: string; quantity: number }[];
  trades: TradeDraft[];
  setTrades: (next: TradeDraft[]) => void;
}
interface EditRow { id: string; symbol: string; quantity: string; unitCost: string; checked: boolean; needsReview: boolean; reason?: string }

const MAX_IMAGES = 4;
const MAX_SIDE = 1800;
const ERR: Record<string, string> = {
  bad_image: '圖片格式不支援，請用 JPG、PNG 或 WebP。', image_too_large: '圖片太大，請重新截圖。',
  rate_limited: '辨識次數太頻繁，請一分鐘後再試。', ai_credits: 'AI 額度不足，請聯絡管理員。', ai_busy: 'AI 忙碌中，請稍後再試。',
  FORBIDDEN: '只有老師本人可以使用。', FORBIDDEN_ADMIN: '只有老師本人可以使用。', UNAUTHENTICATED: '請重新登入。',
};
const STATUS: Record<string, string> = {
  new: '新持倉：預填買進與成本', diff: '股數與帳本不同：只填股數差，方向與價格請自行填寫', match: '與帳本一致，不需帶入',
  ledger_only: '帳本有、截圖沒有（請自行判斷是否已出場）', in_editor: '已在本次週記中', unsupported: '無法帶入',
};
const fmt = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 6 });

/** Downscales in the browser so only a compact JPEG leaves the device; nothing is uploaded to storage. */
async function toDataUrl(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('bad_image')); i.src = url;
    });
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale); canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.88);
  } finally { URL.revokeObjectURL(url); }
}

/** Reads a brokerage positions screenshot and pre-fills editor rows after the teacher checks them. */
export function ScreenshotImportPanel({ expertId, assetClass, openPositions, trades, setTrades }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState<EditRow[] | null>(null);
  const [notice, setNotice] = useState('');

  const candidates = useMemo(() => buildScreenshotCandidates(
    (rows || []).map((r) => ({ symbol: r.symbol, quantity: Number(r.quantity), unitCost: Number(r.unitCost) })),
    openPositions, trades, assetClass,
  ), [rows, openPositions, trades, assetClass]);
  const bySymbol = useMemo(() => new Map(candidates.map((c) => [c.symbol, c])), [candidates]);
  const picks = (rows || []).filter((r) => r.checked).map((r) => bySymbol.get(r.symbol.trim().toUpperCase())).filter((c) => c && isImportable(c)) as typeof candidates;
  const ledgerOnly = candidates.filter((c) => c.status === 'ledger_only');

  if (assetClass !== 'us_stock' || !expertId) return null;

  const recognise = async (files: File[]) => {
    const all = files.filter((f) => f.type.startsWith('image/'));
    const imgs = all.slice(0, MAX_IMAGES);
    if (!imgs.length) return;
    const skipped = all.length > MAX_IMAGES ? `一次最多 ${MAX_IMAGES} 張，只辨識了前 ${MAX_IMAGES} 張，其餘 ${all.length - MAX_IMAGES} 張未讀取。` : '';
    setBusy(true); setNotice(skipped);
    try {
      const images = await Promise.all(imgs.map(toDataUrl));
      const { data, error } = await supabase.functions.invoke('journal-holdings-ocr', { body: { expert_id: expertId, images } });
      if (error || data?.error) {
        let code = data?.error as string | undefined;
        if (!code && (error as any)?.context?.json) code = (await (error as any).context.json().catch(() => null))?.error;
        throw new Error(ERR[code || ''] || '辨識失敗，請再試一次。');
      }
      if (!data.is_positions_screen || !data.rows?.length) { setRows(null); setNotice('找不到持倉，請確認截圖是券商的持倉畫面。'); return; }
      setRows(data.rows.map((r: any, i: number) => ({
        id: `${Date.now()}-${i}`, symbol: r.symbol, quantity: r.quantity == null ? '' : String(r.quantity),
        unitCost: r.unitCost == null ? '' : String(r.unitCost), checked: !r.needsReview, needsReview: !!r.needsReview, reason: r.reason,
      })));
    } catch (e) {
      toast.error(e instanceof Error && e.message !== 'bad_image' ? e.message : ERR.bad_image);
    } finally { setBusy(false); if (fileRef.current) fileRef.current.value = ''; }
  };
  const patch = (id: string, p: Partial<EditRow>) => setRows((prev) => (prev || []).map((r) => (r.id === id ? { ...r, ...p } : r)));

  return (
    <Card data-testid="screenshot-import">
      <CardContent className="p-4 space-y-3">
        <div
          className="flex items-center justify-between gap-2 flex-wrap rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
          tabIndex={0}
          onPaste={(e) => { const f = Array.from(e.clipboardData.files); if (f.length) { e.preventDefault(); recognise(f); } }}
        >
          <div className="min-w-0">
            <p className="text-sm font-bold">帳戶截圖帶入持倉</p>
            <p className="text-xs text-muted-foreground">上傳或貼上券商持倉截圖（最多 {MAX_IMAGES} 張），核對後才帶入週記。截圖不會保存，帳號與餘額不會被讀取。</p>
          </div>
          <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden data-testid="screenshot-input"
            onChange={(e) => recognise(Array.from(e.target.files || []))} />
          <Button size="sm" variant="outline" disabled={busy} onClick={() => fileRef.current?.click()}>
            {busy ? '辨識中…' : rows ? '重新上傳' : '上傳帳戶截圖'}
          </Button>
        </div>
        {notice && <p className="text-sm text-foreground" data-testid="screenshot-notice">{notice}</p>}
        {rows && (
          <>
            <div className="divide-y text-sm" data-testid="screenshot-rows">
              {rows.map((r) => {
                const c = bySymbol.get(r.symbol.trim().toUpperCase());
                const can = !!c && isImportable(c);
                return (
                  <div key={r.id} className="py-2 space-y-1" data-status={c?.status} data-symbol={r.symbol}>
                    <div className="flex items-center gap-2">
                      <Checkbox checked={r.checked && can} disabled={!can} onCheckedChange={(v) => patch(r.id, { checked: !!v })} aria-label={`帶入 ${r.symbol}`} />
                      <Input className="h-8 w-24 font-bold uppercase" value={r.symbol} aria-label="代號" onChange={(e) => patch(r.id, { symbol: e.target.value.toUpperCase() })} />
                      <Input className="h-8 w-24" inputMode="decimal" value={r.quantity} aria-label="股數" onChange={(e) => patch(r.id, { quantity: e.target.value })} />
                      <Input className="h-8 w-24" inputMode="decimal" value={r.unitCost} aria-label="單位成本" onChange={(e) => patch(r.id, { unitCost: e.target.value })} />
                    </div>
                    <p className="text-xs text-muted-foreground pl-6">
                      {c?.status === 'unsupported'
                        ? <span className="font-bold text-foreground">請修正：{c.reason || r.reason || '無法帶入'}</span>
                        : <>
                          {r.needsReview && <span className="font-bold text-foreground">請核對後再勾選{/不一致|把握/.test(r.reason || '') ? `：${r.reason!.replace(/，請核對$/, '')}` : ''}　</span>}
                          帳本 {fmt(c?.ledgerQty || 0)} 股・{STATUS[c?.status || 'unsupported']}
                        </>}
                    </p>
                  </div>
                );
              })}
            </div>
            <p className="text-xs text-muted-foreground">欄位依序為：代號、股數、單位成本（美元）。可直接修改。</p>
            {ledgerOnly.length > 0 && (
              <p className="text-xs text-muted-foreground">帳本有、截圖沒有：{ledgerOnly.map((c) => `${c.symbol}（${fmt(c.ledgerQty)} 股）`).join('、')}。不會自動產生出場，請自行判斷。</p>
            )}
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => setRows(null)}>清除</Button>
              <Button size="sm" disabled={picks.length === 0} data-testid="screenshot-apply"
                onClick={() => { setTrades(mergeScreenshotImport(trades, picks, assetClass)); toast.success(`已帶入 ${picks.length} 檔，請核對後再發布`); }}>
                帶入週記（{picks.length}）
              </Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
