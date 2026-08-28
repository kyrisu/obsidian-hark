import type { PluginSettings } from "../../types";
import type { TtsEngine } from "./types";

// Resolves the voice to use for an engine from possibly-absent settings.
// Absent voiceByEngine, or an absent entry for this engine, means "written
// before engines existed": the gemini engine falls back to the bare voiceId,
// any other engine falls back to its first listed voice.
export function resolveEngineVoice(
	settings: Pick<PluginSettings, "voiceId" | "voiceByEngine">,
	engine: Pick<TtsEngine, "id" | "listVoices">,
): string {
	const stored = settings.voiceByEngine?.[engine.id];
	if (stored !== undefined) return stored;
	if (engine.id === "gemini") return settings.voiceId;
	return engine.listVoices()[0]?.id ?? "";
}
