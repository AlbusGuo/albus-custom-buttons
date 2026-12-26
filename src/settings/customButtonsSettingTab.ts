import { App, Notice, Plugin, PluginSettingTab, Setting, SettingGroup, setIcon } from 'obsidian';
import { ButtonItem, CustomButton, RibbonVaultButtonsSettings } from '../types';
import { createButtonGroup, createCustomButton, createDivider } from '../settings';
import { ButtonStudioModal } from '../modals/buttonStudioModal';
import { copyShortcut, pasteShortcut, type ShortcutItem } from '../reusable/shortcut-actions';
import { PointerSortController, PointerSortItem } from '../utils/pointerSortController';
import { CustomIconsIntegration } from '../integrations/customIconsIntegration';
import { describeButton, fromShortcut, toShortcut } from '../utils/buttonActions';
import { makeReorderHandler, replaceItems } from '../utils/itemOrder';

type SettingsTabKey = RibbonVaultButtonsSettings['settingsTab'];
type ButtonArea = Exclude<SettingsTabKey, 'general'>;

interface RibbonVaultButtonsPlugin extends Plugin {
	settings: RibbonVaultButtonsSettings;
	saveSettings(): Promise<void>;
	initVaultButtons(): void;
	buttonManager: {
		applyStyleSettings(hideBuiltInButtons?: boolean): void;
		applyDefaultActionsStyle(hideDefaultActions?: boolean): void;
	};
	customIconsIntegration: CustomIconsIntegration;
}

export class CustomButtonsSettingTab extends PluginSettingTab {
	plugin: RibbonVaultButtonsPlugin;
	private sortController: PointerSortController | null = null;
	private activeStudio: ButtonStudioModal | null = null;
	private visible = false;
	private readonly scrollTopByTab = new Map<SettingsTabKey, number>();
	private renderedTab: SettingsTabKey | null = null;

	icon: string = 'panel-left';

	constructor(app: App, plugin: RibbonVaultButtonsPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		this.rememberScrollPosition();
		this.destroySortController();
		containerEl.empty();
		containerEl.addClass('basic-vault-settings-root');
		this.visible = true;

		// 固定顶部标签栏
		const tabsEl = containerEl.createEl('div', { cls: 'basic-vault-settings-tabs' });

		this.createTabButton(tabsEl, 'general', '通用');
		this.createTabButton(tabsEl, 'left-ribbon', '左侧边栏');
		this.createTabButton(tabsEl, 'page-header', '标题栏');
		this.createTabButton(tabsEl, 'note-toolbar', '笔记工具栏');
		this.createTabButton(tabsEl, 'selection-toolbar', '选中文本工具栏');

		// 可滚动内容区域
		const scrollEl = containerEl.createDiv({ cls: 'basic-vault-settings-scroll' });
		const contentEl = scrollEl.createDiv({ cls: 'basic-vault-settings-content' });

		this.renderActiveTab(contentEl);
		this.renderedTab = this.plugin.settings.settingsTab;
		this.restoreScrollPosition(
			scrollEl,
			this.scrollTopByTab.get(this.renderedTab) ?? 0,
		);
	}

	hide(): void {
		this.visible = false;
		this.rememberScrollPosition();
		this.destroySortController();
		this.activeStudio?.close();
		super.hide();
	}

	destroy(): void {
		this.visible = false;
		this.destroySortController();
		this.activeStudio?.destroy();
	}

	refreshButtonList(): void {
		if (this.visible && this.plugin.settings.settingsTab !== 'general') this.display();
	}

	refreshIntegratedIconPreviews(): void {
		const previewEls = this.containerEl.querySelectorAll<HTMLElement>(
			'.basic-vault-button-name-icon-preview[data-primary-icon]',
		);
		for (const previewEl of Array.from(previewEls)) {
			const iconName = previewEl.dataset.primaryIcon;
			if (iconName) this.renderNameIconPreview(previewEl, iconName);
		}
	}

	private rememberScrollPosition(): void {
		if (!this.renderedTab) return;
		const scrollEl = this.containerEl.querySelector<HTMLElement>('.basic-vault-settings-scroll');
		if (scrollEl) this.scrollTopByTab.set(this.renderedTab, scrollEl.scrollTop);
	}

	private restoreScrollPosition(scrollEl: HTMLElement, scrollTop: number): void {
		scrollEl.scrollTop = scrollTop;
		scrollEl.win.requestAnimationFrame(() => {
			if (scrollEl.isConnected) scrollEl.scrollTop = scrollTop;
		});
	}

