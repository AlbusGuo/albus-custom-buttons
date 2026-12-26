import { type App, setIcon, setTooltip } from 'obsidian';
import type { FormBody } from '../reusable/form-modal';
import { CustomButton } from '../types';
import { copyShortcut, pasteShortcut, type ShortcutItem } from '../reusable/shortcut-actions';
import { describeButton, fromShortcut, toShortcut } from '../utils/buttonActions';
import { PointerSortController, PointerSortItem } from '../utils/pointerSortController';
import { ButtonStudioIconService } from './buttonStudioIconService';

interface ButtonGroupPanelOptions {
	onEditButton: (button: CustomButton) => void;
	onAddButton: () => void;
}

export class ButtonGroupPanel {
	private contentEl: HTMLElement | null = null;
	private listEl: HTMLElement | null = null;
	private sortController: PointerSortController | null = null;

	constructor(
		private readonly app: App,
		private readonly group: CustomButton,
		private readonly iconService: ButtonStudioIconService,
		private readonly options: ButtonGroupPanelOptions,
	) {}

	render(form: FormBody): void {
		this.contentEl = form.el;
		form.row('名称', '设置按钮组在工具栏中显示的名称').text(text => {
			text.setPlaceholder('按钮组名称').setValue(this.group.tooltip)
				.onChange(value => { this.group.tooltip = value; });
			form.focus(text.inputEl);
		});
		this.createIconPicker(form.row('图标', '设置用于展开按钮组的父图标').controlEl);
		const listControlEl = form.panel('按钮组', '设置菜单中显示的按钮');
		this.listEl = listControlEl.createDiv({ cls: 'basic-vault-button-group-list' });
		this.renderItems();
	}

	refreshItems(): void {
		this.renderItems();
	}

	destroy(): void {
		this.sortController?.destroy();
		this.sortController = null;
		this.contentEl = null;
		this.listEl = null;
	}

	private renderItems(): void {
		if (!this.listEl) return;
		const scrollTop = this.contentEl?.scrollTop ?? 0;
		this.sortController?.destroy();
		this.sortController = null;
		this.listEl.empty();

		const itemsEl = this.listEl.createDiv({ cls: 'basic-vault-button-group-items' });
		const sortableItems: PointerSortItem[] = [];
		if (this.group.groupItems.length === 0) {
			itemsEl.createDiv({
				cls: 'basic-vault-button-group-empty',
				text: '还没有添加按钮',
			});
		} else {
			this.group.groupItems.forEach((button, index) => {
				const rowEl = itemsEl.createDiv({ cls: 'basic-vault-button-group-item' });
				const iconEl = rowEl.createSpan({ cls: 'basic-vault-button-group-item-icon' });
				this.iconService.render(iconEl, button.icon);
				const infoEl = rowEl.createDiv({ cls: 'basic-vault-button-group-item-info' });
				infoEl.createDiv({
					cls: 'basic-vault-button-group-item-name',
					text: button.tooltip.trim() || '未命名按钮',
				});
				infoEl.createDiv({
					cls: 'basic-vault-button-group-item-description',
					text: describeButton(this.app, button),
				});
				const actionsEl = rowEl.createDiv({ cls: 'basic-vault-button-group-item-actions' });
				this.createIconButton(actionsEl, 'pencil', '编辑按钮', () => this.options.onEditButton(button));
				this.createIconButton(actionsEl, 'copy', '复制按钮', () => {
					void copyShortcut(toShortcut(button), rowEl.win);
				});
				this.createIconButton(actionsEl, 'trash', '删除按钮', () => {
					this.group.groupItems = this.group.groupItems.filter(item => item !== button);
					this.renderItems();
				});
				const handleEl = this.createIconButton(
					actionsEl,
					'grip-vertical',
					'拖拽排序',
					() => undefined,
				);
				handleEl.addClass('basic-vault-button-group-drag-handle');
				sortableItems.push({
					key: index.toString(),
					element: rowEl,
					handle: handleEl,
				});
			});
		}

		const controls = this.listEl.createDiv({ cls: 'basic-vault-button-group-controls' });
		const addButtonEl = controls.createEl('button', {
			cls: ['clickable-icon', 'basic-vault-button-group-add'],
			attr: { type: 'button' },
		});
		setIcon(addButtonEl, 'plus');
		addButtonEl.createSpan({ text: '添加按钮' });
		addButtonEl.addEventListener('click', this.options.onAddButton);
		this.createIconButton(controls, 'clipboard-paste', '粘贴快捷方式', () => {
			void pasteShortcut(item => this.paste(item), false, controls.win);
		});

		if (sortableItems.length > 1) {
			this.sortController = new PointerSortController({
				containerEl: itemsEl,
				items: sortableItems,
				scrollEl: this.contentEl ?? undefined,
				onReorder: (from, to) => {
					const items = this.group.groupItems;
					const [moved] = items.splice(from, 1);
					items.splice(to, 0, moved);
				},
				onSettled: () => this.renderItems(),
				onError: (error) => console.error('Custom Buttons failed to reorder group buttons:', error),
			});
		}
		if (this.contentEl) this.contentEl.scrollTop = scrollTop;
	}

	private createIconPicker(parentEl: HTMLElement): void {
		const buttonEl = parentEl.createEl('button', {
			cls: ['clickable-icon', 'basic-vault-button-studio-icon-picker'],
			attr: { type: 'button', 'aria-label': '图标' },
		});
		const previewEl = buttonEl.createSpan({ cls: 'basic-vault-button-studio-icon-preview' });
		this.iconService.render(previewEl, this.group.icon);
		setTooltip(buttonEl, '图标');
		buttonEl.addEventListener('click', () => {
			void this.iconService.pick(buttonEl, this.group.icon, (selectedIcon) => {
				const previousIcon = this.group.icon;
				this.group.icon = selectedIcon;
				this.group.toggleIcon = selectedIcon;
				this.iconService.update(previewEl, selectedIcon, previousIcon);
			});
		});
	}

	private createIconButton(
		parentEl: HTMLElement,
		icon: string,
		label: string,
		onClick: () => void,
	): HTMLButtonElement {
		const buttonEl = parentEl.createEl('button', {
			cls: 'clickable-icon',
			attr: { type: 'button', 'aria-label': label },
		});
		setIcon(buttonEl, icon);
		setTooltip(buttonEl, label);
		buttonEl.addEventListener('click', onClick);
		return buttonEl;
	}

	private paste(item: ShortcutItem): void {
		if (item.kind !== 'button') throw new Error('不支持嵌套分组');
		if (!this.listEl) return;
		this.group.groupItems.push(fromShortcut(item));
		this.renderItems();
	}
}
