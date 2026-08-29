import { describe, expect, it } from "vitest";
import type { DataAdapter } from "obsidian";
import { ModelStore } from "./ModelStore";
import { CURATED_VOICE_ASSETS } from "./assets";
import { serializeManifest, type ModelManifest } from "./manifest";

function createFakeAdapter(
	initial: Record<string, ArrayBuffer | string> = {},
): { adapter: DataAdapter; files: Map<string, ArrayBuffer | string> } {
	const files = new Map<string, ArrayBuffer | string>(
		Object.entries(initial),
	);
	const adapter: Pick<
		DataAdapter,
		| "read"
		| "readBinary"
		| "write"
		| "writeBinary"
		| "remove"
		| "rename"
		| "exists"
		| "list"
		| "mkdir"
		| "stat"
	> = {
		async read(path) {
			const v = files.get(path);
			if (typeof v !== "string") throw new Error(`not a text file: ${path}`);
			return v;
		},
		async readBinary(path) {
			const v = files.get(path);
			if (!(v instanceof ArrayBuffer))
				throw new Error(`not a binary file: ${path}`);
			return v;
		},
		async write(path, data) {
			files.set(path, data);
		},
		async writeBinary(path, data) {
			files.set(path, data);
		},
		async remove(path) {
			files.delete(path);
		},
		async rename(oldPath, newPath) {
			const v = files.get(oldPath);
			files.delete(oldPath);
			if (v !== undefined) files.set(newPath, v);
		},
		async exists(path) {
			return files.has(path);
		},
		async list(path) {
			const prefix = path.endsWith("/") ? path : `${path}/`;
			return {
				files: [...files.keys()].filter((p) => p.startsWith(prefix)),
				folders: [],
			};
		},
		async mkdir() {
			/* directories are implicit in this fake */
		},
		async stat(path) {
			const v = files.get(path);
			if (v === undefined) return null;
			const size =
				typeof v === "string"
					? new TextEncoder().encode(v).byteLength
					: v.byteLength;
			return { type: "file" as const, size, ctime: 0, mtime: 0 };
		},
	};
	return { adapter: adapter as unknown as DataAdapter, files };
}

const MODEL_DIR = ".hark-cache/local-model";
const VOICES_DIR = `${MODEL_DIR}/voices`;
const MANIFEST_FILE = `${MODEL_DIR}/manifest.json`;

describe("ModelStore.deleteAll", () => {
	it("removes a voice file reconcileWithDisk already dropped from the manifest", async () => {
		const orphan = CURATED_VOICE_ASSETS[0]!;
		const kept = CURATED_VOICE_ASSETS[1]!;
		const orphanPath = `${VOICES_DIR}/${orphan.filename}`;
		const keptPath = `${VOICES_DIR}/${kept.filename}`;

		const manifest: ModelManifest = {
			version: 1,
			model: null,
			runtime: null,
			voices: [
				{
					filename: orphan.filename,
					sizeBytes: orphan.sizeBytes,
					sha256: orphan.sha256,
				},
				{
					filename: kept.filename,
					sizeBytes: kept.sizeBytes,
					sha256: kept.sha256,
				},
			],
			totalBytes: orphan.sizeBytes + kept.sizeBytes,
		};

		const { adapter, files } = createFakeAdapter({
			[MANIFEST_FILE]: serializeManifest(manifest),
			// Truncated on disk: reconcileWithDisk drops it from the manifest on
			// init, but its bytes are still there.
			[orphanPath]: new ArrayBuffer(1),
			[keptPath]: new ArrayBuffer(kept.sizeBytes),
		});

		const store = new ModelStore(adapter);
		await store.init();

		expect(store.listOnDisk().voices.map((v) => v.filename)).toEqual([
			kept.filename,
		]);
		expect(files.has(orphanPath)).toBe(true);

		await store.deleteAll();

		expect(files.has(orphanPath)).toBe(false);
		expect(files.has(keptPath)).toBe(false);
	});

	it("removes every curated voice's .part file regardless of manifest state", async () => {
		const voice = CURATED_VOICE_ASSETS[2]!;
		const partPath = `${VOICES_DIR}/${voice.filename}.part`;

		const { adapter, files } = createFakeAdapter({
			[partPath]: new ArrayBuffer(10),
		});

		const store = new ModelStore(adapter);
		await store.init();
		await store.deleteAll();

		expect(files.has(partPath)).toBe(false);
	});
});
