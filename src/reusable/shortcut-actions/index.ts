import { Notice } from "obsidian";
import { shortcutIssue, targetLabels } from "./model";
import type { ShortcutAction, ShortcutItem, ShortcutButton, ShortcutType } from "./model";

export * from "./model";

const format = "albus-shortcut";
const version = 1;
const invalid = "请先复制一个快捷方式或快捷方式组";
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function readAction(value: unknown): ShortcutAction {
  if (!record(value) || typeof value.type !== "string" ||
    !Object.prototype.hasOwnProperty.call(targetLabels, value.type) ||
    typeof value.target !== "string") throw new Error(invalid);
  const type = value.type as ShortcutType;
  const action: ShortcutAction = { type, target: value.target.trim() };
  if (type === "command" && typeof value.commandName === "string") action.commandName = value.commandName;
  if (type === "file" && value.openMode !== undefined) {
    const mode = value.openMode;
    if (mode !== "current" && mode !== "tab" && mode !== "window") throw new Error(invalid);
    action.openMode = mode;
  }
  if (type === "local-file" && value.htmlMode !== undefined) {
    if (value.htmlMode !== "system" && value.htmlMode !== "viewer") throw new Error(invalid);
    action.htmlMode = value.htmlMode;
  }
  return action;
}

function readItem(value: unknown, allowGroups: false): ShortcutButton;
function readItem(value: unknown, allowGroups: boolean): ShortcutItem;
function readItem(value: unknown, allowGroups: boolean): ShortcutItem {
  if (!record(value) || typeof value.name !== "string" || typeof value.icon !== "string") throw new Error(invalid);
  const base = { name: value.name, icon: value.icon };
  if (value.kind === "button") return { ...base, kind: "button", action: readAction(value.action) };
  if (value.kind !== "group" || !Array.isArray(value.items)) throw new Error(invalid);
  if (!allowGroups) throw new Error("组内只能粘贴单个快捷方式");
  return { ...base, kind: "group", items: value.items.map(item => readItem(item, false)) };
}

function checked(value: unknown, allowGroups: boolean): ShortcutItem {
  const result = readItem(value, allowGroups);
  const issue = shortcutIssue(result);
  if (issue) throw new Error(issue);
  return result;
}

// Construct the public payload by allowlist, in both directions. Never export plugin-specific state.
export function serializeShortcut(item: ShortcutItem): string {
  return JSON.stringify({ format, version, item: checked(item, true) });
}

export function parseShortcut(text: string, allowGroups = true): ShortcutItem {
  let payload: unknown;
  try { payload = JSON.parse(text); } catch { throw new Error(invalid); }
  if (!record(payload) || payload.format !== format) throw new Error(invalid);
  if (payload.version !== version) throw new Error("不支持此快捷方式版本");
  return checked(payload.item, allowGroups);
}

type Paste = (item: ShortcutItem) => void | Promise<void>;

export async function copyShortcut(item: ShortcutItem, owner: Window): Promise<void> {
  let serialized: string;
  try { serialized = serializeShortcut(item); }
  catch { new Notice("无法复制, 请先检查快捷方式设置"); return; }
  try {
    await owner.navigator.clipboard.writeText(serialized);
    new Notice(item.kind === "group" ? "已复制快捷方式组" : "已复制快捷方式");
  } catch { new Notice("无法写入剪贴板"); }
}

export async function pasteShortcut(onPaste: Paste, allowGroups = true, owner: Window = window): Promise<void> {
  let text: string;
  try { text = await owner.navigator.clipboard.readText(); }
  catch { new Notice("无法读取剪贴板"); return; }
  let item: ShortcutItem;
  try { item = parseShortcut(text, allowGroups); }
  catch (error) { new Notice(error instanceof Error ? error.message : invalid); return; }
  try { await onPaste(item); } catch { new Notice("粘贴失败, 请检查快捷方式设置"); }
}
