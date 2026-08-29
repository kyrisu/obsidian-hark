export async function sha256Hex(input: string | ArrayBuffer): Promise<string> {
	const bytes =
		typeof input === "string" ? new TextEncoder().encode(input) : input;
	const buf = await crypto.subtle.digest("SHA-256", bytes);
	return Array.from(new Uint8Array(buf))
		.map((b) => b.toString(16).padStart(2, "0"))
		.join("");
}

export function cacheKey(text: string, voiceId: string): string {
	const normalized = text.trim().replace(/\s+/g, " ");
	return `${normalized}|${voiceId}`;
}
