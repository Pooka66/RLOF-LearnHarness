import type { PluginFrontendContext, PluginSelectOption } from "learnharness-plugin-api";
import { clearAvatarCache } from "../live2d/avatar-cache.ts";
import {
	MOOD_IDS,
	NON_CONFLICT_VOICE_TEMPLATE,
	type BubbleEventToggles,
	type BubblePresetId,
	type BubbleTemplates,
	type CardAvatarPriority,
	type CardDensity,
	type CardDisplayStyle,
	type CardProgressSource,
	type DisplayMode,
	type FacingPreference,
	type FocusReminderMinutes,
	type FramingMode,
	type GlobalSettings,
	type MaxFps,
	type ModelProfile,
	type ModelSummary,
	type MoodBinding,
	type MoodId,
	type UiLanguageSetting,
} from "../shared/contract.ts";
import { getStrings, resolveUiLanguage, type ResolvedLanguage } from "../shared/i18n.ts";
import type { StageDriver } from "./event-director.ts";
import type { BackendState, CompanionStore } from "./store.ts";

function snapToStep(value: number, min: number, max: number, step: number): number {
	const safe = Number.isFinite(value) ? value : min;
	const clamped = Math.min(max, Math.max(min, safe));
	const steps = Math.round((clamped - min) / step);
	const snapped = min + steps * step;
	const bounded = Math.min(max, Math.max(min, snapped));
	return Number(bounded.toFixed(6));
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
	const bytes = new Uint8Array(buffer);
	const chunkSize = 0x8000;
	let binary = "";
	for (let i = 0; i < bytes.length; i += chunkSize) {
		const slice = bytes.subarray(i, i + chunkSize);
		binary += String.fromCharCode(...slice);
	}
	return btoa(binary);
}

async function copyTextToClipboard(text: string): Promise<boolean> {
	try {
		if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
			await navigator.clipboard.writeText(text);
			return true;
		}
	} catch {
		// fallback below
	}
	try {
		const ta = document.createElement("textarea");
		ta.value = text;
		ta.style.position = "fixed";
		ta.style.opacity = "0";
		document.body.appendChild(ta);
		ta.select();
		const ok = document.execCommand("copy");
		document.body.removeChild(ta);
		return ok;
	} catch {
		return false;
	}
}

function createSection(doc: Document, title: string, desc?: string): { root: HTMLElement; body: HTMLElement } {
	const root = doc.createElement("section");
	root.className = "lh-l2d-section";

	const header = doc.createElement("div");
	header.className = "lh-l2d-section-header";

	const h3 = doc.createElement("h3");
	h3.className = "lh-l2d-section-title";
	h3.textContent = title;
	header.appendChild(h3);

	if (desc) {
		const p = doc.createElement("p");
		p.className = "lh-l2d-section-desc";
		p.textContent = desc;
		header.appendChild(p);
	}

	root.appendChild(header);
	return { root, body: root };
}

function createSettingRow(
	doc: Document,
	label: string,
	hint?: string,
	autoControlWidth = false,
): { row: HTMLElement; control: HTMLElement } {
	const row = doc.createElement("div");
	row.className = "lh-l2d-row";

	const info = doc.createElement("div");
	info.className = "lh-l2d-row-info";

	const labelEl = doc.createElement("span");
	labelEl.className = "lh-l2d-label";
	labelEl.textContent = label;
	info.appendChild(labelEl);

	if (hint) {
		const hintEl = doc.createElement("span");
		hintEl.className = "lh-l2d-hint";
		hintEl.textContent = hint;
		info.appendChild(hintEl);
	}

	const control = doc.createElement("div");
	control.className = autoControlWidth ? "lh-l2d-control lh-l2d-control--auto" : "lh-l2d-control";

	row.appendChild(info);
	row.appendChild(control);
	return { row, control };
}

const BUBBLE_EVENT_KEYS: readonly (keyof BubbleEventToggles)[] = [
	"combo",
	"calibration",
	"graph",
	"jobs",
	"focus",
	"idle",
];

const BUBBLE_PRESET_IDS: readonly BubblePresetId[] = ["default", "energetic", "posttrain", "strict"];

