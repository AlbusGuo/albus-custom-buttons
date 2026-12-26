import { type App } from 'obsidian';
import { type CustomIconsIntegration } from '../integrations/customIconsIntegration';
import { FormModal } from '../reusable/form-modal';
import { shortcutIssue } from '../reusable/shortcut-actions';
import { createCustomButton } from '../settings';
import { type CustomButton } from '../types';
import { renameButtonFiles, toShortcut } from '../utils/buttonActions';
import { ButtonEditorPanel } from './buttonEditorPanel';
import { ButtonGroupPanel } from './buttonGroupPanel';
import { ButtonStudioIconService } from './buttonStudioIconService';

interface ButtonStudioOptions {
	customIconsIntegration: CustomIconsIntegration;
	isNew: boolean;
	onSubmit: (button: CustomButton) => void | Promise<void>;
	onClose: () => void;
}

export class ButtonStudioModal extends FormModal<CustomButton> {
	private child?: ButtonStudioModal;

	constructor(app: App, button: CustomButton, options: ButtonStudioOptions) {
		super(app, {
			size: 'medium',
			title: (options.isNew ? '添加' : '编辑') + (button.kind === 'group' ? '按钮组' : '按钮'),
			initialValue: button,
			submitText: options.isNew ? '添加' : '保存',
			validate: value => shortcutIssue(toShortcut(value)),
			onSubmit: options.onSubmit,
			onClose: options.onClose,
			render: (form, draft) => {
				const icons = new ButtonStudioIconService(app, options.customIconsIntegration);
				const panel = draft.kind === 'group'
					? new ButtonGroupPanel(app, draft, icons, {
						onEditButton: item => editMember(item),
						onAddButton: () => editMember(),
					})
					: new ButtonEditorPanel(app, draft, icons);

				const editMember = (original?: CustomButton) => {
					if (this.child) return;
					this.child = new ButtonStudioModal(app, original ?? createCustomButton(), {
						customIconsIntegration: options.customIconsIntegration,
						isNew: !original,
						onSubmit: item => {
							const index = original ? draft.groupItems.indexOf(original) : draft.groupItems.length;
							if (index < 0) throw new Error('按钮组已变化');
							draft.groupItems[index] = item;
							if (panel instanceof ButtonGroupPanel) panel.refreshItems();
						},
						onClose: () => { this.child = undefined; },
					});
					this.child.open();
				};

				panel.render(form);
				const rename = app.vault.on('rename', (file, oldPath) => {
					const changed = renameButtonFiles([draft], oldPath, file.path);
					if (panel instanceof ButtonEditorPanel) panel.rename(oldPath, file.path);
					else if (changed) panel.refreshItems();
				});
				return () => {
					app.vault.offref(rename);
					this.child?.destroy();
					panel.destroy();
					icons.destroy();
				};
			},
		});
	}
}
