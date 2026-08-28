import { Notice } from "obsidian";
import type { Paragraph, SentenceTiming, SynthResult } from "../types";
import { splitSentences, type Sentence } from "../editor/sentenceSplitter";
import { cacheKey, sha256Hex } from "./Hash";
import {
	RequestAbortedError,
	RequestTooLargeError,
	SynthesisError,
	type TtsEngine,
} from "./engine/types";
import type { Cache } from "./Cache";
import { anchorSentenceTimings } from "./silenceAnchor";

export interface SynthesizerOptions {
	engine?: TtsEngine; // injectable for tests, as synthesizeSpeech was
}

export class Synthesizer {
	private inFlight = new Map<string, Promise<SynthResult>>();
	private oversizeNoticeShown = false;
	private readonly engineOverride: TtsEngine | undefined;

	constructor(
		private cache: Cache,
		private selectEngine: () => TtsEngine,
		opts: SynthesizerOptions = {},
	) {
		this.engineOverride = opts.engine;
	}

	chunkBudget(): { max: number; unit: "bytes" | "tokens" } {
		return this.currentEngine().chunkBudget;
	}

	async synthesize(
		paragraph: Paragraph,
		voiceId: string,
		signal?: AbortSignal,
	): Promise<SynthResult> {
		const engine = this.currentEngine();
		if (paragraph.byteLength > engine.chunkBudget.max) {
			throw new RequestTooLargeError(
				`Paragraph is ${paragraph.byteLength} ${engine.chunkBudget.unit}, over the per-request cap of ${engine.chunkBudget.max} ${engine.chunkBudget.unit}.`,
				paragraph.byteLength,
				engine.chunkBudget.unit,
			);
		}
		const sentences = splitSentences(paragraph);
		return this.synthesizeOne(
			engine,
			paragraph.strippedText,
			sentences,
			voiceId,
			signal,
		);
	}

	async synthesizeChunked(
		paragraph: Paragraph,
		voiceId: string,
		signal?: AbortSignal,
	): Promise<SynthResult[]> {
		const engine = this.currentEngine();
		const sentences = splitSentences(paragraph);
		const groups = binPackSentences(
			sentences,
			paragraph,
			engine.chunkBudget.max,
			() => this.notifyOversizeOnce(paragraph.index),
		);
		const results: SynthResult[] = [];
		for (const group of groups) {
			const text = group.map((s) => s.text).join(" ");
			const result = await this.synthesizeOne(
				engine,
				text,
				group,
				voiceId,
				signal,
			);
			results.push(result);
		}
		return results;
	}

	private currentEngine(): TtsEngine {
		return this.engineOverride ?? this.selectEngine();
	}

	private async synthesizeOne(
		engine: TtsEngine,
		text: string,
		sentences: Sentence[],
		voiceId: string,
		signal?: AbortSignal,
	): Promise<SynthResult> {
		const hash = await sha256Hex(cacheKey(text, voiceId));

		const existing = this.inFlight.get(hash);
		if (existing) return existing;

		const promise = this.runSynthesis(
			engine,
			hash,
			text,
			sentences,
			voiceId,
			signal,
		).finally(() => {
			this.inFlight.delete(hash);
		});
		this.inFlight.set(hash, promise);
		return promise;
	}

	private async runSynthesis(
		engine: TtsEngine,
		hash: string,
		text: string,
		sentences: Sentence[],
		voiceId: string,
		signal?: AbortSignal,
	): Promise<SynthResult> {
		if (signal?.aborted) throw new RequestAbortedError();

		const cached = await this.cache.get(hash);
		if (cached) return cached;

		if (signal?.aborted) throw new RequestAbortedError();

		const speech = await engine.synthesize({ text, voiceId }, signal);
		if (signal?.aborted) throw new RequestAbortedError();

		const timings =
			speech.timings ?? this.inferTimings(engine, sentences, speech);

		const result: SynthResult = {
			audio: speech.audio,
			audioDurationSec: speech.durationSec,
			sentences: timings,
		};
		await this.cache.put(hash, text.slice(0, 80), result);
		return result;
	}