export function registerSettingsPanel(
	ctx: PluginFrontendContext,
	store: CompanionStore,
	stage: StageDriver,
): () => void {
	return ctx.registerSettings((container, parentSignal) => {
		const doc = container.ownerDocument;
		let treeController: AbortController | null = null;
		let mountedLang: ResolvedLanguage | null = null;
		let syncCurrentTree: (() => void) | null = null;

		const updateGlobal = async (patch: Partial<GlobalSettings>): Promise<void> => {
			const next = await ctx.call<BackendState>("updateGlobalSettings", patch);
			if (!parentSignal.aborted) {
				store.applyBackendState(next);
			}
		};

		const updateProfile = async (modelId: string, patch: Partial<ModelProfile>): Promise<void> => {
			const next = await ctx.call<BackendState>("updateModelProfile", { modelId, patch });
			if (!parentSignal.aborted) {
				store.applyBackendState(next);
			}
		};

		const mountSettingsTree = (lang: ResolvedLanguage): void => {
			if (treeController) {
				treeController.abort();
				treeController = null;
			}
			syncCurrentTree = null;
			mountedLang = lang;
			container.textContent = "";

			const subTree = new AbortController();
			treeController = subTree;
			const onParentAbort = (): void => subTree.abort();
			parentSignal.addEventListener("abort", onParentAbort, { once: true });
			subTree.signal.addEventListener("abort", () => {
				parentSignal.removeEventListener("abort", onParentAbort);
			});

			const signal = subTree.signal;
			const t = getStrings(lang);
			const st = t.settings;

			const root = doc.createElement("div");
			root.className = "lh-l2d-settings";
			container.appendChild(root);

			// =========================================================================
			// Section 1: Models & Assets (+ Plugin UI Language)
			// =========================================================================
			const sec1 = createSection(doc, st.sec1Title, st.sec1Desc);
			root.appendChild(sec1.root);

			const langRow = createSettingRow(doc, st.uiLanguageLabel, st.uiLanguageHint);
			sec1.body.appendChild(langRow.row);
			const uiLangCtrl = ctx.ui.mountSegmentedControl(
				langRow.control,
				{
					label: st.uiLanguageLabel,
					value: store.settings.uiLanguage,
					options: [
						{ value: "auto", label: st.uiLanguageAuto },
						{ value: "zh-CN", label: st.uiLanguageZh },
						{ value: "en", label: st.uiLanguageEn },
					],
					onChange: async (value) => {
						await updateGlobal({ uiLanguage: value as UiLanguageSetting });
					},
				},
				{ signal },
			);

			const buildModelOptions = (): PluginSelectOption[] => {
				if (store.models.length === 0) {
					return [{ value: "", label: st.noModelOption, disabled: true }];
				}
				return store.models.map((m) => ({
					value: m.id,
					label: `${m.profile.displayName || m.displayName} (${m.id})`,
				}));
			};

			const modelRow = createSettingRow(doc, st.activeModelLabel, st.activeModelHint);
			sec1.body.appendChild(modelRow.row);
			const modelSelect = ctx.ui.mountSelect(
				modelRow.control,
				{
					label: st.activeModelLabel,
					value: store.activeModelId ?? "",
					options: buildModelOptions(),
					disabled: store.models.length === 0,
					onChange: async (value) => {
						if (!value) return;
						await updateGlobal({ activeModelId: value });
					},
				},
				{ signal },
			);

			const assetBtnGroup = doc.createElement("div");
			assetBtnGroup.className = "lh-l2d-btn-group";
			sec1.body.appendChild(assetBtnGroup);

			const assetStatus = doc.createElement("span");
			assetStatus.className = "lh-l2d-status-note";

			const setAssetStatus = (msg: string, tone: "normal" | "ok" | "error" = "normal"): void => {
				assetStatus.textContent = msg;
				assetStatus.className = `lh-l2d-status-note${tone === "ok" ? " is-ok" : tone === "error" ? " is-error" : ""}`;
			};

			const openDirWrap = doc.createElement("div");
			assetBtnGroup.appendChild(openDirWrap);
			ctx.ui.mountButton(
				openDirWrap,
				{
					label: st.openModelsFolder,
					variant: "outline",
					size: "sm",
					onClick: async () => {
						const res = await ctx.call<{ ok: boolean; path: string }>("openModelsFolder");
						if (res.ok) {
							setAssetStatus(st.openedFolder(res.path), "ok");
						} else {
							setAssetStatus(st.openFolderManual(res.path || store.modelsDir));
						}
					},
				},
				{ signal },
			);

			const rescanWrap = doc.createElement("div");
			assetBtnGroup.appendChild(rescanWrap);
			ctx.ui.mountButton(
				rescanWrap,
				{
					label: st.rescanModels,
					variant: "outline",
					size: "sm",
					onClick: async () => {
						setAssetStatus(st.rescanning);
						store.clearBundleCache();
						clearAvatarCache();
						const next = await ctx.call<BackendState>("rescanModels");
						if (!signal.aborted) {
							store.applyBackendState(next);
							setAssetStatus(st.rescanned(next.models.length), "ok");
						}
					},
				},
				{ signal },
			);

			const fileInput = doc.createElement("input");
			fileInput.type = "file";
			fileInput.accept = ".zip,application/zip";
			fileInput.style.display = "none";
			sec1.body.appendChild(fileInput);

			fileInput.addEventListener("change", () => {
				const file = fileInput.files?.[0];
				fileInput.value = "";
				if (!file) return;
				void (async () => {
					let uploadId: string | null = null;
					try {
						setAssetStatus(st.readingZip(file.name));
						const CHUNK_BYTES = 3 * 1024 * 1024;
						const totalBytes = file.size;

						const begin = await ctx.call<{ uploadId: string }>("beginZipImport", {
							fileName: file.name,
							totalSize: totalBytes,
						});
						uploadId = begin.uploadId;

						let offset = 0;
						while (offset < totalBytes) {
							if (signal.aborted) {
								await ctx.call("abortZipImport", { uploadId }).catch(() => {});
								return;
							}
							const slice = file.slice(offset, Math.min(totalBytes, offset + CHUNK_BYTES));
							const chunkBuf = await slice.arrayBuffer();
							const base64 = arrayBufferToBase64(chunkBuf);
							await ctx.call("appendZipChunk", { uploadId, base64 });
							offset += chunkBuf.byteLength;
							const pct = totalBytes > 0 ? Math.min(100, Math.round((offset / totalBytes) * 100)) : 100;
							setAssetStatus(st.uploadingZip(file.name, pct));
						}

						setAssetStatus(st.extractingZip(file.name));
						const next = await ctx.call<BackendState>("finishZipImport", { uploadId });
						uploadId = null;
						if (!signal.aborted) {
							store.clearBundleCache();
							clearAvatarCache();
							store.applyBackendState(next);
							setAssetStatus(st.importSuccess(next.models.length), "ok");
						}
					} catch (err) {
						if (uploadId) {
							void ctx.call("abortZipImport", { uploadId }).catch(() => {});
						}
						setAssetStatus(st.importFailed(err instanceof Error ? err.message : String(err)), "error");
					}
				})();
			});

			const importWrap = doc.createElement("div");
			assetBtnGroup.appendChild(importWrap);
			ctx.ui.mountButton(
				importWrap,
				{
					label: st.importZip,
					variant: "default",
					size: "sm",
					onClick: () => {
						fileInput.click();
					},
				},
				{ signal },
			);

			const dirHint = doc.createElement("div");
			dirHint.className = "lh-l2d-hint";
			dirHint.textContent = store.modelsDir ? st.modelsDirPrefix(store.modelsDir) : "";
			sec1.body.appendChild(dirHint);
			sec1.body.appendChild(assetStatus);

			// =========================================================================
			// Section 2: Display & Performance
			// =========================================================================
			const sec2 = createSection(doc, st.sec2Title, st.sec2Desc);
			root.appendChild(sec2.root);

			const modeRow = createSettingRow(doc, st.displayModeLabel, st.displayModeHint);
			sec2.body.appendChild(modeRow.row);
			const displayModeCtrl = ctx.ui.mountSegmentedControl(
				modeRow.control,
				{
					label: st.displayModeLabel,
					value: store.settings.displayMode,
					options: [
						{ value: "pet", label: st.modePet },
						{ value: "panel", label: st.modePanel },
						{ value: "hidden", label: st.modeHidden },
					],
					onChange: async (value) => {
						await updateGlobal({ displayMode: value as DisplayMode });
					},
				},
				{ signal },
			);

			const autoPauseRow = createSettingRow(doc, st.autoPauseLabel, st.autoPauseHint, true);
			sec2.body.appendChild(autoPauseRow.row);
			const autoPauseToggle = ctx.ui.mountToggle(
				autoPauseRow.control,
				{
					label: st.autoPauseLabel,
					checked: store.settings.autoPauseHidden,
					onChange: async (checked) => {
						await updateGlobal({ autoPauseHidden: checked });
					},
				},
				{ signal },
			);

			const fpsRow = createSettingRow(doc, st.maxFpsLabel, st.maxFpsHint);
			sec2.body.appendChild(fpsRow.row);
			const maxFpsSelect = ctx.ui.mountSelect(
				fpsRow.control,
				{
					label: st.maxFpsLabel,
					value: String(store.settings.maxFps),
					options: [
						{ value: "24", label: st.fps24 },
						{ value: "30", label: st.fps30 },
						{ value: "60", label: st.fps60 },
					],
					onChange: async (value) => {
						const num = Number(value);
						const maxFps: MaxFps = num === 24 || num === 60 ? num : 30;
						await updateGlobal({ maxFps });
					},
				},
				{ signal },
			);

			const gazeRow = createSettingRow(doc, st.gazeLabel, st.gazeHint, true);
			sec2.body.appendChild(gazeRow.row);
			const mouseTrackingToggle = ctx.ui.mountToggle(
				gazeRow.control,
				{
					label: st.gazeLabel,
					checked: store.settings.mouseTracking,
					onChange: async (checked) => {
						await updateGlobal({ mouseTracking: checked });
					},
				},
				{ signal },
			);

			const brightnessRow = createSettingRow(doc, st.brightnessLabel, st.brightnessHint);
			sec2.body.appendChild(brightnessRow.row);
			const initBrightness = snapToStep(Math.round(store.settings.modelBrightness * 100), 60, 110, 2);
			const brightnessSlider = ctx.ui.mountSlider(
				brightnessRow.control,
				{
					label: st.brightnessLabel,
					value: initBrightness,
					min: 60,
					max: 110,
					step: 2,
					display: `${initBrightness}%`,
					showLabel: true,
					onChange: async (value) => {
						const snapped = snapToStep(value, 60, 110, 2);
						await updateGlobal({ modelBrightness: snapped / 100 });
					},
				},
				{ signal },
			);

			const shadowRow = createSettingRow(doc, st.shadowLabel, st.shadowHint, true);
			sec2.body.appendChild(shadowRow.row);
			const shadowToggle = ctx.ui.mountToggle(
				shadowRow.control,
				{
					label: st.shadowLabel,
					checked: store.settings.dropShadow,
					onChange: async (checked) => {
						await updateGlobal({ dropShadow: checked });
					},
				},
				{ signal },
			);

			const clickRow = createSettingRow(doc, st.clickLabel, st.clickHint, true);
			sec2.body.appendChild(clickRow.row);
			const clickToggle = ctx.ui.mountToggle(
				clickRow.control,
				{
					label: st.clickLabel,
					checked: store.settings.clickInteraction,
					onChange: async (checked) => {
						await updateGlobal({ clickInteraction: checked });
					},
				},
				{ signal },
			);

			const lipRow = createSettingRow(doc, st.lipSyncLabel, st.lipSyncHint, true);
			sec2.body.appendChild(lipRow.row);
			const lipSyncToggle = ctx.ui.mountToggle(
				lipRow.control,
				{
					label: st.lipSyncLabel,
					checked: store.settings.streamingLipSync,
					onChange: async (checked) => {
						await updateGlobal({ streamingLipSync: checked });
					},
				},
				{ signal },
			);

			// =========================================================================
			// Section 3: Learning Reactions & Speech Bubbles
			// =========================================================================
			const sec3 = createSection(doc, st.sec3Title, st.sec3Desc);
			root.appendChild(sec3.root);

			const eventReactRow = createSettingRow(doc, st.eventReactLabel, st.eventReactHint, true);
			sec3.body.appendChild(eventReactRow.row);
			const eventReactToggle = ctx.ui.mountToggle(
				eventReactRow.control,
				{
					label: st.eventReactLabel,
					checked: store.settings.eventReactions,
					onChange: async (checked) => {
						await updateGlobal({ eventReactions: checked });
					},
				},
				{ signal },
			);

			const bubblesRow = createSettingRow(doc, st.bubblesLabel, st.bubblesHint, true);
			sec3.body.appendChild(bubblesRow.row);
			const bubblesToggle = ctx.ui.mountToggle(
				bubblesRow.control,
				{
					label: st.bubblesLabel,
					checked: store.settings.bubblesEnabled,
					onChange: async (checked) => {
						await updateGlobal({ bubblesEnabled: checked });
					},
				},
				{ signal },
			);

			const durationRow = createSettingRow(doc, st.bubbleDurationLabel, st.bubbleDurationHint);
			sec3.body.appendChild(durationRow.row);
			const initDuration = snapToStep(store.settings.bubbleDurationSec, 2, 10, 1);
			const durationSlider = ctx.ui.mountSlider(
				durationRow.control,
				{
					label: st.bubbleDurationLabel,
					value: initDuration,
					min: 2,
					max: 10,
					step: 1,
					display: `${initDuration}s`,
					showLabel: true,
					onChange: async (value) => {
						await updateGlobal({ bubbleDurationSec: snapToStep(value, 2, 10, 1) });
					},
				},
				{ signal },
			);

			const focusRow = createSettingRow(doc, st.focusReminderLabel, st.focusReminderHint);
			sec3.body.appendChild(focusRow.row);
			const focusSelect = ctx.ui.mountSelect(
				focusRow.control,
				{
					label: st.focusReminderLabel,
					value: String(store.settings.focusReminderMinutes),
					options: [
						{ value: "0", label: st.focusOff },
						{ value: "25", label: st.focusMinutes(25) },
						{ value: "45", label: st.focusMinutes(45) },
						{ value: "60", label: st.focusMinutes(60) },
					],
					onChange: async (value) => {
						const num = Number(value);
						const focusReminderMinutes: FocusReminderMinutes =
							num === 0 || num === 25 || num === 45 || num === 60 ? num : 25;
						await updateGlobal({ focusReminderMinutes });
					},
				},
				{ signal },
			);

			let bubbleEventsExpanded = false;
			const bubbleEventCheckboxes = new Map<
				keyof BubbleEventToggles,
				ReturnType<typeof ctx.ui.mountCheckbox>
			>();

			const bubbleEventsDisclosureHost = doc.createElement("div");
			sec3.body.appendChild(bubbleEventsDisclosureHost);
			const bubbleEventsDisclosure = ctx.ui.mountDisclosure(
				bubbleEventsDisclosureHost,
				{
					label: st.bubbleEventsDisclosure,
					expanded: bubbleEventsExpanded,
					onChange: (expanded) => {
						bubbleEventsExpanded = expanded;
						bubbleEventsDisclosure.update({ expanded });
					},
					content: (innerContainer, innerSignal) => {
						bubbleEventCheckboxes.clear();
						const grid = doc.createElement("div");
						grid.className = "lh-l2d-disclosure-body lh-l2d-checkbox-grid";
						innerContainer.appendChild(grid);

						for (const key of BUBBLE_EVENT_KEYS) {
							const label = st.bubbleEventLabels[key];
							const cell = doc.createElement("label");
							cell.className = "lh-l2d-checkbox-item";
							const boxWrap = doc.createElement("span");
							const textSpan = doc.createElement("span");
							textSpan.textContent = label;
							cell.appendChild(boxWrap);
							cell.appendChild(textSpan);
							grid.appendChild(cell);

							const handle = ctx.ui.mountCheckbox(
								boxWrap,
								{
									label,
									checked: store.settings.bubbleEvents[key],
									onChange: async (checked) => {
										await updateGlobal({
											bubbleEvents: {
												...store.settings.bubbleEvents,
												[key]: checked,
											},
										});
									},
								},
								{ signal: innerSignal },
							);
							bubbleEventCheckboxes.set(key, handle);
						}

						return () => {
							bubbleEventCheckboxes.clear();
						};
					},
				},
				{ signal },
			);

			// =========================================================================
			// Section 4: Inline Mood Illustrations
			// =========================================================================
			const sec4 = createSection(doc, st.sec4Title, st.sec4Desc);
			root.appendChild(sec4.root);

			const cardsRow = createSettingRow(doc, st.cardsEnabledLabel, st.cardsEnabledHint, true);
			sec4.body.appendChild(cardsRow.row);
			const cardsToggle = ctx.ui.mountToggle(
				cardsRow.control,
				{
					label: st.cardsEnabledLabel,
					checked: store.settings.cardsEnabled,
					onChange: async (checked) => {
						await updateGlobal({ cardsEnabled: checked });
					},
				},
				{ signal },
			);

			const cardStyleRow = createSettingRow(doc, st.cardStyleLabel, st.cardStyleHint);
			sec4.body.appendChild(cardStyleRow.row);
			const cardStyleCtrl = ctx.ui.mountSegmentedControl(
				cardStyleRow.control,
				{
					label: st.cardStyleLabel,
					value: store.settings.cardDisplayStyle,
					options: [
						{ value: "illustration", label: st.styleIllustration },
						{ value: "card", label: st.styleCard },
					],
					onChange: async (value) => {
						await updateGlobal({ cardDisplayStyle: value as CardDisplayStyle });
					},
				},
				{ signal },
			);

			const illusSizeRow = createSettingRow(doc, st.illusSizeLabel, st.illusSizeHint);
			sec4.body.appendChild(illusSizeRow.row);
			const initIllusSize = snapToStep(store.settings.illustrationSize, 100, 340, 10);
			const illusSizeSlider = ctx.ui.mountSlider(
				illusSizeRow.control,
				{
					label: st.illusSizeLabel,
					value: initIllusSize,
					min: 100,
					max: 340,
					step: 10,
					display: `${initIllusSize}px`,
					showLabel: true,
					onChange: async (value) => {
						await updateGlobal({ illustrationSize: snapToStep(value, 100, 340, 10) });
					},
				},
				{ signal },
			);

			const avatarSizeRow = createSettingRow(doc, st.avatarSizeLabel, st.avatarSizeHint);
			sec4.body.appendChild(avatarSizeRow.row);
			const initAvatarSize = snapToStep(store.settings.cardAvatarSize, 48, 140, 4);
			const avatarSizeSlider = ctx.ui.mountSlider(
				avatarSizeRow.control,
				{
					label: st.avatarSizeLabel,
					value: initAvatarSize,
					min: 48,
					max: 140,
					step: 4,
					display: `${initAvatarSize}px`,
					showLabel: true,
					onChange: async (value) => {
						await updateGlobal({ cardAvatarSize: snapToStep(value, 48, 140, 4) });
					},
				},
				{ signal },
			);

			const densityRow = createSettingRow(doc, st.densityLabel, st.densityHint);
			sec4.body.appendChild(densityRow.row);
			const densityCtrl = ctx.ui.mountSegmentedControl(
				densityRow.control,
				{
					label: st.densityLabel,
					value: store.settings.cardDensity,
					options: [
						{ value: "compact", label: st.densityCompact },
						{ value: "normal", label: st.densityNormal },
						{ value: "spacious", label: st.densitySpacious },
					],
					onChange: async (value) => {
						await updateGlobal({ cardDensity: value as CardDensity });
					},
				},
				{ signal },
			);

			const progressRow = createSettingRow(doc, st.progressSourceLabel, st.progressSourceHint);
			sec4.body.appendChild(progressRow.row);
			const progressSelect = ctx.ui.mountSelect(
				progressRow.control,
				{
					label: st.progressSourceLabel,
					value: store.settings.cardProgressSource,
					options: [
						{ value: "plan", label: st.progressPlan },
						{ value: "accuracy", label: st.progressAccuracy },
						{ value: "none", label: st.progressNone },
					],
					onChange: async (value) => {
						await updateGlobal({ cardProgressSource: value as CardProgressSource });
					},
				},
				{ signal },
			);

			const avatarPriorityRow = createSettingRow(doc, st.avatarPriorityLabel, st.avatarPriorityHint);
			sec4.body.appendChild(avatarPriorityRow.row);
			const avatarPrioritySelect = ctx.ui.mountSelect(
				avatarPriorityRow.control,
				{
					label: st.avatarPriorityLabel,
					value: store.settings.cardAvatarPriority,
					options: [
						{ value: "custom-first", label: st.priorityCustomFirst },
						{ value: "live2d-only", label: st.priorityLive2dOnly },
					],
					onChange: async (value) => {
						await updateGlobal({ cardAvatarPriority: value as CardAvatarPriority });
					},
				},
				{ signal },
			);

			// =========================================================================
			// Section 5: Active Character Settings (rebinds cleanly when model changes)
			// =========================================================================
			const sec5 = createSection(doc, st.sec5Title, st.sec5Desc);
			root.appendChild(sec5.root);

			const modelMountHost = doc.createElement("div");
			modelMountHost.className = "lh-l2d-row-col";
			sec5.body.appendChild(modelMountHost);

			let modelSubController: AbortController | null = null;
			let mountedModelId: string | null = "__uninitialized__";
			let mountedModelCapKey = "";
			let modelSectionSync: ((model: ModelSummary) => void) | null = null;

			signal.addEventListener(
				"abort",
				() => {
					if (modelSubController) {
						modelSubController.abort();
						modelSubController = null;
					}
				},
				{ once: true },
			);

			const mountPerModelSection = (model: ModelSummary | null): void => {
				if (modelSubController) {
					modelSubController.abort();
					modelSubController = null;
				}
				modelSectionSync = null;
				modelMountHost.textContent = "";

				if (!model) {
					mountedModelId = null;
					mountedModelCapKey = "";
					const empty = doc.createElement("div");
					empty.className = "lh-l2d-empty-box";
					empty.textContent = st.noModelSelectedBox;
					modelMountHost.appendChild(empty);
					return;
				}

				mountedModelId = model.id;
				mountedModelCapKey = `${model.capabilities.motions.join("|")}::${model.capabilities.expressions.join("|")}`;

				const sub = new AbortController();
				modelSubController = sub;
				const onTreeAbort = (): void => sub.abort();
				signal.addEventListener("abort", onTreeAbort, { once: true });
				sub.signal.addEventListener("abort", () => {
					signal.removeEventListener("abort", onTreeAbort);
				});

				const subSignal = sub.signal;
				const modelId = model.id;

				let displayNameDraft = model.profile.displayName;
				let personaPromptDraft = model.profile.personaPrompt;
				let bubblePresetDraft: BubblePresetId = model.profile.bubblePreset;
				let bubbleTemplatesDraft: BubbleTemplates = { ...model.profile.bubbleTemplates };
				let bubbleCustomExpanded = false;
				let modelHealthExpanded = false;

				// 5.1 Display Name
				const nameRow = createSettingRow(doc, st.displayNameLabel, st.displayNameHint);
				modelMountHost.appendChild(nameRow.row);
				const nameCtrlWrap = doc.createElement("div");
				nameCtrlWrap.className = "lh-l2d-btn-group";
				nameRow.control.appendChild(nameCtrlWrap);

				const nameInputSlot = doc.createElement("div");
				const nameSaveSlot = doc.createElement("div");
				nameCtrlWrap.appendChild(nameInputSlot);
				nameCtrlWrap.appendChild(nameSaveSlot);

				const nameInput = ctx.ui.mountInput(
					nameInputSlot,
					{
						label: st.displayNameLabel,
						value: displayNameDraft,
						placeholder: model.displayName,
						onChange: (val) => {
							displayNameDraft = val;
							nameInput.update({ value: val });
						},
					},
					{ signal: subSignal },
				);
				const nameSaveBtn = ctx.ui.mountButton(
					nameSaveSlot,
					{
						label: st.save,
						variant: "outline",
						size: "sm",
						onClick: async () => {
							const trimmed = displayNameDraft.trim() || model.displayName;
							await updateProfile(modelId, { displayName: trimmed });
							nameSaveBtn.update({ label: st.saved });
							setTimeout(() => {
								if (!subSignal.aborted) nameSaveBtn.update({ label: st.save });
							}, 1400);
						},
					},
					{ signal: subSignal },
				);

				// 5.2 Framing Preset + Layout sliders
				const framingRow = createSettingRow(doc, st.framingLabel, st.framingHint);
				modelMountHost.appendChild(framingRow.row);
				const framingCtrl = ctx.ui.mountSegmentedControl(
					framingRow.control,
					{
						label: st.framingLabel,
						value: model.profile.framing,
						options: [
							{ value: "full", label: t.framingLabels.full },
							{ value: "half", label: t.framingLabels.half },
							{ value: "bust", label: t.framingLabels.bust },
						],
						onChange: async (value) => {
							await updateProfile(modelId, { framing: value as FramingMode });
						},
					},
					{ signal: subSignal },
				);

				const isPanelMode = (): boolean => store.settings.displayMode === "panel";
				const activeLayout = (m: ModelSummary) => (isPanelMode() ? m.profile.panelLayout : m.profile.petLayout);

				const scaleRow = createSettingRow(doc, st.scaleLabel, st.scaleHint);
				modelMountHost.appendChild(scaleRow.row);
				const initScale = snapToStep(activeLayout(model).scale, 0.4, 2.5, 0.05);
				const scaleSlider = ctx.ui.mountSlider(
					scaleRow.control,
					{
						label: st.scaleLabel,
						value: initScale,
						min: 0.4,
						max: 2.5,
						step: 0.05,
						display: `${initScale.toFixed(2)}×`,
						showLabel: true,
						onChange: async (value) => {
							const cur = store.activeModel;
							if (!cur || cur.id !== modelId) return;
							const snapped = snapToStep(value, 0.4, 2.5, 0.05);
							if (isPanelMode()) {
								await updateProfile(modelId, { panelLayout: { ...cur.profile.panelLayout, scale: snapped } });
							} else {
								await updateProfile(modelId, { petLayout: { ...cur.profile.petLayout, scale: snapped } });
							}
						},
					},
					{ signal: subSignal },
				);

				const offsetXRow = createSettingRow(doc, st.offsetXLabel, st.offsetRangeHint);
				modelMountHost.appendChild(offsetXRow.row);
				const initOffsetX = snapToStep(activeLayout(model).offsetX, -1, 1, 0.05);
				const offsetXSlider = ctx.ui.mountSlider(
					offsetXRow.control,
					{
						label: st.offsetXLabel,
						value: initOffsetX,
						min: -1,
						max: 1,
						step: 0.05,
						display: initOffsetX.toFixed(2),
						showLabel: true,
						onChange: async (value) => {
							const cur = store.activeModel;
							if (!cur || cur.id !== modelId) return;
							const snapped = snapToStep(value, -1, 1, 0.05);
							if (isPanelMode()) {
								await updateProfile(modelId, { panelLayout: { ...cur.profile.panelLayout, offsetX: snapped } });
							} else {
								await updateProfile(modelId, { petLayout: { ...cur.profile.petLayout, offsetX: snapped } });
							}
						},
					},
					{ signal: subSignal },
				);

				const offsetYRow = createSettingRow(doc, st.offsetYLabel, st.offsetRangeHint);
				modelMountHost.appendChild(offsetYRow.row);
				const initOffsetY = snapToStep(activeLayout(model).offsetY, -1, 1, 0.05);
				const offsetYSlider = ctx.ui.mountSlider(
					offsetYRow.control,
					{
						label: st.offsetYLabel,
						value: initOffsetY,
						min: -1,
						max: 1,
						step: 0.05,
						display: initOffsetY.toFixed(2),
						showLabel: true,
						onChange: async (value) => {
							const cur = store.activeModel;
							if (!cur || cur.id !== modelId) return;
							const snapped = snapToStep(value, -1, 1, 0.05);
							if (isPanelMode()) {
								await updateProfile(modelId, { panelLayout: { ...cur.profile.panelLayout, offsetY: snapped } });
							} else {
								await updateProfile(modelId, { petLayout: { ...cur.profile.petLayout, offsetY: snapped } });
							}
						},
					},
					{ signal: subSignal },
				);

				const resetLayoutRow = createSettingRow(doc, st.resetLayoutLabel, st.resetLayoutHint, true);
				modelMountHost.appendChild(resetLayoutRow.row);
				ctx.ui.mountButton(
					resetLayoutRow.control,
					{
						label: st.resetLayoutBtn,
						variant: "outline",
						size: "sm",
						onClick: async () => {
							await updateProfile(modelId, {
								petLayout: {
									scale: 1,
									offsetX: 0,
									offsetY: 0,
									x: -1,
									y: -1,
									width: 280,
									height: 360,
								},
								panelLayout: {
									scale: 1,
									offsetX: 0,
									offsetY: 0,
								},
							});
						},
					},
					{ signal: subSignal },
				);

				// 5.3 Facing Preference
				const facingRow = createSettingRow(doc, st.facingLabel, st.facingHint);
				modelMountHost.appendChild(facingRow.row);
				const facingSelect = ctx.ui.mountSelect(
					facingRow.control,
					{
						label: st.facingLabel,
						value: model.profile.facing,
						options: [
							{ value: "C", label: st.facingC },
							{ value: "auto", label: st.facingAuto },
							{ value: "L", label: st.facingL },
							{ value: "R", label: st.facingR },
						],
						onChange: async (value) => {
							await updateProfile(modelId, { facing: value as FacingPreference });
						},
					},
					{ signal: subSignal },
				);

				// 5.4 Persona & Mood Tool toggles
				const personaToggleRow = createSettingRow(doc, st.personaToggleLabel, st.personaToggleHint, true);
				modelMountHost.appendChild(personaToggleRow.row);
				const personaToggle = ctx.ui.mountToggle(
					personaToggleRow.control,
					{
						label: st.personaToggleLabel,
						checked: model.profile.personaEnabled,
						onChange: async (checked) => {
							await updateProfile(modelId, { personaEnabled: checked });
						},
					},
					{ signal: subSignal },
				);

				const moodToolRow = createSettingRow(doc, st.moodToolLabel, st.moodToolHint, true);
				modelMountHost.appendChild(moodToolRow.row);
				const moodToolToggle = ctx.ui.mountToggle(
					moodToolRow.control,
					{
						label: st.moodToolLabel,
						checked: model.profile.moodToolEnabled,
						onChange: async (checked) => {
							await updateProfile(modelId, { moodToolEnabled: checked });
						},
					},
					{ signal: subSignal },
				);

				// 5.5 Persona Prompt Textarea + Save
				const personaCol = doc.createElement("div");
				personaCol.className = "lh-l2d-row-col";
				const personaLbl = doc.createElement("span");
				personaLbl.className = "lh-l2d-label";
				personaLbl.textContent = st.personaPromptTitle;
				const personaHint = doc.createElement("span");
				personaHint.className = "lh-l2d-hint";
				personaHint.textContent = st.personaPromptHint;
				personaCol.appendChild(personaLbl);
				personaCol.appendChild(personaHint);

				const personaAreaHost = doc.createElement("div");
				personaCol.appendChild(personaAreaHost);
				const personaTextarea = ctx.ui.mountTextarea(
					personaAreaHost,
					{
						label: st.personaPromptTitle,
						value: personaPromptDraft,
						rows: 6,
						placeholder: st.personaPromptPlaceholder,
						onChange: (val) => {
							personaPromptDraft = val;
							personaTextarea.update({ value: val });
						},
					},
					{ signal: subSignal },
				);

				const personaActions = doc.createElement("div");
				personaActions.className = "lh-l2d-btn-group";
				const personaSaveHost = doc.createElement("div");
				const personaStatus = doc.createElement("span");
				personaStatus.className = "lh-l2d-status-note";
				personaActions.appendChild(personaSaveHost);
				personaActions.appendChild(personaStatus);
				personaCol.appendChild(personaActions);

				ctx.ui.mountButton(
					personaSaveHost,
					{
						label: st.savePersona,
						variant: "default",
						size: "sm",
						onClick: async () => {
							await updateProfile(modelId, { personaPrompt: personaPromptDraft });
							personaStatus.textContent = st.personaSaved;
							personaStatus.className = "lh-l2d-status-note is-ok";
							setTimeout(() => {
								if (!subSignal.aborted) personaStatus.textContent = "";
							}, 2000);
						},
					},
					{ signal: subSignal },
				);
				modelMountHost.appendChild(personaCol);

				// 5.6 Disclosure: Speech Bubble Lines Customization
				const bubbleInputs = new Map<
					Exclude<keyof BubbleTemplates, "tapLines">,
					ReturnType<typeof ctx.ui.mountInput>
				>();
				let tapLinesArea: ReturnType<typeof ctx.ui.mountTextarea> | null = null;
				let presetSelect: ReturnType<typeof ctx.ui.mountSelect> | null = null;

				const bubbleDisclosureHost = doc.createElement("div");
				modelMountHost.appendChild(bubbleDisclosureHost);
				const bubbleDisclosure = ctx.ui.mountDisclosure(
					bubbleDisclosureHost,
					{
						label: st.bubbleCustomDisclosure,
						expanded: bubbleCustomExpanded,
						onChange: (expanded) => {
							bubbleCustomExpanded = expanded;
							bubbleDisclosure.update({ expanded });
						},
						content: (inner, innerSignal) => {
							bubbleInputs.clear();
							tapLinesArea = null;
							presetSelect = null;

							const body = doc.createElement("div");
							body.className = "lh-l2d-disclosure-body";
							inner.appendChild(body);

							const presetRow = createSettingRow(doc, st.presetLabel, st.presetHint);
							body.appendChild(presetRow.row);
							const presetGroup = doc.createElement("div");
							presetGroup.className = "lh-l2d-btn-group";
							presetRow.control.appendChild(presetGroup);

							const presetSelectSlot = doc.createElement("div");
							const presetApplySlot = doc.createElement("div");
							presetGroup.appendChild(presetSelectSlot);
							presetGroup.appendChild(presetApplySlot);

							presetSelect = ctx.ui.mountSelect(
								presetSelectSlot,
								{
									label: st.presetLabel,
									value: bubblePresetDraft,
									options: BUBBLE_PRESET_IDS.map((id) => ({
										value: id,
										label: t.bubblePresets[id].label,
									})),
									onChange: (val) => {
										bubblePresetDraft = val as BubblePresetId;
										presetSelect?.update({ value: val });
									},
								},
								{ signal: innerSignal },
							);

							const bubbleStatus = doc.createElement("span");
							bubbleStatus.className = "lh-l2d-status-note";

							ctx.ui.mountButton(
								presetApplySlot,
								{
									label: st.applyPreset,
									variant: "outline",
									size: "sm",
									onClick: async () => {
										const presetTemplates = { ...t.bubblePresets[bubblePresetDraft].templates };
										bubbleTemplatesDraft = presetTemplates;
										for (const f of st.bubbleTemplateFields) {
											bubbleInputs.get(f.key)?.update({ value: presetTemplates[f.key] });
										}
										tapLinesArea?.update({ value: presetTemplates.tapLines });
										await updateProfile(modelId, {
											bubblePreset: bubblePresetDraft,
											bubbleTemplates: presetTemplates,
										});
										bubbleStatus.textContent = st.presetApplied(t.bubblePresets[bubblePresetDraft].label);
										bubbleStatus.className = "lh-l2d-status-note is-ok";
									},
								},
								{ signal: innerSignal },
							);

							for (const field of st.bubbleTemplateFields) {
								const col = doc.createElement("div");
								col.className = "lh-l2d-row-col";
								const lbl = doc.createElement("span");
								lbl.className = "lh-l2d-label";
								lbl.textContent = field.label;
								const hint = doc.createElement("span");
								hint.className = "lh-l2d-hint";
								hint.textContent = field.hint;
								const inputSlot = doc.createElement("div");
								col.appendChild(lbl);
								col.appendChild(hint);
								col.appendChild(inputSlot);
								body.appendChild(col);

								const handle = ctx.ui.mountInput(
									inputSlot,
									{
										label: field.label,
										value: bubbleTemplatesDraft[field.key],
										onChange: (val) => {
											bubbleTemplatesDraft = { ...bubbleTemplatesDraft, [field.key]: val };
											handle.update({ value: val });
										},
									},
									{ signal: innerSignal },
								);
								bubbleInputs.set(field.key, handle);
							}

							const tapCol = doc.createElement("div");
							tapCol.className = "lh-l2d-row-col";
							const tapLbl = doc.createElement("span");
							tapLbl.className = "lh-l2d-label";
							tapLbl.textContent = st.tapLinesLabel;
							const tapSlot = doc.createElement("div");
							tapCol.appendChild(tapLbl);
							tapCol.appendChild(tapSlot);
							body.appendChild(tapCol);

							tapLinesArea = ctx.ui.mountTextarea(
								tapSlot,
								{
									label: st.tapLinesLabel,
									value: bubbleTemplatesDraft.tapLines,
									rows: 4,
									onChange: (val) => {
										bubbleTemplatesDraft = { ...bubbleTemplatesDraft, tapLines: val };
										tapLinesArea?.update({ value: val });
									},
								},
								{ signal: innerSignal },
							);

							const saveRow = doc.createElement("div");
							saveRow.className = "lh-l2d-btn-group";
							const saveBtnSlot = doc.createElement("div");
							saveRow.appendChild(saveBtnSlot);
							saveRow.appendChild(bubbleStatus);
							body.appendChild(saveRow);

							ctx.ui.mountButton(
								saveBtnSlot,
								{
									label: st.saveBubbles,
									variant: "default",
									size: "sm",
									onClick: async () => {
										await updateProfile(modelId, {
											bubblePreset: bubblePresetDraft,
											bubbleTemplates: { ...bubbleTemplatesDraft },
										});
										bubbleStatus.textContent = st.bubblesSaved;
										bubbleStatus.className = "lh-l2d-status-note is-ok";
										setTimeout(() => {
											if (!innerSignal.aborted) bubbleStatus.textContent = "";
										}, 2000);
									},
								},
								{ signal: innerSignal },
							);

							return () => {
								bubbleInputs.clear();
								tapLinesArea = null;
								presetSelect = null;
							};
						},
					},
					{ signal: subSignal },
				);

				// 5.7 Disclosure: Model Diagnostics & Mood Bindings
				const motionSelects = new Map<MoodId, ReturnType<typeof ctx.ui.mountSelect>>();
				const exprSelects = new Map<MoodId, ReturnType<typeof ctx.ui.mountSelect>>();

				const healthDisclosureHost = doc.createElement("div");
				modelMountHost.appendChild(healthDisclosureHost);
				const healthDisclosure = ctx.ui.mountDisclosure(
					healthDisclosureHost,
					{
						label: st.healthDisclosure,
						expanded: modelHealthExpanded,
						onChange: (expanded) => {
							modelHealthExpanded = expanded;
							healthDisclosure.update({ expanded });
						},
						content: (inner, innerSignal) => {
							motionSelects.clear();
							exprSelects.clear();

							const body = doc.createElement("div");
							body.className = "lh-l2d-disclosure-body";
							inner.appendChild(body);

							const curModel = store.models.find((m) => m.id === modelId) ?? model;
							const cap = curModel.capabilities;

							const badgesRow = doc.createElement("div");
							badgesRow.className = "lh-l2d-badges";
							body.appendChild(badgesRow);

							const badgeSpecs: Array<{ text: string; color?: string }> = [
								{ text: st.badgeMoc(cap.mocVersion), color: "#6366f1" },
								{ text: st.badgeTextures(cap.textureCount), color: cap.textureCount > 0 ? "#10b981" : "#ef4444" },
								{ text: cap.hasPhysics ? st.badgePhysicsOn : st.badgePhysicsOff, color: cap.hasPhysics ? "#10b981" : undefined },
								{ text: cap.hasEyeBlink ? st.badgeBlinkOn : st.badgeBlinkOff, color: cap.hasEyeBlink ? "#10b981" : undefined },
								{ text: cap.hasLipSync ? st.badgeLipOn : st.badgeLipOff, color: cap.hasLipSync ? "#10b981" : undefined },
								{ text: st.badgeMotions(cap.motionCount) },
								{ text: st.badgeExpressions(cap.expressionCount) },
							];
							if (cap.hasDirectionalMotions) {
								badgeSpecs.push({ text: st.badgeDirectional, color: "#ec4899" });
							}

							for (const spec of badgeSpecs) {
								const slot = doc.createElement("span");
								badgesRow.appendChild(slot);
								ctx.ui.mountBadge(slot, spec, { signal: innerSignal });
							}

							const motionOptions: PluginSelectOption[] = [
								{ value: "", label: st.noMotionOption },
								...cap.motions.map((m) => ({ value: m, label: m })),
							];
							const exprOptions: PluginSelectOption[] = [
								{ value: "", label: st.noExpressionOption },
								...cap.expressions.map((e) => ({ value: e, label: e })),
							];

							const table = doc.createElement("div");
							table.className = "lh-l2d-mood-table";
							body.appendChild(table);

							const updateMoodBinding = async (mood: MoodId, patch: Partial<MoodBinding>): Promise<void> => {
								const latest = store.models.find((m) => m.id === modelId);
								if (!latest) return;
								const prev = latest.profile.moodBindings[mood] ?? {};
								const nextBinding: MoodBinding = {
									motion: "motion" in patch ? patch.motion : prev.motion,
									expression: "expression" in patch ? patch.expression : prev.expression,
								};
								await updateProfile(modelId, {
									moodBindings: {
										...latest.profile.moodBindings,
										[mood]: nextBinding,
									},
								});
							};

							for (const mood of MOOD_IDS) {
								const rowEl = doc.createElement("div");
								rowEl.className = "lh-l2d-mood-row";
								table.appendChild(rowEl);

								const mLbl = t.moodLabels[mood];
								const moodLabel = doc.createElement("span");
								moodLabel.className = "lh-l2d-label";
								moodLabel.textContent = mLbl;
								rowEl.appendChild(moodLabel);

								const motionSlot = doc.createElement("div");
								const exprSlot = doc.createElement("div");
								const testSlot = doc.createElement("div");
								rowEl.appendChild(motionSlot);
								rowEl.appendChild(exprSlot);
								rowEl.appendChild(testSlot);

								const binding = curModel.profile.moodBindings[mood];

								const mSelect = ctx.ui.mountSelect(
									motionSlot,
									{
										label: st.moodMotionAria(mLbl),
										value: binding?.motion ?? "",
										options: motionOptions,
										onChange: async (val) => {
											await updateMoodBinding(mood, { motion: val || undefined });
										},
									},
									{ signal: innerSignal },
								);
								motionSelects.set(mood, mSelect);

								const eSelect = ctx.ui.mountSelect(
									exprSlot,
									{
										label: st.moodExprAria(mLbl),
										value: binding?.expression ?? "",
										options: exprOptions,
										onChange: async (val) => {
											await updateMoodBinding(mood, { expression: val || undefined });
										},
									},
									{ signal: innerSignal },
								);
								exprSelects.set(mood, eSelect);

								ctx.ui.mountButton(
									testSlot,
									{
										label: st.previewBtn,
										variant: "outline",
										size: "xs",
										onClick: () => {
											const latest = store.models.find((m) => m.id === modelId);
											const b = latest?.profile.moodBindings[mood];
											stage.previewMood(mood, b);
										},
									},
									{ signal: innerSignal },
								);
							}

							const resetActions = doc.createElement("div");
							resetActions.className = "lh-l2d-btn-group";
							const resetSlot = doc.createElement("div");
							const resetStatus = doc.createElement("span");
							resetStatus.className = "lh-l2d-status-note";
							resetActions.appendChild(resetSlot);
							resetActions.appendChild(resetStatus);
							body.appendChild(resetActions);

							ctx.ui.mountButton(
								resetSlot,
								{
									label: st.autoRemapBtn,
									variant: "outline",
									size: "sm",
									onClick: async () => {
										const next = await ctx.call<BackendState>("resetMoodBindings", { modelId });
										if (!innerSignal.aborted) {
											store.applyBackendState(next);
											resetStatus.textContent = st.autoRemapDone;
											resetStatus.className = "lh-l2d-status-note is-ok";
										}
									},
								},
								{ signal: innerSignal },
							);

							return () => {
								motionSelects.clear();
								exprSelects.clear();
							};
						},
					},
					{ signal: subSignal },
				);

				modelSectionSync = (freshModel: ModelSummary) => {
					if (subSignal.aborted) return;
					const lay = activeLayout(freshModel);
					const nextScale = snapToStep(lay.scale, 0.4, 2.5, 0.05);
					const nextOffX = snapToStep(lay.offsetX, -1, 1, 0.05);
					const nextOffY = snapToStep(lay.offsetY, -1, 1, 0.05);
					framingCtrl.update({ value: freshModel.profile.framing });
					scaleSlider.update({ value: nextScale, display: `${nextScale.toFixed(2)}×` });
					offsetXSlider.update({ value: nextOffX, display: nextOffX.toFixed(2) });
					offsetYSlider.update({ value: nextOffY, display: nextOffY.toFixed(2) });
					facingSelect.update({ value: freshModel.profile.facing });
					personaToggle.update({ checked: freshModel.profile.personaEnabled });
					moodToolToggle.update({ checked: freshModel.profile.moodToolEnabled });

					for (const mood of MOOD_IDS) {
						const b = freshModel.profile.moodBindings[mood];
						motionSelects.get(mood)?.update({ value: b?.motion ?? "" });
						exprSelects.get(mood)?.update({ value: b?.expression ?? "" });
					}
				};
			};

			// =========================================================================
			// Section 6: Non-Conflicting 10-voice.md Guide
			// =========================================================================
			const sec6 = createSection(doc, st.sec6Title, st.sec6Desc);
			root.appendChild(sec6.root);

			const templatePre = doc.createElement("pre");
			templatePre.className = "lh-l2d-code-preview";
			templatePre.textContent = NON_CONFLICT_VOICE_TEMPLATE;
			sec6.body.appendChild(templatePre);

			const copyRow = doc.createElement("div");
			copyRow.className = "lh-l2d-btn-group";
			const copyBtnSlot = doc.createElement("div");
			const copyStatus = doc.createElement("span");
			copyStatus.className = "lh-l2d-status-note";
			copyRow.appendChild(copyBtnSlot);
			copyRow.appendChild(copyStatus);
			sec6.body.appendChild(copyRow);

			const copyBtn = ctx.ui.mountButton(
				copyBtnSlot,
				{
					label: st.copyVoiceBtn,
					variant: "outline",
					size: "sm",
					onClick: async () => {
						const ok = await copyTextToClipboard(NON_CONFLICT_VOICE_TEMPLATE);
						if (signal.aborted) return;
						if (ok) {
							copyBtn.update({ label: st.copiedBtn });
							copyStatus.textContent = st.copyVoiceOk;
							copyStatus.className = "lh-l2d-status-note is-ok";
							setTimeout(() => {
								if (!signal.aborted) {
									copyBtn.update({ label: st.copyVoiceBtn });
								}
							}, 2000);
						} else {
							copyStatus.textContent = st.copyVoiceFail;
							copyStatus.className = "lh-l2d-status-note is-error";
						}
					},
				},
				{ signal },
			);

			syncCurrentTree = () => {
				if (signal.aborted) return;
				const s = store.settings;

				uiLangCtrl.update({ value: s.uiLanguage });
				modelSelect.update({
					value: store.activeModelId ?? "",
					options: buildModelOptions(),
					disabled: store.models.length === 0,
				});
				dirHint.textContent = store.modelsDir ? st.modelsDirPrefix(store.modelsDir) : "";

				displayModeCtrl.update({ value: s.displayMode });
				autoPauseToggle.update({ checked: s.autoPauseHidden });
				maxFpsSelect.update({ value: String(s.maxFps) });
				mouseTrackingToggle.update({ checked: s.mouseTracking });
				const nextBright = snapToStep(Math.round(s.modelBrightness * 100), 60, 110, 2);
				brightnessSlider.update({ value: nextBright, display: `${nextBright}%` });
				shadowToggle.update({ checked: s.dropShadow });
				clickToggle.update({ checked: s.clickInteraction });
				lipSyncToggle.update({ checked: s.streamingLipSync });

				eventReactToggle.update({ checked: s.eventReactions });
				bubblesToggle.update({ checked: s.bubblesEnabled });
				const nextDur = snapToStep(s.bubbleDurationSec, 2, 10, 1);
				durationSlider.update({ value: nextDur, display: `${nextDur}s` });
				focusSelect.update({ value: String(s.focusReminderMinutes) });

				for (const key of BUBBLE_EVENT_KEYS) {
					bubbleEventCheckboxes.get(key)?.update({ checked: s.bubbleEvents[key] });
				}

				cardsToggle.update({ checked: s.cardsEnabled });
				cardStyleCtrl.update({ value: s.cardDisplayStyle });
				const nextIllus = snapToStep(s.illustrationSize, 100, 340, 10);
				const nextAvatar = snapToStep(s.cardAvatarSize, 48, 140, 4);
				illusSizeSlider.update({ value: nextIllus, display: `${nextIllus}px` });
				avatarSizeSlider.update({ value: nextAvatar, display: `${nextAvatar}px` });
				densityCtrl.update({ value: s.cardDensity });
				progressSelect.update({ value: s.cardProgressSource });
				avatarPrioritySelect.update({ value: s.cardAvatarPriority });

				const active = store.activeModel;
				const capKey = active
					? `${active.capabilities.motions.join("|")}::${active.capabilities.expressions.join("|")}`
					: "";

				if ((active?.id ?? null) !== mountedModelId || capKey !== mountedModelCapKey) {
					mountPerModelSection(active);
				} else if (active && modelSectionSync) {
					modelSectionSync(active);
				}
			};

			syncCurrentTree();
		};

		const syncOrRemount = (): void => {
			if (parentSignal.aborted) return;
			const nextLang = resolveUiLanguage(store.settings.uiLanguage);
			if (nextLang !== mountedLang) {
				mountSettingsTree(nextLang);
			} else {
				syncCurrentTree?.();
			}
		};

		syncOrRemount();
		const unsubStore = store.subscribe(syncOrRemount);

		return () => {
			unsubStore();
			if (treeController) {
				treeController.abort();
				treeController = null;
			}
		};
	});
}
