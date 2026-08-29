import type { DataAdapter } from "obsidian";
import {
	CURATED_VOICE_ASSETS,
	MODEL_ASSET,
	RUNTIME_ASSET,
	type AssetSpec,
} from "./assets";
import { DownloadInterruptedError, downloadVerified } from "./download";
import {
	EMPTY_MANIFEST,
	parseManifest,
	serializeManifest,
	withEntry,
	withVoice,
	type ManifestEntry,
	type ModelManifest,
} from "./manifest";

// Beside the audio cache's own files but in a subdirectory of its own, and
// outside its byte budget: evicting a model file under cache-size pressure
// would silently break playback rather than merely slow it down. The dot
// prefix on .hark-cache keeps both out of Obsidian Sync.
const MODEL_DIR = ".hark-cache/local-model";
const VOICES_DIR = `${MODEL_DIR}/voices`;
const MANIFEST_FILE = `${MODEL_DIR}/manifest.json`;
const MANIFEST_TMP = `${MODEL_DIR}/manifest.json.tmp`;
const PART_SUFFIX = ".part";

export interface OnDiskListing {
	model: ManifestEntry | null;
	runtime: ManifestEntry | null;
	voices: ManifestEntry[];
}

export class ModelStore {
	private manifest: ModelManifest = EMPTY_MANIFEST;
	private verificationIssue: string | null = null;

	constructor(private adapter: DataAdapter) {}

	async init(): Promise<void> {
		await this.ensureDir(MODEL_DIR);
		await this.ensureDir(VOICES_DIR);

		const raw = (await this.adapter.exists(MANIFEST_FILE))
			? await this.adapter.read(MANIFEST_FILE)
			: null;
		const parsed = raw ? parseManifest(raw) : null;
		this.manifest = parsed ?? EMPTY_MANIFEST;

		await this.reconcileWithDisk();
	}

	// Presence is not integrity: a truncated write is still a file. Every
	// manifest entry's recorded size is checked against the file's actual
	// size on disk; a mismatch drops the entry (forcing a re-download) rather
	// than trusting a stale receipt. A full re-hash on every plugin load would
	// cost several seconds for a 163 MB file, so the hash itself is verified
	// once, at download time; this check exists to catch what changes the file
	// afterwards (truncation, a bad copy), which a size check already catches.
	private async reconcileWithDisk(): Promise<void> {
		let issue: string | null = null;
		let next = this.manifest;

		if (next.model) {
			const ok = await this.sizeMatches(this.finalPath(MODEL_ASSET), next.model);
			if (!ok) {
				issue = "The downloaded model file is missing or the wrong size — download it again.";
				next = { ...next, model: null };
			}
		}
		if (next.runtime) {
			const ok = await this.sizeMatches(
				this.finalPath(RUNTIME_ASSET),
				next.runtime,
			);
			if (!ok) {
				issue ??=
					"The downloaded runtime file is missing or the wrong size — download it again.";
				next = { ...next, runtime: null };
			}
		}
		const keptVoices: ManifestEntry[] = [];
		for (const voice of next.voices) {
			const ok = await this.sizeMatches(`${VOICES_DIR}/${voice.filename}`, voice);
			if (ok) keptVoices.push(voice);
			else
				issue ??=
					"A downloaded voice file is missing or the wrong size — download it again.";
		}
		if (keptVoices.length !== next.voices.length) {
			next = { ...next, voices: keptVoices };
		}

		this.verificationIssue = issue;
		if (next !== this.manifest) {
			this.manifest = recomputeTotal(next);
			await this.persistManifest();
		}
	}

	private async sizeMatches(
		path: string,
		entry: ManifestEntry,
	): Promise<boolean> {
		if (!(await this.adapter.exists(path))) return false;
		const stat = await this.adapter.stat(path);
		return stat?.size === entry.sizeBytes;
	}

	getVerificationIssue(): string | null {
		return this.verificationIssue;
	}

	// Checked against assets.ts's current expectations, not only against what
	// the manifest recorded — otherwise a manifest written under a previous
	// curated voice set would report ready for voices no longer in it.
	async isModelReady(): Promise<boolean> {
		const modelOk =
			this.manifest.model?.sha256 === MODEL_ASSET.sha256 &&
			this.manifest.model?.sizeBytes === MODEL_ASSET.sizeBytes;
		const runtimeOk =
			this.manifest.runtime?.sha256 === RUNTIME_ASSET.sha256 &&
			this.manifest.runtime?.sizeBytes === RUNTIME_ASSET.sizeBytes;
		const haveAnyVoice = CURATED_VOICE_ASSETS.some((spec) =>
			this.manifest.voices.some(
				(v) => v.filename === spec.filename && v.sha256 === spec.sha256,
			),
		);
		return Boolean(modelOk && runtimeOk && haveAnyVoice);
	}

	async sizeOnDisk(): Promise<number> {
		return this.manifest.totalBytes;
	}

	listOnDisk(): OnDiskListing {
		return {
			model: this.manifest.model,
			runtime: this.manifest.runtime,
			voices: this.manifest.voices.slice(),
		};
	}

