import { AutoImportProblemResult, ProblemSample } from '../types';

/**
 * Splits a pasted LaTeX / Markdown / plain-text statement into the problem form fields,
 * entirely in the browser (no AI, no network). Text that matches no known heading stays in
 * the description, so nothing the teacher pasted is silently dropped.
 * Used when the AI import is unavailable, slow, or the text is too long for it.
 *
 * A limit of 0 means "not found in the text": the form then keeps its current value.
 */

type Field = 'description' | 'input' | 'output' | 'constraints' | 'samples' | 'explanation';
type LabelKind = Field | 'sampleInput' | 'sampleOutput' | 'time' | 'memory';

// ---------------------------------------------------------------------------
// Protected chunks: code and math are swapped for tokens so text rules never touch them
// ---------------------------------------------------------------------------

const OPEN = '\uE000';
const CLOSE = '\uE001';
const TOKEN_RE = /\uE000(\d+)\uE001/g;
const TOKEN_LINE_RE = /^\s*\uE000(\d+)\uE001\s*$/;

interface Chunk {
  kind: 'fence' | 'code' | 'math';
  /** Markdown put back in the final text. */
  text: string;
  /** Raw content (used for samples). */
  body: string;
}

class Vault {
  chunks: Chunk[] = [];

  put(kind: Chunk['kind'], text: string, body: string): string {
    this.chunks.push({ kind, text, body });
    return `${OPEN}${this.chunks.length - 1}${CLOSE}`;
  }

