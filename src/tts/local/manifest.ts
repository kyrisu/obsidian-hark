// A receipt of what ModelStore has downloaded and verified, persisted beside
// the files it describes. Parsing follows Cache.readIndex's three-tier
// tolerance (src/tts/Cache.ts:186-208): a hard version gate on the whole
// file, a per-entry structural filter, and a recomputed aggregate when the
// stored one is missing or malformed. A corrupted manifest must not make a
// 163 MB download unreachable — the worst case is re-downloading assets that
// were already present.

export interface ManifestEntry {
	filename: string;
	sizeBytes: number;
	sha256: string;
}

export interface ModelManifest {
	version: 1;
	model: ManifestEntry | null;
	runtime: ManifestEntry | null;
	voices: ManifestEntry[];
	totalBytes: number;
}

export const EMPTY_MANIFEST: ModelManifest = {
	version: 1,
	model: null,
	runtime: null,
	voices: [],
	totalBytes: 0,
};

export function parseManifest(raw: string): ModelManifest | null {
	let parsed: Partial<ModelManifest>;
	try {
		parsed = JSON.parse(raw) as Partial<ModelManifest>;
	} catch {
		return null;
	}
	if (parsed.version !== 1) return null; // hard gate

	const model = isManifestEntry(parsed.model) ? parsed.model : null;
	const runtime = isManifestEntry(parsed.runtime) ? parsed.runtime : null;
	const voices = Array.isArray(parsed.voices)
		? parsed.voices.filter(isManifestEntry) // per-entry filter
		: [];

	const totalBytes =
		typeof parsed.totalBytes === "number"
			? parsed.totalBytes
			: (model?.sizeBytes ?? 0) + // recomputed aggregate
				(runtime?.sizeBytes ?? 0) +
				voices.reduce((sum, v) => sum + v.sizeBytes, 0);

	return { version: 1, model, runtime, voices, totalBytes };
}

export function serializeManifest(manifest: ModelManifest): string {
	return JSON.stringify(manifest);
}

export function withEntry(
	manifest: ModelManifest,
	slot: "model" | "runtime",
	entry: ManifestEntry,
): ModelManifest {
	const next = { ...manifest, [slot]: entry };
	return { ...next, totalBytes: recomputeTotal(next) };
}

export function withVoice(
	manifest: ModelManifest,
	entry: ManifestEntry,
): ModelManifest {
	const voices = [
		...manifest.voices.filter((v) => v.filename !== entry.filename),
		entry,
	];
	const next = { ...manifest, voices };
	return { ...next, totalBytes: recomputeTotal(next) };
}

export function withoutVoice(
	manifest: ModelManifest,
	filename: string,
): ModelManifest {
	const next = {
		...manifest,
		voices: manifest.voices.filter((v) => v.filename !== filename),
	};
	return { ...next, totalBytes: recomputeTotal(next) };
}

function recomputeTotal(
	manifest: Omit<ModelManifest, "totalBytes">,
): number {
	return (
		(manifest.model?.sizeBytes ?? 0) +
		(manifest.runtime?.sizeBytes ?? 0) +
		manifest.voices.reduce((sum, v) => sum + v.sizeBytes, 0)
	);
}

function isManifestEntry(value: unknown): value is ManifestEntry {
	if (typeof value !== "object" || value === null) return false;
	const v = value as Record<string, unknown>;
	return (
		typeof v.filename === "string" &&
		typeof v.sizeBytes === "number" &&
		typeof v.sha256 === "string"
	);
}
