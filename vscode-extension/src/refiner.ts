import {
  normalizeTaskTitle,
  refineLocally,
  type TaskContext,
} from '../../shared/localRefiner';

export type IdeAiProvider = 'local' | 'gemini' | 'openai' | 'anthropic';

export interface IdeRefinedOutput {
  title: string;
  description: string;
  provider: IdeAiProvider;
}

const SYSTEM_PROMPT = `You are a senior software engineer converting rough developer notes, stack traces, or TODO comments into clean GitHub Issues.
Return strictly valid JSON with "title" (concise imperative engineering title <=72 chars, no trailing period) and "description" (concise Markdown with Summary, Details, and verifiable Acceptance Criteria). Preserve exact symbols, endpoints, and file paths without inventing fake details.`;

function extractJson(raw: string): { title?: string; description?: string } {
  const fenced = raw.trim().match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : raw.trim();
  const s = candidate.indexOf('{');
  const e = candidate.lastIndexOf('}');
  return JSON.parse(s !== -1 && e !== -1 ? candidate.slice(s, e + 1) : candidate) as {
    title?: string;
    description?: string;
  };
}

function buildPrompt(rawInput: string, context?: TaskContext): string {
  const parts = [`Rough task input:\n"""\n${rawInput.trim()}\n"""`];
  if (context?.branch) parts.push(`Git branch: ${context.branch}`);
  if (context?.selectionLocation) parts.push(`File location: ${context.selectionLocation}`);
  if (context?.files?.length) parts.push(`Modified files: ${context.files.join(', ')}`);
  return parts.join('\n');
}

export async function refineInIde(params: {
  rawInput: string;
  provider: IdeAiProvider;
  apiKey?: string;
  context?: TaskContext;
}): Promise<IdeRefinedOutput> {
  const { rawInput, provider, apiKey, context } = params;
  const key = apiKey?.trim();

  if (!key || provider === 'local') {
    const local = refineLocally(rawInput, context);
    return {
      title: local.title,
      description: local.description,
      provider: 'local',
    };
  }

  const prompt = buildPrompt(rawInput, context);

  if (provider === 'gemini') {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(key)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.2, responseMimeType: 'application/json' },
        }),
      },
    );
    if (!res.ok) throw new Error(`Gemini error (${res.status})`);
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const parsed = extractJson(data.candidates?.[0]?.content?.parts?.[0]?.text || '');
    if (!parsed.title || !parsed.description) throw new Error('Incomplete Gemini response');
    return {
      title: normalizeTaskTitle(parsed.title, rawInput),
      description: parsed.description.trim(),
      provider: 'gemini',
    };
  }

  if (provider === 'openai') {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: prompt },
        ],
      }),
    });
    if (!res.ok) throw new Error(`OpenAI error (${res.status})`);
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const parsed = extractJson(data.choices?.[0]?.message?.content || '');
    if (!parsed.title || !parsed.description) throw new Error('Incomplete OpenAI response');
    return {
      title: normalizeTaskTitle(parsed.title, rawInput),
      description: parsed.description.trim(),
      provider: 'openai',
    };
  }

  if (provider === 'anthropic') {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'claude-3-5-haiku-latest',
        max_tokens: 700,
        temperature: 0.2,
        system: SYSTEM_PROMPT,
        messages: [{ role: 'user', content: `${prompt}\n\nReturn ONLY JSON.` }],
      }),
    });
    if (!res.ok) throw new Error(`Anthropic error (${res.status})`);
    const data = (await res.json()) as { content?: Array<{ type?: string; text?: string }> };
    const parsed = extractJson(data.content?.find((c) => c.type === 'text')?.text || '');
    if (!parsed.title || !parsed.description) throw new Error('Incomplete Anthropic response');
    return {
      title: normalizeTaskTitle(parsed.title, rawInput),
      description: parsed.description.trim(),
      provider: 'anthropic',
    };
  }

  const fallback = refineLocally(rawInput, context);
  return { title: fallback.title, description: fallback.description, provider: 'local' };
}
