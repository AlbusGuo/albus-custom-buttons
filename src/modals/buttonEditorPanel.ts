import { type App, setTooltip } from 'obsidian';
import type { FormBody } from '../reusable/form-modal';
import { CustomButton } from '../types';
import { applyButtonAction, buttonAction } from '../utils/buttonActions';
import { ButtonStudioIconService } from './buttonStudioIconService';
import { renderActionFields, type ActionFields } from '../shortcutEditor';

export class ButtonEditorPanel {
	private fields: ActionFields | null = null;
	private togglePreviewEl: HTMLElement | null = null;

	constructor(
		private readonly app: App,
		private readonly button: CustomButton,
		private readonly iconService: ButtonStudioIconService,
	) {}

	render(form: FormBody): void {
		form.row('名称', '设置按钮在工具栏中显示的名称').text(text => {
			text.setPlaceholder('按钮名称').setValue(this.button.tooltip)
				.onChange(value => { this.button.tooltip = value; });
			form.focus(text.inputEl);
		});
		const primary = form.row('图标', '设置按钮默认显示的图标');
		this.createIconPicker(primary.controlEl, false, '图标');
		const toggle = form.row('切换图标', '按钮执行后切换显示的图标');
		this.togglePreviewEl = this.createIconPicker(toggle.controlEl, true, '切换图标');

		const remembered = (['command', 'file', 'url', 'local-file', 'local-folder'] as const)
			.map(type => buttonAction({ ...this.button, type }))
			.filter(action => action.target);
		this.fields = renderActionFields(form, this.app, buttonAction(this.button), (action) => {
			applyButtonAction(this.button, action);
		}, 'tab', remembered);
	}

	rename(oldPath: string, newPath: string): void {
		this.fields?.rename(oldPath, newPath);
	}

	destroy(): void {
		this.fields?.();
		this.fields = null;
		this.togglePreviewEl = null;
	}

	private createIconPicker(
		parentEl: HTMLElement,
		isToggleIcon: boolean,
		label: string,
	): HTMLElement {
		const buttonEl = parentEl.createEl('button', {
			cls: ['clickable-icon', 'basic-vault-button-studio-icon-picker'],
			attr: { type: 'button', 'aria-label': label },
		});
		const previewEl = buttonEl.createSpan({ cls: 'basic-vault-button-studio-icon-preview' });
		setTooltip(buttonEl, label);
		this.iconService.render(
			previewEl,
			isToggleIcon ? this.button.toggleIcon : this.button.icon,
		);
		buttonEl.addEventListener('click', () => {
			const initialIcon = isToggleIcon ? this.button.toggleIcon : this.button.icon;
			void this.iconService.pick(buttonEl, initialIcon, (selectedIcon) => {
				if (isToggleIcon) {
					const previousIcon = this.button.toggleIcon || this.button.icon;
					this.button.toggleIcon = selectedIcon;
					this.iconService.update(previewEl, selectedIcon, previousIcon);
					return;
				}

				const previousPrimaryIcon = this.button.icon;
				const previousToggleIcon = this.button.toggleIcon || previousPrimaryIcon;
				this.button.icon = selectedIcon;
				this.button.toggleIcon = selectedIcon;
				this.iconService.update(previewEl, selectedIcon, previousPrimaryIcon);
				if (this.togglePreviewEl) {
					this.iconService.update(
						this.togglePreviewEl,
						selectedIcon,
						previousToggleIcon,
					);
				}
			});
		});
		return previewEl;
	}
}
