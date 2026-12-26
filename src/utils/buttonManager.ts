import { App, ItemView, WorkspaceLeaf, setIcon, setTooltip } from 'obsidian';
import { ButtonGroupTrigger, CustomButton, ButtonItem, DividerItem } from '../types';
import { PointerSortController, PointerSortItem } from './pointerSortController';
import { MorphIconManager } from './morphIconManager';
import { ButtonGroupMenuManager } from './buttonGroupMenuManager';
import { ShortcutRuntime } from '../shortcutRuntime';
import { buttonAction } from './buttonActions';
import { makeReorderHandler } from './itemOrder';

interface InternalRibbon {
	ribbonActionsEl?: HTMLElement;
	ribbonSettingEl?: HTMLElement;
	makeRibbonItemButton(
		icon: string,
		tooltip: string,
		callback: (event: MouseEvent) => void,
	): HTMLElement;
}

interface InternalApp extends App {
	openVaultChooser(): void;
	openHelp(): void;
	setting: {
		open(): void;
	};
}

/**
 * 按钮管理器类
 * 负责管理所有按钮的创建, 销毁和交互
 */
export class ButtonManager {
	private ribbonMap = new Map<string, HTMLElement>();
	private buttonElements = new Map<string, Set<HTMLElement>>();
	private pageHeaderButtons = new WeakMap<ItemView, Map<string, HTMLElement>>();
	private pageHeaderViews = new Set<ItemView>();
	private ribbonSortController: PointerSortController | null = null;
	private readonly runtime: ShortcutRuntime;
	private buttonConfigs = new Map<string, CustomButton>();
	private morphIconManager: MorphIconManager;
	private buttonGroupMenuManager: ButtonGroupMenuManager;
	private scheduledAnimationFrames = new Set<number>();
	private layoutSyncScheduled = false;
	private destroyed = false;

	constructor(
		private app: App,
		private onIconStateChange: (button: CustomButton, iconState: boolean) => Promise<boolean>,
		private readonly saveOrder: () => Promise<void>,
		private onRibbonReorderSettled: () => void,
		private waitForSettingsWrites: () => Promise<void>,
		private getButtonGroupTrigger: () => ButtonGroupTrigger,
		private renderIntegratedIcon: (element: HTMLElement, iconName: string) => boolean
	) {
		this.runtime = new ShortcutRuntime(this.app);
		this.morphIconManager = new MorphIconManager(this.renderIntegratedIcon);
		this.buttonGroupMenuManager = new ButtonGroupMenuManager(
			this.getButtonGroupTrigger,
			(button, source) => this.activateCustomButton(button, source),
		);
	}

	/**
	 * 初始化所有按钮
	 */
	initVaultButtons(
		leftRibbonItems: ButtonItem[],
		pageHeaderItems: CustomButton[],
		noteToolbarItems: ButtonItem[],
		selectionToolbarItems: ButtonItem[],
		hideBuiltInButtons: boolean = true,
	) {
		if (this.destroyed) {
			return;
		}

		this.cancelScheduledAnimationFrames();

		this.clearAllButtons();
		this.initLeftRibbonItems(leftRibbonItems);
		this.initCustomButtonItems(pageHeaderItems, 'page');
		this.initCustomButtonItems(noteToolbarItems, 'note');
		this.initCustomButtonItems(selectionToolbarItems, 'selection');
		this.addPageHeaderButtons(pageHeaderItems);
		if (hideBuiltInButtons) {
			this.initBuiltInButtons();
		}
		this.initRibbonSorting(leftRibbonItems);
	}

	/**
	 * 清除所有按钮
	 */
	private clearAllButtons() {
		this.buttonGroupMenuManager.clear();
		this.morphIconManager.clearElements();
		this.ribbonSortController?.destroy();
		this.ribbonSortController = null;
		this.ribbonMap.forEach((element) => element.remove());
		this.removeButtonsFromAllLeaves();
		this.ribbonMap.clear();
		this.buttonElements.clear();
		this.buttonConfigs.clear();
	}

