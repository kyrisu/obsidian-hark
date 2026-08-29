// Pinned inventory for the local engine's downloadable assets. Every size and
// hash below is a measurement, not an estimate — see the citations on each
// constant. Nothing here should be edited without re-measuring the replacement.

export interface AssetSpec {
	filename: string;
	url: string;
	sizeBytes: number;
	sha256: string;
}

export interface VoiceAsset extends AssetSpec {
	id: string;
}

const REPO = "onnx-community/Kokoro-82M-v1.0-ONNX";
// Pinned to the commit the spike measured rather than `resolve/main/...`, so an
// upstream re-upload can't silently invalidate a hard-coded hash. Re-confirmed
// directly against Hugging Face on 2026-08-28 that the commit-pinned path keeps
// `accept-ranges: bytes` and permissive CORS to `app://obsidian.md`, the same
// property the design discussion measured against `main`.
const REPO_COMMIT = "1939ad2a8e416c0acfeecc08a694d14ef25f2231";

function repoUrl(path: string): string {
	return `https://huggingface.co/${REPO}/resolve/${REPO_COMMIT}/${path}`;
}

// The fp16 build, not the int8 build the outline's own prose assumed. Hard
// gate two showed every int8 configuration — on wasm and on WebGPU alike —
// runs at 2.5-2.7x real time, while fp16 on the WebGPU provider alone clears
// the gate at RTF ~0.2. Speed picked the build; the by-ear comparison between
// the two int8 builds (which found them indistinguishable) never had a say,
// because both were already ruled out on speed. See
// thoughts/shared/rpi/kokoro-local-tts/06-spike-results-local-engine.md.
export const MODEL_ASSET: AssetSpec = {
	filename: "model_fp16.onnx",
	url: repoUrl("onnx/model_fp16.onnx"),
	// Matches the spike's measured build exactly (163,234,740 bytes).
	sizeBytes: 163_234_740,
	// Not recorded by the spike, which hashed only the two int8 builds it
	// loaded. Obtained directly from Hugging Face's `x-linked-etag` response
	// header on 2026-08-28, and independently confirmed by downloading the
	// file and computing its SHA-256 locally — the two agreed exactly.
	sha256: "ba4527a874b42b21e35f468c10d326fdff3c7fc8cac1f85e9eb6c0dfc35c334a",
};

// The WebGPU-capable ONNX Runtime Web wasm binary that transformers.js 3.8.1
// fetches by default (the version `kokoro-js@1.2.1`'s `^3.5.1` dependency
// resolves to on a fresh install). Pinned to that exact package version
// rather than read from a resolved version string at load time, so an
// upstream release can't swap the binary a hard-coded hash verifies against.
export const RUNTIME_ASSET: AssetSpec = {
	filename: "ort-wasm-simd-threaded.jsep.wasm",
	url: "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/ort-wasm-simd-threaded.jsep.wasm",
	// Measured by the spike: 06-spike-results-local-engine.md, "What the spike
	// must return".
	sizeBytes: 21_596_019,
	sha256: "c46655e8a94afc45338d4cb2b840475f88e5012d524509916e505079c00bfa39",
};

// Six of the 28 English voices (see ../voices.ts for the full catalogue),
// shipped with the initial download so the preview button has something to
// audition offline without waiting on a per-voice fetch. Chosen from the
// shipped npm package's own `targetQuality`/`overallGrade` metadata — the
// best-graded voice in each of the four accent/gender combinations, with the
// two best-graded American voices added to round out to "roughly six" per
// the design discussion. The design discussion explicitly defers the final
// curated set to a maintainer listening pass that has not happened; this is
// a placeholder grounded in real data, not that pass, and should be revisited
// before release. Every size and hash was measured on 2026-08-28 the same way
// as the two assets above (downloaded, hashed locally, and cross-checked
// against Hugging Face's `x-linked-etag`), since the spike did not exercise
// voice selection at all.
export const CURATED_VOICE_ASSETS: readonly VoiceAsset[] = [
	{
		id: "af_heart",
		filename: "af_heart.bin",
		url: repoUrl("voices/af_heart.bin"),
		sizeBytes: 522_240,
		sha256: "d583ccff3cdca2f7fae535cb998ac07e9fcb90f09737b9a41fa2734ec44a8f0b",
	},
	{
		id: "af_bella",
		filename: "af_bella.bin",
		url: repoUrl("voices/af_bella.bin"),
		sizeBytes: 522_240,
		sha256: "f69d836209b78eb8c66e75e3cda491e26ea838a3674257e9d4e5703cbaf55c8b",
	},
	{
		id: "am_fenrir",
		filename: "am_fenrir.bin",
		url: repoUrl("voices/am_fenrir.bin"),
		sizeBytes: 522_240,
		sha256: "c27989f741f7ee34d273a39d8a595cc0837d35f5ced9a29b7cc162614616df43",
	},
	{
		id: "am_michael",
		filename: "am_michael.bin",
		url: repoUrl("voices/am_michael.bin"),
		sizeBytes: 522_240,
		sha256: "1d1f21dd8da39c30705cd4c75d039d265e9bc4a2a93ed09bc9e1b1225eb95ba1",
	},
	{
		id: "bf_emma",
		filename: "bf_emma.bin",
		url: repoUrl("voices/bf_emma.bin"),
		sizeBytes: 522_240,
		sha256: "669fe0647f9dd04fcab92f1439a40eeb4c8b4ab1f82e4996fe3d918ce4a63b73",
	},
	{
		id: "bm_george",
		filename: "bm_george.bin",
		url: repoUrl("voices/bm_george.bin"),
		sizeBytes: 522_240,
		sha256: "c4b235a4c1f2cd3b939fed08b899ce9385638b763f7b73a59616c4fc9bd6c9bc",
	},
];

export function curatedDownloadTotalBytes(): number {
	return (
		MODEL_ASSET.sizeBytes +
		RUNTIME_ASSET.sizeBytes +
		CURATED_VOICE_ASSETS.reduce((sum, v) => sum + v.sizeBytes, 0)
	);
}
