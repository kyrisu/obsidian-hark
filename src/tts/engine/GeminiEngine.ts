import { ACTIVE_TTS_MODEL, synthesizeSpeech } from "../GeminiTtsClient";
import { GEMINI_VOICES } from "../voices";
import { SynthesisError } from "./types";
import type {
	EngineId,
	EngineRequest,
	EngineSpeech,
	EngineVoice,
	TtsEngine,
} from "./types";

export class GeminiEngine implements TtsEngine {
	readonly id: EngineId = "gemini";
	readonly chunkBudget = {
		max: ACTIVE_TTS_MODEL.maxRequestBytes,
		unit: "bytes" as const,
	};

	constructor(private getApiKey: () => Promise<string>) {}

	listVoices(): readonly EngineVoice[] {
		return GEMINI_VOICES.map((voice) => ({
			id: voice.id,
			displayName: voice.displayName,
			gender: voice.gender,
			language: "multi",
		}));
	}

	async isReady(): Promise<boolean> {
		return true;
	}

	async synthesize(
		req: EngineRequest,
		signal?: AbortSignal,
	): Promise<EngineSpeech> {
		const apiKey = await this.getApiKey();
		if (!apiKey)
			throw new SynthesisError("Google API key is not configured.");
		const { audio, durationSec, pcm, sampleRate } = await synthesizeSpeech({
			text: req.text,
			voiceId: req.voiceId,
			apiKey,
			signal,
		});
		return {
			audio,
			durationSec,
			timings: null,
			raw: { data: pcm, format: "s16le", sampleRate },
		};
	}
}
