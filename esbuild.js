const esbuild = require("esbuild");
const fs = require("fs");
const path = require("path");

const production = process.argv.includes("--production");
const watch = process.argv.includes("--watch");

function copyKatexAssets() {
  const katexDir = path.join(__dirname, "node_modules", "katex", "dist");
  const outDir = path.join(__dirname, "dist");
  const fontsOut = path.join(outDir, "fonts");
  fs.mkdirSync(fontsOut, { recursive: true });
  const rawCss = fs.readFileSync(path.join(katexDir, "katex.min.css"), "utf8");
  const woff2Css = rawCss.replace(/,url\(fonts\/[^)]+\.(?:woff|ttf)\)\s*format\("(?:woff|truetype)"\)/g, "");
  fs.writeFileSync(path.join(outDir, "katex.css"), woff2Css);
  const fontsIn = path.join(katexDir, "fonts");
  for (const name of fs.readdirSync(fontsIn)) {
    if (name.endsWith(".woff2")) {
      fs.copyFileSync(path.join(fontsIn, name), path.join(fontsOut, name));
    }
  }
}

async function main() {
  const extensionCtx = await esbuild.context({
    entryPoints: ["src/extension.ts"],
    bundle: true,
    format: "cjs",
    minify: production,
    sourcemap: !production,
    platform: "node",
    target: "node18",
    outfile: "dist/extension.js",
    external: ["vscode"],
    logLevel: "info"
  });

  // The working mark imports the shipped Devin logo as text, so its bundle
  // carries the asset bytes rather than copied markup.
  const webviewCtx = await esbuild.context({
    entryPoints: ["webview/main.js"],
    bundle: true,
    format: "iife",
    minify: production,
    sourcemap: !production,
    platform: "browser",
    target: "es2020",
    outfile: "dist/webview.js",
    loader: { ".svg": "text" },
    logLevel: "info"
  });

  // Mermaid ships as its own bundle, injected on demand by the webview so its
  // multi-MB weight never loads unless a diagram actually appears.
  const mermaidCtx = await esbuild.context({
    entryPoints: ["webview/mermaid-entry.js"],
    bundle: true,
    format: "iife",
    minify: production,
    sourcemap: !production,
    platform: "browser",
    target: "es2020",
    outfile: "dist/mermaid.js",
    logLevel: "info"
  });

  // The settings surface is its own webview bundle (feature 3).
  const settingsCtx = await esbuild.context({
    entryPoints: ["webview/settings.js"],
    bundle: true,
    format: "iife",
    minify: production,
    sourcemap: !production,
    platform: "browser",
    target: "es2020",
    outfile: "dist/settings.js",
    logLevel: "info"
  });

  copyKatexAssets();
  const contexts = [extensionCtx, webviewCtx, mermaidCtx, settingsCtx];
  if (watch) {
    await Promise.all(contexts.map((c) => c.watch()));
  } else {
    await Promise.all(contexts.map((c) => c.rebuild()));
    await Promise.all(contexts.map((c) => c.dispose()));
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
