import type { ModelStore } from "../local/ModelStore";
import { KOKORO_VOICES } from "../voices";
import { SynthesisError } from "./types";
import type {
	EngineId,
	EngineRequest,
	EngineSpeech,
	EngineVoice,
	TtsEngine,
} from "./types";

// Proves the boundary carries two implementations before either is hard.
// Voices are listed and readiness reflects the download, but synthesis
// itself is not implemented until the worker exists.
export class LocalEngine implements TtsEngine {
	readonly id: EngineId = "local";
	readonly chunkBudget = { max: 510, unit: "tokens" as const };

	constructor(private store: ModelStore) {}

	listVoices(): readonly EngineVoice[] {
		return KOKORO_VOICES;
	}

	async isReady(): Promise<boolean> {
		return this.store.isModelReady();
	}

	async synthesize(
		_req: EngineRequest,
		_signal?: AbortSignal,
	): Promise<EngineSpeech> {
		throw new SynthesisError(
			"The local engine cannot synthesise speech yet.",
		);
	}
}
