import { MarkdownView, Notice, Plugin } from 'obsidian';
import { RibbonVaultButtonsSettings, ButtonItem, CustomButton } from './src/types';
import { sanitizeSettingsShape } from './src/settings';
import { renameButtonFiles } from './src/utils/buttonActions';
import { ButtonManager } from './src/utils/buttonManager';
import { CustomButtonsSettingTab } from './src/settings/customButtonsSettingTab';
import { SettingsWriteQueue } from './src/utils/settingsWriteQueue';
import { NoteToolbarManager } from './src/utils/noteToolbarManager';
import { SelectionToolbarManager } from './src/utils/selectionToolbarManager';
import { CustomIconsIntegration } from './src/integrations/customIconsIntegration';
import {
	isMoreBasesFileModalView,
	type CustomButtonsApi,
	type MoreBasesFileModalHandle,
} from './src/integrations/moreBasesViewsApi';

/**
 * Custom Buttons 插件主类
 * 为 Obsidian 的侧边栏, 标题栏和 Markdown 视图提供自定义按钮
 */
export default class RibbonVaultButtonsPlugin extends Plugin {
	readonly api: CustomButtonsApi = {
		apiVersion: '1',
		attachMoreBasesFileModal: (view) => this.attachMoreBasesFileModal(view),
	};
	settings: RibbonVaultButtonsSettings;
	buttonManager: ButtonManager;
	customIconsIntegration: CustomIconsIntegration;
	private noteToolbarManager: NoteToolbarManager;
	private selectionToolbarManager: SelectionToolbarManager;
	private settingTab: CustomButtonsSettingTab;
	private settingsWriteQueue: SettingsWriteQueue<RibbonVaultButtonsSettings>;
	private buttonRefreshFrame: number | null = null;
	private isUnloading = false;
	private isReady = false;
	private readonly moreBasesModalViews = new Set<MarkdownView>();

