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
  /^(?:hey|hi|hello|ok|okay|so|just|basically|actually|please|plz)\s+/i,
  /^(?:i|we)\s+(?:just\s+)?(?:have\s+to|need\s+to|want\s+to|should|must|gotta|are\s+trying\s+to|were\s+trying\s+to|worked\s+on|working\s+on)\s+/i,
  /^(?:need\s+to|have\s+to|want\s+to|trying\s+to|working\s+on|worked\s+on|can\s+(?:we|you)|could\s+(?:we|you)|let'?s|should)\s+/i,
  /^(?:make\s+sure\s+(?:that\s+)?(?:we|it|users?)?\s*(?:can|to)?\s*)/i,
  /^(?:there\s+is\s+(?:a|an)\s+)/i,
  /^(?:todo|fixme|hack|xxx)\s*:?\s*/i,
];

const ACRONYM_MAP: Record<string, string> = {
  api: 'API',
  jwt: 'JWT',
  ui: 'UI',
  ux: 'UX',
  db: 'DB',
  sql: 'SQL',
  csv: 'CSV',
  json: 'JSON',
  html: 'HTML',
  css: 'CSS',
  ios: 'iOS',
  pr: 'PR',
  ci: 'CI',
  cd: 'CD',
  url: 'URL',
  id: 'ID',
  http: 'HTTP',
  https: 'HTTPS',
  oauth: 'OAuth',
  readme: 'README',
  ssr: 'SSR',
  pdf: 'PDF',
  cli: 'CLI',
  sdk: 'SDK',
  pwa: 'PWA',
};

function capitalizeFirst(str: string): string {
  if (!str) return str;
  return str.charAt(0).toUpperCase() + str.slice(1);
}

function lowercaseFirst(str: string): string {
  if (!str) return str;
  if (/^[A-Z]{2,}\b/.test(str) || str.startsWith('iOS') || str.startsWith('OAuth')) {
    return str;
  }
  return str.charAt(0).toLowerCase() + str.slice(1);
}