	/**
	 * 初始化按钮项 (包含按钮和分隔线)
	 */
	private initLeftRibbonItems(buttonItems: ButtonItem[]) {
		buttonItems.forEach((item, index) => {
			if (item.type === 'divider') {
				this.createDivider(item);
			} else {
				this.createCustomButton(item, index, 'left');
			}
		});
	}

	private initCustomButtonItems(
		buttonItems: ButtonItem[],
		area: 'page' | 'note' | 'selection',
	): void {
		buttonItems.forEach((item, index) => {
			if (item.type === 'divider') return;
			this.createCustomButton(item, index, area);
		});
	}

	/**
	 * 初始化内置按钮
	 */
	private initBuiltInButtons() {
		this.createRibbonButton('vault', '切换库', 'vault', () => this.showVaultChooser());
		this.createRibbonButton('help', '帮助', 'help', () => this.showHelp());
		this.createRibbonButton('settings', '设置', 'settings', () => this.showSettings());
	}

	/**
	 * 创建自定义按钮
	 */
	private createCustomButton(
		button: CustomButton,
		index: number,
		area: 'left' | 'page' | 'note' | 'selection',
	) {
		const buttonId = `${area}-${index}`;
		
		this.buttonConfigs.set(buttonId, button);

		const initialIcon = this.displayIcon(button);
		
		if (area === 'left') {
			let ribbonButtonEl: HTMLElement | null = null;
			const onClick = () => {
				if (
					ribbonButtonEl &&
					this.buttonGroupMenuManager.openIfPresent(ribbonButtonEl, button, 'ribbon')
				) {
					return;
				}
				if (ribbonButtonEl) return this.activateCustomButton(button, ribbonButtonEl, buttonId);
			};
			ribbonButtonEl = this.createRibbonButton(
				buttonId,
				button.tooltip,
				initialIcon,
				onClick,
				true,
			);
			if (ribbonButtonEl) this.buttonGroupMenuManager.bind(ribbonButtonEl, button, 'ribbon');
		}
	}

	/**
	 * 创建分隔线
	 */
	private createDivider(divider: DividerItem) {
		const ribbonContainer = this.getRibbonContainer();
		if (!ribbonContainer) {
			return;
		}

		const dividerEl = ribbonContainer.createDiv({
			cls: 'custom-ribbon-divider',
			attr: { role: 'separator' },
		});
		this.ribbonMap.set(divider.id, dividerEl);
	}

	/**
	 * 处理按钮点击事件
	 */
	private async activateCustomButton(button: CustomButton, source: HTMLElement, buttonId?: string): Promise<void> {
		await this.waitForSettingsWrites();
		if (this.destroyed || !source.isConnected) return;
		if (!(await this.runtime.run(buttonAction(button), source))) return;

		const alternate = button.toggleIcon || button.icon;
		if (this.destroyed || alternate === button.icon) return;
		await this.waitForSettingsWrites();
		const previous = this.displayIcon(button);
		if (!await this.onIconStateChange(button, !button.iconState)) return;

		// A command can unload the plugin, move the button or rebuild the toolbar.
		// Menu entries pick up their saved state when the menu next opens.
		if (!buttonId || this.destroyed || this.buttonConfigs.get(buttonId) !== button) return;
		const next = this.displayIcon(button);
		for (const element of this.buttonElements.get(buttonId) ?? []) {
			if (!this.morphIconManager.transition(element, previous, next)) this.setButtonIcon(element, next);
		}
	}

	private displayIcon(button: CustomButton): string {
		return button.kind === 'button' && button.iconState ? (button.toggleIcon || button.icon) : button.icon;
	}

