import { sha256Hex } from "../Hash";
import type { AssetSpec } from "./assets";

export class DownloadVerificationError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "DownloadVerificationError";
	}
}

// Thrown whenever the byte stream stops early, whether from an explicit
// AbortSignal, a dropped connection, or the server closing the response
// before delivering the expected byte count. Carries what had arrived so far
// so the caller can persist it to a `.part` file and resume from it next
// time, without this module knowing anything about the filesystem. `cancelled`
// distinguishes a user-initiated abort, which is not a failure, from every
// other case, which is.
export class DownloadInterruptedError extends Error {
	constructor(
		message: string,
		readonly partialBytes: Uint8Array,
		readonly cancelled: boolean,
	) {
		super(message);
		this.name = "DownloadInterruptedError";
	}
}

export interface DownloadPlan {
	rangeHeader: string | undefined;
	discardExistingPartial: boolean;
}

// Pure: decides whether to ask for a ranged continuation and whether an
// existing `.part` file on disk should be discarded rather than resumed from.
// A partial that is empty, or already as large as the whole asset (corrupt or
// stale), gets no Range header and its bytes are not reused.
export function planDownload(
	bytesOnDisk: number,
	expectedSizeBytes: number,
): DownloadPlan {
	if (bytesOnDisk <= 0 || bytesOnDisk >= expectedSizeBytes) {
		return {
			rangeHeader: undefined,
			discardExistingPartial: bytesOnDisk > 0,
		};
	}
	return { rangeHeader: `bytes=${bytesOnDisk}-`, discardExistingPartial: false };
}

// Pure: a server is allowed to ignore a Range header and return the whole
// file with status 200 instead of a 206 partial response. When that happens
// the bytes already on disk must not be prepended to what just arrived.
export function shouldDiscardPartialOnResponse(
	requestedRange: boolean,
	responseStatus: number,
): boolean {
	return requestedRange && responseStatus !== 206;
}

export interface DownloadOptions {
	existingPartial?: Uint8Array;
}

// Streams `spec.url` into memory, resuming from `existingPartial` when the
// server honours the Range request, and verifies the completed buffer against
// `spec.sizeBytes` and `spec.sha256` before returning it. Callers own writing
// the result to disk and persisting `DownloadInterruptedError.partialBytes`
// on failure — this function holds nothing across calls.
export async function downloadVerified(
	spec: AssetSpec,
	onProgress: (done: number, total: number) => void,
	signal: AbortSignal,
	{ existingPartial }: DownloadOptions = {},
): Promise<ArrayBuffer> {
	const bytesOnDisk = existingPartial?.byteLength ?? 0;
	const plan = planDownload(bytesOnDisk, spec.sizeBytes);

	const buffer = new Uint8Array(spec.sizeBytes);
	let done = 0;
	if (existingPartial && !plan.discardExistingPartial) {
		buffer.set(existingPartial, 0);
		done = existingPartial.byteLength;
		onProgress(done, spec.sizeBytes);
	}

	const headers: Record<string, string> = {};
	if (plan.rangeHeader) headers.Range = plan.rangeHeader;

	// The whole request, including connection and headers, is inside this try:
	// an AbortSignal can fire before `fetch` itself resolves, and that rejection
	// needs the same DownloadInterruptedError treatment as one raised mid-stream,
	// or a cancel pressed early would surface as an unwrapped AbortError instead.
	try {
		// Obsidian's requestUrl has no abort signal, no progress callback and no
		// streaming reader, so it cannot give progress, cancellation or ranged
		// resume. Hugging Face was measured to serve permissive CORS to
		// `app://obsidian.md` with `accept-ranges`, `x-linked-size` and
		// `x-linked-etag`, so `fetch` is used deliberately here. See
		// docs/adr/0002-fetch-for-model-download.md.
		// eslint-disable-next-line no-restricted-globals
		const response = await fetch(spec.url, { headers, signal });
		if (!response.ok) {
			throw new Error(
				`Download of ${spec.filename} failed with HTTP ${response.status}.`,
			);
		}

		if (shouldDiscardPartialOnResponse(!!plan.rangeHeader, response.status)) {
			done = 0;
		}

		const reader = response.body?.getReader();
		if (!reader) {
			const chunk = new Uint8Array(await response.arrayBuffer());
			buffer.set(chunk, done);
			done += chunk.byteLength;
			onProgress(done, spec.sizeBytes);
		} else {
			for (;;) {
				const { done: streamDone, value } = await reader.read();
				if (streamDone) break;
				buffer.set(value, done);
				done += value.byteLength;
				onProgress(done, spec.sizeBytes);
			}
		}
	} catch (err) {
		const cancelled = err instanceof Error && err.name === "AbortError";
		throw new DownloadInterruptedError(
			cancelled
				? `Download of ${spec.filename} cancelled.`
				: `Download of ${spec.filename} interrupted: ${err instanceof Error ? err.message : String(err)}`,
			// A copy, not a subarray: a subarray view still points at the full
			// spec.sizeBytes-length backing buffer, which would make the partial
			// look like the whole file to anything reading its .buffer.
			buffer.slice(0, done),
			cancelled,
		);
	}

	if (done !== spec.sizeBytes) {
		throw new DownloadInterruptedError(
			`Download of ${spec.filename} stopped early: got ${done} bytes, expected ${spec.sizeBytes}.`,
			buffer.slice(0, done),
			false,
		);
	}

	const hash = await sha256Hex(buffer.buffer);
	if (hash !== spec.sha256) {
		throw new DownloadVerificationError(
			`Checksum mismatch for ${spec.filename}: expected ${spec.sha256}, got ${hash}.`,
		);
	}

	return buffer.buffer;
}
