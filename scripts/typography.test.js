// Tests for VS Code font and font size alignment across the host, the chat
// webview, and the shared stylesheet.

const { after, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const esbuild = require("esbuild");
const { createHarness } = require("./webview-harness");
const { createManager, cleanup } = require("./chat-harness");
const fixture = require("./model-fixture");

const ROOT = path.resolve(__dirname, "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "devin-typography-"));

const typoOut = path.join(TMP, "typography.js");
esbuild.buildSync({
  entryPoints: [path.join(ROOT, "src/ui/typography.ts")],
  outfile: typoOut,
  bundle: true,
  platform: "node",
  format: "cjs",
  logLevel: "error",
  alias: { vscode: path.join(__dirname, "vscode-stub.js") }
});
const { affectsTypographyConfiguration, readTypography, typographyStyleTag } = require(typoOut);

const webviewWindows = [];
after(async () => {
  for (const w of webviewWindows) w.close();
  await cleanup();
  fs.rmSync(TMP, { recursive: true, force: true });
});

test("readTypography follows chat and editor settings with explicit chat code size taking precedence", () => {
  const prev = globalThis.__dvConfig;
  try {
    globalThis.__dvConfig = {};
    assert.deepEqual(readTypography(), {
      fontFamily: "",
      fontSize: null,
      codeFontFamily: "",
      codeFontSize: null
    });
    assert.equal(typographyStyleTag(), '<style id="dv-typography"></style>');

    // "default" means defer to VS Code's workbench or editor variables.
    globalThis.__dvConfig = {
      "chat.fontFamily": "default",
      "chat.fontSize": 15,
      "chat.editor.fontFamily": "DEFAULT",
      "editor.fontFamily": "'Fira Code', monospace",
      "editor.fontSize": 14
    };
    assert.deepEqual(readTypography(), {
      fontFamily: "",
      fontSize: 15,
      codeFontFamily: "'Fira Code', monospace",
      codeFontSize: 14
    });

    // An explicit chat.editor.fontSize overrides editor.fontSize, while 0 falls back.
    globalThis.__dvConfig["chat.editor.fontSize"] = 12;
    globalThis.__dvConfig["chat.editor.fontFamily"] = "'JetBrains Mono'";
    globalThis.__dvConfig["chat.fontFamily"] = "Inter, sans-serif";
    assert.deepEqual(readTypography(), {
      fontFamily: "Inter, sans-serif",
      fontSize: 15,
      codeFontFamily: "'JetBrains Mono'",
      codeFontSize: 12
    });

    globalThis.__dvConfig["chat.editor.fontSize"] = 0;
    assert.equal(readTypography().codeFontSize, 14);
  } finally {
    globalThis.__dvConfig = prev;
  }
});

test("typography sanitizes malformed font families and rejects invalid sizes", () => {
  const prev = globalThis.__dvConfig;
  try {
    globalThis.__dvConfig = {
      "chat.fontFamily": "'Unclosed Font; } body { display: none }",
      "chat.fontSize": -5,
      "editor.fontFamily": "Menlo\n;{}",
      "editor.fontSize": 999
    };
    const t = readTypography();
    assert.ok(!/[;{}'"]/.test(t.fontFamily), `unexpected unsafe chars in ${t.fontFamily}`);
    assert.equal(t.fontSize, null);
    assert.equal(t.codeFontFamily, "Menlo");
    assert.equal(t.codeFontSize, null);

    const tag = typographyStyleTag();
    assert.match(tag, /^<style id="dv-typography">:root \{.*--dv-font-family:/);
    assert.ok(!tag.includes("--dv-font-size"));
    assert.ok(!tag.includes("--dv-code-font-size"));
  } finally {
    globalThis.__dvConfig = prev;
  }
});

test("affectsTypographyConfiguration matches chat and editor font settings only", () => {
  const eventFor = (changed) => ({
    affectsConfiguration: (section) => changed === section || changed.startsWith(section + ".")
  });
  for (const key of [
    "chat.fontFamily",
    "chat.fontSize",
    "chat.editor.fontFamily",
    "chat.editor.fontSize",
    "editor.fontFamily",
    "editor.fontSize"
  ]) {
    assert.equal(affectsTypographyConfiguration(eventFor(key)), true, key);
  }
  assert.equal(affectsTypographyConfiguration(eventFor("editor.tabSize")), false);
  assert.equal(affectsTypographyConfiguration(eventFor("devin.defaultMode")), false);
});

test("the chat host embeds initial typography and pushes live updates when VS Code font settings change", { skip: process.platform === "win32" }, async () => {
  const prev = globalThis.__dvConfig;
  const m = createManager();
  try {
    Object.assign(globalThis.__dvConfig, {
      "chat.fontFamily": "Inter",
      "chat.fontSize": 16,
      "editor.fontSize": 15
    });
    m.resolveSidebar();
    assert.match(m.sidebarWebview.html, /<style id="dv-typography">:root \{[^<]*--dv-font-family: Inter, var\(--vscode-font-family\);[^<]*--dv-font-size: 16px;[^<]*--dv-code-font-size: 15px;/);

    await m.ready(m.sidebarWebview);
    const initial = m.sidebarPosted.filter((p) => p.type === "capabilities").at(-1);
    assert.ok(initial, "expected initial capabilities");
    assert.equal(initial.typography.fontFamily, "Inter");
    assert.equal(initial.typography.fontSize, 16);
    assert.equal(initial.typography.codeFontSize, 15);

    globalThis.__dvConfig["chat.fontSize"] = 18;
    globalThis.__dvConfig["editor.fontSize"] = 17;
    globalThis.__dvVscode.window.__fire.configChanged.fire({
      affectsConfiguration: (k) => k === "chat.fontSize" || k === "editor.fontSize"
    });

    const updated = m.sidebarPosted.filter((p) => p.type === "capabilities").at(-1);
    assert.equal(updated.typography.fontSize, 18);
    assert.equal(updated.typography.codeFontSize, 17);
  } finally {
    await m.dispose();
    globalThis.__dvConfig = prev;
  }
});

test("the chat webview applies typography variables and scales interactive controls and Mermaid", async () => {
  let mermaidInit = null;
  const mermaidRenders = [];
  const h = createHarness({
    beforeLoad(win) {
      win.document.body.dataset.mermaidSrc = "mermaid.js";
      const origAppend = win.document.head.appendChild.bind(win.document.head);
      win.document.head.appendChild = (node) => {
        const res = origAppend(node);
        if (node && node.tagName === "SCRIPT" && node.src.includes("mermaid.js")) {
          win.__mermaid = {
            initialize: (cfg) => { mermaidInit = cfg; },
            render: async (_id, src) => {
              mermaidRenders.push({ src, config: mermaidInit });
              return { svg: `<svg data-font-size="${mermaidInit.themeVariables?.fontSize}"></svg>` };
            }
          };
          setTimeout(() => node.onload && node.onload(), 0);
        }
        return res;
      };
    }
  });
  webviewWindows.push(h.window);

  h.post({ type: "ready" });
  h.post({ type: "body", body: "thread" });
  h.post(fixture.options());
  const typography = {
    fontFamily: "IBM Plex Sans",
    fontSize: 18,
    codeFontFamily: "JetBrains Mono",
    codeFontSize: 16
  };
  h.post({ type: "capabilities", typography });
  await h.settle(20);

  const styleEl = h.document.getElementById("dv-typography");
  assert.ok(styleEl, "expected #dv-typography style element");
  assert.match(styleEl.textContent, /--dv-font-family: IBM Plex Sans, var\(--vscode-font-family\);/);
  assert.match(styleEl.textContent, /--dv-font-size: 18px;/);
  assert.match(styleEl.textContent, /--dv-code-font-family: JetBrains Mono, var\(--vscode-editor-font-family, monospace\);/);
  assert.match(styleEl.textContent, /--dv-code-font-size: 16px;/);

  // Composer input minimum height scales from 52px at 13px -> round(52 * 18 / 13) = 72px.
  const input = h.document.getElementById("input");
  assert.equal(input.style.height, "72px");

  // Model picker popup preferred width scales from 400px -> round(400 * 18 / 13) = 554px when viewport permits.
  const group = h.document.getElementById("model-picker-group");
  group.getBoundingClientRect = () => ({ left: 20, right: 260, width: 240, top: 620, bottom: 650, height: 30 });
  h.window.innerWidth = 900;
  h.window.innerHeight = 800;
  h.document.getElementById("modelBtn").click();
  await h.settle(10);
  const popup = h.document.getElementById("model-picker-popup");
  assert.equal(popup.style.width, "554px");

  // Mermaid receives the configured chat font family.
  h.post({ type: "userMessage", text: "draw" });
  h.post({ type: "assistantStart" });
  h.post({ type: "assistantChunk", text: "```mermaid\ngraph TD;\nA-->B;\n```\n" });
  h.post({ type: "capabilities", typography: { ...typography, fontSize: 19 } });
  assert.equal(h.document.querySelector('script[src="mermaid.js"]'), null, "font changes leave streaming diagrams as source");
  h.post({ type: "capabilities", typography });
  h.post({ type: "assistantEnd" });
  assert.ok(await h.until(() => h.document.querySelector(".mermaid-diagram"), 1000), "Mermaid rendered");
  assert.match(mermaidInit.fontFamily, /^IBM Plex Sans,/);
  assert.equal(mermaidInit.themeVariables?.fontSize, "18px");

  h.post({
    type: "capabilities",
    typography: { fontFamily: "Georgia", fontSize: 22, codeFontFamily: "monospace", codeFontSize: 16 }
  });
  assert.ok(await h.until(() =>
    h.document.querySelector(".mermaid-diagram svg")?.dataset.fontSize === "22px", 1000
  ), "existing diagrams follow font changes");
  assert.equal(mermaidRenders.length, 2);
  assert.equal(mermaidRenders[1].src, mermaidRenders[0].src);
  assert.match(mermaidRenders[1].config.fontFamily, /^Georgia,/);
  assert.equal(h.errors().length, 0);
});

test("font changes during a Mermaid render cannot leave a stale diagram", async () => {
  let config;
  let finishFirst;
  const renderedSizes = [];
  const h = createHarness({
    beforeLoad(win) {
      win.document.body.dataset.mermaidSrc = "mermaid.js";
      const append = win.document.head.appendChild.bind(win.document.head);
      win.document.head.appendChild = (node) => {
        const result = append(node);
        if (node.tagName === "SCRIPT" && node.src.includes("mermaid.js")) {
          win.__mermaid = {
            initialize: (value) => { config = value; },
            render: (_id, _src) => {
              const size = config.themeVariables?.fontSize;
              renderedSizes.push(size);
              const value = { svg: `<svg data-font-size="${size}"></svg>` };
              return renderedSizes.length === 1
                ? new Promise((resolve) => { finishFirst = () => resolve(value); })
                : Promise.resolve(value);
            }
          };
          setTimeout(() => node.onload?.(), 0);
        }
        return result;
      };
    }
  });
  webviewWindows.push(h.window);
  try {
    h.post({ type: "body", body: "thread" });
    h.post({ type: "capabilities", typography: { fontFamily: "Georgia", fontSize: 14 } });
    h.post({ type: "userMessage", text: "draw" });
    h.post({ type: "assistantStart" });
    h.post({ type: "assistantChunk", text: "```mermaid\nflowchart TD\nA-->B\n```" });
    h.post({ type: "assistantEnd" });
    assert.ok(await h.until(() => finishFirst, 1000), "the first render is pending");

    h.post({ type: "capabilities", typography: { fontFamily: "Georgia", fontSize: 20 } });
    finishFirst();
    assert.ok(await h.until(() =>
      h.document.querySelector(".mermaid-diagram svg")?.dataset.fontSize === "20px", 1000
    ), "the finished diagram uses the latest font");
    assert.deepEqual(renderedSizes, ["14px", "20px"]);
    assert.equal(h.errors().length, 0);
  } finally {
    finishFirst?.();
  }
});

test("main.css binds root, code blocks, and UI metrics to scalable tokens without hardcoded pixel font sizes", () => {
  const css = fs.readFileSync(path.join(ROOT, "media", "main.css"), "utf8");
  assert.match(css, /html,\s*\nbody\s*\{[^}]*font-family:\s*var\(--dv-font-family,\s*var\(--vscode-font-family\)\)/);
  assert.match(css, /html,\s*\nbody\s*\{[^}]*font-size:\s*var\(--dv-font-size,\s*var\(--vscode-font-size,\s*13px\)\)/);
  assert.match(css, /\.bubble code\s*\{[^}]*font-family:\s*var\(--dv-code-family\)[^}]*font-size:\s*var\(--dv-code-size\)/);
  assert.match(css, /\.tool-pre\s*\{[^}]*font-family:\s*var\(--dv-code-family\)[^}]*font-size:\s*var\(--dv-code-size\)/);
  assert.match(css, /\.tool-command\s*\{[^}]*font-family:\s*var\(--dv-code-family\)[^}]*font-size:\s*var\(--dv-code-size\)/);

  // Every font-size rule in main.css must be relative or token driven (only the 13px fallback inside var(...) is allowed).
  const rawPxFontSizes = css.match(/font-size:\s*\d+(?:\.\d+)?px/g) || [];
  assert.deepEqual(rawPxFontSizes, [], `unexpected hardcoded pixel font-size rules: ${rawPxFontSizes.join(", ")}`);
});
