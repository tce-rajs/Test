import {
  normalizeTaskTitle,
  refineLocally,
  suggestLabels,
  type TaskContext,
} from '../../shared/localRefiner.js';
import type { ResolvedConfig } from '../config.js';
import type { DeveloperIdentity, RefinedTask } from '../types.js';

export { refineLocally };

const SYSTEM_PROMPT = `You are a senior software engineer helping developers turn rough, informal task notes, TODOs, or error logs into clean, professional GitHub Issues.

Rules:
1. Preserve every concrete technical detail from the developer's input and workspace context (endpoints, files, symbols, errors, browsers, branch). Never invent fake file paths, stack traces, metrics, or requirements not implied by the input.
2. Output strictly valid JSON with two string fields: "title" and "description".
3. "title": Clear, imperative, action-oriented engineering title under 72 characters (e.g. "Fix JWT token expiry race condition on Safari mobile", "Add rate limiting to /api/upload endpoint"). No trailing period, no ticket prefix unless given.
4. "description": Concise, scannable Markdown with 2-3 short sections tailored to the task:
   - ### Summary (1-2 crisp sentences explaining the task or fix)
   - ### Details (bullet points capturing concrete scope, root cause, or changes mentioned)
   - ### Acceptance Criteria (2-3 brief verifiable checkboxes "- [ ] ..." only when actionable)
   Keep it concise and directly useful to a software team.`;

function extractJsonObject(rawText: string): { title?: string; description?: string } {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;

  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  const jsonSlice =
    firstBrace !== -1 && lastBrace !== -1 ? candidate.slice(firstBrace, lastBrace + 1) : candidate;

  return JSON.parse(jsonSlice) as { title?: string; description?: string };
}

function formatPromptContext(
  rawInput: string,
  developer: DeveloperIdentity,
  context?: TaskContext,
): string {
  const lines = [`Developer: ${developer.displayName} (@${developer.username})`];
  if (context?.branch) lines.push(`Git branch: ${context.branch}`);
  if (context?.selectionLocation) lines.push(`Code location: ${context.selectionLocation}`);
  if (context?.files && context.files.length > 0) {
    lines.push(`Modified files: ${context.files.slice(0, 5).join(', ')}`);
  }
  lines.push(`Rough task input:\n"""\n${rawInput.trim()}\n"""`);
  if (context?.selectedCode) {
    lines.push(`Referenced code snippet:\n\`\`\`\n${context.selectedCode.trim().slice(0, 600)}\n\`\`\``);
  }
  return lines.join('\n');
}

async function refineWithGemini(
  rawInput: string,
  developer: DeveloperIdentity,
  cfg: ResolvedConfig,
  fetchFn: typeof fetch,
  context?: TaskContext,
): Promise<RefinedTask> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.geminiModel)}:generateContent?key=${encodeURIComponent(cfg.geminiApiKey)}`;
  const userPrompt = formatPromptContext(rawInput, developer, context);

  const res = await fetchFn(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: 'application/json',
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini API error (${res.status}): ${errText.slice(0, 200)}`);
  }

  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
  const parsed = extractJsonObject(text);

  if (!parsed.title || !parsed.description) {
    throw new Error('Gemini returned incomplete JSON structure');
  }

  return {
    title: normalizeTaskTitle(parsed.title, rawInput),
    description: parsed.description.trim(),
    suggestedLabels: suggestLabels(rawInput),
    provider: 'gemini',
    model: cfg.geminiModel,
  };
}

