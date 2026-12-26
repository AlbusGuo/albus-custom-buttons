import { createSnapshotWriter } from '../reusable/snapshot-writer';

export class SettingsWriteQueue<T extends object> {
	readonly save: (snapshot: T) => Promise<void>;
	readonly whenIdle: () => Promise<void>;

	constructor(write: (snapshot: T) => Promise<void>) {
		const writer = createSnapshotWriter<T, T>(state => structuredClone(state), write);
		this.save = writer.save;
		// The caller of save handles rollback. A past failure must not block new actions.
		this.whenIdle = () => writer.flush().catch(() => undefined);
	}
}
