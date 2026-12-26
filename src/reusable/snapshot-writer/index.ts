type Batch<T> = {
	value: T;
	done: Promise<void>;
};

/**
 * Serialize full settings snapshots. Calls sharing one pending write settle together.
 * Pass a snapshot function that returns detached, persistable data.
 */
export function createSnapshotWriter<State, Saved>(
	snapshot: (state: State) => Saved,
	persist: (value: Saved) => Promise<void>,
) {
	let latest = Promise.resolve();
	let waiting: Batch<Saved> | undefined;

	function save(state: State): Promise<void> {
		let value: Saved;
		try {
			value = snapshot(state);
		} catch (error) {
			return Promise.reject(error instanceof Error ? error : new Error("设置快照创建失败"));
		}

		if (waiting) {
			waiting.value = value;
			return waiting.done;
		}

		// Clear waiting *before* calling persist. Further edits belong to the next batch.
		const start = () => {
			const current = waiting!;
			waiting = undefined;
			return persist(current.value);
		};
		latest = latest.then(start, start);
		waiting = { value, done: latest };
		return latest;
	}

	/** Resolve only when the most recent requested write has finished. */
	async function flush(): Promise<void> {
		for (;;) {
			const tail = latest;
			try {
				await tail;
			} catch (error) {
				if (tail === latest) throw error;
			}
			if (tail === latest) return;
		}
	}

	return { save, flush };
}
