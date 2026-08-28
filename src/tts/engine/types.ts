import type { SentenceTiming } from "../../types";

export type EngineId = "gemini" | "local";

export interface EngineVoice {
	id: string;
	displayName: string;
	gender: "F" | "M" | "N";
	language: string;
}

export interface EngineRequest {
	text: string;
	voiceId: string;
}

export interface EngineSpeech {
	audio: ArrayBuffer; // WAV container, as today
	durationSec: number;
	timings: SentenceTiming[] | null; // null -> caller infers from the audio
	raw: {
		data: ArrayBuffer;
		format: "s16le" | "f32";
		sampleRate: number;
	} | null;
}

export interface TtsEngine {
	readonly id: EngineId;
	readonly chunkBudget: { max: number; unit: "bytes" | "tokens" };
	listVoices(): readonly EngineVoice[];
	isReady(): Promise<boolean>;
	synthesize(req: EngineRequest, signal?: AbortSignal): Promise<EngineSpeech>;
}

export class SynthesisError extends Error {
	constructor(
		message: string,
		readonly status?: number,
	) {
		super(message);
		this.name = "SynthesisError";
	}
}

export class RequestTooLargeError extends SynthesisError {
	constructor(
		message: string,
		readonly size?: number,
		readonly unit?: "bytes" | "tokens",
	) {
		super(message);
		this.name = "RequestTooLargeError";
	}
}

export class RequestAbortedError extends SynthesisError {
	constructor() {
		super("Request aborted.");
		this.name = "RequestAbortedError";
	}
}