	async downloadAll(
		onProgress: (done: number, total: number) => void,
		signal: AbortSignal,
	): Promise<void> {
		const specs: Array<{ spec: AssetSpec; slot: "model" | "runtime" }> = [
			{ spec: MODEL_ASSET, slot: "model" },
			{ spec: RUNTIME_ASSET, slot: "runtime" },
		];
		const total =
			MODEL_ASSET.sizeBytes +
			RUNTIME_ASSET.sizeBytes +
			CURATED_VOICE_ASSETS.reduce((s, v) => s + v.sizeBytes, 0);

		let bytesDone = this.alreadyVerifiedBytes(specs.map((s) => s.spec));
		onProgress(bytesDone, total);

		for (const { spec, slot } of specs) {
			bytesDone = await this.downloadOne(
				spec,
				this.finalPath(spec),
				(entry) => {
					this.manifest = withEntry(this.manifest, slot, entry);
				},
				bytesDone,
				total,
				onProgress,
				signal,
			);
		}
		for (const voice of CURATED_VOICE_ASSETS) {
			bytesDone = await this.downloadOne(
				voice,
				`${VOICES_DIR}/${voice.filename}`,
				(entry) => {
					this.manifest = withVoice(this.manifest, entry);
				},
				bytesDone,
				total,
				onProgress,
				signal,
			);
		}
		this.verificationIssue = null;
	}

	private alreadyVerifiedBytes(specs: readonly AssetSpec[]): number {
		let bytes = 0;
		for (const spec of specs) {
			if (this.isAlreadyVerified(spec)) bytes += spec.sizeBytes;
		}
		for (const voice of CURATED_VOICE_ASSETS) {
			if (this.isAlreadyVerified(voice)) bytes += voice.sizeBytes;
		}
		return bytes;
	}

	private isAlreadyVerified(spec: AssetSpec): boolean {
		const entry =
			this.manifest.model?.filename === spec.filename
				? this.manifest.model
				: this.manifest.runtime?.filename === spec.filename
					? this.manifest.runtime
					: this.manifest.voices.find((v) => v.filename === spec.filename);
		return entry?.sha256 === spec.sha256 && entry?.sizeBytes === spec.sizeBytes;
	}

	private async downloadOne(
		spec: AssetSpec,
		finalPath: string,
		record: (entry: ManifestEntry) => void,
		bytesDoneBefore: number,
		total: number,
		onProgress: (done: number, total: number) => void,
		signal: AbortSignal,
	): Promise<number> {
		if (this.isAlreadyVerified(spec)) {
			return bytesDoneBefore; // already counted in alreadyVerifiedBytes
		}

		const partialPath = `${finalPath}${PART_SUFFIX}`;
		const existingPartial = await this.readPartial(partialPath);

		try {
			const data = await downloadVerified(
				spec,
				(done) => onProgress(bytesDoneBefore + done, total),
				signal,
				{ existingPartial: existingPartial ?? undefined },
			);
			await this.adapter.writeBinary(finalPath, data);
			await this.removeIfExists(partialPath);
			record({
				filename: spec.filename,
				sizeBytes: spec.sizeBytes,
				sha256: spec.sha256,
			});
			await this.persistManifest();
			return bytesDoneBefore + spec.sizeBytes;
		} catch (err) {
			if (err instanceof DownloadInterruptedError) {
				await this.adapter.writeBinary(partialPath, err.partialBytes.buffer);
			}
			throw err;
		}
	}

	async deleteAll(): Promise<void> {
		await this.removeIfExists(this.finalPath(MODEL_ASSET));
		await this.removeIfExists(`${this.finalPath(MODEL_ASSET)}${PART_SUFFIX}`);
		await this.removeIfExists(this.finalPath(RUNTIME_ASSET));
		await this.removeIfExists(
			`${this.finalPath(RUNTIME_ASSET)}${PART_SUFFIX}`,
		);
		for (const voice of CURATED_VOICE_ASSETS) {
			await this.removeIfExists(`${VOICES_DIR}/${voice.filename}`);
			await this.removeIfExists(`${VOICES_DIR}/${voice.filename}${PART_SUFFIX}`);
		}
		this.manifest = EMPTY_MANIFEST;
		this.verificationIssue = null;
		await this.persistManifest();
	}

	private finalPath(spec: AssetSpec): string {
		const isVoice = CURATED_VOICE_ASSETS.some(
			(v) => v.filename === spec.filename,
		);
		return isVoice
			? `${VOICES_DIR}/${spec.filename}`
			: `${MODEL_DIR}/${spec.filename}`;
	}

	private async readPartial(path: string): Promise<Uint8Array | null> {
		if (!(await this.adapter.exists(path))) return null;
		try {
			const buf = await this.adapter.readBinary(path);
			return new Uint8Array(buf);
		} catch {
			return null;
		}
	}

	private async removeIfExists(path: string): Promise<void> {
		if (await this.adapter.exists(path)) await this.adapter.remove(path);
	}

	private async ensureDir(path: string): Promise<void> {
		if (!(await this.adapter.exists(path))) await this.adapter.mkdir(path);
	}

	private async persistManifest(): Promise<void> {
		const payload = serializeManifest(this.manifest);
		await this.adapter.write(MANIFEST_TMP, payload);
		if (await this.adapter.exists(MANIFEST_FILE)) {
			await this.adapter.remove(MANIFEST_FILE);
		}
		await this.adapter.rename(MANIFEST_TMP, MANIFEST_FILE);
	}
}

function recomputeTotal(manifest: ModelManifest): ModelManifest {
	return {
		...manifest,
		totalBytes:
			(manifest.model?.sizeBytes ?? 0) +
			(manifest.runtime?.sizeBytes ?? 0) +
			manifest.voices.reduce((sum, v) => sum + v.sizeBytes, 0),
	};
}
