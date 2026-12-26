import type { App } from 'obsidian';
import {
	actionSummary, renamedVaultPath,
	type ShortcutAction, type ShortcutButton, type ShortcutItem,
} from '../reusable/shortcut-actions';
import { createButtonGroup, createCustomButton } from '../settings';
import type { ButtonItem, CustomButton } from '../types';

// The saved CB format keeps its existing per-type fields and private icon state.
export function buttonAction(button: CustomButton): ShortcutAction {
	const { type } = button;
	switch (type) {
		case 'command': return { type, target: button.command, commandName: button.commandName };
		case 'file': return { type, target: button.file, openMode: button.openMode ?? 'tab' };
		case 'url': return { type, target: button.url };
		case 'local-file': return { type, target: button.localFile ?? '', htmlMode: button.htmlMode ?? 'viewer' };
		case 'local-folder': return { type, target: button.localFolder ?? '' };
	}
}

export function applyButtonAction(button: CustomButton, action: ShortcutAction): void {
	button.type = action.type;
	switch (action.type) {
		case 'command':
			button.command = action.target;
			button.commandName = action.commandName;
			break;
		case 'file':
			button.file = action.target;
			button.openMode = action.openMode ?? 'tab';
			break;
		case 'url':
			button.url = action.target;
			break;
		case 'local-file':
			button.localFile = action.target;
			button.htmlMode = action.htmlMode ?? 'viewer';
			break;
		case 'local-folder':
			button.localFolder = action.target;
			break;
	}
}

function singleShortcut(button: CustomButton): ShortcutButton {
	return { kind: 'button', name: button.tooltip, icon: button.icon, action: buttonAction(button) };
}

export function toShortcut(button: CustomButton): ShortcutItem {
	return button.kind === 'group'
		? { kind: 'group', name: button.tooltip, icon: button.icon, items: button.groupItems.map(singleShortcut) }
		: singleShortcut(button);
}

export function fromShortcut(item: ShortcutItem): CustomButton {
	const button = item.kind === 'group' ? createButtonGroup() : createCustomButton();
	button.tooltip = item.name;
	button.toggleIcon = button.icon = item.icon || 'plus';
	if (item.kind === 'group') button.groupItems = item.items.map(fromShortcut);
	else applyButtonAction(button, item.action);
	return button;
}

export function describeButton(app: App, button: CustomButton): string {
	return button.kind === 'group' ? `按钮组 - ${button.groupItems.length} 项` : actionSummary(app, buttonAction(button));
}

export function renameButtonFiles(items: ButtonItem[], oldPath: string, newPath: string): boolean {
	let changed = false;
	for (const item of items) {
		if (item.type === 'divider') continue;
		if (item.kind === 'group') {
			if (renameButtonFiles(item.groupItems, oldPath, newPath)) changed = true;
		} else if (item.file) {
			const next = renamedVaultPath(item.file, oldPath, newPath);
			if (next !== item.file) {
				item.file = next;
				changed = true;
			}
		}
	}
	return changed;
}
