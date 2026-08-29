import { App, Modal, Setting } from "obsidian";
import { formatBytes } from "../utils/format";

export class ClearModelModal extends Modal {
	constructor(
		app: App,
		private sizeBytes: number,
		private onConfirm: () => void,
	) {
		super(app);
	}

	onOpen(): void {
		this.titleEl.setText("Delete the local engine's files?");
		this.contentEl.createEl("p", {
			text: `This deletes the downloaded model, runtime and voices (${formatBytes(this.sizeBytes)}). You'll need to download them again before using the local engine.`,
		});
		new Setting(this.contentEl)
			.addButton((b) =>
				b.setButtonText("Cancel").onClick(() => this.close()),
			)
			.addButton((b) =>
				b
					.setButtonText(`Delete (${formatBytes(this.sizeBytes)})`)
					.setWarning()
					.onClick(() => {
						this.onConfirm();
						this.close();
					}),
			);
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
