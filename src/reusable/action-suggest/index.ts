import { AbstractInputSuggest, prepareFuzzySearch } from "obsidian";
import type { App, Command, EventRef, TFile, TFolder } from "obsidian";

export interface Target<T> {
  id: string;
  label: string;
  value: T;
}
export interface TargetSource<T> {
  list(): Target<T>[];
  watch?(invalidate: () => void): () => void;
}

export function commandSource(app: App, provide?: () => readonly Command[]): TargetSource<Command> {
  return {
    list() {
      // Command enumeration is not public. An injected registry takes precedence.
      const registry = (app as App & {
        commands?: { commands?: Command[] | Record<string, Command> };
      }).commands?.commands;
      const values = provide ? provide() : Object.values(registry ?? {});
      return values.filter(cmd => !!cmd?.id && !!cmd.name)
        .map(value => ({ id: value.id, label: value.name, value }));
    },
  };
}

function pathSource<T extends TFile | TFolder>(app: App, read: () => T[]): TargetSource<T> {
  return {
    list: () => read().map(value => ({id: value.path, label: value.path, value})),
    watch(invalidate) {
      const refs: EventRef[] = [
        app.vault.on("create", invalidate),
        app.vault.on("delete", invalidate),
        app.vault.on("rename", invalidate),
      ];
      return () => refs.forEach(ref => app.vault.offref(ref));
    },
  };
}

export function fileSource(app: App, accept?: (file: TFile) => boolean) {
  return pathSource(app, () => {
    const files = app.vault.getFiles();
    return accept ? files.filter(accept) : files;
  });
}

export function folderSource(app: App, includeRoot = false) {
  return pathSource(app, () => app.vault.getAllFolders(includeRoot));
}

export class ActionSuggest<T> extends AbstractInputSuggest<Target<T>> {
  private cache?: Map<string, Target<T>>;
  private readonly stop?: () => void;
  private destroyed = false;

  constructor(app: App, private readonly input: HTMLInputElement,
    private readonly source: TargetSource<T>, private readonly choose: (value: T) => void) {
    super(app, input);
    this.limit = 50;
    this.stop = source.watch?.(this.invalidate);
    input.addEventListener("focus", this.invalidate, true);
  }

  readonly invalidate = () => { this.cache = undefined; };

  private candidates() {
    this.cache ??= new Map(this.source.list().map(item => [item.id, item]));
    return this.cache;
  }

  lookup(id: string): T | undefined {
    return this.destroyed ? undefined : this.candidates().get(id)?.value;
  }

  protected getSuggestions(query: string): Target<T>[] {
    if (this.destroyed) return [];
    const candidates = this.candidates();
    const term = query.trim();
    if (!term) return Array.from(candidates.values()).slice(0, this.limit);
    const search = prepareFuzzySearch(term);
    const ranked: Array<{ item: Target<T>; score: number }> = [];
    for (const item of candidates.values()) {
      const hit = search(item.label === item.id ? item.id : item.label + " " + item.id);
      if (hit) ranked.push({ item, score: item.id === term ? Infinity : hit.score });
    }
    return ranked.sort((a,b) => b.score - a.score).slice(0,this.limit).map(hit => hit.item);
  }

  renderSuggestion(item: Target<T>, host: HTMLElement) {
    host.createDiv({cls:"suggestion-title",text:item.label});
    if (item.id !== item.label) host.createDiv({cls:"suggestion-note",text:item.id});
  }

  selectSuggestion(item: Target<T>) {
    const current = this.destroyed ? undefined : this.candidates().get(item.id);
    this.close();
    if (!current) return;
    this.setValue(current.label);
    this.choose(current.value);
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.input.removeEventListener("focus", this.invalidate, true);
    this.stop?.();
    this.invalidate();
    this.close();
  }
}
