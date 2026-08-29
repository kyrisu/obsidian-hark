import { afterEach, describe, expect, it, vi } from "vitest";
import {
	DownloadInterruptedError,
	DownloadVerificationError,
	downloadVerified,
	planDownload,
	shouldDiscardPartialOnResponse,
} from "./download";
import type { AssetSpec } from "./assets";

describe("planDownload", () => {
	it("requests no range when nothing is on disk", () => {
		expect(planDownload(0, 1000)).toEqual({
			rangeHeader: undefined,
			discardExistingPartial: false,
		});
	});

	it("requests a ranged continuation from the bytes already on disk", () => {
		expect(planDownload(400, 1000)).toEqual({
			rangeHeader: "bytes=400-",
			discardExistingPartial: false,
		});
	});

	it("discards a partial that already matches the expected size", () => {
		expect(planDownload(1000, 1000)).toEqual({
			rangeHeader: undefined,
			discardExistingPartial: true,
		});
	});

	it("discards a partial larger than the expected size, treating it as corrupt", () => {
		expect(planDownload(1500, 1000)).toEqual({
			rangeHeader: undefined,
			discardExistingPartial: true,
		});
	});
});

describe("shouldDiscardPartialOnResponse", () => {
	it("keeps the partial when a range was honoured with 206", () => {
		expect(shouldDiscardPartialOnResponse(true, 206)).toBe(false);
	});

	it("discards the partial when a range was requested but the server sent 200", () => {
		expect(shouldDiscardPartialOnResponse(true, 200)).toBe(true);
	});

	it("never discards when no range was requested", () => {
		expect(shouldDiscardPartialOnResponse(false, 200)).toBe(false);
	});
});


const spec: AssetSpec = {
	filename: "asset.bin",
	url: "https://example.test/asset.bin",
	sizeBytes: 10,
	sha256: "irrelevant-in-these-tests",
};

function readerFrom(chunks: Uint8Array[]) {
	let index = 0;
	return {
		read: async () => {
			if (index < chunks.length) {
				const value = chunks[index];
				index++;
				return { done: false, value };
			}
			return { done: true, value: undefined };
		},
	};
}

describe("downloadVerified: cancellation versus failure", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("marks an aborted fetch as cancelled, not a failure", async () => {
		vi.stubGlobal("fetch", async () => {
			const err = new Error("The operation was aborted.");
			err.name = "AbortError";
			throw err;
		});

		let caught: unknown;
		try {
			await downloadVerified(spec, () => {}, new AbortController().signal);
		} catch (err) {
			caught = err;
		}

		expect(caught).toBeInstanceOf(DownloadInterruptedError);
		expect((caught as DownloadInterruptedError).cancelled).toBe(true);
	});

	it("marks a dropped connection as a failure, not a cancellation", async () => {
		vi.stubGlobal("fetch", async () => {
			throw new TypeError("network error");
		});

		let caught: unknown;
		try {
			await downloadVerified(spec, () => {}, new AbortController().signal);
		} catch (err) {
			caught = err;
		}

		expect(caught).toBeInstanceOf(DownloadInterruptedError);
		expect((caught as DownloadInterruptedError).cancelled).toBe(false);
	});

	it("marks an abort raised while streaming, not only one raised before fetch resolves, as cancelled", async () => {
		vi.stubGlobal("fetch", async () => ({
			ok: true,
			status: 200,
			body: {
				getReader: () => ({
					read: async () => {
						const err = new Error("The operation was aborted.");
						err.name = "AbortError";
						throw err;
					},
				}),
			},
		}));

		let caught: unknown;
		try {
			await downloadVerified(spec, () => {}, new AbortController().signal);
		} catch (err) {
			caught = err;
		}

		expect(caught).toBeInstanceOf(DownloadInterruptedError);
		expect((caught as DownloadInterruptedError).cancelled).toBe(true);
	});

	it("treats a clean but short stream as interrupted, not a verification failure", async () => {
		const chunk = new Uint8Array([1, 2, 3]); // 3 of the expected 10 bytes
		vi.stubGlobal("fetch", async () => ({
			ok: true,
			status: 200,
			body: { getReader: () => readerFrom([chunk]) },
		}));

		let caught: unknown;
		try {
			await downloadVerified(spec, () => {}, new AbortController().signal);
		} catch (err) {
			caught = err;
		}

		expect(caught).toBeInstanceOf(DownloadInterruptedError);
		expect(caught).not.toBeInstanceOf(DownloadVerificationError);
		const interrupted = caught as DownloadInterruptedError;
		expect(interrupted.cancelled).toBe(false);
		expect(interrupted.partialBytes).toEqual(chunk);
	});

	it("still reports a checksum mismatch on a complete stream as a verification failure", async () => {
		const full = new Uint8Array(spec.sizeBytes).fill(7);
		vi.stubGlobal("fetch", async () => ({
			ok: true,
			status: 200,
			body: { getReader: () => readerFrom([full]) },
		}));

		let caught: unknown;
		try {
			await downloadVerified(spec, () => {}, new AbortController().signal);
		} catch (err) {
			caught = err;
		}

		expect(caught).toBeInstanceOf(DownloadVerificationError);
	});
});