  fence(body: string): string {
    const clean = body.replace(/^[ \t]*\n/, '').replace(/\s+$/, '');
    return `\n${this.put('fence', `\`\`\`\n${clean}\n\`\`\``, clean)}\n`;
  }

  restore(text: string, key: 'text' | 'body' = 'text'): string {
    let out = text;
    // Chunks can hold other chunks (e.g. inline math inside \texttt)
    for (let i = 0; i < 6 && out.includes(OPEN); i++) {
      out = out.replace(TOKEN_RE, (_m, n) => this.chunks[Number(n)][key]);
    }
    return out;
  }
}

/** Reads `{...}` starting at `pos` (after whitespace), honouring nesting. */
function readGroup(src: string, pos: number): { body: string; end: number } | null {
  let i = pos;
  while (i < src.length && /\s/.test(src[i])) i++;
  if (src[i] !== '{') return null;
  let depth = 0;
  for (let j = i; j < src.length; j++) {
    if (src[j] === '\\') {
      j++;
    } else if (src[j] === '{') {
      depth++;
    } else if (src[j] === '}') {
      depth--;
      if (depth === 0) return { body: src.slice(i + 1, j), end: j + 1 };
    }
  }
  return null;
}

/** Replaces `\name{arg1}...{argN}`; occurrences with missing groups are left untouched. */
function replaceCommand(src: string, name: string, argc: number, fn: (args: string[]) => string): string {
  const re = new RegExp(`\\\\${name}\\*?(?![A-Za-z])`, 'g');
  let out = '';
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const args: string[] = [];
    let pos = m.index + m[0].length;
    for (let k = 0; k < argc; k++) {
      const group = readGroup(src, pos);
      if (!group) break;
      args.push(group.body);
      pos = group.end;
    }
    if (args.length < argc) continue;
    out += src.slice(last, m.index) + fn(args);
    last = pos;
    re.lastIndex = pos;
  }
  return out + src.slice(last);
}

function protectCode(src: string, vault: Vault): string {
  return src
    .replace(
      /^[ \t]*(`{3,}|~{3,})[^\n]*\n([\s\S]*?)(?:\n)?^[ \t]*\1[ \t]*$/gm,
      (_m, _f, body) => vault.fence(body)
    )
    .replace(
      /\\begin\{(verbatim|lstlisting|Verbatim|minted)\*?\}(?:\[[^\]\n]*\])?(?:\{[^}\n]*\})?([\s\S]*?)\\end\{\1\*?\}/g,
      (_m, _env, body) => vault.fence(body)
    )
    .replace(/(`+)([^`\n]+)\1(?!`)/g, (m, _t, body) => vault.put('code', m, body.trim()));
}

function protectMath(src: string, vault: Vault): string {
  const block = (body: string) =>
    `\n${vault.put('math', `$$\n${body.trim().replace(/\n\s*\n/g, '\n')}\n$$`, body.trim())}\n`;
  const inline = (body: string) => vault.put('math', `$${body.trim()}$`, body.trim());

  return src
    .replace(/(?<!\\)\$\$([\s\S]+?)(?<!\\)\$\$/g, (_m, body, offset: number, whole: string) => {
      const before = whole.slice(0, offset).split('\n').pop() || '';
      const after = whole.slice(offset + _m.length).split('\n')[0];
      // `text $$x$$ text` (Codeforces / Polygon style) is inline math
      return before.trim() || after.trim() ? inline(body) : block(body);
    })
    .replace(/(?<!\\)\\\[([\s\S]+?)\\\]/g, (_m, body) => block(body))
    .replace(/(?<!\\)\\\(([\s\S]+?)\\\)/g, (_m, body) => inline(body))
    .replace(/\\begin\{(equation|displaymath|math)\*?\}([\s\S]*?)\\end\{\1\*?\}/g, (_m, _e, body) =>
      block(body.replace(/\\label\{[^}]*\}/g, ''))
    )
    .replace(/\\begin\{(align|gather|eqnarray|multline)\*?\}([\s\S]*?)\\end\{\1\*?\}/g, (_m, env, body) => {
      const inner = env === 'align' || env === 'eqnarray' ? 'aligned' : 'gathered';
      return block(`\\begin{${inner}}${body.replace(/\\label\{[^}]*\}/g, '')}\\end{${inner}}`);
    })
    .replace(/(?<![\\$])\$(?!\$)((?:\\.|[^$\\]|\n(?!\s*\n))+?)\$/g, (_m, body) =>
      /\n\s*\n/.test(body) ? _m : vault.put('math', `$${body.replace(/\n/g, ' ')}$`, body)
    );
}

// ---------------------------------------------------------------------------
// LaTeX text mode -> Markdown
// ---------------------------------------------------------------------------

const LATEX_TEXT_RE =
  /\\(?:begin\{|(?:sub)*section|documentclass|textbf|textit|texttt|emph|item|InputFile|OutputFile|Input|Output|Examples?|Note|Constraints|exmp|bf|it|tt|noindent|par|title)(?![A-Za-z])|\\begin\{/;

function listsToMarkdown(src: string): string {
  const stack: Array<{ ordered: boolean; n: number }> = [];
  const re = /\\begin\{(itemize|enumerate|description)\}(?:\[[^\]\n]*\])?|\\end\{(?:itemize|enumerate|description)\}|\\item(?![A-Za-z])[ \t]*(?:\[([^\]\n]*)\])?\s*/g;
  return src.replace(re, (m, env, label) => {
    if (m.startsWith('\\begin')) {
      stack.push({ ordered: env === 'enumerate', n: 0 });
      return stack.length === 1 ? '\n\n' : '\n';
    }
    if (m.startsWith('\\end')) {
      stack.pop();
      return stack.length === 0 ? '\n\n' : '\n';
    }
    const top = stack[stack.length - 1] || { ordered: false, n: 0 };
    top.n += 1;
    const indent = '   '.repeat(Math.max(0, stack.length - 1));
    return `\n${indent}${top.ordered ? `${top.n}.` : '-'} ${label ? `**${label}** ` : ''}`;
  });
}

function tablesToMarkdown(src: string): string {
  return src.replace(
    /\\begin\{(tabular[x*]?)\}([\s\S]*?)\\end\{\1\}/g,
    (_m, env: string, rest: string) => {
      let body = rest;
      for (let k = 0; k < (env === 'tabular' ? 1 : 2); k++) {
        const group = readGroup(body, 0);
        if (group) body = body.slice(group.end);
      }
      const rows = body
        .replace(/\\(?:hline|toprule|midrule|bottomrule)(?![A-Za-z])|\\cline\{[^}]*\}/g, '')
        .split(/\\\\(?:\[[^\]\n]*\])?|\\tabularnewline/)
        .map((r) => r.trim())
        .filter(Boolean)
        .map((r) =>
          r.split(/(?<!\\)&/).map((c) => c.trim().replace(/\s*\n\s*/g, ' ').replace(/\|/g, '\\|'))
        );
      if (rows.length === 0) return '';
      const width = Math.max(...rows.map((r) => r.length));
      const line = (r: string[]) =>
        `| ${Array.from({ length: width }, (_x, i) => r[i] ?? '').join(' | ')} |`;
      return `\n\n${line(rows[0])}\n|${' --- |'.repeat(width)}\n${rows.slice(1).map(line).join('\n')}\n\n`;
    }
  );
}

/** Rejoins hard-wrapped source lines: in LaTeX a single newline is only a space. */
function unwrapLines(src: string): string {
  const special = /^\s*(?:$|#|[-*+] |\d+[.)] |\||>|\uE000\d+\uE001\s*$|\\)/;
  const lines = src.split('\n');
  const out: string[] = [];
  let prevSource = '';
  for (const line of lines) {
    const joinable =
      out.length > 0 &&
      prevSource.trim().length >= 60 &&
      !/[.:;!?]\s*$/.test(prevSource) &&
      !/^\s*(?:#|\||\uE000\d+\uE001\s*$)/.test(prevSource) &&
      !/ {2}$/.test(prevSource) &&
      !special.test(line) &&
      !matchLabel(line);
    if (joinable) out[out.length - 1] = `${out[out.length - 1].trimEnd()} ${line.trim()}`;
    else out.push(line);
    prevSource = line;
  }
  return out.join('\n');
}

function latexToMarkdown(input: string, vault: Vault): string {
  let s = input;

  const docStart = s.indexOf('\\begin{document}');
  if (docStart !== -1) {
    const title = /\\title\s*\{([^{}]*)\}/.exec(s.slice(0, docStart));
    s = (title ? `# ${title[1]}\n\n` : '') + s.slice(docStart + '\\begin{document}'.length);
  }
  s = s.replace(/\\end\{document\}[\s\S]*$/, '').replace(/\\maketitle(?![A-Za-z])/g, '');

  // olymp.sty: \begin{problem}{Title}{input}{output}{time}{memory}
  s = s.replace(/\\begin\{problem\}/g, '\\nokaproblem');
  s = replaceCommand(s, 'nokaproblem', 5, ([title, , , time, memory]) =>
    `# ${title}\n\nTime limit: ${time}\nMemory limit: ${memory}\n\n`
  ).replace(/\\nokaproblem|\\end\{problem\}/g, '');
  s = replaceCommand(s, 'exmp', 2, ([a, b]) => {
    const raw = (v: string) =>
      vault.restore(v, 'body').replace(/\\\\[ \t]*\n?/g, '\n').replace(/^[ \t]+|[ \t]+$/gm, '').trim();
    return `\n### Sample Input\n${vault.fence(raw(a))}\n### Sample Output\n${vault.fence(raw(b))}\n`;
  });
  s = s.replace(
    /^[ \t]*\\(InputFile|OutputFile|Input|Output|Examples?|Notes?|Constraints|Explanations?|Scoring|Subtasks?|Statement)(?![A-Za-z])/gm,
    (_m, name: string) => `\n## ${name.replace(/File$/, '')}\n`
  );

  for (const [cmd, level] of [
    ['title', 1],
    ['chapter', 1],
    ['section', 2],
    ['subsection', 3],
    ['subsubsection', 4],
    ['paragraph', 4],
  ] as Array<[string, number]>) {
    s = replaceCommand(s, cmd, 1, ([t]) => `\n\n${'#'.repeat(level)} ${t.trim()}\n\n`);
  }

  s = tablesToMarkdown(listsToMarkdown(s));

  const wrap = (mark: string) => ([t]: string[]) => (t.trim() ? `${mark}${t.trim()}${mark}` : '');
  const code = ([t]: string[]) => {
    // Inline code cannot render math, so keep the formula itself when there is one
    if (t.includes(OPEN)) return t;
    const body = t.replace(/\\([_%&#${}])/g, '$1');
    return body.trim() ? vault.put('code', `\`${body}\``, body) : '';
  };
  for (let pass = 0; pass < 3; pass++) {
    s = replaceCommand(s, 'textbf', 1, wrap('**'));
    s = replaceCommand(s, 'textit', 1, wrap('*'));
    s = replaceCommand(s, 'emph', 1, wrap('*'));
    s = replaceCommand(s, 'texttt', 1, code);
    for (const cmd of ['underline', 'text', 'textrm', 'textsf', 'textsc', 'mbox', 't']) {
      s = replaceCommand(s, cmd, 1, ([t]) => t);
    }
  }
  s = s
    .replace(/\{\\(?:bf|bfseries)\s+([^{}]*)\}/g, (_m, t) => `**${t.trim()}**`)
    .replace(/\{\\(?:it|itshape|em)\s+([^{}]*)\}/g, (_m, t) => `*${t.trim()}*`)
    .replace(/\{\\(?:tt|ttfamily)\s+([^{}]*)\}/g, (_m, t) => code([t]));
  s = replaceCommand(s, 'href', 2, ([url, t]) => `[${t}](${url})`);
  s = replaceCommand(s, 'url', 1, ([url]) => `<${url}>`);
  // Local image files cannot be resolved from pasted text: leave a visible reminder
  s = s.replace(
    /\\includegraphics\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/g,
    (_m, f) => `*(Hình: ${f} — cần chèn ảnh thủ công)*`
  );

  return unwrapLines(
    s
      .replace(/\\(?:begin|end)\{(?:center|flushleft|flushright|figure|table|quote|minipage|examples?|statement)\*?\}(?:\[[^\]\n]*\])?/g, '\n')
      .replace(/\\(?:vspace|hspace|label|setlength|pagestyle|thispagestyle)\*?(?:\{[^}]*\})+/g, '')
      .replace(/\\(?:noindent|centering|newpage|clearpage|medskip|bigskip|smallskip|small|large|Large|normalsize)(?![A-Za-z])[ \t]*/g, '')
      .replace(/\\par(?![A-Za-z])/g, '\n\n')
      .replace(/\\(?:\\(?:\[[^\]\n]*\])?|newline(?![A-Za-z]))[ \t]*\n?/g, '\n')
      .replace(/\\(?:ldots|dots)(?![A-Za-z])(?:\{\})?/g, '...')
      .replace(/``|''/g, '"')
      .replace(/(?<!-)---(?!-)/g, (_m, at: number, whole: string) =>
        /[|\n]\s*$/.test(whole.slice(Math.max(0, at - 3), at)) ? '---' : '—'
      )
      .replace(/(?<!\\)~/g, ' ')
      .replace(/\\([%&#{}])/g, '$1')
      .replace(/^[ \t]+(?=[^\s\-*+\d])/gm, '')
  );
}

// ---------------------------------------------------------------------------
// Headings
// ---------------------------------------------------------------------------

const INPUT =
  'input(?: file| format| description| specification)?|dữ liệu vào|dữ liệu đầu vào|đầu vào|mô tả (?:dữ liệu (?:vào|đầu vào)|đầu vào|input)|định dạng (?:input|đầu vào|dữ liệu vào)|dữ liệu';
const OUTPUT =
  'output(?: file| format| description| specification)?|dữ liệu ra|dữ liệu đầu ra|đầu ra|kết quả(?: ra)?|mô tả (?:dữ liệu (?:ra|đầu ra)|đầu ra|output)|định dạng (?:output|đầu ra|dữ liệu ra)';
const NUM = '(?:\\s*(?:#|số|no\\.?)?\\s*\\d+)?';

// Order matters: more specific labels first
const LABELS: Array<[LabelKind, string]> = [
  ['sampleInput', `(?:sample|example) input${NUM}|input (?:mẫu|ví dụ|sample|example)${NUM}|dữ liệu vào mẫu${NUM}|input\\s*#?\\d+`],
  ['sampleOutput', `(?:sample|example) output${NUM}|output (?:mẫu|ví dụ|sample|example)${NUM}|dữ liệu ra mẫu${NUM}|output\\s*#?\\d+`],
  ['input', INPUT],
  ['output', OUTPUT],
  ['constraints', 'constraints?|ràng buộc(?: dữ liệu)?|giới hạn(?: dữ liệu)?|điều kiện|giới hạn và ràng buộc|ràng buộc và giới hạn|subtasks?|scoring|chấm điểm|cách chấm điểm'],
  ['explanation', `(?:explanations?|notes?|giải thích|chú thích|ghi chú|lưu ý)(?: (?:ví dụ|test|mẫu|for (?:sample|example)))*${NUM}`],
  ['samples', `(?:samples?|examples?|ví dụ(?: mẫu)?|test mẫu|bộ test mẫu|sample test(?:s|cases?)?|ví dụ minh họa)${NUM}`],
  ['time', 'time limit(?: per test)?|time|giới hạn thời gian|thời gian(?: chạy)?'],
  ['memory', 'memory limit(?: per test)?|memory|giới hạn bộ nhớ|bộ nhớ'],
  ['description', 'statement|problem statement|description|đề bài|mô tả(?: bài toán)?|nội dung|bài toán|yêu cầu đề bài'],
];
const LABEL_RES = LABELS.map(([kind, src]) => [kind, new RegExp(`^(?:${src})$`, 'iu')] as const);

interface Label {
  kind: LabelKind;
  rest: string;
  /** Marked up as `# ...` or `**...**`, as opposed to bare text. */
  strong: boolean;
}

function labelKind(text: string): LabelKind | null {
  const clean = text
    .replace(/[*_`]/g, '')
    // Bullets and emoji in front of the words ("📥 Input")
    .replace(/^[^\p{L}\p{N}\uE000|]+/u, '')
    .replace(/^\s*(?:\d+|[ivx]+)[.)]\s+/i, '')
    .replace(/\s*\([^()]*\)\s*$/, '')
    .replace(/[:\s]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean || clean.length > 60) return null;
  for (const [kind, re] of LABEL_RES) if (re.test(clean)) return kind;
  return null;
}

function matchLabel(line: string): Label | null {
  const heading = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
  const text = (heading ? heading[1] : line)
    .trim()
    .replace(/^(?:[-+•*]\s+|[\p{Extended_Pictographic}\uFE0F\u200D]+\s*)+/u, '');
  if (!text || text.startsWith('|')) return null;

  const whole = labelKind(text);
  const bold = /^(\*\*|__)(.+?)\1\s*:?\s*(.*)$/.exec(text);
  if (whole) return { kind: whole, rest: '', strong: Boolean(heading || (bold && !bold[3])) };

  if (bold) {
    const kind = labelKind(bold[2]);
    if (kind) return { kind, rest: bold[3], strong: true };
  }
  const colon = /^([^:]{1,60}):\s*(.+)$/.exec(text);
  if (colon) {
    const kind = labelKind(colon[1]);
    if (kind) return { kind, rest: colon[2].replace(/^(?:\*\*|__)\s*/, ''), strong: Boolean(heading) };
  }
  return null;
}

/** "Test 2" / "Trường hợp 2": starts an example, but only once inside the samples area. */
const SAMPLE_ITEM_RE = /^(?:(?:bộ )?test(?: ?case)?|trường hợp|case|mẫu)\s*(?:#|số)?\s*\d+$/iu;
const RULE_RE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;

function isSampleItem(line: string): boolean {
  return SAMPLE_ITEM_RE.test(line.replace(/[*_`#:]/g, ' ').replace(/^[^\p{L}]+/u, '').replace(/\s+/g, ' ').trim());
}

/** Bare words such as "Dữ liệu" or "Ví dụ: ..." also start ordinary sentences. */
function isSectionStart(label: Label, line: string, inSamples: boolean): boolean {
  if (label.strong || !label.rest) return true;
  if (inSamples) return label.kind !== 'description' && label.kind !== 'samples';
  if (label.kind === 'time' || label.kind === 'memory') return /\d/.test(label.rest);
  if (label.kind === 'samples' || label.kind === 'explanation' || label.kind === 'description') return false;
  return !/^\s*(?:time|memory)\s*:/i.test(line);
}

function parseTimeMs(text: string): number {
  const m = /(\d+(?:[.,]\d+)?)\s*(ms|mili\S*|milli\S*|s\b|sec\S*|giây)?/i.exec(text);
  if (!m) return 0;
  const value = parseFloat(m[1].replace(',', '.'));
  const isMs = m[2] ? /^m/i.test(m[2]) : value >= 100;
  const ms = Math.round(isMs ? value : value * 1000);
  return ms > 0 ? Math.min(30000, Math.max(100, ms)) : 0;
}

function parseMemoryMb(text: string): number {
  const m = /(\d+(?:[.,]\d+)?)\s*(k|g|m)?/i.exec(text);
  if (!m) return 0;
  const unit = (m[2] || 'm').toLowerCase();
  const value = parseFloat(m[1].replace(',', '.'));
  const mb = Math.round(unit === 'g' ? value * 1024 : unit === 'k' ? value / 1024 : value);
  return mb > 0 ? Math.min(2048, Math.max(16, mb)) : 0;
}

// ---------------------------------------------------------------------------
// Samples
// ---------------------------------------------------------------------------

const splitRow = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, '')
    .split(/(?<!\\)\|/)
    .map((c) => c.trim());

class SampleCollector {
  samples: ProblemSample[] = [];
  /** Text inside the samples area that belongs to no example. */
  loose: string[] = [];
  private cur: { input: string[]; output: string[]; explanation: string[] } | null = null;
  private part: 'input' | 'output' | 'explanation' | null = null;
  private fencedOutput = false;

  constructor(private vault: Vault) {}

  private raw(lines: string[]): string {
    return this.vault
      .restore(lines.join('\n').replace(/\\([_*#<>|])/g, '$1'), 'body')
      .replace(/[ \t]+$/gm, '')
      .replace(/^\n+|\n+$/g, '');
  }

  flush() {
    if (this.cur) {
      const sample = {
        input: this.raw(this.cur.input),
        output: this.raw(this.cur.output),
        explanation: this.vault.restore(this.cur.explanation.join('\n')).trim(),
      };
      const last = this.samples[this.samples.length - 1];
      if (sample.input || sample.output) this.samples.push(sample);
      // A separate "Explanation" section belongs to the example before it
      else if (sample.explanation && last) {
        last.explanation = [last.explanation, sample.explanation].filter(Boolean).join('\n\n');
      } else if (sample.explanation) this.loose.push(sample.explanation);
    }
    this.cur = null;
    this.part = null;
    this.fencedOutput = false;
  }

  start(part: 'input' | 'output' | 'explanation', rest = '') {
    // "Giải thích: ... Input: có hai số ..." is still a sentence of the explanation
    const quotedInput = part === 'output' && this.cur?.explanation.some((l) => l.startsWith('**Input:** '));
    if (this.part === 'explanation' && part !== 'explanation' && rest && (quotedInput || /\p{L}+\s+\p{L}+\s+\p{L}+|\p{L}+\s+\d+\s+\p{L}+/u.test(rest))) {
      this.cur!.explanation.push(`**${part === 'input' ? 'Input' : 'Output'}:** ${rest}`);
      return;
    }
    const filled = (lines: string[]) => lines.some((l) => l.trim());
    if (part === 'input' && this.cur && (filled(this.cur.input) || filled(this.cur.output))) this.flush();
    if (part === 'output' && this.cur && filled(this.cur.output)) this.flush();
    if (!this.cur) this.cur = { input: [], output: [], explanation: [] };
    this.part = part;
    this.fencedOutput = false;
    if (rest) this.cur[part].push(rest);
  }

  line(line: string) {
    // Horizontal rules only separate examples, unless they are unfenced sample data
    if (RULE_RE.test(line) && (!this.part || this.part === 'explanation' || this.fencedOutput)) return;
    const token = TOKEN_LINE_RE.exec(line);
    const isFence = Boolean(token && this.vault.chunks[Number(token[1])].kind === 'fence');

    if (isFence && this.part !== 'explanation') {
      // Unlabelled blocks alternate input / output
      if (!this.part) this.start('input');
      else if (this.part === 'input' && this.cur!.input.some((l) => l.trim())) this.start('output');
      else if (this.part === 'output' && this.fencedOutput) this.start('input');
      this.cur![this.part!].push(line);
      if (this.part === 'output') this.fencedOutput = true;
      return;
    }
    // Prose after a fenced output explains the example
    if (this.part === 'output' && this.fencedOutput && line.trim()) this.part = 'explanation';
    if (this.part && this.cur) this.cur[this.part].push(line);
    else if (line.trim()) this.loose.push(line);
  }

  /** `| Input | Output |` table; returns false when the header has no such columns. */
  table(rows: string[]): boolean {
    const head = splitRow(rows[0]).map(labelKind);
    const inCol = head.findIndex((k) => k === 'input' || k === 'sampleInput');
    const outCol = head.findIndex((k) => k === 'output' || k === 'sampleOutput');
    const expCol = head.findIndex((k) => k === 'explanation');
    if (inCol === -1 || outCol === -1) return false;
    this.flush();
    const cell = (v = '') => v.replace(/\s*<br\s*\/?>\s*/gi, '\n').replace(/\\\|/g, '|');
    for (const row of rows.slice(1)) {
      const cells = splitRow(row);
      if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
      this.cur = {
        input: [cell(cells[inCol])],
        output: [cell(cells[outCol])],
        explanation: expCol === -1 ? [] : [cell(cells[expCol])],
      };
      this.flush();
    }
    return true;
  }
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

export function parseProblemText(source: string): AutoImportProblemResult {
  const vault = new Vault();
  let text = source
    .replace(/\r\n?/g, '\n')
    .replace(/[\uE000\uE001\uFEFF\u200B]/g, '')
    .replace(/\u00A0/g, ' ')
    // Codeforces / Polygon inline math
    .replace(/\$\$\$([^$\n]+)\$\$\$/g, (_m, body) => `$${body}$`)
    .normalize('NFC');

  // A whole statement wrapped in one ```markdown / ```latex block (typical chatbot output)
  const wrapped = /^\s*(`{3,})(?:markdown|md|latex|tex)[ \t]*\n([\s\S]*)\n\1\s*$/i.exec(text);
  if (wrapped) text = wrapped[2];

  text = protectCode(text, vault);
  const hasComments = /\\(?:begin\{|documentclass|section)/.test(text);
  if (hasComments) text = text.replace(/^[ \t]*%.*\n?/gm, '').replace(/(?<!\\)%.*$/gm, '');
  text = protectMath(text, vault);
  if (LATEX_TEXT_RE.test(text)) text = latexToMarkdown(text, vault);

  const fields: Record<Exclude<Field, 'samples'>, string[]> = {
    description: [],
    input: [],
    output: [],
    constraints: [],
    explanation: [],
  };
  const collector = new SampleCollector(vault);
  let current: Field = 'description';
  let title = '';
  let timeLimit = 0;
  let memoryLimit = 0;
  let pendingLimit: 'time' | 'memory' | null = null;
  let seenContent = false;

  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // "Time limit per test" on one line, its value on the next
    if (pendingLimit && line.trim()) {
      const kind = pendingLimit;
      pendingLimit = null;
      if (/^\s*[\d$\uE000]/.test(line)) {
        const value = vault.restore(line, 'body');
        if (kind === 'time') timeLimit = parseTimeMs(value);
        else memoryLimit = parseMemoryMb(value);
        continue;
      }
    }

    if (line.trim().startsWith('|')) {
      let end = i;
      while (end < lines.length && lines[end].trim().startsWith('|')) end++;
      const rows = lines.slice(i, end);
      if (collector.table(rows)) {
        current = 'samples';
      } else if (current === 'samples') {
        rows.forEach((r) => collector.line(r));
      } else {
        fields[current].push(...rows);
      }
      seenContent = true;
      i = end - 1;
      continue;
    }

    if (current === 'samples' && isSampleItem(line)) {
      collector.flush();
      continue;
    }

    const label = matchLabel(line);
    if (label && isSectionStart(label, line, current === 'samples')) {
      const { kind, rest } = label;
      if (kind === 'time' || kind === 'memory') {
        const value = vault.restore(rest, 'body');
        if (!rest) pendingLimit = kind;
        else if (kind === 'time') timeLimit = parseTimeMs(value);
        else memoryLimit = parseMemoryMb(value);
        continue;
      }
      seenContent = true;
      if (kind === 'sampleInput' || kind === 'sampleOutput') {
        current = 'samples';
        collector.start(kind === 'sampleInput' ? 'input' : 'output', rest);
      } else if (kind === 'samples') {
        collector.flush();
        current = 'samples';
        if (rest) collector.line(rest);
      } else if (current === 'samples' && (kind === 'input' || kind === 'output' || kind === 'explanation')) {
        collector.start(kind, rest);
      } else {
        if (current === 'samples') collector.flush();
        current = kind;
        // Several headings can share one field (e.g. Constraints + Subtasks)
        if (fields[kind].some((l) => l.trim())) fields[kind].push('', `**${line.replace(/^[\s#]+|[*_]{2}/g, '').trim()}**`, '');
        else if (rest) fields[kind].push(rest);
      }
      continue;
    }

    // Title: the first heading (or "Bài 1: ..." line) before any other content
    if (!title && !seenContent && line.trim()) {
      const heading = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
      const bold = /^\s*\*\*([^*]+)\*\*\s*$/.exec(line);
      const numbered = /^\s*((?:bài|câu|problem)\s+[\dA-Z]+\s*[.:\-–]\s*.{1,120})$/iu.exec(line);
      const lettered = /^\s*[A-Z]\d?\.\s+(\S.{0,80})$/u.exec(line);
      const found = heading?.[1] || bold?.[1] || numbered?.[1] || lettered?.[1];
      if (found) {
        title = vault
          .restore(found)
          .replace(/\*\*|__/g, '')
          .replace(/^(?:bài|câu|problem)(?:\s+(?:tập|toán))?(?:\s+[\dA-Z]+)?\s*[.:\-–]\s*/iu, '')
          .trim();
        continue;
      }
    }

    if (line.trim()) seenContent = true;
    if (current === 'samples') collector.line(line);
    else fields[current].push(line);
  }
  collector.flush();

  const finish = (parts: string[]) =>
    vault
      .restore(parts.join('\n').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n'))
      .replace(/^\n+|\s+$/g, '')
      .replace(/^(?:-{3,}\s*\n\s*)+|(?:\n\s*-{3,})+$/g, '')
      .replace(/^-{3,}$/, '')
      .trimEnd();

  const samples = collector.samples;
  let explanation = finish([...collector.loose, '', ...fields.explanation]);
  if (explanation) {
    // The form stores explanations per example, so a shared note goes to the last one
    if (samples.length === 0) samples.push({ input: '', output: '', explanation: '' });
    const last = samples[samples.length - 1];
    last.explanation = [last.explanation, explanation].filter(Boolean).join('\n\n');
  }
  explanation = samples[0]?.explanation || '';

  return {
    title,
    description: finish(fields.description),
    input_description: finish(fields.input),
    output_description: finish(fields.output),
    constraints: finish(fields.constraints),
    samples,
    sample_input: samples[0]?.input || '',
    sample_output: samples[0]?.output || '',
    explanation,
    time_limit_ms: timeLimit,
    memory_limit_mb: memoryLimit,
  };
}