function normalizeCasualEnglish(text: string): string {
  let s = text.trim().replace(/\s+/g, ' ');

  // Expand common informal contractions/typos
  s = s
    .replace(/\bcan'?t\b/gi, 'cannot')
    .replace(/\bwon'?t\b/gi, 'will not')
    .replace(/\bdoesn'?t\b/gi, 'does not')
    .replace(/\bdon'?t\b/gi, 'do not')
    .replace(/\bdidn'?t\b/gi, 'did not')
    .replace(/\bisn'?t\b/gi, 'is not')
    .replace(/\baren'?t\b/gi, 'are not')
    .replace(/\bwouldn'?t\b/gi, 'would not')
    .replace(/\bshouldn'?t\b/gi, 'should not')
    .replace(/\buser\s+(click|submit|enter|type|open|close|tap|login|logout)\b/gi, (_, v: string) => `user ${v.toLowerCase()}s`)
    .replace(/\bwhen\s+a?\s*users?\s+(clicks|click|submits|submit|taps|tap)\b/gi, (_, v: string) =>
      `when ${v.toLowerCase().replace(/s$/, '')}ing`,
    )
    .replace(/\blogout\b/gi, 'log out')
    .replace(/\blogin\b(?=\s+(?:fail|error|issue|problem|not))/gi, 'login')
    .replace(/\bplz\b/gi, 'please')
    .replace(/\bw\/\b/gi, 'with')
    .replace(/\bw\/o\b/gi, 'without');

  // Format standalone technical acronyms without touching URL paths like /api/upload
  s = s.replace(/(?<![\/.\w-])([a-z]+)(?![\/.\w-])/gi, (word) => {
    const mapped = ACRONYM_MAP[word.toLowerCase()];
    return mapped || word;
  });

  return s.replace(/\s+/g, ' ').trim();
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

function buildRephrasedTitleAndSubject(text: string): {
  title: string;
  subject: string;
  domain: DomainKind;
} {
  const lower = text.toLowerCase();

  // Performance: "api slow when loading 500 users" / "optimize X"
  if (/\b(slow|latency|lag|laggy|sluggish|optimi[sz]e|speed\s*up|faster|cache|caching|n\+1)\b/.test(lower)) {
    let core = text
      .replace(/^(?:optimi[sz](?:e|ed|ing)|speed\s*up|improve)\s+/i, '')
      .replace(/\b(?:is|are|was|being)\s+slow\b/i, '')
      .replace(/\bslow\b/i, '')
      .replace(/\s+/g, ' ')
      .trim();
    core = core.replace(/^(?:the|a|an)\s+/i, '').trim();
    const subject = core || 'application performance';
    const title = /\b(?:when|while|on|in|for|with)\b/i.test(subject)
      ? `Improve ${subject} performance`.replace(/\s+(when|while)\s+/i, ' performance $1 ')
      : `Optimize ${subject}`;
    return { title: capitalizeFirst(title), subject: lowercaseFirst(subject), domain: 'perf' };
  }

  // Bug / Fix: "bug in X", "X crash when...", "user cannot log out", "X not updating"
  if (
    /\b(fix|fixed|bug|crash|crashes|crashing|broken|breaks|issue|error|fail|failing|fails|cannot|not\s+\w+ing|401|403|404|500|502|503|exception|race condition|leak|hang|timeout|overlap|overlaps|typo)\b/.test(
      lower,
    )
  ) {
    let core = text
      .replace(/^(?:fix(?:ed|ing)?|resolve(?:d|ing)?|repair(?:ed)?)\s+/i, '')
      .replace(/^(?:a|an|the)?\s*(?:bug|issue|problem|error)\s+(?:in|with|on|where|that)\s+/i, '')
      .trim();

    if (/^(\w+(?:\s+\w+)?)\s+cannot\s+(.+)$/i.test(core)) {
      core = core.replace(/^(\w+(?:\s+\w+)?)\s+cannot\s+(.+)$/i, '$1 unable to $2');
    }

    core = core.replace(/\b(crash|fail|break|overlap)\b(?=\s+(?:when|if|on|in|while))/i, '$1ing');
    const domain: DomainKind = /\b(jwt|auth|token|oauth|session|cookie|password|401|403)\b/.test(lower)
      ? 'auth'
      : 'bug';
    return {
      title: `Fix ${lowercaseFirst(core)}`,
      subject: lowercaseFirst(core),
      domain,
    };
  }

  // Refactor / Cleanup
  if (/\b(refactor|clean\s*up|cleanup|restructure|simplify|extract|deduplicate)\b/.test(lower)) {
    const core = text
      .replace(/^(?:refactor(?:ed|ing)?|clean(?:ed)?\s*up|simplify(?:ing)?|restructure(?:d|ing)?)\s+/i, '')
      .replace(/^(?:the|a|an)\s+/i, '')
      .trim();
    return {
      title: `Refactor ${lowercaseFirst(core)}`,
      subject: lowercaseFirst(core),
      domain: 'refactor',
    };
  }

  // Tests
  if (/\b(test|tests|unit\s+test|integration\s+test|e2e|coverage|spec)\b/.test(lower)) {
    const core = text
      .replace(/^(?:add(?:ed)?|write|wrote)\s+/i, '')
      .replace(/^(?:unit|integration|e2e)?\s*tests?\s*(?:for|to|covering)?\s*/i, '')
      .trim();
    const subject = core || 'core workflow';
    return {
      title: `Add tests for ${lowercaseFirst(subject)}`,
      subject: lowercaseFirst(subject),
      domain: 'test',
    };
  }

  // Docs
  if (/\b(doc|docs|readme|documentation|swagger|openapi|comment)\b/.test(lower)) {
    const core = text
      .replace(/^(?:update(?:d)?|add(?:ed)?|write|wrote|improve)\s+/i, '')
      .trim();
    return {
      title: `Update ${lowercaseFirst(core)}`,
      subject: lowercaseFirst(core),
      domain: 'docs',
    };
  }

  // Remove / Deprecate
  if (/\b(remove|delete|drop|deprecate)\b/.test(lower)) {
    const core = text
      .replace(/^(?:remove(?:d|ing)?|delete(?:d|ing)?|drop(?:ped)?|deprecate(?:d)?)\s+/i, '')
      .trim();
    return {
      title: `Remove ${lowercaseFirst(core)}`,
      subject: lowercaseFirst(core),
      domain: 'refactor',
    };
  }

  // Make / Ensure / Configure / Update / Enable
  const verbMatch = text.match(
    /^(make|enable|allow|support|ensure|configure|update|upgrade|migrate|integrate|display|show|hide|move|rename|add|implement|build|create)\b\s+(.+)$/i,
  );
  if (verbMatch) {
    const rawVerb = verbMatch[1].toLowerCase();
    const verb =
      rawVerb === 'build' || rawVerb === 'create' || rawVerb === 'implement' ? 'Implement' : capitalizeFirst(rawVerb);
    const core = verbMatch[2].trim();
    const domain: DomainKind = /\b(\/api\/|endpoint|webhook|rate limit|middleware|route|payload)\b/.test(
      lower,
    )
      ? 'api'
      : 'feat';
    return {
      title: `${verb} ${lowercaseFirst(core)}`,
      subject: lowercaseFirst(core),
      domain,
    };
  }

  // Noun-only feature request: "dark mode toggle in navbar" -> "Add dark mode toggle in navbar"
  const domain: DomainKind = /\b(\/api\/|endpoint|webhook|rate limit|middleware|route|payload)\b/.test(
    lower,
  )
    ? 'api'
    : 'feat';
  return {
    title: `Add ${lowercaseFirst(text)}`,
    subject: lowercaseFirst(text),
    domain,
  };
}

export function suggestLabels(rawInput: string): string[] {
  const lower = rawInput.toLowerCase();
  const labels: string[] = [];
  if (/\b(fix|bug|crash|error|fail|cannot|not\s+\w+ing|exception|401|500|broken|race condition)\b/.test(lower)) {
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

function buildStructuredDetails(text: string, subject: string): string[] {
  const details: string[] = [];
  const endpoints = Array.from(
    new Set(
      (text.match(/(?:^|\s)(\/api\/[A-Za-z0-9_./:-]+|\/v\d+\/[A-Za-z0-9_./:-]+)/g) || []).map(
        (m) => m.trim(),
      ),
    ),
  );
  const conditionMatch = text.match(/\b((?:when|while|if|without|after|before)\s+.+)$/i);
  const areaMatch = text.match(/\b(?:in|on|for)\s+(?:the\s+)?([A-Za-z0-9/_.-]+(?:\s+[A-Za-z0-9/_.-]+){0,2})/i);

  if (areaMatch && !areaMatch[1].startsWith('order')) {
    details.push(`- Affected area: ${areaMatch[1]}`);
  }
  if (endpoints.length > 0) {
    details.push(`- Endpoint(s): ${endpoints.map((e) => `\`${e}\``).join(', ')}`);
  }
  if (conditionMatch) {
    details.push(`- Trigger / condition: ${capitalizeFirst(conditionMatch[1].trim())}`);
  }

  if (details.length === 0) {
    details.push(`- Scope: ${capitalizeFirst(subject)}`);
  }

  return details;
}

/**
 * Context-aware refiner: normalizes casual grammar, extracts stack traces/conditions,
 * and generates non-repetitive engineering titles, summaries, and acceptance criteria.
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
  for (let i = 0; i < 4; i += 1) {
    for (const prefix of FILLER_PREFIXES) {
      cleaned = cleaned.replace(prefix, '').trim();
    }
  }
  cleaned = normalizeCasualEnglish(cleaned);

  const sentences = rawInput
    .trim()
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => normalizeCasualEnglish(s.replace(/^(?:todo|fixme)\s*:?\s*/i, '')))
    .filter(Boolean);

  const primaryClause = cleaned.split(/[.;\n]/)[0]?.trim() || cleaned;
  const { title: rawTitle, subject, domain } = buildRephrasedTitleAndSubject(primaryClause);
  const title = normalizeTaskTitle(rawTitle, rawInput);

  const summaryByDomain: Record<DomainKind, string> = {
    bug: `Investigate and resolve the issue affecting ${subject} so the flow completes reliably.`,
    auth: `Resolve the authentication/session issue involving ${subject} across normal and edge-case flows.`,
    perf: `Improve responsiveness and reduce latency for ${subject}.`,
    refactor: `Refactor ${subject} to improve maintainability and readability without changing external behavior.`,
    test: `Add automated test coverage for ${subject} to prevent regressions.`,
    docs: `Update documentation for ${subject} so team guidance stays accurate.`,
    api: `Implement and validate ${subject} cleanly with proper request/error handling.`,
    feat: `Implement ${subject} cleanly and verify it fits seamlessly into the existing workflow.`,
  };

  const detailBullets =
    sentences.length > 1
      ? sentences.map((s) => `- ${capitalizeFirst(s.replace(/\.$/, ''))}`)
      : buildStructuredDetails(cleaned, subject);

  const acceptanceByDomain: Record<DomainKind, string[]> = {
    auth: [
      '- [ ] Token/session behavior verified across expiration and refresh flows',
      '- [ ] Unauthorized states handled cleanly without regression',
    ],
    bug: [
      '- [ ] Reported failure no longer reproduces',
      '- [ ] Regression check verifies expected behavior',
    ],
    api: [
      '- [ ] Request validation, status codes, and response shape verified',
      '- [ ] Error paths covered by tests',
    ],
    perf: [
      '- [ ] Measurable latency or throughput improvement confirmed',
      '- [ ] Existing functionality remains intact',
    ],
    refactor: [
      '- [ ] Existing behavior preserved after cleanup',
      '- [ ] Test suite passes with no regressions',
    ],
    test: [
      '- [ ] Primary flow and edge cases covered by deterministic tests',
      '- [ ] CI suite passes cleanly',
    ],
    docs: [
      '- [ ] Updated docs match current implementation and usage',
    ],
    feat: [
      '- [ ] Feature works as expected across desktop and edge cases',
      '- [ ] Verified with tests or manual check',
    ],
  };

  const sections = [
    '### Summary',
    summaryByDomain[domain],
    '',
    '### Details',
    ...detailBullets,
  ];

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