	syncWorkspaceLayout(
		leftRibbonItems: ButtonItem[],
		pageHeaderItems: CustomButton[],
		hideBuiltInButtons: boolean,
	): void {
		if (this.destroyed || this.layoutSyncScheduled) {
			return;
		}

		this.layoutSyncScheduled = true;
		this.scheduleAnimationFrame(() => {
			this.layoutSyncScheduled = false;
			this.pruneDisconnectedPageHeaderViews();
			const expectedRibbonItemCount = leftRibbonItems.length + (hideBuiltInButtons ? 3 : 0);
			const ribbonWasRebuilt = this.ribbonMap.size !== expectedRibbonItemCount ||
				Array.from(this.ribbonMap.values()).some(
					(element) => !element.isConnected,
			);

			if (ribbonWasRebuilt) {
				this.onRibbonReorderSettled();
				return;
			}

			this.app.workspace.iterateAllLeaves((leaf) => {
				this.addButtonsToLeaf(leaf, pageHeaderItems);
			});
		});
	}

	createContentToolbarButton(
		parentEl: HTMLElement,
		button: CustomButton,
		index: number,
		area: 'note' | 'selection',
	): HTMLButtonElement {
		const buttonId = `${area}-${index}`;
		const iconName = this.displayIcon(button);
		const buttonEl = parentEl.createEl('button', {
			cls: ['clickable-icon', 'basic-vault-content-toolbar-button'],
			attr: {
				type: 'button',
				'data-basic-vault-accessible-label': button.tooltip,
			},
		});
		setTooltip(buttonEl, button.tooltip);
		if (area === 'selection') {
			buttonEl.addEventListener('pointerdown', (event) => event.preventDefault());
		}
		buttonEl.addEventListener('click', (event) => {
			event.stopPropagation();
			if (this.buttonGroupMenuManager.openIfPresent(buttonEl, button, area)) return;
			void this.activateCustomButton(button, buttonEl, buttonId).catch((error) => {
				console.error('Custom Buttons toolbar action failed:', error);
			});
		});
		this.buttonGroupMenuManager.bind(buttonEl, button, area);

		this.registerButtonElement(buttonId, buttonEl);
		this.setButtonIcon(buttonEl, iconName);
		return buttonEl;
	}

	refreshButtonIcons(): void {
		if (this.destroyed) {
			return;
		}
		this.morphIconManager.invalidate();

		for (const [buttonId, buttonConfig] of this.buttonConfigs.entries()) {
			const currentIcon = this.displayIcon(buttonConfig);
			for (const buttonEl of this.buttonElements.get(buttonId) ?? []) {
				this.setButtonIcon(buttonEl, currentIcon);
			}
		}
	}

	/**
	 * 设置按钮图标 (支持自定义图标)
	 */
	private setButtonIcon(buttonEl: HTMLElement, iconName: string): void {
		this.morphIconManager.resetElement(buttonEl);
		for (const labelEl of Array.from(buttonEl.querySelectorAll(
			':scope > .basic-vault-toolbar-accessible-label',
		))) {
			labelEl.remove();
		}
		if (!this.renderIntegratedIcon(buttonEl, iconName)) {
			try {
				setIcon(buttonEl, iconName);
				if (!buttonEl.querySelector('svg')) setIcon(buttonEl, 'help-circle');
			} catch {
				setIcon(buttonEl, 'help-circle');
			}
		}
		this.appendAccessibleButtonLabel(buttonEl);
	}

	private appendAccessibleButtonLabel(buttonEl: HTMLElement): void {
		const label = buttonEl.dataset.basicVaultAccessibleLabel;
		if (!label) return;
		buttonEl.createSpan({
			cls: 'basic-vault-toolbar-accessible-label',
			text: label,
		});
	}

