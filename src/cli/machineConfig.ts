import * as vscode from "vscode";

// Execution, environment, sandbox, and permission mode settings must come from
// User, Remote, or Policy configuration, never from a repository's workspace
// settings file.
export function readMachineSetting<T>(key: string, fallback: T): T {
  const cfg = vscode.workspace.getConfiguration("devin");
  if (typeof cfg.inspect === "function") {
    const inspected = cfg.inspect<T>(key);
    if (inspected) {
      if (inspected.globalValue !== undefined) {
        return inspected.globalValue;
      }
      if (inspected.workspaceValue !== undefined || inspected.workspaceFolderValue !== undefined) {
        return inspected.defaultValue !== undefined ? inspected.defaultValue : fallback;
      }
    }
  }
  return cfg.get<T>(key, fallback);
}
