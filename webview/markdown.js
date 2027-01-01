import MarkdownIt from "markdown-it";
import { isWhiteSpace, isPunctChar, isMdAsciiPunct } from "markdown-it/lib/common/utils.mjs";
import hljs from "highlight.js/lib/common";
import katex from "katex";

function isCjk(cp) {
  return (
    (cp >= 0x2e80 && cp <= 0x2fff) ||
    (cp >= 0x3040 && cp <= 0x33ff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0xac00 && cp <= 0xd7af) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe4f) ||
    (cp >= 0x20000 && cp <= 0x323af)
  );
}

function isEastAsianPunct(cp) {
  return (
    (cp >= 0x3001 && cp <= 0x303f) ||
    (cp >= 0xff01 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    cp === 0x2018 ||
    cp === 0x2019 ||
    cp === 0x201c ||
    cp === 0x201d ||
    cp === 0x2014 ||
    cp === 0x2026 ||
    cp === 0x00b7
  );
}

function isAsciiWordOrDollar(ch) {
  return (
    ch === 0x24 ||
    (ch >= 0x30 && ch <= 0x39) ||
    (ch >= 0x41 && ch <= 0x5a) ||
    (ch >= 0x61 && ch <= 0x7a)
  );
}

function isInlineMathSpace(ch) {
  return ch === 0x20 || ch === 0x09 || ch === 0x0a || ch === 0x0d;
}

function isEscaped(src, index, floor) {
  let backslashes = 0;
  for (let i = index - 1; i >= floor && src.charCodeAt(i) === 0x5c; i--) {
    backslashes++;
  }
  return backslashes % 2 === 1;
}

function findUnescaped(src, needle, from, max, singleLine) {
  const first = needle.charCodeAt(0);
  const len = needle.length;
  for (let i = from; i <= max - len; i++) {
    const ch = src.charCodeAt(i);
    if (singleLine && ch === 0x0a) {
      return -1;
    }
    if (ch === first && src.startsWith(needle, i) && !isEscaped(src, i, from)) {
      return i;
    }
  }
  return -1;
}

function renderTex(tex, displayMode) {
  try {
    return katex.renderToString(String(tex || "").trim(), {
      displayMode,
      throwOnError: false,
      trust: false,
      strict: "ignore"
    });
  } catch {
    return md.utils.escapeHtml(String(tex || ""));
  }
}

// Real markdown rendering for assistant messages. HTML is disabled so model
// output cannot inject markup; only the tags markdown-it emits are produced.
const md = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: true,
  highlight(code, lang) {
    // Mermaid fences render as a live diagram once the assistant turn settles;
    // until then (and on parse failure) the source shows as a normal code block.
    if ((lang || "").toLowerCase() === "mermaid") {
      return `<pre class="code-block mermaid-src" data-lang="mermaid"><code>${md.utils.escapeHtml(code)}</code></pre>`;
    }
    const language = lang && hljs.getLanguage(lang) ? lang : "";
    let body;
    if (language) {
      try {
        body = hljs.highlight(code, { language, ignoreIllegals: true }).value;
      } catch {
        body = md.utils.escapeHtml(code);
      }
    } else {
      body = md.utils.escapeHtml(code);
    }
    const attr = language ? ` data-lang="${language}"` : "";
    return `<pre class="code-block hljs"${attr}><code>${body}</code></pre>`;
  }
});