	/**
	 * 创建缎带按钮
	 */
	private createRibbonButton(
		id: string,
		tooltip: string,
		icon: string,
		onClick: () => void | Promise<void>,
		sortable = false,
	): HTMLElement | null {
		const leftRibbon = this.getLeftRibbon();
		const ribbonContainer = this.getRibbonContainer(leftRibbon);
		if (!leftRibbon || !ribbonContainer) {
			return null;
		}

		const requiresDeferredIcon = icon.startsWith('CI-');
		const button = leftRibbon.makeRibbonItemButton(
			requiresDeferredIcon ? 'help-circle' : icon,
			tooltip,
			(event: MouseEvent) => {
				if (sortable && this.ribbonSortController?.consumeSuppressedClick(id)) {
					event.preventDefault();
					event.stopPropagation();
					return;
				}
				event.stopPropagation();
				void this.runRibbonAction(onClick).catch((error) => {
					console.error('Custom Buttons ribbon action failed:', error);
				});
			},
		);

		this.setButtonIcon(button, icon);

		if (sortable) this.registerButtonElement(id, button);
		this.ribbonMap.set(id, button);
		ribbonContainer.appendChild(button);
		return button;
	}

	private getLeftRibbon(): InternalRibbon | null {
		const workspace = this.app.workspace as typeof this.app.workspace & {
			leftRibbon?: InternalRibbon;
		};
		return workspace.leftRibbon ?? null;
	}

	private get internalApp(): InternalApp {
		return this.app as InternalApp;
	}

	private getRibbonContainer(leftRibbon = this.getLeftRibbon()): HTMLElement | null {
		return leftRibbon?.ribbonActionsEl ?? leftRibbon?.ribbonSettingEl ?? null;
	}

	private async runRibbonAction(action: () => void | Promise<void>): Promise<void> {
		await this.waitForSettingsWrites();
		await action();
	}

	private registerButtonElement(id: string, element: HTMLElement) {
		if (!this.buttonElements.has(id)) {
			this.buttonElements.set(id, new Set());
		}

		this.buttonElements.get(id)?.add(element);
	}

	private unregisterButtonElement(id: string, element: HTMLElement) {
		const elements = this.buttonElements.get(id);
		if (!elements) {
			return;
		}

		elements.delete(element);
		if (elements.size === 0) {
			this.buttonElements.delete(id);
		}
	}

	private addPageHeaderButtons(buttonItems: CustomButton[]) {
		this.scheduleAnimationFrame(() => {
			this.app.workspace.iterateAllLeaves((leaf) => {
				this.addButtonsToLeaf(leaf, buttonItems);
			});
		});
	}

	syncMoreBasesModalView(view: ItemView, buttonItems: CustomButton[]): void {
		this.addButtonsToLeaf(view.leaf, buttonItems, false);
	}

	removeMoreBasesModalView(view: ItemView): void {
		this.removeButtonsFromView(view);
	}

	private addButtonsToLeaf(
		leaf: WorkspaceLeaf,
		buttonItems: CustomButton[],
		activateLeaf = true,
	) {
		const { view } = leaf;
		if (!(view instanceof ItemView)) {
			return;
		}

		const buttons = this.buttonsFor(view, true);
		if (!buttons) {
			return;
		}

		for (const [buttonId, element] of buttons.entries()) {
			if (!element.isConnected) {
				this.unregisterButtonElement(buttonId, element);
				buttons.delete(buttonId);
			}
		}

		buttonItems.forEach((item, index) => {
			const buttonId = `page-${index}`;
			if (buttons.has(buttonId)) {
				return;
			}

			const iconName = this.displayIcon(item);

			let actionEl: HTMLElement;
			actionEl = view.addAction('help-circle', item.tooltip, () => {
				if (activateLeaf) this.app.workspace.setActiveLeaf(leaf, { focus: true });
				if (this.buttonGroupMenuManager.openIfPresent(actionEl, item, 'header')) return;
				return this.activateCustomButton(item, actionEl, buttonId);
			});

			actionEl.addClass('basic-vault-page-header-button');
			buttons.set(buttonId, actionEl);
			this.registerButtonElement(buttonId, actionEl);
			this.setButtonIcon(actionEl, iconName);
			this.buttonGroupMenuManager.bind(actionEl, item, 'header');
		});
	}

	private buttonsFor(view: ItemView, create = false) {
		if (create) {
			if (!this.pageHeaderButtons.has(view)) {
				this.pageHeaderButtons.set(view, new Map());
			}
			this.pageHeaderViews.add(view);
		}

		return this.pageHeaderButtons.get(view);
	}