	private createTabButton(parentEl: HTMLElement, tab: SettingsTabKey, label: string) {
		const buttonEl = parentEl.createDiv({
			cls: `basic-vault-settings-tab${this.plugin.settings.settingsTab === tab ? ' is-active' : ''}`,
			text: label,
		});

		buttonEl.addEventListener('click', () => {
			if (this.plugin.settings.settingsTab === tab) {
				return;
			}

			void this.switchTab(tab);
		});
	}

	private async switchTab(tab: SettingsTabKey) {
		this.plugin.settings.settingsTab = tab;
		await this.plugin.saveSettings();
		this.display();
	}

	private renderActiveTab(contentEl: HTMLElement) {
		switch (this.plugin.settings.settingsTab) {
			case 'general':
				this.renderGeneralTab(contentEl);
				return;
			case 'left-ribbon':
				this.renderButtonsTab(contentEl, 'left-ribbon');
				return;
			case 'page-header':
				this.renderButtonsTab(contentEl, 'page-header');
				return;
			case 'note-toolbar':
				this.renderButtonsTab(contentEl, 'note-toolbar');
				return;
			case 'selection-toolbar':
				this.renderButtonsTab(contentEl, 'selection-toolbar');
				return;
		}
	}

	private renderGeneralTab(contentEl: HTMLElement) {
		this.createGlobalSettings(contentEl);
	}

	private renderButtonsTab(contentEl: HTMLElement, area: ButtonArea) {
		if (area === 'note-toolbar') this.renderNoteToolbarPosition(contentEl);
		if (area === 'selection-toolbar') this.renderSelectionToolbarOptions(contentEl);
		this.renderButtonsHeading(contentEl, area);

		const items = this.getItems(area);
		const itemsGroup = new SettingGroup(contentEl);
		const sortableItems: PointerSortItem[] = [];

		if (items.length === 0) {
			itemsGroup.addSetting((setting) => {
				const supportsDivider = area !== 'page-header';
				setting
					.setName(`还没有添加${this.getAreaLabel(area)}项目`)
					.setDesc(supportsDivider
						? `点击标题右侧图标创建按钮, 按钮组或分隔线`
						: `点击标题右侧图标创建按钮或按钮组`);
			});
		} else {
			items.forEach((item, index) => {
				if (item.type === 'divider') {
					if (area === 'page-header') return;
					this.createDividerSetting(itemsGroup, index, area, sortableItems);
					return;
				}

				this.createButtonSetting(itemsGroup, item, index, area, sortableItems);
			});
		}

		const groupItemsEl = sortableItems[0]?.element.parentElement;
		if (sortableItems.length > 1 && groupItemsEl) {
			this.sortController = new PointerSortController({
				containerEl: groupItemsEl,
				items: sortableItems,
				scrollEl: contentEl.parentElement ?? contentEl,
				onReorder: makeReorderHandler(items, async () => {
					await this.plugin.saveSettings();
					// Closing settings cancels the settling animation, but the toolbar still needs the new order.
					this.plugin.initVaultButtons();
				}),
				onSettled: () => this.refreshButtonList(),
				onError: (error) => {
					this.plugin.initVaultButtons();
					console.error('Failed to reorder settings items', error);
				},
			});
		}
	}

	private renderButtonsHeading(contentEl: HTMLElement, area: ButtonArea): void {
		const heading = new Setting(contentEl)
			.setName('按钮')
			.setHeading();
		heading.addExtraButton((button) => button
			.setIcon('plus')
			.setTooltip('添加按钮')
			.onClick(() => {
				void this.addCustomButton(area);
			}));
		heading.addExtraButton((button) => button
			.setIcon('folder-plus')
			.setTooltip('添加按钮组')
			.onClick(() => {
				void this.addButtonGroup(area);
			}));
		if (area !== 'page-header') {
			heading.addExtraButton((button) => button
				.setIcon('separator-vertical')
				.setTooltip('添加分隔线')
				.onClick(() => {
					void this.insertItem(area, createDivider());
				}));
		}
		const onPaste = (item: ShortcutItem) => this.insertItem(area, fromShortcut(item));
		heading.addExtraButton((button) => button
			.setIcon('clipboard-paste')
			.setTooltip('粘贴快捷方式')
			.onClick(() => { void pasteShortcut(onPaste, true, heading.settingEl.win); }));
	}

	private renderNoteToolbarPosition(contentEl: HTMLElement): void {
		const positionGroup = new SettingGroup(contentEl);
		positionGroup.addSetting((setting) => {
			setting
				.setName('工具栏位置')
				.setDesc('设置笔记工具栏在 Markdown 视图中的固定位置')
				.addDropdown((dropdown) => dropdown
					.addOption('top-fixed', '顶部')
					.addOption('bottom', '底部')
					.setValue(this.plugin.settings.noteToolbarPosition)
					.onChange(async (value) => {
						this.plugin.settings.noteToolbarPosition = value === 'bottom'
							? 'bottom'
							: 'top-fixed';
						await this.plugin.saveSettings();
						this.plugin.initVaultButtons();
					}));
		});
	}

