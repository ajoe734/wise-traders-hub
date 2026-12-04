import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { ImageRestylePanel } from '@/components/admin/ImageRestylePanel';
import { supabase } from '@/integrations/supabase/client';
import { tidyToHtml, type TidyIn, type TidyOut, ARTICLE_AI_LIMITS } from '../../../supabase/functions/_shared/articleAiCore';
import type { ArticleBlock } from '@/lib/articleLayout';
import { Loader2, Wand2, Undo2 } from 'lucide-react';
import { toast } from 'sonner';

export function aiErrorMessage(code?: string): string {
  switch (code) {
    case 'quota_exceeded': return '今天的 AI 使用次數已用完，明天再試';
    case 'ai_credits': return 'AI 額度不足，請聯絡平台管理員';
    case 'guard_rejected': return '整理結果改到了你的文字，系統已擋下，內文維持原樣';
    case 'not_own_image': return '只能處理你自己上傳的圖片';
    case 'too_long': return '文章太長，請分段整理';
    case 'empty': return '內文沒有文字可整理';
    default: return 'AI 暫時無法處理，原圖原文都沒有變動';
  }
}

async function invokeAi<T>(fn: string, body: unknown): Promise<T> {
  const { data, error } = await supabase.functions.invoke(fn, { body });
  if (error) {
    let code: string | undefined;
    try { code = (await (error as any).context?.json?.())?.error; } catch { /* ignore */ }
    throw new Error(code || 'ai_failed');
  }
  return data as T;
}

interface Props {
  expertId?: string;
  body: string;
  blocks: ArticleBlock[];
  onBodyChange: (html: string) => void;
}

export function ArticleAiTools({ expertId, body, blocks, onBodyChange }: Props) {
  const [tidying, setTidying] = useState(false);
  const [undoBody, setUndoBody] = useState<string | null>(null);

  const tidy = async () => {
    if (!expertId) return;
    const imgs: Array<{ src: string; alt?: string }> = [];
    const input: TidyIn[] = blocks.flatMap((b): TidyIn[] => {
      if (b.type === 'img') { imgs.push({ src: b.src!, alt: b.alt }); return [{ type: 'img', ref: imgs.length - 1 }]; }
      return b.text.trim() ? [{ type: 'text', text: b.text }] : [];
    });
    if (!input.some((b) => b.type === 'text')) return toast.error(aiErrorMessage('empty'));
    setTidying(true);
    try {
      const r = await invokeAi<{ blocks: TidyOut[] }>('article-ai-tidy', { expert_id: expertId, blocks: input });
      setUndoBody(body);
      onBodyChange(tidyToHtml(r.blocks, imgs));
      toast.success('已整理排版，字詞完全沒變；不滿意可按「復原」');
    } catch (e: any) {
      toast.error(aiErrorMessage(e?.message));
    } finally { setTidying(false); }
  };

  return (
    <div className="space-y-3 rounded-lg border border-dashed p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="outline" disabled={tidying || !expertId} onClick={tidy}>
          {tidying ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Wand2 className="mr-1 h-4 w-4" />}一鍵整理排版
        </Button>
        {undoBody !== null && (
          <Button type="button" size="sm" variant="ghost" onClick={() => { onBodyChange(undoBody); setUndoBody(null); }}>
            <Undo2 className="mr-1 h-4 w-4" />復原
          </Button>
        )}
        <span className="text-xs text-muted-foreground">只調整大小標與段落，不改任何字。每天 {ARTICLE_AI_LIMITS.tidy} 次。</span>
      </div>

      <ImageRestylePanel expertId={expertId} html={body} onChange={onBodyChange} />
    </div>
  );
}
