export interface TaskContext {
  branch?: string;
  files?: string[];
  selectionLocation?: string;
  selectedCode?: string;
}

export interface LocalRefinedResult {
  title: string;
  description: string;
  suggestedLabels: string[];
  provider: 'local';
  model: 'built-in-refiner';
}

export interface SimilarIssueCandidate {
  number: number;
  title: string;
  url: string;
  score: number;
}

const FILLER_PREFIXES = [
  /^(?:hey|hi|ok|so|just|basically|actually|i\s+just|we\s+just|i\s+have\s+to|i\s+need\s+to|we\s+need\s+to|need\s+to|gotta|want\s+to|trying\s+to|working\s+on|worked\s+on|can\s+we|please|should|let'?s)\s+/i,
  /^(?:make\s+sure\s+(?:we|to)\s+)/i,
  /^(?:todo|fixme|hack|xxx)\s*:?\s*/i,
];

function capitalizeFirst(str: string): string {
  if (!str) return str;
  return str.charAt(0).toUpperCase() + str.slice(1);
}

export function normalizeTaskTitle(title: string, fallbackInput: string): string {
  const cleaned = title.replace(/^#+\s*/, '').replace(/\.$/, '').trim();
  if (!cleaned) {
    return fallbackInput.trim().slice(0, 72);
  }
  return cleaned.length > 78 ? `${cleaned.slice(0, 75).trim()}...` : cleaned;
}

interface ExtractedErrorInfo {
  errorLine: string;
  errorType: string;
  stackLocations: string[];
  endpoints: string[];
}

function extractTechnicalSignals(rawInput: string): ExtractedErrorInfo | null {
  const lines = rawInput
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const errorLineMatch = lines.find((line) =>
    /(?:TypeError|ReferenceError|SyntaxError|RangeError|Error|Exception|FATAL|Unhandled|ECONNREFUSED|ETIMEDOUT|ERR_[A-Z_]+)\s*:?/i.test(
      line,
    ),
  );

  const stackLocations = Array.from(
    new Set(
      lines
        .map((line) => {
          const parenMatch = line.match(/\(?([A-Za-z0-9_./\\-]+\.[A-Za-z0-9]+:\d+(?::\d+)?)\)?/);
          return parenMatch ? parenMatch[1].replace(/\\/g, '/') : null;
        })
        .filter((v): v is string => Boolean(v)),
    ),
  ).slice(0, 4);

  const endpoints = Array.from(
    new Set(
      (rawInput.match(/(?:^|\s)(\/api\/[A-Za-z0-9_./:-]+|\/v\d+\/[A-Za-z0-9_./:-]+)/g) || []).map(
        (m) => m.trim(),
      ),
    ),
  ).slice(0, 4);

  const looksLikeTrace =
    lines.length >= 2 &&
    (Boolean(errorLineMatch) || stackLocations.length > 0 || /^\s*at\s+/m.test(rawInput));

  if (!looksLikeTrace && !errorLineMatch) {
    return null;
  }

  const errorLine = (errorLineMatch || lines[0] || '').replace(/^at\s+/, '').trim();
  const typeMatch = errorLine.match(
    /\b(TypeError|ReferenceError|SyntaxError|RangeError|Error|ECONNREFUSED|ETIMEDOUT|ERR_[A-Z_]+)\b/i,
  );

  return {
    errorLine,
    errorType: typeMatch ? typeMatch[1] : 'Runtime error',
    stackLocations,
    endpoints,
  };
}

type DomainKind = 'bug' | 'auth' | 'api' | 'perf' | 'refactor' | 'test' | 'docs' | 'feat';

function classifyDomain(text: string, hasErrorTrace: boolean): {
  verb: string;
  stripped: string;
  domain: DomainKind;
} {
  const lower = text.toLowerCase();

  if (
    hasErrorTrace ||
    /\b(fix|fixed|bug|crash|broken|breaks|issue|error|fail|failing|fails|401|403|404|500|502|503|exception|race condition|leak|hang|timeout|overlap|overlaps)\b/.test(
      lower,
    )
  ) {
    const stripped = text
      .replace(/^(?:fix(?:ed|ing)?|resolve(?:d|ing)?|repair(?:ed)?)\s+/i, '')
      .trim();
    const domain: DomainKind = /\b(jwt|auth|token|oauth|session|login|cookie)\b/.test(lower)
      ? 'auth'
      : 'bug';
    return { verb: 'Fix', stripped, domain };
  }

  if (/\b(optimi[sz]e|speed\s*up|faster|cache|caching|performance|latency|slow|n\+1|index)\b/.test(lower)) {
    const stripped = text.replace(/^(?:optimi[sz](?:e|ed|ing)|speed\s*up)\s+/i, '').trim();
    return { verb: 'Optimize', stripped, domain: 'perf' };
  }

  if (/\b(refactor|clean\s*up|cleanup|restructure|simplify|extract|deduplicate)\b/.test(lower)) {
    const stripped = text
      .replace(/^(?:refactor(?:ed|ing)?|clean(?:ed)?\s*up|simplify(?:ing)?)\s+/i, '')
      .trim();
    return { verb: 'Refactor', stripped, domain: 'refactor' };
  }

  if (/\b(test|tests|unit\s+test|integration\s+test|e2e|coverage|spec)\b/.test(lower)) {
    const stripped = text.replace(/^(?:add(?:ed)?|write|wrote)\s+/i, '').trim();
    return {
      verb: 'Add tests for',
      stripped: stripped.replace(/^tests?\s+(?:for|to)\s+/i, ''),
      domain: 'test',
    };
  }

  if (/\b(doc|docs|readme|documentation|swagger|openapi|comment)\b/.test(lower)) {
    const stripped = text.replace(/^(?:update(?:d)?|add(?:ed)?|write)\s+/i, '').trim();
    return { verb: 'Document', stripped, domain: 'docs' };
  }

  if (/\b(remove|delete|drop|deprecate)\b/.test(lower)) {
    const stripped = text.replace(/^(?:remove(?:d|ing)?|delete(?:d|ing)?|drop(?:ped)?)\s+/i, '').trim();
    return { verb: 'Remove', stripped, domain: 'refactor' };
  }

  if (/\b(update|upgrade|bump|migrate|configure|setup|set\s+up)\b/.test(lower)) {
    const stripped = text
      .replace(/^(?:update(?:d|ing)?|upgrade(?:d|ing)?|configure(?:d|ing)?)\s+/i, '')
      .trim();
    return { verb: 'Update', stripped, domain: 'feat' };
  }

  const domain: DomainKind = /\b(\/api\/|endpoint|webhook|rate limit|middleware|route|payload)\b/.test(
    lower,
  )
    ? 'api'
    : 'feat';
  const stripped = text
    .replace(/^(?:add(?:ed|ing)?|implement(?:ed|ing)?|build(?:ing)?|built|create(?:d|ing)?|support)\s+/i, '')
    .trim();
  return { verb: 'Implement', stripped, domain };
}

export function suggestLabels(rawInput: string): string[] {
  const lower = rawInput.toLowerCase();
  const labels: string[] = [];
  if (/\b(fix|bug|crash|error|fail|exception|401|500|broken|race condition)\b/.test(lower)) {
    labels.push('bug');
  } else if (/\b(doc|readme|documentation)\b/.test(lower)) {
    labels.push('documentation');
  } else {
    labels.push('enhancement');
  }

  if (/\b(perf|slow|latency|cache|optimi[sz]e)\b/.test(lower)) {
    labels.push('performance');
  } else if (/\b(auth|jwt|token|xss|csrf|security|permission)\b/.test(lower)) {
    labels.push('security');
  }
  return labels.slice(0, 2);
}

function buildContextLines(context?: TaskContext): string[] {
  if (!context) return [];
  const lines: string[] = [];
  if (context.branch) lines.push(`- Branch: \`${context.branch}\``);
  if (context.selectionLocation) lines.push(`- Location: \`${context.selectionLocation}\``);
  if (context.files && context.files.length > 0) {
    lines.push(`- Modified files: ${context.files.slice(0, 5).map((f) => `\`${f}\``).join(', ')}`);
  }
  return lines;
}

/**
 * Context-aware deterministic refiner: parses stack traces, endpoints,
 * IDE selection locations, and git branch/files into clean engineering issues.
 */
export function refineLocally(rawInput: string, context?: TaskContext): LocalRefinedResult {
  const trace = extractTechnicalSignals(rawInput);

  if (trace) {
    const primaryLocation = trace.stackLocations[0] || context?.selectionLocation;
    const shortLocation = primaryLocation ? primaryLocation.split('/').pop() || primaryLocation : '';
    const maxErrLen = shortLocation ? 44 : 68;
    const rawErr = trace.errorLine.replace(/\s+/g, ' ');
    const shortError =
      rawErr.length > maxErrLen
        ? `${rawErr.slice(0, maxErrLen).replace(/\s+\S*$/, '').trim()}...`
        : rawErr;
    const titleBase = shortLocation
      ? `Fix ${shortError} in ${shortLocation}`
      : `Fix ${shortError}`;
    const title = normalizeTaskTitle(titleBase, rawInput);

    const sections: string[] = [
      '### Summary',
      `Investigate and resolve \`${trace.errorLine}\`${primaryLocation ? ` occurring at \`${primaryLocation}\`` : ''}.`,
      '',
      '### Technical Details',
      `- Error signature: \`${trace.errorLine}\``,
    ];

    if (trace.stackLocations.length > 0) {
      sections.push(`- Stack locations: ${trace.stackLocations.map((l) => `\`${l}\``).join(', ')}`);
    }
    if (trace.endpoints.length > 0) {
      sections.push(`- Endpoints: ${trace.endpoints.map((e) => `\`${e}\``).join(', ')}`);
    }

    const ctxLines = buildContextLines(context);
    if (ctxLines.length > 0) {
      sections.push('', '### Workspace Context', ...ctxLines);
    }

    sections.push(
      '',
      '### Acceptance Criteria',
      `- [ ] \`${trace.errorType}\` no longer occurs under the failing reproduction path`,
      '- [ ] Regression test covers the failing input or edge case',
    );

    return {
      title,
      description: sections.join('\n'),
      suggestedLabels: ['bug'],
      provider: 'local',
      model: 'built-in-refiner',
    };
  }

  let cleaned = rawInput.trim().replace(/\s+/g, ' ');
  for (let i = 0; i < 3; i += 1) {
    for (const prefix of FILLER_PREFIXES) {
      cleaned = cleaned.replace(prefix, '').trim();
    }
  }

  const sentences = rawInput
    .trim()
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.replace(/^(?:todo|fixme)\s*:?\s*/i, '').trim())
    .filter(Boolean);

  const primaryClause = cleaned.split(/[.;\n]/)[0]?.trim() || cleaned;
  const { verb, stripped, domain } = classifyDomain(primaryClause, false);
  const titleCore = (stripped || primaryClause).replace(/^(?:the|a|an)\s+/i, '').trim();
  const rawTitle = titleCore.toLowerCase().startsWith(verb.toLowerCase())
    ? capitalizeFirst(titleCore)
    : `${verb} ${titleCore}`;

  const title = normalizeTaskTitle(rawTitle, rawInput);
  const summaryBody = `${capitalizeFirst(cleaned.replace(/\.$/, ''))}.`;

  const detailBullets =
    sentences.length > 1
      ? sentences.map((s) => `- ${capitalizeFirst(s.replace(/\.$/, ''))}`)
      : [`- Primary target: ${capitalizeFirst(titleCore || cleaned)}`];

  const acceptanceByDomain: Record<DomainKind, string[]> = {
    auth: [
      '- [ ] Token/session edge cases verified across expiration and refresh flows',
      '- [ ] Unauthorized states handled cleanly without regression',
    ],
    bug: [
      '- [ ] Root cause resolved and verified against reproduction steps',
      '- [ ] Regression test added for the failing scenario',
    ],
    api: [
      '- [ ] Endpoint behavior, validation, and status codes verified',
      '- [ ] Edge cases and error responses covered by tests',
    ],
    perf: [
      '- [ ] Measurable latency or throughput improvement verified',
      '- [ ] Existing functional behavior preserved',
    ],
    refactor: [
      '- [ ] Public behavior unchanged after restructuring',
      '- [ ] Existing test suite passes cleanly',
    ],
    test: [
      '- [ ] Test cases cover primary flow and boundary conditions',
      '- [ ] Suite passes deterministically in CI',
    ],
    docs: [
      '- [ ] Documentation accurately reflects current behavior and examples',
    ],
    feat: [
      '- [ ] Behavior matches requirements and handles edge cases',
      '- [ ] Verified with tests or end-to-end check',
    ],
  };

  const sections = ['### Summary', summaryBody, '', '### Details', ...detailBullets];

  const ctxLines = buildContextLines(context);
  if (ctxLines.length > 0) {
    sections.push('', '### Workspace Context', ...ctxLines);
  }

  if (context?.selectedCode) {
    const snippet = context.selectedCode.trim().slice(0, 600);
    if (snippet) {
      sections.push('', '### Referenced Snippet', '```', snippet, '```');
    }
  }

  sections.push('', '### Acceptance Criteria', ...acceptanceByDomain[domain]);

  return {
    title,
    description: sections.join('\n'),
    suggestedLabels: suggestLabels(rawInput),
    provider: 'local',
    model: 'built-in-refiner',
  };
}

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'when',
  'from',
  'into',
  'that',
  'this',
  'fix',
  'add',
  'implement',
  'update',
  'issue',
  'bug',
]);

function tokenize(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9/_-]+/)
      .filter((t) => t.length >= 3 && !STOP_WORDS.has(t)),
  );
}

/**
 * Lightweight duplicate detection against open repository issues.
 */
export function findSimilarIssues(
  title: string,
  openIssues: Array<{ number: number; title: string; url: string }>,
): SimilarIssueCandidate[] {
  const queryTokens = tokenize(title);
  if (queryTokens.size === 0) return [];

  const matches: SimilarIssueCandidate[] = [];
  for (const issue of openIssues) {
    const issueTokens = tokenize(issue.title);
    if (issueTokens.size === 0) continue;

    let overlap = 0;
    for (const token of queryTokens) {
      if (issueTokens.has(token)) overlap += 1;
    }
    const union = new Set([...queryTokens, ...issueTokens]).size;
    const score = union > 0 ? overlap / union : 0;

    if (overlap >= 2 && score >= 0.3) {
      matches.push({
        number: issue.number,
        title: issue.title,
        url: issue.url,
        score: Number(score.toFixed(2)),
      });
    }
  }

  return matches.sort((a, b) => b.score - a.score).slice(0, 2);
}
