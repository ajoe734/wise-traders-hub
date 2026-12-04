import { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Sparkles, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { useImageRestyle } from '@/hooks/admin/useImageRestyle';
import { imageSources, isRestylableUpload, replaceImageSource } from '@/lib/imageRestyle';

const NONE: string[] = [];
interface Props {
  expertId?: string;
  html: string;
  onChange: (html: string) => void;
  newImages?: string[];
}
/** Suggestions belong to one editor, never to a saved journal or a financial ledger. */
export function ImageRestylePanel({ expertId, html, onChange, newImages = NONE }: Props) {
  const restyle = useImageRestyle(expertId);
  const latest = useRef({ html, onChange, expertId }); latest.current = { html, onChange, expertId };
  const [marked, setMarked] = useState<Record<string, boolean>>({});
  const [accepting, setAccepting] = useState<string | null>(null);
  const seenUploads = useRef(new Set<string>());
  useEffect(() => { seenUploads.current.clear(); }, [expertId]);
  const sources = useMemo(() => imageSources(html), [html]);
  useEffect(() => {
    newImages.forEach((src) => {
      if (seenUploads.current.has(src)) return;
      seenUploads.current.add(src); restyle.prepare(src);
    });
  }, [newImages, restyle.prepare]);
  const rows = sources.filter((src) => expertId && isRestylableUpload(src, expertId));
  // An accepted image no longer occurs as oldSrc; keep its entry for undo while the newSrc is present.
  const accepted = restyle.items.filter((i) => i.status === 'accepted' && i.newSrc && sources.includes(i.newSrc));
  if (!rows.length && !accepted.length) return null;

  const accept = async (src: string) => {
    if (accepting) return;
    const id = expertId; setAccepting(src);
    try {
      const url = await restyle.materialize(src);
      if (!url || latest.current.expertId !== id || !imageSources(latest.current.html).includes(src)) return;
      latest.current.onChange(replaceImageSource(latest.current.html, src, url));
      restyle.update(src, { status: 'accepted' });
    } catch { toast.error('新圖儲存失敗，原圖保持不變；請再試一次。'); }
    finally { setAccepting(null); }
  };

  return <div className="space-y-3 border-t pt-3" data-testid="image-restyle-panel">
    {rows.map((src) => {
      const item = restyle.items.find((i) => i.oldSrc === src);
      const busy = item?.status === 'working' || item?.status === 'queued';
      const ready = item?.status === 'ready' && item.newSrc;
      return <section key={src} className="space-y-2 border-b pb-3 last:border-b-0" data-testid="image-suggestion" data-src={src} data-state={item?.status || 'idle'}>
        {ready ? <>
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-bold text-foreground">{item.how === 'redraw' ? '重畫版' : item.how === 'frame' ? '統一相框版' : 'AI 統一風格版'}</p>
            {item.how === 'frame' && <span className="text-xs text-muted-foreground">文字與數字原樣保留</span>}
            {item.how === 'redraw' && <span className="text-xs text-muted-foreground">數字已與原圖核對，標記位置請對照原圖</span>}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <figure className="min-w-0 space-y-1"><figcaption className="text-xs text-muted-foreground">原圖</figcaption><a href={src} target="_blank" rel="noopener noreferrer" aria-label="檢視原圖"><img src={src} alt="原圖" className="w-full h-auto max-h-72 object-contain" /></a></figure>
            <figure className="min-w-0 space-y-1"><figcaption className="text-xs text-muted-foreground">新圖</figcaption><a href={item.newSrc} target="_blank" rel="noopener noreferrer" aria-label="檢視新圖"><img src={item.newSrc} alt="新圖" className="w-full h-auto max-h-72 object-contain" /></a></figure>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            {item.how === 'redraw' && <Button type="button" size="sm" variant="ghost" disabled={!!accepting} onClick={() => { restyle.update(src, { status: 'kept' }); restyle.prepare(src, true); }}>改用相框版</Button>}
            <Button type="button" size="sm" variant="outline" disabled={!!accepting} onClick={() => restyle.update(src, { status: 'kept' })}>保留原圖</Button>
            <Button type="button" size="sm" disabled={!!accepting} onClick={() => accept(src)}>{accepting === src && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}換成新圖</Button>
          </div>
        </> : <div className="flex flex-wrap items-center gap-2">
          <img src={src} alt="待處理圖片" className="h-12 w-16 object-contain shrink-0" />
          {busy ? <p role="status" className="text-xs text-muted-foreground flex items-center gap-1"><Loader2 className="h-3 w-3 animate-spin" />{item.status === 'queued' ? '等待處理…' : '正在準備新圖…'}</p> : <>
            {item?.status === 'kept' && <span className="text-xs text-muted-foreground">已保留原圖</span>}
            <label className="flex items-center gap-1.5 text-xs"><Checkbox checked={!!marked[src]} onCheckedChange={(v) => setMarked((m) => ({ ...m, [src]: !!v }))} />數據截圖</label>
            <Button type="button" size="sm" variant="outline" onClick={() => restyle.prepare(src, !!marked[src])}><Sparkles className="mr-1 h-3 w-3" />統一風格</Button>
            {item?.error && <p className="w-full text-xs text-foreground">{item.error}</p>}
          </>}
        </div>}
      </section>;
    })}
    {accepted.map((i) => <div key={i.oldSrc} className="flex flex-wrap items-center gap-2" data-testid="accepted-image">
      <img src={i.newSrc} alt="已替換圖片" className="h-12 w-16 object-contain" />
      <span className="text-xs text-muted-foreground">已換成新圖</span>
      <Button type="button" size="sm" variant="ghost" onClick={() => {
        if (!i.newSrc) return;
        latest.current.onChange(replaceImageSource(latest.current.html, i.newSrc, i.oldSrc));
        restyle.update(i.oldSrc, { status: 'ready' });
      }}><Undo2 className="mr-1 h-3 w-3" />復原原圖</Button>
    </div>)}
  </div>;
}
