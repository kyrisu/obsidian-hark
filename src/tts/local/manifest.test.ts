import { describe, expect, it } from "vitest";
import {
	parseManifest,
	serializeManifest,
	withEntry,
	withVoice,
	withoutVoice,
	type ModelManifest,
} from "./manifest";

const entry = { filename: "model_fp16.onnx", sizeBytes: 100, sha256: "a".repeat(64) };
const voiceA = { filename: "af_heart.bin", sizeBytes: 10, sha256: "b".repeat(64) };
const voiceB = { filename: "af_bella.bin", sizeBytes: 20, sha256: "c".repeat(64) };

describe("parseManifest", () => {
	it("rejects a bad version", () => {
		expect(parseManifest(JSON.stringify({ version: 2, model: null }))).toBe(
			null,
		);
	});

	it("rejects malformed JSON", () => {
		expect(parseManifest("{not json")).toBe(null);
	});

	it("filters a malformed entry rather than discarding the whole file", () => {
		const raw = JSON.stringify({
			version: 1,
			model: entry,
			runtime: null,
			voices: [voiceA, { filename: "bad" }, { sizeBytes: 5 }],
		});
		const parsed = parseManifest(raw);
		expect(parsed?.model).toEqual(entry);
		expect(parsed?.voices).toEqual([voiceA]);
	});

	it("drops a structurally invalid model entry rather than the whole file", () => {
		const raw = JSON.stringify({
			version: 1,
			model: { filename: "x" }, // missing sizeBytes/sha256
			runtime: entry,
			voices: [],
		});
		const parsed = parseManifest(raw);
		expect(parsed?.model).toBe(null);
		expect(parsed?.runtime).toEqual(entry);
	});

	it("recomputes totalBytes when the stored aggregate is missing", () => {
		const raw = JSON.stringify({
			version: 1,
			model: entry,
			runtime: null,
			voices: [voiceA, voiceB],
		});
		const parsed = parseManifest(raw);
		expect(parsed?.totalBytes).toBe(130);
	});

	it("trusts a present numeric totalBytes rather than recomputing it", () => {
		const raw = JSON.stringify({
			version: 1,
			model: entry,
			runtime: null,
			voices: [],
			totalBytes: 999,
		});
		const parsed = parseManifest(raw);
		expect(parsed?.totalBytes).toBe(999);
	});

	it("round-trips through serializeManifest", () => {
		const manifest: ModelManifest = {
			version: 1,
			model: entry,
			runtime: null,
			voices: [voiceA],
			totalBytes: 110,
		};
		expect(parseManifest(serializeManifest(manifest))).toEqual(manifest);
	});
});

describe("withEntry / withVoice / withoutVoice", () => {
	const base: ModelManifest = {
		version: 1,
		model: null,
		runtime: null,
		voices: [],
		totalBytes: 0,
	};

	it("sets a slot and recomputes the total", () => {
		const next = withEntry(base, "model", entry);
		expect(next.model).toEqual(entry);
		expect(next.totalBytes).toBe(100);
	});

	it("adds a voice and recomputes the total", () => {
		const next = withVoice(withEntry(base, "model", entry), voiceA);
		expect(next.voices).toEqual([voiceA]);
		expect(next.totalBytes).toBe(110);
	});

	it("replaces a voice with the same filename rather than duplicating it", () => {
		const withA = withVoice(base, voiceA);
		const replaced = withVoice(withA, { ...voiceA, sizeBytes: 50 });
		expect(replaced.voices).toEqual([{ ...voiceA, sizeBytes: 50 }]);
		expect(replaced.totalBytes).toBe(50);
	});

	it("removes a voice by filename and recomputes the total", () => {
		const withBoth = withVoice(withVoice(base, voiceA), voiceB);
		const next = withoutVoice(withBoth, voiceA.filename);
		expect(next.voices).toEqual([voiceB]);
		expect(next.totalBytes).toBe(20);
	});
});