// CommonMark 0.30 blocks `**` when punctuation inside the span touches CJK or
// adjacent words on the outside (for example `中文**（重点）**` or `FP8**(E4M3)**`).
md.inline.State.prototype.scanDelims = function scanDelims(start, canSplitWord) {
  const max = this.posMax;
  const marker = this.src.charCodeAt(start);

  let lastChar = 0x20;
  if (start > 0) {
    const lo = this.src.charCodeAt(start - 1);
    if (lo >= 0xdc00 && lo <= 0xdfff && start > 1) {
      const hi = this.src.charCodeAt(start - 2);
      lastChar = hi >= 0xd800 && hi <= 0xdbff ? ((hi - 0xd800) << 10) + (lo - 0xdc00) + 0x10000 : lo;
    } else {
      lastChar = lo;
    }
  }

  let pos = start;
  while (pos < max && this.src.charCodeAt(pos) === marker) {
    pos++;
  }
  const count = pos - start;
  const nextChar = pos < max ? this.src.codePointAt(pos) : 0x20;

  const isLastPunctChar = isMdAsciiPunct(lastChar) || isPunctChar(String.fromCodePoint(lastChar));
  const isNextPunctChar = isMdAsciiPunct(nextChar) || isPunctChar(String.fromCodePoint(nextChar));
  const isLastWhiteSpace = isWhiteSpace(lastChar);
  const isNextWhiteSpace = isWhiteSpace(nextChar);

  const isStrongStar = marker === 0x2a && count >= 2;
  const cjkBoundaryBefore = isCjk(lastChar) || isEastAsianPunct(nextChar);
  const cjkBoundaryAfter = isCjk(nextChar) || isEastAsianPunct(lastChar);

  const leftFlanking = !isNextWhiteSpace && (
    isStrongStar || !isNextPunctChar || isLastWhiteSpace || isLastPunctChar || cjkBoundaryBefore
  );
  const rightFlanking = !isLastWhiteSpace && (
    isStrongStar || !isLastPunctChar || isNextWhiteSpace || isNextPunctChar || cjkBoundaryAfter
  );

  const canOpen = leftFlanking && (canSplitWord || !rightFlanking || isLastPunctChar || isCjk(lastChar));
  const canClose = rightFlanking && (canSplitWord || !leftFlanking || isNextPunctChar || isCjk(nextChar));

  return { can_open: canOpen, can_close: canClose, length: count };
};

function mathBlock(state, startLine, endLine, silent) {
  if (state.sCount[startLine] - state.blkIndent >= 4) {
    return false;
  }
  const start = state.bMarks[startLine] + state.tShift[startLine];
  const max = state.eMarks[startLine];
  if (start + 2 > max) {
    return false;
  }
  const head = state.src.slice(start, start + 2);
  let close = "";
  if (head === "$$" && state.src.charCodeAt(start + 2) !== 0x24) {
    close = "$$";
  } else if (head === "\\[") {
    close = "\\]";
  } else {
    return false;
  }

  const firstRest = state.src.slice(start + 2, max);
  const sameLineClose = findUnescaped(firstRest, close, 0, firstRest.length, true);
  if (sameLineClose >= 0) {
    if (firstRest.slice(sameLineClose + close.length).trim().length > 0) {
      // Trailing prose or a second formula on the same line belongs to inline parsing.
      return false;
    }
    const content = firstRest.slice(0, sameLineClose);
    if (!content.trim()) {
      return false;
    }
    if (silent) {
      return true;
    }
    state.line = startLine + 1;
    const token = state.push("math_block", "div", 0);
    token.block = true;
    token.content = content;
    token.map = [startLine, state.line];
    return true;
  }

  let nextLine = startLine + 1;
  let found = false;
  let lastContent = "";
  for (; nextLine < endLine; nextLine++) {
    const lineStart = state.bMarks[nextLine] + state.tShift[nextLine];
    const lineMax = state.eMarks[nextLine];
    if (lineStart < lineMax && state.sCount[nextLine] < state.blkIndent) {
      break;
    }
    const lineText = state.src.slice(lineStart, lineMax);
    const trimmed = lineText.trimEnd();
    if (trimmed.endsWith(close) && !isEscaped(trimmed, trimmed.length - close.length, 0)) {
      const before = trimmed.slice(0, trimmed.length - close.length);
      if (close === "$$" && findUnescaped(before, "$$", 0, before.length, true) >= 0) {
        return false;
      }
      found = true;
      lastContent = before;
      break;
    }
  }
  if (!found) {
    return false;
  }
  if (silent) {
    return true;
  }

  const lines = [];
  if (firstRest.trim()) {
    lines.push(firstRest);
  }
  for (let line = startLine + 1; line < nextLine; line++) {
    lines.push(state.getLines(line, line + 1, state.blkIndent, false).replace(/\n$/, ""));
  }
  if (lastContent.trim()) {
    lines.push(lastContent);
  }

  state.line = nextLine + 1;
  const token = state.push("math_block", "div", 0);
  token.block = true;
  token.content = lines.join("\n");
  token.map = [startLine, state.line];
  return true;
}

