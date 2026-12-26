import type { App, Command } from "obsidian";

export type ShortcutType = "command" | "file" | "url" | "local-file" | "local-folder";
export type OpenMode = "current" | "tab" | "window";
export type HtmlMode = "viewer" | "system";

export interface ShortcutAction {
  type: ShortcutType;
  target: string;
  commandName?: string;
  openMode?: OpenMode;
  htmlMode?: HtmlMode;
}

export interface ShortcutButton {
  kind: "button";
  name: string;
  icon: string;
  action: ShortcutAction;
}

export interface ShortcutGroup {
  kind: "group";
  name: string;
  icon: string;
  items: ShortcutButton[];
}

export type ShortcutItem = ShortcutButton | ShortcutGroup;

export const targetLabels: Record<ShortcutType, string> = {
  command: "命令", file: "库内文件", url: "链接", "local-file": "本地文件", "local-folder": "本地文件夹",
};

export function registeredCommand(app: App, id: string): Command | undefined {
  const registry = (app as App & { commands?: { commands?: Command[] | Record<string, Command> } }).commands?.commands;
  if (!id || !registry) return;
  if (Array.isArray(registry)) return registry.find(command => command.id === id);
  return Object.prototype.hasOwnProperty.call(registry, id) ? registry[id] : undefined;
}

const control = (s: string) => [...s].some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);
const disk = /^[a-z]:[\\/]/i;

function localPath(target: string): string | null {
  let value = target.trim();
  if (!value || control(value) || /^[\\/]{2}/.test(value)) return null;
  if (/^file:/i.test(value)) {
    if (value[5] !== "/") return null;
    try {
      const url = new URL(value);
      if (url.hostname || url.username || url.password || /%2f|%5c/i.test(url.pathname)) return null;
      value = decodeURIComponent(url.pathname);
      if (disk.test(value.slice(1))) value = value.slice(1);
    } catch { return null; }
  }
  if (control(value) || /^[\\/]{2}/.test(value)) return null;
  if (disk.test(value)) return /[<>:"|?*]/.test(value.slice(2)) ? null : value;
  return value.startsWith("/") ? value : null;
}

export function isHtmlTarget(value: string): boolean {
  return /\.html?$/i.test(localPath(value) ?? "");
}

export function resolveLink(input: string): { kind: "web" | "html"; value: string } | null {
  const value = input.trim();
  if (!value || control(value)) return null;
  // A legacy local document must never be handed to a web browser as a host name.
  if (/^(?:file:|[a-z]:[\\/]|[\\/])/i.test(value)) {
    return isHtmlTarget(value) ? { kind: "html", value } : null;
  }
  if (value.includes("\\") || /^[.?#]/.test(value)) return null;
  const scheme = /^[a-z][a-z\d+.-]*:/i.test(value);
  const withPort = /^(?:localhost|[\w.-]+\.[\w-]+):\d+(?:[/?#]|$)/i.test(value);
  try {
    const url = new URL(!scheme || withPort ? `https://${value}` : value);
    if (url.username || url.password) return null;
    if (url.protocol === "mailto:") {
      if (!url.pathname && !url.search) return null;
    } else if (url.protocol === "obsidian:") {
      if (!url.hostname) return null;
    } else if (url.protocol === "https:" || url.protocol === "http:") {
      if (!url.hostname || (scheme && !withPort && !/^https?:\/\/[^/]/i.test(value))) return null;
    } else return null;
    return { kind: "web", value: url.toString() };
  } catch { return null; }
}

export function actionIssue(action: ShortcutAction): string | null {
  const value = action.target.trim();
  if (control(value)) return "目标中含无效字符";
  switch (action.type) {
    case "command": return value ? null : "请选择命令";
    case "file":
      if (action.openMode && !["current", "tab", "window"].includes(action.openMode)) return "文件打开方式无效";
      if (!value) return "请选择库内文件";
      if (/^(?:[a-z][a-z\d+.-]*:|[\\/])|(?:^|[\\/])\.\.(?:[\\/]|$)/i.test(value)) return "请使用库内相对路径";
      return null;
    case "url":
      if (!value) return "请填写链接";
      if (resolveLink(value)) return null;
      return localPath(value) ? "请将类型改为本地文件或本地文件夹" : "链接无效或协议不支持";
    case "local-file":
    case "local-folder":
      if (!localPath(value)) return "请填写本机绝对路径";
      if (action.htmlMode && !["system", "viewer"].includes(action.htmlMode)) return "本地网页打开方式无效";
      return null;
    default: return "操作类型无效";
  }
}

export function shortcutIssue(item: ShortcutItem): string | null {
  if (!item.name.trim()) return "请填写名称";
  if (item.kind === "button") return actionIssue(item.action);
  if (!item.items.length) return "请至少添加一项";
  for (const child of item.items) {
    if (child.kind !== "button") return "不支持嵌套分组";
    const error = shortcutIssue(child);
    if (error) return error;
  }
  return null;
}

export function actionSummary(app: App, action: ShortcutAction): string {
  const target = action.type === "command"
    ? registeredCommand(app, action.target)?.name || action.commandName || action.target
    : action.target;
  return targetLabels[action.type] + " - " + (target || "未设置");
}

export function renamedVaultPath(path: string, oldPath: string, newPath: string): string {
  if (!path || !oldPath || !newPath) return path;
  const original = path.replace(/\\/g, "/").replace(/^\.\//, "");
  const before = oldPath.replace(/\\/g, "/").replace(/\/+$/, "");
  if (!before || (original !== before && !original.startsWith(before + "/"))) return path;
  return newPath.replace(/\\/g, "/").replace(/\/+$/, "") + original.slice(before.length);
}
