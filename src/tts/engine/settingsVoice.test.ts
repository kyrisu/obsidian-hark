import { describe, expect, it } from "vitest";
import { resolveEngineVoice } from "./settingsVoice";
import type { TtsEngine } from "./types";

function fakeEngine(
	id: TtsEngine["id"],
	voiceIds: string[],
): Pick<TtsEngine, "id" | "listVoices"> {
	return {
		id,
		listVoices: () =>
			voiceIds.map((voiceId) => ({
				id: voiceId,
				displayName: voiceId,
				gender: "N",
				language: "en-US",
			})),
	};
}

describe("resolveEngineVoice", () => {
	it("falls back to the bare voiceId for gemini when voiceByEngine is absent", () => {
		const settings = { voiceId: "Aoede" };
		expect(resolveEngineVoice(settings, fakeEngine("gemini", []))).toBe(
			"Aoede",
		);
	});

	it("falls back to the bare voiceId for gemini when the gemini entry is absent", () => {
		const settings = {
			voiceId: "Aoede",
			voiceByEngine: { local: "af_bella" },
		};
		expect(resolveEngineVoice(settings, fakeEngine("gemini", []))).toBe(
			"Aoede",
		);
	});

	it("prefers a stored gemini entry over the bare voiceId", () => {
		const settings = {
			voiceId: "Aoede",
			voiceByEngine: { gemini: "Kore" },
		};
		expect(resolveEngineVoice(settings, fakeEngine("gemini", []))).toBe(
			"Kore",
		);
	});

	it("falls back to the engine's first listed voice when no entry is stored", () => {
		const settings = { voiceId: "Aoede" };
		expect(
			resolveEngineVoice(
				settings,
				fakeEngine("local", ["af_bella", "af_heart"]),
			),
		).toBe("af_bella");
	});

	it("prefers a stored entry over the engine's first listed voice", () => {
		const settings = {
			voiceId: "Aoede",
			voiceByEngine: { local: "af_heart" },
		};
		expect(
			resolveEngineVoice(
				settings,
				fakeEngine("local", ["af_bella", "af_heart"]),
			),
		).toBe("af_heart");
	});

	it("returns an empty string when a non-gemini engine has no stored voice and no voices", () => {
		const settings = { voiceId: "Aoede" };
		expect(resolveEngineVoice(settings, fakeEngine("local", []))).toBe("");
	});
});
