import * as vscode from "vscode";
import { cleanFontFamily, Typography, typographyCss, validFontSize } from "./typographyStyle";

const TYPOGRAPHY_KEYS = [
  "chat.fontFamily",
  "chat.fontSize",
  "chat.editor.fontFamily",
  "chat.editor.fontSize",
  "editor.fontFamily",
  "editor.fontSize"
];

export function affectsTypographyConfiguration(e: vscode.ConfigurationChangeEvent): boolean {
  return TYPOGRAPHY_KEYS.some((k) => e.affectsConfiguration(k));
}

export function readTypography(resource?: vscode.Uri): Typography {
  const scope = resource ?? vscode.workspace.workspaceFolders?.[0]?.uri;
  const chat = vscode.workspace.getConfiguration("chat", scope);
  const editor = vscode.workspace.getConfiguration("editor", scope);

  const inspectedCodeSize = chat.inspect?.<number>("editor.fontSize");
  const explicitChatCodeSize = inspectedCodeSize
    ? (inspectedCodeSize.workspaceFolderValue ?? inspectedCodeSize.workspaceValue ?? inspectedCodeSize.globalValue)
    : undefined;

  return {
    fontFamily: cleanFontFamily(chat.get<string>("fontFamily")),
    fontSize: validFontSize(chat.get<number>("fontSize")),
    codeFontFamily: cleanFontFamily(chat.get<string>("editor.fontFamily")) || cleanFontFamily(editor.get<string>("fontFamily")),
    codeFontSize: validFontSize(explicitChatCodeSize) ?? validFontSize(editor.get<number>("fontSize"))
  };
}

export function typographyStyleTag(resource?: vscode.Uri): string {
  return `<style id="dv-typography">${typographyCss(readTypography(resource))}</style>`;
}