	private inferTimings(
		engine: TtsEngine,
		sentences: Sentence[],
		speech: {
			durationSec: number;
			raw: { data: ArrayBuffer; sampleRate: number } | null;
		},
	): SentenceTiming[] {
		if (!speech.raw) {
			throw new SynthesisError(
				`Engine "${engine.id}" returned neither measured timings nor raw audio to infer them from.`,
			);
		}
		return anchorSentenceTimings(
			sentences,
			speech.durationSec,
			speech.raw.data,
			speech.raw.sampleRate,
		);
	}

	private notifyOversizeOnce(paragraphIndex: number): void {
		if (this.oversizeNoticeShown) return;
		this.oversizeNoticeShown = true;
		new Notice(
			`Paragraph ${paragraphIndex + 1} contains a very long sentence — split mid-sentence; audio may have a brief click at the seam.`,
		);
	}
}

export function distributeSentenceTimings(
	sentences: Sentence[],
	audioDurationSec: number,
): SentenceTiming[] {
	const totalChars = sentences.reduce((s, x) => s + x.text.length, 0);
	if (totalChars === 0) return [];
	let cursor = 0;
	return sentences.map((s, i) => {
		const fraction = s.text.length / totalChars;
		const startTime = cursor;
		const endTime =
			i === sentences.length - 1
				? audioDurationSec
				: cursor + audioDurationSec * fraction;
		cursor = endTime;
		return {
			index: i,
			startTime,
			endTime,
			sourceStart: s.sourceStart,
			sourceEnd: s.sourceEnd,
			text: s.text,
		};
	});
}

export function binPackSentences(
	sentences: Sentence[],
	paragraph: Paragraph,
	maxBytes: number,
	onMidSentenceSplit?: () => void,
): Sentence[][] {
	const groups: Sentence[][] = [];
	let current: Sentence[] = [];
	let currentBytes = 0;

	const flush = () => {
		if (current.length > 0) {
			groups.push(current);
			current = [];
			currentBytes = 0;
		}
	};

	for (const sentence of sentences) {
		if (sentence.byteLength > maxBytes) {
			flush();
			onMidSentenceSplit?.();
			for (const piece of splitOversizeSentence(
				sentence,
				paragraph,
				maxBytes,
			)) {
				groups.push([piece]);
			}
			continue;
		}
		if (currentBytes + sentence.byteLength > maxBytes) flush();
		current.push(sentence);
		currentBytes += sentence.byteLength;
	}
	flush();
	return groups;
}

function splitOversizeSentence(
	sentence: Sentence,
	paragraph: Paragraph,
	maxBytes: number,
): Sentence[] {
	const text = sentence.text;
	const encoder = new TextEncoder();
	const pieces: Sentence[] = [];

	let pieceStart = 0;
	while (pieceStart < text.length) {
		let end = pieceStart;
		let bytes = 0;
		while (end < text.length) {
			const charBytes = encoder.encode(text.charAt(end)).byteLength;
			if (bytes + charBytes > maxBytes && end > pieceStart) break;
			bytes += charBytes;
			end++;
		}
		if (end < text.length) {
			let split = end;
			while (split > pieceStart && !/\s/.test(text.charAt(split - 1)))
				split--;
			if (split > pieceStart) end = split;
		}
		const pieceText = text.slice(pieceStart, end);
		const strippedStart = sentence.strippedStart + pieceStart;
		const strippedEnd = sentence.strippedStart + end;
		const sourceStart =
			paragraph.strippedToSource[strippedStart] ?? sentence.sourceStart;
		const sourceEnd =
			(paragraph.strippedToSource[strippedEnd - 1] ??
				sentence.sourceEnd - 1) + 1;
		pieces.push({
			strippedStart,
			strippedEnd,
			sourceStart,
			sourceEnd,
			text: pieceText,
			byteLength: encoder.encode(pieceText).byteLength,
		});
		pieceStart = end;
		while (pieceStart < text.length && /\s/.test(text.charAt(pieceStart)))
			pieceStart++;
	}
	return pieces;
}
