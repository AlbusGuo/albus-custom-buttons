import type { MarkdownView } from 'obsidian';

const MORE_BASES_FILE_MODAL_SELECTOR =
	'[data-albus-more-bases-file-modal="true"]';

export interface MoreBasesFileModalHandle {
	refresh(): void;
	destroy(): void;
}

export interface CustomButtonsApi {
	readonly apiVersion: '1';
	attachMoreBasesFileModal(
		view: MarkdownView,
	): MoreBasesFileModalHandle | null;
}

export function isMoreBasesFileModalView(view: MarkdownView): boolean {
	return view.containerEl.closest(MORE_BASES_FILE_MODAL_SELECTOR) !== null;
}
