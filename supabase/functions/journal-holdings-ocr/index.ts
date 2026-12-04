// AUTH: user  老師本人或管理員：辨識帳戶持倉截圖，只回傳代號／股數／單位成本供週記編輯器預填；不存圖、不寫資料庫
import { z } from 'npm:zod@3.23.8';
import { corsHeaders } from '../_shared/cors.ts';
import { requireExpertOwnerOrAdmin } from '../_shared/adminGuard.ts';
import { AuthError, requireCaller } from '../_shared/authGuard.ts';
import { responsesJson, GatewayError } from '../_shared/articleAiGateway.ts';
import {
  OCR_MAX_IMAGES, OCR_INSTRUCTIONS, OCR_SCHEMA, checkImageDataUrl, cleanOcrRows, rateLimitHit, type OcrModelRow,
} from '../_shared/holdingsOcrCore.ts';

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

const Body = z.object({
  expert_id: z.string().uuid(),
  images: z.array(z.string().max(6_000_000)).min(1).max(OCR_MAX_IMAGES),
});

// Per-instance limiter: enough to stop accidental loops; not a billing guarantee.
const hitsByExpert = new Map<string, number[]>();

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  try {
    await requireCaller(req);
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return json({ error: 'invalid_input', details: parsed.error.flatten().fieldErrors }, 400);
    const { expert_id, images } = parsed.data;
    await requireExpertOwnerOrAdmin(req, expert_id);
    for (const img of images) {
      const chk = checkImageDataUrl(img);
      if (!chk.ok) return json({ error: chk.error }, 400);
    }
    const rl = rateLimitHit(hitsByExpert.get(expert_id) || [], Date.now());
    hitsByExpert.set(expert_id, rl.hits);
    if (rl.blocked) return json({ error: 'rate_limited' }, 429);

    const apiKey = Deno.env.get('LOVABLE_API_KEY');
    if (!apiKey) return json({ error: 'ai_not_configured' }, 500);
    const out = await responsesJson<{ is_positions_screen: boolean; rows: OcrModelRow[] }>(apiKey, {
      instructions: OCR_INSTRUCTIONS,
      content: [
        { type: 'input_text', text: '請擷取這些截圖中的持倉。' },
        ...images.map((image_url) => ({ type: 'input_image', image_url, detail: 'high' })),
      ],
      schemaName: 'brokerage_positions', schema: OCR_SCHEMA as unknown as Record<string, unknown>,
    });
    const rows = out.is_positions_screen ? cleanOcrRows(out.rows) : [];
    return json({ is_positions_screen: !!out.is_positions_screen && rows.length > 0, rows });
  } catch (e) {
    if (e instanceof AuthError) return json({ error: e.code }, e.status);
    if (e instanceof GatewayError) {
      return json({ error: e.status === 402 ? 'ai_credits' : e.status === 429 ? 'ai_busy' : 'ai_failed' }, e.status >= 400 && e.status < 600 ? e.status : 502);
    }
    console.error('journal-holdings-ocr error', e instanceof Error ? e.name : 'unknown');
    return json({ error: 'internal' }, 500);
  }
});