async function refineWithOpenAI(
  rawInput: string,
  developer: DeveloperIdentity,
  cfg: ResolvedConfig,
  fetchFn: typeof fetch,
  context?: TaskContext,
): Promise<RefinedTask> {
  const userPrompt = formatPromptContext(rawInput, developer, context);

  const res = await fetchFn(`${cfg.openaiBaseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cfg.openaiApiKey}`,
    },
    body: JSON.stringify({
      model: cfg.openaiModel,
      temperature: 0.2,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: userPrompt },
      ],
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`OpenAI API error (${res.status}): ${errText.slice(0, 200)}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const text = data.choices?.[0]?.message?.content || '';
  const parsed = extractJsonObject(text);

  if (!parsed.title || !parsed.description) {
    throw new Error('OpenAI returned incomplete JSON structure');
  }

  return {
    title: normalizeTaskTitle(parsed.title, rawInput),
    description: parsed.description.trim(),
    suggestedLabels: suggestLabels(rawInput),
    provider: 'openai',
    model: cfg.openaiModel,
  };
}

async function refineWithAnthropic(
  rawInput: string,
  developer: DeveloperIdentity,
  cfg: ResolvedConfig,
  fetchFn: typeof fetch,
  context?: TaskContext,
): Promise<RefinedTask> {
  const userPrompt = `${formatPromptContext(rawInput, developer, context)}\n\nReturn ONLY a JSON object with "title" and "description".`;

  const res = await fetchFn('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': cfg.anthropicApiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: cfg.anthropicModel,
      max_tokens: 800,
      temperature: 0.2,
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content: userPrompt }],
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Anthropic API error (${res.status}): ${errText.slice(0, 200)}`);
  }

  const data = (await res.json()) as {
    content?: Array<{ type?: string; text?: string }>;
  };
  const text = data.content?.find((c) => c.type === 'text')?.text || '';
  const parsed = extractJsonObject(text);

  if (!parsed.title || !parsed.description) {
    throw new Error('Anthropic returned incomplete JSON structure');
  }

  return {
    title: normalizeTaskTitle(parsed.title, rawInput),
    description: parsed.description.trim(),
    suggestedLabels: suggestLabels(rawInput),
    provider: 'anthropic',
    model: cfg.anthropicModel,
  };
}

export async function refineTaskInput(
  rawInput: string,
  developer: DeveloperIdentity,
  cfg: ResolvedConfig,
  fetchFn: typeof fetch = fetch,
  context?: TaskContext,
  followUp?: { instruction: string; currentTitle: string; currentDescription: string },
): Promise<RefinedTask> {
  if (!rawInput.trim() && !followUp?.instruction?.trim()) {
    throw new Error('Task description input cannot be empty.');
  }

  const combinedInput = followUp?.instruction?.trim()
    ? `Original rough note: ${rawInput.trim()}\nCurrent title: ${followUp.currentTitle}\nCurrent description:\n${followUp.currentDescription}\n\nDeveloper follow-up request: ${followUp.instruction.trim()}`
    : rawInput;

  if (cfg.aiProvider === 'gemini' && cfg.geminiApiKey) {
    return refineWithGemini(combinedInput, developer, cfg, fetchFn, context);
  }
  if (cfg.aiProvider === 'openai' && cfg.openaiApiKey) {
    return refineWithOpenAI(combinedInput, developer, cfg, fetchFn, context);
  }
  if (cfg.aiProvider === 'anthropic' && cfg.anthropicApiKey) {
    return refineWithAnthropic(combinedInput, developer, cfg, fetchFn, context);
  }

  if (followUp?.instruction?.trim()) {
    const instr = followUp.instruction.trim();
    const lower = instr.toLowerCase();
    if (/\b(shorter|concise|brief|short)\b/.test(lower)) {
      const compactTitle = normalizeTaskTitle(followUp.currentTitle.split(/\s+when\s+/i)[0], rawInput);
      const summaryLine = followUp.currentDescription
        .split('\n')
        .find((l) => l.trim() && !l.startsWith('#')) || '';
      return {
        title: compactTitle,
        description: `### Summary\n${summaryLine}\n\n### Acceptance Criteria\n- [ ] Verified and ready`,
        suggestedLabels: suggestLabels(rawInput),
        provider: 'local',
        model: 'built-in-refiner',
      };
    }

    const updated = refineLocally(`${rawInput.trim()}. ${instr}`, context);
    return updated;
  }

  return refineLocally(rawInput, context);
}
