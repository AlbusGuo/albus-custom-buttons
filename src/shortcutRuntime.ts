import { promises as fs } from "fs";
import { extname, sep } from "path";
import { type App, normalizePath, Notice } from "obsidian";
import { LocalHtmlBridge, toLocalPath } from "./localHtmlBridge";
import { type ShortcutAction, actionIssue, isHtmlTarget, resolveLink } from "./reusable/shortcut-actions";

interface CommandHost {
  commands?: { executeCommandById(id: string): boolean | Promise<boolean> };
}

interface DesktopHost {
  require?: (id: "electron") => { shell?: { openPath(path: string): Promise<string> } };
}

// Never pass a command line, shortcut, installer or executable to the desktop shell.
const executable = /\.(?:app|appimage|application|appref-ms|bat|bin|cmd|com|command|cpl|desktop|dll|exe|gadget|hta|inf|jar|js|jse|lnk|mjs|cjs|msc|msi|msp|mst|ocx|pif|pkg|ps1|ps1xml|psd1|psm1|py|reg|scf|scr|sh|url|vb|vbe|vbs|webloc|ws|wsc|wsf|wsh)$/i;

function blockedPath(path: string, folder: boolean): boolean {
  if (folder) return /\.app[\\/]*$/i.test(path);
  return executable.test(path) || (sep === "\\" && /[. ]$/.test(path));
}

export class ShortcutRuntime {
  private readonly html = new LocalHtmlBridge();
  private destroyed = false;

  constructor(private readonly app: App) {}

  destroy(): void {
    this.destroyed = true;
    this.html.close();
  }

  async run(action: ShortcutAction, source?: HTMLElement): Promise<boolean> {
    if (this.destroyed) return false;
    const problem = actionIssue(action);
    if (problem) return this.fail(problem);

    const target = action.target.trim();
    const win = source?.ownerDocument.defaultView ?? window;
    let failure = "快捷方式执行失败";
    try {
      switch (action.type) {
        case "command": {
          failure = "命令不可用, 请检查对应插件和当前编辑状态";
          const commands = (this.app as App & CommandHost).commands;
          if (!await commands?.executeCommandById(target)) return this.fail(failure);
          break;
        }
        case "file": {
          failure = "无法打开库内文件";
          const file = this.app.vault.getFileByPath(normalizePath(target));
          if (!file) return this.fail("库内文件不存在, 请检查文件是否已移动或删除");
          const mode = action.openMode;
          const leaf = this.app.workspace.getLeaf(mode === "tab" || mode === "window" ? mode : false);
          await leaf.openFile(file, { active: true });
          if (this.destroyed) return false;
          await this.app.workspace.revealLeaf(leaf);
          break;
        }
        case "url": {
          const link = resolveLink(target);
          if (!link) return this.fail("链接格式无效");
          if (link.kind === "web") {
            failure = "链接打开失败, 请检查地址";
            win.open(link.value, "_blank", "noopener,noreferrer");
            break;
          }
          return await this.showHtml(link.value);
        }
        case "local-file":
        case "local-folder": {
          failure = "本地路径无效或无法访问";
          const folder = action.type === "local-folder";
          if (!folder && action.htmlMode !== "system" && isHtmlTarget(target)) return await this.showHtml(target);
          return await this.openLocal(target, folder, win);
        }
        default:
          return this.fail("不支持此快捷方式类型");
      }
      return !this.destroyed;
    } catch {
      return this.fail(failure);
    }
  }

  private async showHtml(target: string): Promise<boolean> {
    try {
      const url = await this.html.createUrl(target);
      if (this.destroyed) return false;
      const leaf = this.app.workspace.getLeaf("tab");
      try {
        await leaf.setViewState({ type: "webviewer", state: { url, navigate: true }, active: true });
        if (this.destroyed) return false;
        await this.app.workspace.revealLeaf(leaf);
        if (leaf.view.getViewType() === "webviewer") return !this.destroyed;
      } catch {
        // Only remove a newly created tab if the host has left it empty.
      }
      if (leaf.view.getViewType() === "empty") leaf.detach();
      return this.fail("无法显示本地 HTML, 请启用核心插件网页浏览器");
    } catch {
      return this.fail("无法打开本地 HTML, 请检查文件和访问权限");
    }
  }

  private async openLocal(target: string, folder: boolean, win: Window): Promise<boolean> {
    const original = toLocalPath(target);
    const actual = toLocalPath(await fs.realpath(original));
    const stat = await fs.stat(actual);
    if (this.destroyed) return false;
    if (folder ? !stat.isDirectory() : !stat.isFile()) {
      return this.fail(folder ? "请选择本地文件夹" : "请选择本地文件");
    }
    if (blockedPath(original, folder) || blockedPath(actual, folder)
      || (sep !== "\\" && !folder && (stat.mode & 0o111) && !extname(actual))) {
      return this.fail("不支持直接启动程序、脚本或系统快捷方式");
    }
    const host = (win as Window & DesktopHost).require ? win : window;
    const shell = (host as Window & DesktopHost).require?.("electron")?.shell;
    if (!shell?.openPath) return this.fail("当前环境无法通过系统打开本地路径");
    if (await shell.openPath(actual)) return this.fail("系统无法打开该路径, 请检查默认应用和权限");
    return !this.destroyed;
  }

  private fail(message: string): false {
    if (!this.destroyed) new Notice(message);
    return false;
  }
}