	private renderSelectionToolbarOptions(contentEl: HTMLElement): void {
		const optionsGroup = new SettingGroup(contentEl);
		optionsGroup.addSetting((setting) => {
			setting
				.setName('键盘选区显示工具栏')
				.setDesc('开启后, 使用键盘创建或调整文本选区时也会显示工具栏')
				.addToggle((toggle) => toggle
					.setValue(this.plugin.settings.selectionToolbarOnKeyboard)
					.onChange(async (value) => {
						this.plugin.settings.selectionToolbarOnKeyboard = value;
						await this.plugin.saveSettings();
						this.plugin.initVaultButtons();
					}));
		});
	}

	private createGlobalSettings(containerEl: HTMLElement) {
		const settingsGroup = new SettingGroup(containerEl);

		settingsGroup.addSetting((setting) => {
			setting
				.setName('调整内置按钮到左侧功能区')
				.setDesc('开启后将 Obsidian 原生的库切换, 设置, 帮助等按钮布局调整到左侧功能区')
				.addToggle((toggle) => toggle
					.setValue(this.plugin.settings.hideBuiltInButtons)
					.onChange(async (value) => {
						this.plugin.settings.hideBuiltInButtons = value;
						await this.plugin.saveSettings();
						this.plugin.buttonManager.applyStyleSettings(value);
						this.plugin.initVaultButtons();
					}));
		});

		settingsGroup.addSetting((setting) => {
			setting
				.setName('隐藏默认功能区')
				.setDesc('开启后将隐藏 Obsidian 的默认功能区')
				.addToggle((toggle) => toggle
					.setValue(this.plugin.settings.hideDefaultActions)
					.onChange(async (value) => {
						this.plugin.settings.hideDefaultActions = value;
						await this.plugin.saveSettings();
						this.plugin.buttonManager.applyDefaultActionsStyle(value);
					}));
		});

		settingsGroup.addSetting((setting) => {
			setting
				.setName('按钮组展开方式')
				.setDesc('设置按钮组通过点击或悬停展开')
				.addDropdown((dropdown) => dropdown
					.addOption('click', '点击')
					.addOption('hover', '悬停')
					.setValue(this.plugin.settings.buttonGroupTrigger)
					.onChange(async (value) => {
						this.plugin.settings.buttonGroupTrigger = value === 'hover' ? 'hover' : 'click';
						await this.plugin.saveSettings();
						this.plugin.initVaultButtons();
					}));
		});

	}

	private addCustomButton(area: ButtonArea): void {
		this.openButtonStudio(area, createCustomButton(), true);
	}

	private addButtonGroup(area: ButtonArea): void {
		this.openButtonStudio(area, createButtonGroup(), true);
	}

	private async insertItem(area: ButtonArea, item: ButtonItem): Promise<void> {
		await this.saveList(area, [...this.getItems(area), item]);
	}

	private async removeButtonItem(area: ButtonArea, item: ButtonItem): Promise<void> {
		const items = this.getItems(area);
		if (!items.includes(item)) return;
		await this.saveList(area, items.filter(candidate => candidate !== item));
	}

	private async saveList(area: ButtonArea, next: ButtonItem[]): Promise<void> {
		const items = this.getItems(area);
		try {
			await replaceItems(items, items.slice(), next, () => this.plugin.saveSettings());
			this.plugin.initVaultButtons();
		} catch {
			new Notice('未能保存按钮列表, 请重试');
		}
		this.refreshButtonList();
	}

	private createButtonSetting(
		actionsGroup: SettingGroup,
		button: CustomButton,
		index: number,
		area: ButtonArea,
		sortableItems: PointerSortItem[],
	): void {
		actionsGroup.addSetting((setting) => {
			setting.settingEl.addClass('basic-vault-button-setting');
			const isButtonGroup = button.kind === 'group';
			setting.setName(button.tooltip.trim() || (isButtonGroup ? '未命名按钮组' : '未命名按钮'));
			setting.setDesc(describeButton(this.app, button));
			this.decorateButtonName(setting, button);

			setting
				.addExtraButton((extraButton) => extraButton
					.setIcon('pencil')
					.setTooltip(isButtonGroup ? '编辑按钮组' : '编辑按钮')
					.onClick(() => this.openButtonStudio(area, button)))
				.addExtraButton((extraButton) => extraButton
					.setIcon('copy')
					.setTooltip(isButtonGroup ? '复制按钮组' : '复制按钮')
					.onClick(() => copyShortcut(toShortcut(button), setting.settingEl.win)))
				.addExtraButton((extraButton) => extraButton
					.setIcon('trash')
					.setTooltip(isButtonGroup ? '删除按钮组' : '删除按钮')
					.onClick(() => { void this.removeButtonItem(area, button); }));

			const handle = this.addDragHandle(setting);
			sortableItems.push({ key: `${area}:${index}`, element: setting.settingEl, handle });
		});
	}