function mathInline(state, silent) {
  const src = state.src;
  const pos = state.pos;
  const max = state.posMax;
  const ch = src.charCodeAt(pos);

  // LaTeX \( ... \) and \[ ... \] delimiters.
  if (ch === 0x5c && pos + 3 < max) {
    const next = src.charCodeAt(pos + 1);
    if (next === 0x28 || next === 0x5b) {
      const display = next === 0x5b;
      const close = display ? "\\]" : "\\)";
      const end = findUnescaped(src, close, pos + 2, max, false);
      if (end < 0) {
        return false;
      }
      const content = src.slice(pos + 2, end);
      if (!content.trim()) {
        return false;
      }
      if (!silent) {
        const token = state.push(display ? "math_inline_display" : "math_inline", "span", 0);
        token.content = content;
      }
      state.pos = end + 2;
      return true;
    }
    return false;
  }

  if (ch !== 0x24 || pos + 2 >= max) {
    return false;
  }

  // Inline $$ ... $$ inside a paragraph or list item.
  if (src.charCodeAt(pos + 1) === 0x24) {
    if (src.charCodeAt(pos + 2) === 0x24) {
      return false;
    }
    const end = findUnescaped(src, "$$", pos + 2, max, false);
    if (end < 0) {
      return false;
    }
    const content = src.slice(pos + 2, end);
    if (!content.trim()) {
      return false;
    }
    if (!silent) {
      const token = state.push("math_inline_display", "span", 0);
      token.content = content;
    }
    state.pos = end + 2;
    return true;
  }

  // Single $ ... $ inline math, guarded against currency ($5-$10) and shell ($PATH).
  const prevChar = pos > 0 ? src.charCodeAt(pos - 1) : 0;
  if (isAsciiWordOrDollar(prevChar) || isInlineMathSpace(src.charCodeAt(pos + 1))) {
    return false;
  }

  for (let end = pos + 1; end < max; end++) {
    const c = src.charCodeAt(end);
    if (c === 0x0a) {
      return false;
    }
    if (c === 0x24 && !isEscaped(src, end, pos + 1)) {
      if (isInlineMathSpace(src.charCodeAt(end - 1))) {
        return false;
      }
      const afterChar = end + 1 < max ? src.charCodeAt(end + 1) : 0;
      // A dollar starting a shell expansion cannot also close this formula.
      if (isAsciiWordOrDollar(afterChar) || afterChar === 0x5f || afterChar === 0x7b || afterChar === 0x28) {
        return false;
      }
      const content = src.slice(pos + 1, end);
      if (!content.trim()) {
        return false;
      }
      if (!silent) {
        const token = state.push("math_inline", "span", 0);
        token.content = content;
      }
      state.pos = end + 1;
      return true;
    }
  }
  return false;
}

md.block.ruler.after("blockquote", "math_block", mathBlock, {
  alt: ["paragraph", "reference", "blockquote", "list"]
});
md.inline.ruler.before("escape", "math_inline", mathInline);

md.renderer.rules.math_inline = (tokens, idx) => renderTex(tokens[idx].content, false);
md.renderer.rules.math_inline_display = (tokens, idx) =>
  `<span class="math-display-inline">${renderTex(tokens[idx].content, true)}</span>`;
md.renderer.rules.math_block = (tokens, idx) =>
  `<div class="math-block">${renderTex(tokens[idx].content, true)}</div>\n`;

const defaultFence = md.renderer.rules.fence;
md.renderer.rules.fence = (tokens, idx, options, env, slf) => {
  const info = (tokens[idx].info || "").trim().split(/\s+/)[0].toLowerCase();
  if (info === "math" || info === "katex") {
    return `<div class="math-block">${renderTex(tokens[idx].content, true)}</div>\n`;
  }
  return defaultFence(tokens, idx, options, env, slf);
};

const defaultLinkValidator = md.validateLink.bind(md);
md.validateLink = (url) => /^file:/i.test(url) || defaultLinkValidator(url);

export function renderMarkdown(src) {
  return md.render(src || "");
}

// Syntax-highlighted shell command (inline HTML), for the terminal tool card.
export function renderShell(src) {
  const code = String(src || "");
  try {
    return hljs.highlight(code, { language: "bash", ignoreIllegals: true }).value;
  } catch {
    return md.utils.escapeHtml(code);
  }
}

export function renderMarkdownInline(src) {
  return md.renderInline(src || "");
}

// Syntax-highlighted code (inline HTML) in an explicit language, for tool result
// bodies (e.g. pretty-printed JSON from an MCP tool).
export function renderCode(src, lang) {
  const code = String(src || "");
  const language = lang && hljs.getLanguage(lang) ? lang : "";
  if (!language) {
    return md.utils.escapeHtml(code);
  }
  try {
    return hljs.highlight(code, { language, ignoreIllegals: true }).value;
  } catch {
    return md.utils.escapeHtml(code);
  }
}
