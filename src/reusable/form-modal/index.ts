import { type App, ButtonComponent, DropdownComponent, Modal, Notice, TextComponent } from "obsidian";

export type FormSize = "small" | "medium" | "large";

// The same row layout can also be rendered by a framework that owns its DOM.
export const formClasses = {
  row: "albus-custom-buttons-form-row",
  info: "albus-custom-buttons-form-info",
  name: "albus-custom-buttons-form-name",
  description: "albus-custom-buttons-form-description",
  control: "albus-custom-buttons-form-control",
} as const;

export interface FormOptions<T> {
  title: string;
  size: FormSize;
  initialValue: T;
  submitText: string;
  sourceEl?: HTMLElement;
  render: (form: FormBody, draft: T) => void | (() => void);
  validate?: (draft: T) => string | null | undefined;
  // Return false when the host has already explained an error and the user can retry.
  onSubmit: (value: T) => void | boolean | Promise<void | boolean>;
  onDelete?: () => void | Promise<void>;
  onClose?: () => void;
}

export class FormRow {
  readonly el: HTMLElement;
  readonly controlEl: HTMLElement;
  private readonly info: HTMLElement;
  private description?: HTMLElement;

  constructor(parent: HTMLElement, private readonly name: string, description?: string, expanded = false) {
    this.el = parent.createDiv({ cls: formClasses.row });
    if (expanded) this.el.addClass("is-expanded");
    this.info = this.el.createDiv({ cls: formClasses.info });
    this.info.createDiv({ cls: formClasses.name, text: name });
    this.setDescription(description);
    this.controlEl = this.el.createDiv({ cls: formClasses.control });
  }

  setDescription(text?: string): void {
    if (!text?.trim()) {
      this.description?.remove();
      this.description = undefined;
      return;
    }
    this.description ??= this.info.createDiv({ cls: formClasses.description });
    this.description.setText(text);
  }

  text(setup: (text: TextComponent) => void): this {
    const text = new TextComponent(this.controlEl);
    text.inputEl.setAttribute("aria-label", this.name);
    setup(text);
    return this;
  }

  dropdown(setup: (select: DropdownComponent) => void): this {
    const select = new DropdownComponent(this.controlEl);
    select.selectEl.setAttribute("aria-label", this.name);
    setup(select);
    return this;
  }
}

// A composition boundary can still carry the IME processing code after compositionend.
export function isFormEnter(event: {
  key: string;
  defaultPrevented: boolean;
  isComposing: boolean;
  keyCode?: number;
}): boolean {
  return event.key === "Enter" && !event.defaultPrevented && !event.isComposing && event.keyCode !== 229;
}

// The minimum supported host versions only provide setWarning.
function markDelete(button: { setDestructive?: () => void; setWarning: () => void }): void {
  if (button.setDestructive) button.setDestructive();
  else button.setWarning();
}

export class FormBody {
  constructor(
    readonly el: HTMLElement,
    private readonly primary: ButtonComponent,
    readonly requestSubmit: () => void,
  ) {}

  setSubmitEnabled(enabled: boolean): void {
    this.primary.setDisabled(!enabled);
  }

  submitOnEnter(input: HTMLInputElement): void {
    input.addEventListener("keydown", event => {
      if (!isFormEnter(event)) return;
      event.preventDefault();
      this.requestSubmit();
    });
  }

  row(name: string, description?: string): FormRow {
    return new FormRow(this.el, name, description);
  }

  // Lists and compound editors use the available space. Normal inputs keep their natural size.
  panel(name: string, description?: string): HTMLElement {
    return new FormRow(this.el, name, description, true).controlEl;
  }

  focus(input: HTMLInputElement): void {
    input.win.requestAnimationFrame(() => {
      if (input.isConnected) {
        input.focus();
        input.select();
      }
    });
  }
}

// One instance per editing session. Only a confirmed snapshot leaves the form.
export class FormModal<T> extends Modal {
  readonly draft: T;
  private active = false;
  private busy = false;
  private cleanup?: () => void;
  private footer?: HTMLElement;

  constructor(app: App, private readonly options: FormOptions<T>) {
    super(app);
    this.draft = structuredClone(options.initialValue);
  }

  onOpen(): void {
    if (this.active) return;
    this.active = true;
    const { title, size, render, onDelete, submitText } = this.options;
    const owner = this.options.sourceEl?.ownerDocument;
    if (owner && owner !== this.containerEl.ownerDocument) owner.body.appendChild(this.containerEl);
    this.modalEl.addClass("albus-custom-buttons-form", "albus-custom-buttons-form-" + size);
    this.setTitle(title);
    this.contentEl.addClass("albus-custom-buttons-form-body");

    const footer = this.footer = this.modalEl.createDiv({ cls: "modal-button-container" });
    if (onDelete) {
      const remove = new ButtonComponent(footer).setButtonText("删除").onClick(() => this.submit(onDelete));
      markDelete(remove);
    }
    new ButtonComponent(footer).setButtonText("取消").onClick(() => this.close());
    const primary = new ButtonComponent(footer).setButtonText(submitText).setCta()
      .onClick(() => this.submit());
    const form = new FormBody(this.contentEl, primary, () => {
      if (!primary.buttonEl.disabled) void this.submit();
    });
    const dispose = render(form, this.draft);
    if (dispose) this.cleanup = dispose;
  }

  private async submit(remove?: () => void | Promise<void>): Promise<void> {
    if (this.busy || !this.active) return;
    const issue = remove ? null : this.options.validate?.(this.draft);
    if (issue) {
      new Notice(issue);
      return;
    }
    this.busy = true;
    this.contentEl.toggleAttribute("inert", true);
    if (this.footer) this.footer.toggleAttribute("inert", true);
    try {
      if (remove) await remove();
      else if (await this.options.onSubmit(structuredClone(this.draft)) === false) return;
    } catch {
      if (this.active) new Notice(remove ? "删除失败 请重试" : "保存失败 请重试");
      return;
    } finally {
      this.busy = false;
      this.contentEl.toggleAttribute("inert", false);
      if (this.footer) this.footer.toggleAttribute("inert", false);
    }
    this.close();
  }

  close(): void {
    if (this.active && !this.busy) super.close();
  }

  // The owner may unload while a confirmed write is finishing.
  destroy(): void {
    if (this.active) super.close();
  }

  onClose(): void {
    if (!this.active) return;
    this.active = false;
    try {
      this.cleanup?.();
    } finally {
      this.cleanup = undefined;
      this.footer?.remove();
      this.footer = undefined;
      this.contentEl.empty();
      this.options.onClose?.();
    }
  }
}