	private openButtonStudio(area: ButtonArea, button: CustomButton, isNew = false) {
		if (this.activeStudio) return;
		const current = isNew ? null : button;
		this.activeStudio = new ButtonStudioModal(this.app, button, {
			customIconsIntegration: this.plugin.customIconsIntegration,
			isNew,
			onSubmit: async (savedButton) => {
				const items = this.getItems(area);
				const index = current ? items.indexOf(current) : items.length;
				if (index < 0) throw new Error('按钮列表已变化');
				const next = items.slice();
				next[index] = savedButton;
				await replaceItems(items, items.slice(), next, () => this.plugin.saveSettings());
				try {
					this.plugin.initVaultButtons();
					this.refreshButtonList();
				} catch {
					new Notice('按钮已保存 界面刷新失败');
				}
			},
			onClose: () => {
				this.activeStudio = null;
			},
		});
		this.activeStudio.open();
	}

	private decorateButtonName(setting: Setting, button: CustomButton) {
		setting.nameEl.empty();

		const nameWrapEl = setting.nameEl.createSpan({ cls: 'basic-vault-button-name-wrap' });
		const primaryIconName = button.icon || 'help-circle';
		const iconWrapEl = nameWrapEl.createSpan({ cls: 'basic-vault-button-name-icon' });
		const previewEl = iconWrapEl.createSpan({
			cls: 'basic-vault-button-name-icon-preview',
		});
		previewEl.dataset.primaryIcon = primaryIconName;
		nameWrapEl.createSpan({
			cls: 'basic-vault-button-name-text',
			text: button.tooltip.trim() || '未命名按钮'
		});

		this.renderNameIconPreview(previewEl, primaryIconName);
	}

	private renderNameIconPreview(previewEl: HTMLElement, iconName: string): void {
		previewEl.empty();

		if (this.plugin.customIconsIntegration.renderIcon(previewEl, iconName)) return;

		try {
			setIcon(previewEl, iconName || 'help-circle');
			if (!previewEl.querySelector('svg')) previewEl.setText('?');
		} catch {
			previewEl.setText('?');
		}
	}

	private createDividerSetting(
		actionsGroup: SettingGroup,
		index: number,
		area: Exclude<ButtonArea, 'page-header'>,
		sortableItems: PointerSortItem[],
	): void {
		actionsGroup.addSetting((setting) => {
			setting.settingEl.addClass('basic-vault-button-setting');
			const item = this.getItems(area)[index];
			setting.setName('分隔线');
			setting.setDesc('用于分隔自定义按钮');

			setting.addExtraButton((extraButton) => extraButton
				.setIcon('trash')
				.setTooltip('删除分隔线')
				.onClick(() => {
					void this.removeButtonItem(area, item);
				}));

			const handle = this.addDragHandle(setting);
			sortableItems.push({ key: `${area}:${index}`, element: setting.settingEl, handle });
		});
	}

	private addDragHandle(setting: Setting): HTMLElement {
		const dragHandle = setting.controlEl.createDiv({
			cls: 'basic-vault-button-drag-handle',
			attr: { 'aria-label': '拖拽排序' }
		});
		setIcon(dragHandle, 'grip-vertical');
		return dragHandle;
	}

	private getAreaLabel(area: ButtonArea): string {
		switch (area) {
			case 'left-ribbon':
				return '左侧边栏';
			case 'page-header':
				return '标题栏';
			case 'note-toolbar':
				return '笔记工具栏';
			case 'selection-toolbar':
				return '选中文本工具栏';
		}
	}

	private destroySortController(): void {
		this.sortController?.destroy();
		this.sortController = null;
	}

	private getItems(area: ButtonArea): ButtonItem[] {
		switch (area) {
			case 'left-ribbon':
				return this.plugin.settings.leftRibbonItems;
			case 'page-header':
				return this.plugin.settings.pageHeaderItems;
			case 'note-toolbar':
				return this.plugin.settings.noteToolbarItems;
			case 'selection-toolbar':
				return this.plugin.settings.selectionToolbarItems;
		}
	}
}