	async onload() {
		this.isUnloading = false;
		this.settingsWriteQueue = new SettingsWriteQueue(
			(data) => this.saveData(data),
		);

		await this.loadSettings();
		this.customIconsIntegration = new CustomIconsIntegration(
			this.app,
			this.manifest.id,
			() => {
				if (!this.isUnloading && this.buttonManager) {
					this.buttonManager.refreshButtonIcons();
					this.settingTab?.refreshIntegratedIconPreviews();
				}
			},
		);

		this.buttonManager = new ButtonManager(
			this.app,
			this.handleButtonIconStateChange.bind(this),
			this.saveSettings.bind(this),
			this.initVaultButtons.bind(this),
			this.waitForSettingsWrites.bind(this),
			() => this.settings.buttonGroupTrigger,
			(element, iconName) => this.customIconsIntegration.renderIcon(element, iconName)
		);
		this.noteToolbarManager = new NoteToolbarManager(
			this.app,
			(parentEl, button, index) =>
				this.buttonManager.createContentToolbarButton(
					parentEl,
					button,
					index,
					'note',
				),
			this.saveSettings.bind(this),
			this.initVaultButtons.bind(this),
		);
		this.selectionToolbarManager = new SelectionToolbarManager(
			this.app,
			(parentEl, button, index) =>
				this.buttonManager.createContentToolbarButton(
					parentEl,
					button,
					index,
					'selection',
				),
		);
		this.selectionToolbarManager.register(this);
		this.registerEditorExtension(this.selectionToolbarManager.getEditorExtension());

		this.buttonManager.applyStyleSettings(this.settings.hideBuiltInButtons);
		this.buttonManager.applyDefaultActionsStyle(this.settings.hideDefaultActions);
		this.refreshVaultButtonsNow();
		this.syncCustomIcons();

		this.settingTab = new CustomButtonsSettingTab(this.app, this);
		this.addSettingTab(this.settingTab);

		this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
			if (!renameButtonFiles(this.allButtons(), oldPath, file.path)) return;
			this.settingTab.refreshButtonList();
			void this.saveSettings().catch(() => new Notice('文件已移动, 按钮路径保存失败'));
		}));

		this.registerEvent(this.app.workspace.on('layout-change', () => {
			this.syncCustomIcons();
			this.buttonManager.syncWorkspaceLayout(
				this.settings.leftRibbonItems,
				this.settings.pageHeaderItems,
				this.settings.hideBuiltInButtons,
			);
			this.noteToolbarManager.sync(
				this.settings.noteToolbarItems,
				this.settings.noteToolbarPosition,
			);
			this.syncMoreBasesModalViews();
		}));

		this.app.workspace.onLayoutReady(() => {
			if (this.isUnloading) {
				return;
			}

			this.buttonManager.syncWorkspaceLayout(
				this.settings.leftRibbonItems,
				this.settings.pageHeaderItems,
				this.settings.hideBuiltInButtons,
			);
			this.noteToolbarManager.sync(
				this.settings.noteToolbarItems,
				this.settings.noteToolbarPosition,
			);
			this.syncMoreBasesModalViews();
			this.syncCustomIcons();
		});
		this.isReady = true;
	}

	onunload() {
		this.isUnloading = true;
		this.isReady = false;
		this.settingTab?.destroy();
		this.destroyMoreBasesModalViews();
		if (this.buttonRefreshFrame !== null) {
			window.cancelAnimationFrame(this.buttonRefreshFrame);
			this.buttonRefreshFrame = null;
		}
		if (this.buttonManager) {
			this.selectionToolbarManager?.destroy();
			this.noteToolbarManager?.destroy();
			this.buttonManager.destroy();
		}
		this.customIconsIntegration?.destroy();
	}

	// =========================================================================
	// 数据持久化
	// =========================================================================

	/**
	 * 加载设置
	 */
	async loadSettings() {
		const rawData = await this.loadData();
		this.settings = sanitizeSettingsShape(rawData);
	}

	/**
	 * 保存设置
	 *
	 * 保存前始终通过 sanitizeSettingsShape 清理数据形状,
	 * 快速连续的请求会合并, 并严格串行调用 Obsidian saveData.
	 */
	async saveSettings() {
		// Keep live button references stable for multi-window views and drag snapshots.
		await this.settingsWriteQueue.save(sanitizeSettingsShape(this.settings));
		this.syncCustomIcons();
	}

	private syncCustomIcons(): void {
		if (!this.customIconsIntegration) return;
		void this.customIconsIntegration
			.syncRequiredIcons(this.collectRequiredIconIds())
			.catch((error) => {
				console.error('Custom Buttons failed to sync Custom Icons requirements:', error);
			});
	}

	private allButtons(): ButtonItem[] {
		return [
			...this.settings.leftRibbonItems,
			...this.settings.pageHeaderItems,
			...this.settings.noteToolbarItems,
			...this.settings.selectionToolbarItems,
		];
	}

	private collectRequiredIconIds(): string[] {
		const iconIds = new Set<string>();
		const collect = (iconName: string): void => {
			const normalizedIconName = iconName.trim();
			if (normalizedIconName) iconIds.add(normalizedIconName);
		};
		const collectButton = (button: Exclude<ButtonItem, { type: 'divider' }>): void => {
			collect(button.icon);
			collect(button.toggleIcon || button.icon);
			if (button.kind === 'group') {
				for (const groupItem of button.groupItems) {
					collect(groupItem.icon);
					collect(groupItem.toggleIcon || groupItem.icon);
				}
			}
		};
		for (const item of this.allButtons()) {
			if (item.type !== 'divider') collectButton(item);
		}
		return Array.from(iconIds).sort();
	}

	/**
	 * 初始化所有按钮
	 */
	initVaultButtons() {
		if (this.isUnloading || !this.buttonManager || this.buttonRefreshFrame !== null) {
			return;
		}

		this.buttonRefreshFrame = window.requestAnimationFrame(() => {
			this.buttonRefreshFrame = null;
			this.refreshVaultButtonsNow();
		});
	}

	private refreshVaultButtonsNow(): void {
		if (!this.buttonManager) {
			return;
		}

		this.buttonManager.initVaultButtons(
			this.settings.leftRibbonItems,
			this.settings.pageHeaderItems,
			this.settings.noteToolbarItems,
			this.settings.selectionToolbarItems,
			this.settings.hideBuiltInButtons,
		);
		this.noteToolbarManager.renderAll(
			this.settings.noteToolbarItems,
			this.settings.noteToolbarPosition,
		);
		this.selectionToolbarManager.setItems(
			this.settings.selectionToolbarItems,
			this.settings.selectionToolbarOnKeyboard,
		);
		this.syncMoreBasesModalViews();
	}

	private attachMoreBasesFileModal(
		view: MarkdownView,
	): MoreBasesFileModalHandle | null {
		if (!this.isReady || this.isUnloading || !isMoreBasesFileModalView(view)) return null;
		this.moreBasesModalViews.add(view);
		this.syncMoreBasesModalView(view);
		let destroyed = false;
		return {
			refresh: () => {
				if (!destroyed) this.syncMoreBasesModalView(view);
			},
			destroy: () => {
				if (destroyed) return;
				destroyed = true;
				this.moreBasesModalViews.delete(view);
				this.buttonManager?.removeMoreBasesModalView(view);
				this.noteToolbarManager?.removeMoreBasesModalView(view);
			},
		};
	}

	private syncMoreBasesModalView(view: MarkdownView): void {
		if (this.isUnloading) return;
		if (!isMoreBasesFileModalView(view)) {
			this.moreBasesModalViews.delete(view);
			this.buttonManager?.removeMoreBasesModalView(view);
			this.noteToolbarManager?.removeMoreBasesModalView(view);
			return;
		}
		this.buttonManager?.syncMoreBasesModalView(
			view,
			this.settings.pageHeaderItems,
		);
		this.noteToolbarManager?.syncMoreBasesModalView(
			view,
			this.settings.noteToolbarItems,
			this.settings.noteToolbarPosition,
		);
	}

	private syncMoreBasesModalViews(): void {
		for (const view of [...this.moreBasesModalViews]) {
			this.syncMoreBasesModalView(view);
		}
	}

	private destroyMoreBasesModalViews(): void {
		for (const view of this.moreBasesModalViews) {
			this.buttonManager?.removeMoreBasesModalView(view);
			this.noteToolbarManager?.removeMoreBasesModalView(view);
		}
		this.moreBasesModalViews.clear();
	}

	private async handleButtonIconStateChange(button: CustomButton, iconState: boolean): Promise<boolean> {
		const active = this.allButtons().some(item =>
			item === button || (item.type !== 'divider' && item.groupItems.includes(button)));
		if (this.isUnloading || !active) return false;

		const previous = button.iconState;
		button.iconState = iconState;
		try {
			await this.saveSettings();
			return true;
		} catch {
			if (button.iconState === iconState) button.iconState = previous;
			new Notice('操作已执行, 切换图标保存失败');
			return false;
		}
	}

	private waitForSettingsWrites(): Promise<void> {
		return this.settingsWriteQueue.whenIdle();
	}
}
