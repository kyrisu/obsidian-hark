import { App, Notice, PluginSettingTab, Setting } from "obsidian";
import type HarkPlugin from "./main";
import { GEMINI_API_KEY_SECRET_ID } from "./types";
import { validateApiKey } from "./tts/GeminiTtsClient";
import { VoicePreview } from "./tts/VoicePreview";
import { resolveEngineVoice } from "./tts/engine/settingsVoice";
import type { EngineVoice } from "./tts/engine/types";
import { ClearCacheModal } from "./ui/ClearCacheModal";
import { MAX_RATE, MIN_RATE } from "./playback/rate";
import { formatBytes } from "./utils/format";

const MB = 1024 * 1024;
const MIN_CACHE_MB = 100;
const MAX_CACHE_MB = 2048;
const CACHE_STEP_MB = 100;
const API_KEY_URL = "https://aistudio.google.com/apikey";

export class HarkSettingTab extends PluginSettingTab {
	private voicePreview: VoicePreview;

	constructor(
		app: App,
		public plugin: HarkPlugin,
	) {
		super(app, plugin);
		this.voicePreview = new VoicePreview(this.plugin.selectEngine());
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();
		this.renderCredentials(containerEl);
		this.renderVoice(containerEl);
		this.renderPlayback(containerEl);
		this.renderCache(containerEl);
	}

	hide(): void {
		this.voicePreview.dispose();
	}

	private renderCredentials(containerEl: HTMLElement): void {
		new Setting(containerEl).setName("API credentials").setHeading();

		const desc = new DocumentFragment();
		desc.append(
			"Your Google Gemini API key, kept in Obsidian's secret storage. ",
		);
		desc.createEl("a", { text: "Get a key", href: API_KEY_URL });

		new Setting(containerEl)
			.setName("Gemini API key")
			.setDesc(desc)
			.addText((text) => {
				text.inputEl.type = "password";
				text.inputEl.autocomplete = "off";
				text.setPlaceholder("Paste your API key");
				text.setValue(
					this.app.secretStorage.getSecret(
						GEMINI_API_KEY_SECRET_ID,
					) ?? "",
				);
				text.onChange((value) => {
					this.app.secretStorage.setSecret(
						GEMINI_API_KEY_SECRET_ID,
						value.trim(),
					);
				});
			});

		const validateSetting = new Setting(containerEl)
			.setName("Validate key")
			.setDesc("Sends a no-cost request to confirm the key works.");
		const statusEl = validateSetting.controlEl.createSpan({
			cls: "tts-settings-status",
		});
		validateSetting.addButton((btn) =>
			btn.setButtonText("Validate").onClick(async () => {
				btn.setDisabled(true);
				statusEl.setText("Validating…");
				statusEl.removeClasses(["is-ok", "is-error"]);
				try {
					const result = await validateApiKey(
						await this.plugin.getApiKey(),
					);
					statusEl.setText(result.message);
					statusEl.toggleClass("is-ok", result.ok);
					statusEl.toggleClass("is-error", !result.ok);
				} catch (err) {
					statusEl.setText(
						`Validation error: ${err instanceof Error ? err.message : String(err)}`,
					);
					statusEl.removeClass("is-ok");
					statusEl.addClass("is-error");
				} finally {
					btn.setDisabled(false);
				}
			}),
		);
	}

	private renderVoice(containerEl: HTMLElement): void {
		new Setting(containerEl).setName("Voice").setHeading();

		const engine = this.plugin.selectEngine();
		const voices = engine.listVoices();
		const currentVoice = () =>
			resolveEngineVoice(this.plugin.settings, engine);

		new Setting(containerEl)
			.setName("Voice")
			.setDesc("Gemini voice used to read notes aloud.")
			.addDropdown((dd) => {
				for (const voice of voices) {
					dd.addOption(
						voice.id,
						`${voice.displayName} (${genderLabel(voice.gender)})`,
					);
				}
				dd.setValue(currentVoice());
				dd.onChange(async (value) => {
					this.plugin.settings.voiceId = value;
					await this.plugin.saveSettings();
				});
			})
			.addButton((btn) =>
				btn
					.setIcon("play")
					.setButtonText("Preview")
					.onClick(() => {
						this.voicePreview.play(currentVoice()).catch((err) => {
							new Notice(
								`Voice preview failed: ${err instanceof Error ? err.message : String(err)}`,
							);
						});
					}),
			);
	}

	private renderPlayback(containerEl: HTMLElement): void {
		new Setting(containerEl).setName("Playback").setHeading();

		new Setting(containerEl)
			.setName("Default speed")
			.setDesc("Playback rate applied when a note starts.")
			.addSlider((s) =>
				s
					.setLimits(MIN_RATE, MAX_RATE, 0.25)
					.setValue(this.plugin.settings.playbackRate)
					.setDynamicTooltip()
					.onChange((value) => {
						void this.plugin.applyRate(value);
					}),
			);

		new Setting(containerEl)
			.setName("Auto-advance")
			.setDesc("Continue to the next section automatically.")
			.addToggle((t) =>
				t
					.setValue(this.plugin.settings.autoAdvance)
					.onChange(async (value) => {
						this.plugin.settings.autoAdvance = value;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("Prefetch lookahead")
			.setDesc("Paragraphs to synthesise ahead of the one playing.")
			.addSlider((s) =>
				s
					.setLimits(1, 3, 1)
					.setValue(this.plugin.settings.prefetchLookahead)
					.setDynamicTooltip()
					.onChange(async (value) => {
						this.plugin.settings.prefetchLookahead = value;
						await this.plugin.saveSettings();
					}),
			);
	}

	private renderCache(containerEl: HTMLElement): void {
		new Setting(containerEl).setName("Cache").setHeading();

		const sizeSetting = new Setting(containerEl)
			.setName("Cache size")
			.setDesc("Loading…");
		void this.plugin.cache.size().then((bytes) => {
			sizeSetting.setDesc(
				`${formatBytes(bytes)} of ${formatBytes(this.plugin.settings.cacheMaxBytes)} used.`,
			);
		});

		new Setting(containerEl)
			.setName("Cache size limit")
			.setDesc("Maximum disk space for cached audio, in megabytes.")
			.addSlider((s) =>
				s
					.setLimits(MIN_CACHE_MB, MAX_CACHE_MB, CACHE_STEP_MB)
					.setValue(
						Math.round(this.plugin.settings.cacheMaxBytes / MB),
					)
					.setDynamicTooltip()
					.onChange(async (value) => {
						this.plugin.settings.cacheMaxBytes = value * MB;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("Clear cache")
			.setDesc("Delete every cached audio file.")
			.addButton((btn) =>
				btn
					.setButtonText("Clear cache")
					.setWarning()
					.onClick(async () => {
						const bytes = await this.plugin.cache.size();
						new ClearCacheModal(this.app, bytes, () => {
							void this.plugin.cache.clear().then(() => {
								new Notice("Audio cache cleared.");
								this.display();
							});
						}).open();
					}),
			);
	}
}

function genderLabel(gender: EngineVoice["gender"]): string {
	if (gender === "F") return "Female";
	if (gender === "M") return "Male";
	return "Neutral";
}
