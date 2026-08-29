import type { EngineVoice } from "./engine/types";

export interface GeminiVoice {
	id: string; // voiceName accepted by the Gemini TTS generateContent API
	displayName: string;
	gender: "F" | "M" | "N";
}

// Gemini 2.5 Flash TTS prebuilt voices, English.
// The Gemini Developer API (generativelanguage.googleapis.com) selects a voice
// by its bare name (e.g. "Aoede"), unlike Cloud TTS which uses fully-qualified
// names. Curated subset of the prebuilt voice list, retrieved 2026-05-15.
export const GEMINI_VOICES: readonly GeminiVoice[] = [
	{ id: "Aoede", displayName: "Aoede", gender: "F" },
	{ id: "Kore", displayName: "Kore", gender: "F" },
	{ id: "Leda", displayName: "Leda", gender: "F" },
	{ id: "Zephyr", displayName: "Zephyr", gender: "F" },
	{ id: "Charon", displayName: "Charon", gender: "M" },
	{ id: "Fenrir", displayName: "Fenrir", gender: "M" },
	{ id: "Orus", displayName: "Orus", gender: "M" },
	{ id: "Puck", displayName: "Puck", gender: "M" },
];

// The 28 English voices `kokoro-js@1.2.1`'s own `VOICES` allowlist exposes —
// 20 American English (`af_*`/`am_*`), 8 British English (`bf_*`/`bm_*`). The
// weights and the shipped voice files really do cover 54 voices across nine
// languages, but the library's phonemizer implements English only, and
// selecting one of the other 26 throws `Voice "..." not found`. Metadata
// (name, gender) is read directly from the installed package's own `VOICES`
// table rather than retyped by hand from documentation.
export const KOKORO_VOICES: readonly EngineVoice[] = [
	{ id: "af_heart", displayName: "Heart", gender: "F", language: "en-US" },
	{ id: "af_alloy", displayName: "Alloy", gender: "F", language: "en-US" },
	{ id: "af_aoede", displayName: "Aoede", gender: "F", language: "en-US" },
	{ id: "af_bella", displayName: "Bella", gender: "F", language: "en-US" },
	{
		id: "af_jessica",
		displayName: "Jessica",
		gender: "F",
		language: "en-US",
	},
	{ id: "af_kore", displayName: "Kore", gender: "F", language: "en-US" },
	{ id: "af_nicole", displayName: "Nicole", gender: "F", language: "en-US" },
	{ id: "af_nova", displayName: "Nova", gender: "F", language: "en-US" },
	{ id: "af_river", displayName: "River", gender: "F", language: "en-US" },
	{ id: "af_sarah", displayName: "Sarah", gender: "F", language: "en-US" },
	{ id: "af_sky", displayName: "Sky", gender: "F", language: "en-US" },
	{ id: "am_adam", displayName: "Adam", gender: "M", language: "en-US" },
	{ id: "am_echo", displayName: "Echo", gender: "M", language: "en-US" },
	{ id: "am_eric", displayName: "Eric", gender: "M", language: "en-US" },
	{ id: "am_fenrir", displayName: "Fenrir", gender: "M", language: "en-US" },
	{ id: "am_liam", displayName: "Liam", gender: "M", language: "en-US" },
	{
		id: "am_michael",
		displayName: "Michael",
		gender: "M",
		language: "en-US",
	},
	{ id: "am_onyx", displayName: "Onyx", gender: "M", language: "en-US" },
	{ id: "am_puck", displayName: "Puck", gender: "M", language: "en-US" },
	{ id: "am_santa", displayName: "Santa", gender: "M", language: "en-US" },
	{ id: "bf_emma", displayName: "Emma", gender: "F", language: "en-GB" },
	{
		id: "bf_isabella",
		displayName: "Isabella",
		gender: "F",
		language: "en-GB",
	},
	{ id: "bf_alice", displayName: "Alice", gender: "F", language: "en-GB" },
	{ id: "bf_lily", displayName: "Lily", gender: "F", language: "en-GB" },
	{ id: "bm_george", displayName: "George", gender: "M", language: "en-GB" },
	{ id: "bm_lewis", displayName: "Lewis", gender: "M", language: "en-GB" },
	{ id: "bm_daniel", displayName: "Daniel", gender: "M", language: "en-GB" },
	{ id: "bm_fable", displayName: "Fable", gender: "M", language: "en-GB" },
];
