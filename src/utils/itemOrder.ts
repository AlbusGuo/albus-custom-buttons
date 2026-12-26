const sameOrder = <T>(items: readonly T[], snapshot: readonly T[]) =>
	items.length === snapshot.length && items.every((item, index) => item === snapshot[index]);

/** Items keep their identity until edited. Never restore an order over a newer edit. */
export async function replaceItems<T>(
	items: T[],
	before: readonly T[],
	next: readonly T[],
	save: () => Promise<void>,
): Promise<void> {
	if (!sameOrder(items, before)) throw new Error('列表已更新, 请重新操作');
	items.splice(0, items.length, ...next);
	try {
		await save();
	} catch (error) {
		if (sameOrder(items, next)) items.splice(0, items.length, ...before);
		throw error;
	}
}

export function makeReorderHandler<T>(items: T[], save: () => Promise<void>) {
	const before = items.slice();
	return async (from: number, to: number) => {
		if (from === to) return;
		if (!(from in before) || !(to in before)) throw new Error('排序位置已变化');
		const next = before.slice();
		const [moved] = next.splice(from, 1);
		next.splice(to, 0, moved);
		await replaceItems(items, before, next, save);
	};
}
