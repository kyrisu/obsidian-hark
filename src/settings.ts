import { App, Notice, Platform, PluginSettingTab, Setting } from "obsidian";
import type { ButtonComponent } from "obsidian";
import type HarkPlugin from "./main";
import { GEMINI_API_KEY_SECRET_ID } from "./types";
import { validateApiKey } from "./tts/GeminiTtsClient";
import { VoicePreview } from "./tts/VoicePreview";
import { resolveEngineVoice } from "./tts/engine/settingsVoice";
import type { EngineVoice } from "./tts/engine/types";
import { curatedDownloadTotalBytes } from "./tts/local/assets";
import { DownloadInterruptedError } from "./tts/local/download";
import { ClearCacheModal } from "./ui/ClearCacheModal";
import { ClearModelModal } from "./ui/ClearModelModal";
import { MAX_RATE, MIN_RATE } from "./playback/rate";
import { formatBytes } from "./utils/format";

const MB = 1024 * 1024;
const MIN_CACHE_MB = 100;
const MAX_CACHE_MB = 2048;
const CACHE_STEP_MB = 100;
const API_KEY_URL = "https://aistudio.google.com/apikey";

function hasWebGpu(): boolean {
	return typeof navigator !== "undefined" && "gpu" in navigator;
}

export class HarkSettingTab extends PluginSettingTab {
	private voicePreview: VoicePreview;
	// Read synchronously by every render pass; refreshed by the async check
	// display() kicks off below. Starts pessimistic so a fresh install never
	// flashes "ready" before the check resolves.
	private localEngineReady = false;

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
		this.renderEngineSelector(containerEl);
		this.renderLocalEnginePanel(containerEl);
		this.renderCredentials(containerEl);
		this.renderVoice(containerEl);
		this.renderPlayback(containerEl);
		this.renderCache(containerEl);

		if (Platform.isDesktopApp) {
			void this.plugin.modelStore.isModelReady().then((ready) => {
				if (ready !== this.localEngineReady) {
					this.localEngineReady = ready;
					this.display();
				}
			});
		}
	}

	hide(): void {
		this.voicePreview.dispose();
	}

	private renderEngineSelector(containerEl: HTMLElement): void {
		new Setting(containerEl).setName("Engine").setHeading();

		const desc = new DocumentFragment();
		desc.createEl("b", { text: "Gemini (cloud)" });
		desc.appendText(
			" needs a Google API key and a network connection; usage is billed per request. ",
		);
		desc.createEl("b", { text: "Local" });
		desc.appendText(
			` runs entirely on this device — no API key, no network access, no per-request cost, and note text never leaves the machine. English only. Needs a GPU with WebGPU support; on other hardware it renders slower than real time. Downloads ${formatBytes(curatedDownloadTotalBytes())} once, from Hugging Face and jsDelivr.`,
		);
		new Setting(containerEl).setDesc(desc);

		if (!Platform.isDesktopApp) {
			new Setting(containerEl)
				.setName("Active engine")
				.setDesc(
					"Gemini (cloud). The local engine is desktop-only and is not shown here.",
				);
			return;
		}

		new Setting(containerEl)
			.setName("Active engine")
			.setDesc(
				hasWebGpu()
					? ""
					: "This device does not report WebGPU support — the local engine will run slower than real time on it.",
			)
			.addDropdown((dd) => {
				dd.addOption("gemini", "Gemini (cloud)");
				dd.addOption(
					"local",
					this.localEngineReady
						? "Local (downloaded — not selectable yet)"
						: "Local (not downloaded yet)",
				);
				const localOption = dd.selectEl.options[1];
				if (localOption) localOption.disabled = true;
				dd.setValue("gemini");
				dd.onChange(async (value) => {
					if (value !== "gemini") {
						new Notice("The local engine is not selectable yet.");
						dd.setValue("gemini");
						return;
					}
					this.plugin.settings.engine = "gemini";
					await this.plugin.saveSettings();
				});
			});
	}

	private renderLocalEnginePanel(containerEl: HTMLElement): void {
		if (!Platform.isDesktopApp) return;

		new Setting(containerEl).setName("Local engine files").setHeading();

		const store = this.plugin.modelStore;
		const statusSetting = new Setting(containerEl).setName(
			"Weights, runtime and voices",
		);
		const statusEl = statusSetting.controlEl.createSpan({
			cls: "tts-download-status",
		});
		statusEl.setAttribute("role", "status");
		statusEl.setAttribute("aria-live", "polite");

		const issue = store.getVerificationIssue();
		if (issue) {
			statusEl.setText(issue);
			statusEl.dataset.state = "error";
		} else if (this.localEngineReady) {
			void store.sizeOnDisk().then((bytes) => {
				statusEl.setText(`Downloaded (${formatBytes(bytes)}).`);
			});
			statusEl.dataset.state = "ready";
		} else {
			statusEl.setText("Not downloaded.");
			statusEl.dataset.state = "idle";
		}

		let controller: AbortController | null = null;
		let cancelButton: ButtonComponent | null = null;
		new Setting(containerEl)
			.setName("Download")
			.setDesc(
				`Fetches the model weights, the runtime, and ${formatBytes(curatedDownloadTotalBytes())} of starter voices.`,
			)
			.addButton((btn) => {
				cancelButton = btn;
				btn.setButtonText("Cancel")
					.setDisabled(true)
					.onClick(() => controller?.abort());
			})
			.addButton((btn) =>
				btn
					.setButtonText(
						this.localEngineReady ? "Re-download" : "Download",
					)
					.onClick(async () => {
						controller = new AbortController();
						btn.setDisabled(true);
						cancelButton?.setDisabled(false);
						statusEl.dataset.state = "downloading";
						try {
							await store.downloadAll((done, total) => {
								statusEl.setText(
									`Downloading… ${formatBytes(done)} of ${formatBytes(total)}`,
								);
							}, controller.signal);
							new Notice("Local engine downloaded.");
						} catch (err) {
							const cancelled =
								err instanceof DownloadInterruptedError &&
								err.cancelled;
							if (!cancelled) {
								new Notice(
									`Download failed: ${err instanceof Error ? err.message : String(err)}`,
								);
							}
						} finally {
							controller = null;
							cancelButton?.setDisabled(true);
							this.display();
						}
					}),
			);

		new Setting(containerEl)
			.setName("Delete downloaded files")
			.setDesc("Removes the weights, runtime and voices from disk.")
			.addButton((btn) =>
				btn
					.setButtonText("Delete")
					.setWarning()
					.onClick(async () => {
						const bytes = await store.sizeOnDisk();
						new ClearModelModal(this.app, bytes, () => {
							void store.deleteAll().then(() => {
								new Notice("Local engine files deleted.");
								this.display();
							});
						}).open();
					}),
			);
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
			.setDesc("Voice used to read notes aloud.")
			.addDropdown((dd) => {
				for (const voice of voices) {
					dd.addOption(
						voice.id,
						`${voice.displayName} (${genderLabel(voice.gender)})`,
					);
				}
				dd.setValue(currentVoice());
				dd.onChange(async (value) => {
					this.plugin.settings.voiceByEngine = {
						...this.plugin.settings.voiceByEngine,
						[engine.id]: value,
					};
					if (engine.id === "gemini") {
						this.plugin.settings.voiceId = value;
					}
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
