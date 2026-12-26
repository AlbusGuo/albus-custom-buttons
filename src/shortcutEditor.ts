import { type App } from "obsidian";
import type { FormBody, FormRow } from "./reusable/form-modal";
import { ActionSuggest, commandSource, fileSource } from "./reusable/action-suggest";
import {
  type ShortcutAction, type ShortcutType, isHtmlTarget, registeredCommand, renamedVaultPath, targetLabels,
} from "./reusable/shortcut-actions";

export type ActionFields = (() => void) & { rename(oldPath: string, newPath: string): void };

const prompts: Record<ShortcutType, string> = {
  command: "选择 Obsidian 命令",
  file: "选择或输入库内路径",
  url: "https://example.com",
  "local-file": "输入文件的绝对路径",
  "local-folder": "输入文件夹的绝对路径",
};

const targetDescriptions: Record<ShortcutType, string> = {
  command: "输入关键词并从列表中选择命令",
  file: "选择文件或输入库内相对路径",
  url: "省略协议时默认使用 HTTPS",
  "local-file": "使用本机绝对路径或 file 地址",
  "local-folder": "使用本机绝对路径或 file 地址",
};

// Own only the target rows. Host-specific name and icon controls stay mounted.
export function renderActionFields(
  form: FormBody,
  app: App,
  initial: ShortcutAction,
  onChange: (action: ShortcutAction) => void,
  defaultMode: "current" | "tab",
  remembered: readonly ShortcutAction[] = [],
): ActionFields {
  const drafts = new Map<ShortcutType, ShortcutAction>();
  for (const saved of remembered) drafts.set(saved.type, { ...saved });
  let current = { ...initial };
  let picker: { destroy(): void } | undefined;
  let target: FormRow | undefined;
  let mode: FormRow | undefined;
  let field: HTMLInputElement | undefined;
  let disposed = false;

  const publish = () => { if (!disposed) onChange({ ...current }); };
  const updateMode = () => {
    const draft = current;
    const local = draft.type === "local-file" && isHtmlTarget(draft.target);
    if (draft.type !== "file" && !local) {
      mode?.el.remove();
      mode = undefined;
      return;
    }
    if (mode) return;
    const description = local ? "选择用于打开本地网页的应用" : "选择打开文件的标签页或窗口";
    mode = form.row("打开方式", description).dropdown(select => {
      if (local) {
        select.addOption("viewer", "Obsidian 网页浏览器")
          .addOption("system", "系统默认应用")
          .setValue(draft.htmlMode ?? "viewer")
          .onChange(value => {
            if (disposed || current !== draft) return;
            draft.htmlMode = value === "system" ? "system" : "viewer";
            publish();
          });
      } else {
        select.addOption("current", "当前标签页")
          .addOption("tab", "新标签页")
          .addOption("window", "新窗口")
          .setValue(draft.openMode ?? defaultMode)
          .onChange(value => {
            if (disposed || current !== draft) return;
            draft.openMode = value === "tab" || value === "window" ? value : "current";
            publish();
          });
      }
    });
  };

  const clearTarget = () => {
    picker?.destroy();
    picker = undefined;
    target?.el.remove();
    mode?.el.remove();
    field = undefined;
    target = undefined;
    mode = undefined;
  };
  const drawTarget = () => {
    clearTarget();
    const draft = current;
    const command = draft.type === "command";
    const label = command
      ? registeredCommand(app, draft.target)?.name || draft.commandName || draft.target
      : draft.target;
    target = form.row(targetLabels[draft.type], targetDescriptions[draft.type]).text(text => {
      field = text.inputEl;
      text.setPlaceholder(prompts[draft.type]).setValue(label);
      text.onChange(value => {
        if (disposed || draft !== current) return;
        if (command) {
          if (value === draft.commandName && draft.target) return;
          draft.target = "";
          draft.commandName = value;
        } else {
          draft.target = value;
          updateMode();
        }
        publish();
      });
      if (command) {
        picker = new ActionSuggest(app, text.inputEl, commandSource(app), selected => {
          if (disposed || draft !== current) return;
          draft.target = selected.id;
          draft.commandName = selected.name;
          text.setValue(selected.name);
          publish();
        });
      } else if (draft.type === "file") {
        picker = new ActionSuggest(app, text.inputEl, fileSource(app), selected => {
          if (disposed || draft !== current) return;
          draft.target = selected.path;
          text.setValue(selected.path);
          publish();
        });
      }
    });
    updateMode();
  };

  const type = form.row("类型", "选择点击后执行的操作").dropdown(select => {
    select.addOptions(targetLabels).setValue(current.type).onChange(value => {
      if (disposed || value === current.type || !Object.prototype.hasOwnProperty.call(targetLabels, value)) return;
      const next = value as ShortcutType;
      drafts.set(current.type, current);
      current = drafts.get(next) ?? (next === "file"
        ? { type: next, target: "", openMode: defaultMode }
        : { type: next, target: "" });
      drawTarget();
      publish();
    });
  });
  drawTarget();

  return Object.assign(() => {
    disposed = true;
    clearTarget();
    type.el.remove();
    drafts.clear();
  }, {
    rename(oldPath: string, newPath: string) {
      const file = current.type === "file" ? current : drafts.get("file");
      if (!file || disposed) return;
      const updated = renamedVaultPath(file.target, oldPath, newPath);
      if (updated === file.target) return;
      file.target = updated;
      if (current === file && field) field.value = updated;
    },
  });
}