	private removeButtonsFromAllLeaves() {
		for (const view of [...this.pageHeaderViews]) {
			this.removeButtonsFromView(view);
		}
	}

	private pruneDisconnectedPageHeaderViews(): void {
		for (const view of [...this.pageHeaderViews]) {
			if (!view.containerEl.isConnected) this.removeButtonsFromView(view);
		}
	}

	private removeButtonsFromView(view: ItemView): void {
		const buttons = this.buttonsFor(view);
		if (!buttons) return;
		for (const [buttonId, element] of buttons) {
			this.buttonGroupMenuManager.release(element);
			this.morphIconManager.resetElement(element);
			this.unregisterButtonElement(buttonId, element);
			element.remove();
		}
		buttons.clear();
		this.pageHeaderViews.delete(view);
	}

	private scheduleAnimationFrame(callback: () => void) {
		if (this.destroyed) {
			return;
		}

		const frameId = window.requestAnimationFrame(() => {
			this.scheduledAnimationFrames.delete(frameId);
			if (!this.destroyed) {
				callback();
			}
		});
		this.scheduledAnimationFrames.add(frameId);
	}

	private cancelScheduledAnimationFrames() {
		for (const frameId of this.scheduledAnimationFrames) {
			window.cancelAnimationFrame(frameId);
		}
		this.scheduledAnimationFrames.clear();
		this.layoutSyncScheduled = false;
	}

	private initRibbonSorting(buttonItems: ButtonItem[]): void {
		const ribbonContainer = this.getRibbonContainer();
		if (!ribbonContainer) return;

		const sortableItems: PointerSortItem[] = [];
		buttonItems.forEach((item, index) => {
			const key = item.type === 'divider' ? item.id : `left-${index}`;
			const element = this.ribbonMap.get(key);
			if (element) sortableItems.push({ key, element });
		});
		if (sortableItems.length < 2) return;

		this.ribbonSortController = new PointerSortController({
			containerEl: ribbonContainer,
			items: sortableItems,
			scrollEl: ribbonContainer,
			onReorder: makeReorderHandler(buttonItems, this.saveOrder),
			onSettled: this.onRibbonReorderSettled,
			onError: (error) => {
				this.onRibbonReorderSettled();
				console.error('Custom Buttons failed to save ribbon order:', error);
			},
		});
	}

	/**
	 * 显示库选择器
	 */
	private showVaultChooser() {
		try {
			this.internalApp.openVaultChooser();
		} catch {
			// 库选择器打开失败, 静默失败
		}
	}

	/**
	 * 显示帮助
	 */
	private showHelp() {
		try {
			this.internalApp.openHelp();
		} catch {
			// 帮助打开失败, 静默失败
		}
	}

	/**
	 * 显示设置
	 */
	private showSettings() {
		try {
			this.internalApp.setting.open();
		} catch {
			// 设置打开失败, 静默失败
		}
	}

	/**
	 * 应用样式设置 - 通过切换 body 类来控制 CSS 可见性
	 */
	applyStyleSettings(hideBuiltInButtons: boolean = true) {
		document.body.classList.toggle('crb-show-builtin', !hideBuiltInButtons);
	}

	/**
	 * 应用默认功能区样式设置 - 通过切换 body 类来控制 CSS 可见性
	 */
	applyDefaultActionsStyle(hideDefaultActions: boolean = false) {
		document.body.classList.toggle('crb-hide-default-actions', hideDefaultActions);
	}

	/**
	 * 清理资源
	 */
	destroy() {
		this.destroyed = true;
		this.runtime.destroy();
		this.cancelScheduledAnimationFrames();
		this.clearAllButtons();
		this.buttonGroupMenuManager.destroy();
		this.morphIconManager.destroy();
		document.body.classList.remove('crb-show-builtin', 'crb-hide-default-actions');
	}
}
