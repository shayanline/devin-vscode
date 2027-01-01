// Tests for Markdown bold delimiter handling and TeX formula rendering across
// webview/markdown.js, the live chat webview, and packaged KaTeX assets.

const { after, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const esbuild = require("esbuild");
const { createHarness } = require("./webview-harness");
const { createManager, cleanup } = require("./chat-harness");

const ROOT = path.resolve(__dirname, "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "devin-markdown-"));

const mdOut = path.join(TMP, "markdown.js");
esbuild.buildSync({
  entryPoints: [path.join(ROOT, "webview/markdown.js")],
  outfile: mdOut,
  bundle: true,
  platform: "node",
  format: "cjs",
  logLevel: "error"
});
const { renderMarkdown, renderMarkdownInline } = require(mdOut);

const windows = [];
after(async () => {
  for (const w of windows) w.close();
  await cleanup();
  fs.rmSync(TMP, { recursive: true, force: true });
});

test("double asterisk bold renders cleanly across CJK, fullwidth punctuation, and mixed technical tokens", () => {
  const cases = [
    ["普通**粗体**文字", "普通<strong>粗体</strong>文字"],
    ["带括号**（注意）**后面的中文", "带括号<strong>（注意）</strong>后面的中文"],
    ["带引号**“重点”**后面的中文", "带引号<strong>“重点”</strong>后面的中文"],
    ["结尾标点**注意：**后面的中文", "结尾标点<strong>注意：</strong>后面的中文"],
    ["书名号**《手册》**内容", "书名号<strong>《手册》</strong>内容"],
    ["百分号**100%**的性能", "百分号<strong>100%</strong>的性能"],
    ["代码名**foo()**的调用", "代码名<strong>foo()</strong>的调用"],
    ["语言**C++**编译", "语言<strong>C++</strong>编译"],
    ["路径**/usr/bin**目录", "路径<strong>/usr/bin</strong>目录"],
    ["变量**$CUDA_HOME**设置", "变量<strong>$CUDA_HOME</strong>设置"],
    ["单引号**'test'**后面的字", "单引号<strong>'test'</strong>后面的字"],
    ["双引号**\"test\"**后面的字", "双引号<strong>&quot;test&quot;</strong>后面的字"],
    ["在SM90**(Hopper)**架构下", "在SM90<strong>(Hopper)</strong>架构下"],
    ["架构**(Hopper)**SM90", "架构<strong>(Hopper)</strong>SM90"],
    ["支持FP8**(E4M3)**和FP8**(E5M2)**格式", "支持FP8<strong>(E4M3)</strong>和FP8<strong>(E5M2)</strong>格式"],
    ["API**“v2”**API", "API<strong>“v2”</strong>API"]
  ];

  for (const [input, expected] of cases) {
    assert.equal(renderMarkdownInline(input), expected, `failed on: ${input}`);
  }

  // Spaced operators, pointer syntax, and snake_case identifiers stay untouched.
  assert.equal(renderMarkdownInline("void **a, **b;"), "void **a, **b;");
  assert.equal(renderMarkdownInline("2 ** 3 + 4 ** 5"), "2 ** 3 + 4 ** 5");
  assert.equal(renderMarkdownInline("** not bold **"), "** not bold **");
  assert.equal(renderMarkdownInline("snake_case_one and snake_case_two"), "snake_case_one and snake_case_two");
  assert.equal(renderMarkdownInline("***bold italic***"), "<em><strong>bold italic</strong></em>");
});

test("TeX inline and block math render via KaTeX without mangling underscores or backslashes", () => {
  // Inline $...$ with multiple underscores and CJK neighbors.
  const inlineHtml = renderMarkdown("其中$x_{i,j} + y_{i,j} = z_{i,j}$成立。");
  assert.match(inlineHtml, /class="katex"/);
  assert.ok(!inlineHtml.includes("<em>"), "underscores inside math must not become emphasis");

  // Bold wrapping inline math.
  const boldMath = renderMarkdownInline("复杂度为**$O(N \\log N)$**级别");
  assert.match(boldMath, /<strong><span class="katex">/);
  assert.match(renderMarkdownInline("${x}$"), /class="katex"/);
  assert.match(renderMarkdownInline("$(x+1)$"), /class="katex"/);

  // LaTeX \(...\) and \[...\] delimiters.
  assert.match(renderMarkdown("Inline \\( \\frac{a}{b} \\) formula."), /class="katex"/);
  const bracketDisplay = renderMarkdown("\\[\n\\sum_{k=1}^{n} k = \\frac{n(n+1)}{2}\n\\]");
  assert.match(bracketDisplay, /class="math-block"/);
  assert.match(bracketDisplay, /class="katex-display"/);

  // Multiline $$...$$ with matrix row breaks (\\) right after a paragraph.
  const matrix = renderMarkdown([
    "矩阵定义如下：",
    "$$",
    "A = \\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}",
    "$$"
  ].join("\n"));
  assert.match(matrix, /<p>矩阵定义如下：<\/p>\s*<div class="math-block">/);
  assert.match(matrix, /class="katex-display"/);

  // Inline $$...$$ inside prose on one line keeps surrounding text outside TeX.
  const mixedLine = renderMarkdown("质能方程 $$E = mc^2$$ 是经典结论。");
  assert.match(mixedLine, /质能方程 <span class="math-display-inline">.*class="katex-display".*<\/span> 是经典结论。/);

  // Fenced ```math block renders as display math rather than a code block.
  const fencedMath = renderMarkdown("```math\n\\text{吞吐量} = \\frac{\\text{FLOPs}}{t}\n```");
  assert.match(fencedMath, /^<div class="math-block">/);
  assert.ok(!fencedMath.includes("<pre"), "math fence must not wrap in pre/code");
  assert.ok(fencedMath.includes("吞吐量"));
});

test("currency, shell variables, code spans, and untrusted TeX commands stay safe", () => {
  const nonMath = [
    "Prices are $100 and $200 today.",
    "The range is $5-$10 or $5/$10 per MTok.",
    "Compare ($50)/($60) across tiers.",
    "Export $HOME/bin:$PATH/bin in bash.",
    "export PATH=${HOME}/bin:${PATH}",
    'Use $(pwd)/$(basename "$HOME") as the path.',
    "Escaped \\$x + \\$y stays literal.",
    "Inline code `$x_1 + x_2$` stays code.",
    "```bash\necho \"$a + $b\"\n```"
  ];
  for (const sample of nonMath) {
    const html = renderMarkdown(sample);
    assert.ok(!/class="katex(?:-error)?"/.test(html), `unexpected KaTeX match in: ${sample}`);
  }

  // Untrusted commands like javascript: links must never emit executable anchors.
  const untrusted = renderMarkdown("$\\href{javascript:alert(1)}{click}$");
  assert.ok(!untrusted.includes("<a "), "katex trust must stay disabled");
  assert.ok(!untrusted.includes("href="), "untrusted href attribute must not be emitted");
});

test("the chat webview and packaged assets render bold CJK and TeX formulas end to end", async () => {
  const m = createManager();
  try {
    m.resolveSidebar();
    assert.match(m.sidebarWebview.html, /katex\.css/, "chat webview must link katex.css");
  } finally {
    await m.dispose();
  }

  assert.ok(fs.existsSync(path.join(ROOT, "dist", "katex.css")), "dist/katex.css must be built");
  const woff2 = fs.readdirSync(path.join(ROOT, "dist", "fonts")).filter((f) => f.endsWith(".woff2"));
  assert.ok(woff2.length >= 20, "expected KaTeX woff2 fonts in dist/fonts");

  const h = createHarness();
  windows.push(h.window);
  h.post({ type: "ready" });
  h.post({ type: "body", body: "thread" });
  h.post({ type: "userMessage", text: "请解释**（注意力机制）**中的 $Q K^T / \\sqrt{d_k}$" });
  h.post({ type: "assistantStart" });
  h.post({
    type: "assistantChunk",
    text: "核心公式为 **Softmax（缩放点积）**：\n$$\n\\text{Attention}(Q, K, V) = \\text{softmax}\\left(\\frac{QK^T}{\\sqrt{d_k}}\\right)V\n$$"
  });
  h.post({ type: "assistantEnd" });
  await h.settle(30);

  const reqStrong = h.thread().querySelector(".req-text strong");
  assert.ok(reqStrong && reqStrong.textContent === "（注意力机制）");
  assert.ok(h.thread().querySelector(".req-text .katex"), "user bubble renders inline TeX");

  const respStrong = h.thread().querySelector(".resp-text strong");
  assert.ok(respStrong && respStrong.textContent === "Softmax（缩放点积）");
  assert.ok(h.thread().querySelector(".resp-text .math-block .katex-display"), "assistant bubble renders display TeX");
  assert.equal(h.errors().length, 0);
});
