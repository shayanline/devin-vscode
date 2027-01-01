export interface Typography {
  fontFamily: string;
  fontSize: number | null;
  codeFontFamily: string;
  codeFontSize: number | null;
}

export const TYPOGRAPHY_SETTINGS_QUERY =
  "@id:chat.fontFamily @id:chat.fontSize @id:chat.editor.fontFamily @id:chat.editor.fontSize @id:editor.fontFamily @id:editor.fontSize";

export function cleanFontFamily(raw: unknown): string {
  if (typeof raw !== "string") {
    return "";
  }
  const cleaned = raw.replace(/[\r\n;{}<>\\]/g, "").trim();
  if (!cleaned || cleaned.toLowerCase() === "default") {
    return "";
  }
  const singles = (cleaned.match(/'/g) || []).length;
  const doubles = (cleaned.match(/"/g) || []).length;
  if (singles % 2 !== 0 || doubles % 2 !== 0) {
    return cleaned.replace(/['"]/g, "").trim();
  }
  return cleaned;
}

export function validFontSize(raw: unknown): number | null {
  const n = typeof raw === "number"
    ? raw
    : typeof raw === "string" && raw.trim()
      ? Number(raw)
      : NaN;
  if (!Number.isFinite(n) || n < 6 || n > 100) {
    return null;
  }
  return Math.round(n * 100) / 100;
}

export function typographyCss(t?: Partial<Typography> | null): string {
  if (!t) {
    return "";
  }
  const decls: string[] = [];
  const family = cleanFontFamily(t.fontFamily);
  if (family) {
    decls.push(`--dv-font-family: ${family}, var(--vscode-font-family);`);
  }
  const size = validFontSize(t.fontSize);
  if (size !== null) {
    decls.push(`--dv-font-size: ${size}px;`);
  }
  const codeFamily = cleanFontFamily(t.codeFontFamily);
  if (codeFamily) {
    decls.push(`--dv-code-font-family: ${codeFamily}, var(--vscode-editor-font-family, monospace);`);
  }
  const codeSize = validFontSize(t.codeFontSize);
  if (codeSize !== null) {
    decls.push(`--dv-code-font-size: ${codeSize}px;`);
  }
  return decls.length ? `:root { ${decls.join(" ")} }` : "";
}

interface StyleElementLike {
  id: string;
  textContent: string | null;
}

interface DocumentLike {
  head?: { appendChild(node: StyleElementLike): unknown } | null;
  getElementById(id: string): StyleElementLike | null;
  createElement(tagName: string): StyleElementLike;
}

export function applyTypography(doc: DocumentLike, t?: Partial<Typography> | null): number {
  const css = typographyCss(t);
  let styleEl = doc.getElementById("dv-typography");
  if (!styleEl && css && doc.head) {
    styleEl = doc.createElement("style");
    styleEl.id = "dv-typography";
    doc.head.appendChild(styleEl);
  }
  if (styleEl) {
    styleEl.textContent = css;
  }
  return validFontSize(t?.fontSize) ?? 13;
}
