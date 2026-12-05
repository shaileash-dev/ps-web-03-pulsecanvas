/**
 * Unified LLM helper for server-side board summarization and handwriting OCR.
 * Reads API keys strictly from server environment variables (`GEMINI_API_KEY` / `OPENAI_API_KEY`)
 * and never exposes key material in errors or responses.
 */

export interface VisionClusterInput {
  id: string;
  imageDataUrl: string;
}

export interface VisionOcrResult {
  usedLlm: boolean;
  results: Array<{ id: string; text: string }>;
}

export interface SummaryLlmResult {
  usedLlm: boolean;
  headline?: string;
  overview?: string;
  actionItems?: string[];
}

async function callGeminiJson(
  parts: Array<Record<string, unknown>>,
  timeoutMs: number
): Promise<unknown | null> {
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (!geminiKey) return null;

  try {
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(
        geminiKey
      )}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: { responseMimeType: 'application/json' },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      }
    );
    if (!resp.ok) return null;

    const data = (await resp.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

async function callOpenAiJson(
  content: string | Array<Record<string, unknown>>,
  timeoutMs: number
): Promise<unknown | null> {
  const openaiKey = process.env.OPENAI_API_KEY?.trim();
  if (!openaiKey) return null;

  try {
    const resp = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${openaiKey}`,
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        response_format: { type: 'json_object' },
        messages: [{ role: 'user', content }],
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!resp.ok) return null;

    const data = (await resp.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = data.choices?.[0]?.message?.content;
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

export async function recognizePenWithLlm(
  clusters: VisionClusterInput[]
): Promise<VisionOcrResult> {
  if (clusters.length === 0) {
    return { usedLlm: false, results: [] };
  }

  const instruction =
    'Transcribe any handwritten words or short labels in each numbered whiteboard crop. ' +
    'Return strict JSON `{ "results": [{ "id": string, "text": string }] }`. ' +
    'Use concise transcribed text if legible, or "" for plain drawings/arrows.';

  const geminiParts: Array<Record<string, unknown>> = [{ text: instruction }];
  const openAiContent: Array<Record<string, unknown>> = [{ type: 'text', text: instruction }];

  for (const cl of clusters) {
    const b64 = cl.imageDataUrl.split(',')[1] || '';
    geminiParts.push({ text: `Cluster ID: ${cl.id}` });
    geminiParts.push({ inlineData: { mimeType: 'image/png', data: b64 } });
    openAiContent.push({ type: 'text', text: `Cluster ID: ${cl.id}` });
    openAiContent.push({ type: 'image_url', image_url: { url: cl.imageDataUrl } });
  }

  const parsedRaw =
    (await callGeminiJson(geminiParts, 7000)) ?? (await callOpenAiJson(openAiContent, 7000));

  if (!parsedRaw || typeof parsedRaw !== 'object') {
    return { usedLlm: false, results: [] };
  }

  const rows = (parsedRaw as { results?: unknown }).results;
  if (!Array.isArray(rows)) {
    return { usedLlm: false, results: [] };
  }

  return {
    usedLlm: true,
    results: rows
      .filter(
        (r): r is { id: string; text: string } =>
          Boolean(r) &&
          typeof (r as { id?: unknown }).id === 'string' &&
          typeof (r as { text?: unknown }).text === 'string'
      )
      .map((r) => ({ id: r.id, text: r.text.trim().slice(0, 160) })),
  };
}

export async function summarizeBoardWithLlm(payload: unknown): Promise<SummaryLlmResult> {
  const prompt =
    'Summarize this collaborative visual workspace JSON into strict JSON with keys ' +
    '`headline` (string, max 14 words), `overview` (string, 2 crisp sentences), and ' +
    '`actionItems` (array of up to 6 concise strings). Workspace data:\n' +
    JSON.stringify(payload).slice(0, 6000);

  const parsedRaw =
    (await callGeminiJson([{ text: prompt }], 6000)) ?? (await callOpenAiJson(prompt, 6000));

  if (!parsedRaw || typeof parsedRaw !== 'object') {
    return { usedLlm: false };
  }

  const parsed = parsedRaw as {
    headline?: unknown;
    overview?: unknown;
    actionItems?: unknown;
  };
  if (typeof parsed.overview !== 'string' || !parsed.overview.trim()) {
    return { usedLlm: false };
  }

  return {
    usedLlm: true,
    headline: typeof parsed.headline === 'string' ? parsed.headline.trim() : undefined,
    overview: parsed.overview.trim(),
    actionItems: Array.isArray(parsed.actionItems)
      ? parsed.actionItems.filter((a): a is string => typeof a === 'string').slice(0, 8)
      : undefined,
  };
}
