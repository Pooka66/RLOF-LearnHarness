import { ensureCubismCore } from "../live2d/core-loader.ts";
import {
	invalidateModelAvatars,
	populateCustomAvatars,
	populateFromController,
} from "../live2d/avatar-cache.ts";
import type { FacingSide, Live2DController } from "../live2d/cubism-engine.ts";
import type {
	PluginFrontendContext,
	PluginSidePanelContext,
	PluginSidePanelRegistration,
} from "learnharness-plugin-api";
import {
	BUBBLE_PRESETS,
	type CompanionBundleFile,
	type CompanionModelBundle,
	type CompanionModelManifest,
	type DisplayMode,
	type FramingMode,
	type ModelFileChunkResponse,
	type ModelSummary,
	type MoodBinding,
	type MoodId,
	type PetLayout,
} from "../shared/contract.ts";
import { getStringsForSetting, resolveUiLanguage, type ResolvedLanguage } from "../shared/i18n.ts";
import type { StageDriver } from "./event-director.ts";
import type { BackendState, CompanionStore } from "./store.ts";

const TAP_MOODS: readonly MoodId[] = ["happy", "surprised", "encourage"];
const PANEL_QUICK_MOOD_IDS: readonly ("idle" | "happy" | "thinking" | "encourage" | "surprised")[] = [
	"idle",
	"happy",
	"thinking",
	"encourage",
	"surprised",
];

const FRAMING_CYCLE: readonly FramingMode[] = ["half", "bust", "full"];

function clamp(v: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, v));
}

function moodBindingSignature(model: ModelSummary, brightness: number): string {
	return `${model.profile.facing}|${brightness.toFixed(2)}|${JSON.stringify(model.profile.moodBindings)}`;
}

export class StageHost implements StageDriver {
	private readonly ctx: PluginFrontendContext;
	private readonly store: CompanionStore;
	private readonly sidePanelReg: PluginSidePanelRegistration;

	private controller: Live2DController | null = null;
	private activeCanvas: HTMLCanvasElement | null = null;
	private loadedModelId: string | null = null;
	private loadedBundle: CompanionModelBundle | null = null;
	private loadedBindingSig = "";
	private loadToken = 0;

	// Mode C (pet) DOM state
	private petHostEl: HTMLElement | null = null;
	private petStageEl: HTMLElement | null = null;
	private petCanvasEl: HTMLCanvasElement | null = null;
	private petBubbleEl: HTMLElement | null = null;
	private petErrorEl: HTMLElement | null = null;
	private petFramingBtnEl: HTMLButtonElement | null = null;
	private petDockBtnEl: HTMLButtonElement | null = null;
	private petHideBtnEl: HTMLButtonElement | null = null;
	private petSettingsBtnEl: HTMLButtonElement | null = null;
	private petResetBtnEl: HTMLButtonElement | null = null;
	private petCleanupFns: Array<() => void> = [];
	private petInteracting = false;
	private petLastHitTestMs = 0;
	private petHoverGraceTimer: ReturnType<typeof setTimeout> | null = null;

	// Mode A (panel) DOM state
	private panelContainer: HTMLElement | null = null;
	private panelStageEl: HTMLElement | null = null;
	private panelBubbleEl: HTMLElement | null = null;
	private panelCanvasEl: HTMLCanvasElement | null = null;
	private panelErrorEl: HTMLElement | null = null;
	private panelResizeObserver: ResizeObserver | null = null;
	private panelMountedModelId: string | null = "__none__";
	private panelMountedMode: DisplayMode | null = null;
	private panelMountedLang: ResolvedLanguage | null = null;

	// Bubble timer & state
	private bubbleHideTimer: ReturnType<typeof setTimeout> | null = null;
	private currentBubbleText = "";

	// Debounced layout persistence
	private layoutSaveTimer: ReturnType<typeof setTimeout> | null = null;
	private pendingPetPatch: Partial<PetLayout> | null = null;

	// Speaking / tap / mode tracking
	private isSpeaking = false;
	private tapIndex = 0;
	private lastDisplayMode: DisplayMode;
	private disposed = false;

	private readonly onPointerMoveBound: (e: PointerEvent) => void;
	private readonly onVisibilityChangeBound: () => void;
	private readonly onWindowResizeBound: () => void;
	private unsubStore: (() => void) | null = null;

	constructor(ctx: PluginFrontendContext, store: CompanionStore) {
		this.ctx = ctx;
		this.store = store;
		this.lastDisplayMode = store.settings.displayMode;

		this.onPointerMoveBound = (e) => this.handleGlobalPointerMove(e);
		this.onVisibilityChangeBound = () => this.applyPauseState();
		this.onWindowResizeBound = () => this.clampPetIntoViewport();

		if (typeof window !== "undefined") {
			window.addEventListener("pointermove", this.onPointerMoveBound, { passive: true });
			window.addEventListener("resize", this.onWindowResizeBound, { passive: true });
		}
		if (typeof document !== "undefined") {
			document.addEventListener("visibilitychange", this.onVisibilityChangeBound);
		}

		this.sidePanelReg = this.ctx.registerSidePanel({
			id: "live2d-stage",
			title: getStringsForSetting(store.settings.uiLanguage).sidePanelTitle,
			mount: (container, panelCtx) => this.mountSidePanel(container, panelCtx),
		});

		this.unsubStore = this.store.subscribe(() => {
			this.syncFromStore();
		});

		this.syncFromStore();
	}

	private async switchDisplayMode(mode: DisplayMode): Promise<void> {
		try {
			const next = await this.ctx.call<BackendState>("updateGlobalSettings", { displayMode: mode });
			if (!this.disposed && !this.ctx.signal.aborted) {
				this.store.applyBackendState(next);
			}
		} catch {
			// ignore if deactivated
		}
	}

	openSidePanel(): void {
		if (this.disposed || this.ctx.signal.aborted) return;
		try {
			this.sidePanelReg.open();
		} catch {
			// Host may not have an active page surface yet (e.g. settings view)
		}
	}

	private computePreferredSide(mode: "pet" | "panel"): FacingSide {
		if (mode === "panel") return "right";
		if (!this.petHostEl || typeof window === "undefined") return "right";
		const rect = this.petHostEl.getBoundingClientRect();
		const cx = rect.left + rect.width * 0.5;
		if (cx < window.innerWidth * 0.4) return "left";
		if (cx > window.innerWidth * 0.6) return "right";
		return "center";
	}

	private resizeActiveController(): void {
		if (!this.controller || !this.activeCanvas) return;
		const rect = this.activeCanvas.getBoundingClientRect();
		const w = rect.width > 0 ? rect.width : this.petHostEl?.offsetWidth ?? this.panelStageEl?.clientWidth ?? 280;
		const h = rect.height > 0 ? rect.height : this.petHostEl?.offsetHeight ?? this.panelStageEl?.clientHeight ?? 360;
		this.controller.resize(w, h);
	}

	syncFromStore(): void {
		if (this.disposed || this.ctx.signal.aborted) return;

		const { settings, activeModel } = this.store;
		const mode = settings.displayMode;
		const modeChanged = mode !== this.lastDisplayMode;
		this.lastDisplayMode = mode;

		if (mode === "hidden") {
			this.unmountPetOverlay();
			this.disposeController();
			if (this.panelContainer) {
				this.renderSidePanelContent();
			}
			return;
		}

		if (mode === "pet") {
			if (!activeModel) {
				// Stay completely invisible in pet mode when no model is installed
				this.unmountPetOverlay();
				this.disposeController();
			} else {
				this.ensurePetOverlayMounted();
				this.applyPetOverlayRect(activeModel.profile.petLayout);
				if (this.petCanvasEl) {
					void this.ensureModelLoadedOnCanvas(this.petCanvasEl, activeModel, "pet");
				}
			}
			if (this.panelContainer) {
				this.renderSidePanelContent();
			}
			return;
		}

		// mode === "panel"
		this.unmountPetOverlay();
		if (modeChanged) {
			this.openSidePanel();
		}
		if (this.panelContainer) {
			this.renderSidePanelContent();
			if (activeModel && this.panelCanvasEl) {
				void this.ensureModelLoadedOnCanvas(this.panelCanvasEl, activeModel, "panel");
			} else {
				this.disposeController();
			}
		} else {
			// Side panel is not currently mounted in DOM -> release pet WebGL cleanly
			this.disposeController();
		}
	}

	// =========================================================================
	// Mode C: Floating Transparent Pet Overlay
	// =========================================================================
	private async cycleActiveFraming(): Promise<void> {
		const active = this.store.activeModel;
		if (!active) return;
		const idx = FRAMING_CYCLE.indexOf(active.profile.framing);
		const nextFraming = FRAMING_CYCLE[(idx + 1) % FRAMING_CYCLE.length] ?? "half";
		try {
			const next = await this.ctx.call<BackendState>("updateModelProfile", {
				modelId: active.id,
				patch: { framing: nextFraming },
			});
			if (!this.disposed && !this.ctx.signal.aborted) {
				this.store.applyBackendState(next);
			}
		} catch {
			// ignore
		}
	}

	private applyCanvasVisualDecor(): void {
		const shadowOn = this.store.settings.dropShadow;
		const t = getStringsForSetting(this.store.settings.uiLanguage);
		for (const c of [this.petCanvasEl, this.panelCanvasEl]) {
			if (c) c.classList.toggle("has-shadow", shadowOn);
		}
		if (this.petFramingBtnEl && this.store.activeModel) {
			this.petFramingBtnEl.textContent = t.framingLabels[this.store.activeModel.profile.framing];
			this.petFramingBtnEl.title = t.petToolbar.framingTitle;
		}
		if (this.petDockBtnEl) {
			this.petDockBtnEl.textContent = t.petToolbar.dock;
			this.petDockBtnEl.title = t.petToolbar.dockTitle;
		}
		if (this.petHideBtnEl) {
			this.petHideBtnEl.textContent = t.petToolbar.hide;
			this.petHideBtnEl.title = t.petToolbar.hideTitle;
		}
		if (this.petSettingsBtnEl) {
			this.petSettingsBtnEl.textContent = t.petToolbar.settings;
			this.petSettingsBtnEl.title = t.petToolbar.settingsTitle;
		}
		if (this.petResetBtnEl) {
			this.petResetBtnEl.textContent = t.petToolbar.reset;
			this.petResetBtnEl.title = t.petToolbar.resetTitle;
		}
	}

	private ensurePetOverlayMounted(): void {
		if (this.petHostEl || typeof document === "undefined") return;

		const host = document.createElement("div");
		host.className = "lh-l2d-pet-host";

		const bubble = document.createElement("div");
		bubble.className = "lh-l2d-bubble lh-l2d-bubble--pet";
		bubble.setAttribute("role", "status");
		bubble.addEventListener("click", () => this.hideBubble());
		host.appendChild(bubble);

		const stage = document.createElement("div");
		stage.className = "lh-l2d-pet-stage";
		host.appendChild(stage);

		const canvas = document.createElement("canvas");
		canvas.className = "lh-l2d-canvas";
		canvas.style.pointerEvents = "none";
		stage.appendChild(canvas);

		// Minimal hover toolbar
		const toolbar = document.createElement("div");
		toolbar.className = "lh-l2d-pet-toolbar";
		stage.appendChild(toolbar);

		const addToolbarBtn = (label: string, title: string, onClick: () => void): HTMLButtonElement => {
			const btn = document.createElement("button");
			btn.type = "button";
			btn.className = "lh-l2d-mini-btn";
			btn.textContent = label;
			btn.title = title;
			btn.addEventListener("click", (e) => {
				e.stopPropagation();
				onClick();
			});
			toolbar.appendChild(btn);
			return btn;
		};

		const t = getStringsForSetting(this.store.settings.uiLanguage);
		const initialFraming = this.store.activeModel?.profile.framing ?? "half";
		const framingBtn = addToolbarBtn(
			t.framingLabels[initialFraming],
			t.petToolbar.framingTitle,
			() => {
				void this.cycleActiveFraming();
			},
		);
		const dockBtn = addToolbarBtn(t.petToolbar.dock, t.petToolbar.dockTitle, () => {
			void this.switchDisplayMode("panel");
		});
		const hideBtn = addToolbarBtn(t.petToolbar.hide, t.petToolbar.hideTitle, () => {
			void this.switchDisplayMode("hidden");
		});
		const settingsBtn = addToolbarBtn(t.petToolbar.settings, t.petToolbar.settingsTitle, () => {
			this.ctx.app.openSettings();
		});
		const resetBtn = addToolbarBtn(t.petToolbar.reset, t.petToolbar.resetTitle, () => {
			void this.resetActivePetLayout();
		});

		// Four-corner free resize handles
		const corners: ReadonlyArray<{ key: "nw" | "ne" | "sw" | "se"; title: string }> = [
			{ key: "nw", title: t.petToolbar.resizeCorners.nw },
			{ key: "ne", title: t.petToolbar.resizeCorners.ne },
			{ key: "sw", title: t.petToolbar.resizeCorners.sw },
			{ key: "se", title: t.petToolbar.resizeCorners.se },
		];
		const handleCleanups: Array<() => void> = [];

		for (const corner of corners) {
			const handle = document.createElement("div");
			handle.className = `lh-l2d-pet-resize lh-l2d-pet-resize--${corner.key}`;
			handle.title = corner.title;
			stage.appendChild(handle);

			let resizing = false;
			let resizePointerId: number | null = null;
			let rStartX = 0;
			let rStartY = 0;
			let rOrigW = 280;
			let rOrigH = 360;
			let rOrigLeft = 0;
			let rOrigTop = 0;

			const onResizeDown = (e: PointerEvent): void => {
				if (e.button !== 0) return;
				e.stopPropagation();
				resizing = true;
				this.petInteracting = true;
				resizePointerId = e.pointerId;
				rStartX = e.clientX;
				rStartY = e.clientY;
				const rect = host.getBoundingClientRect();
				rOrigW = rect.width || 280;
				rOrigH = rect.height || 360;
				rOrigLeft = rect.left;
				rOrigTop = rect.top;
				stage.classList.add("is-hover-ui");
				handle.setPointerCapture(e.pointerId);
			};

			const onResizeMove = (e: PointerEvent): void => {
				if (!resizing || e.pointerId !== resizePointerId) return;
				const dx = e.clientX - rStartX;
				const dy = e.clientY - rStartY;

				let nextW = rOrigW;
				let nextH = rOrigH;
				let nextLeft = rOrigLeft;
				let nextTop = rOrigTop;

				if (corner.key === "se" || corner.key === "ne") {
					nextW = Math.round(clamp(rOrigW + dx, 160, 640));
				} else {
					nextW = Math.round(clamp(rOrigW - dx, 160, 640));
					nextLeft = Math.round(clamp(rOrigLeft + (rOrigW - nextW), 8, window.innerWidth - nextW - 8));
				}

				if (corner.key === "se" || corner.key === "sw") {
					nextH = Math.round(clamp(rOrigH + dy, 200, 820));
				} else {
					nextH = Math.round(clamp(rOrigH - dy, 200, 820));
					nextTop = Math.round(clamp(rOrigTop + (rOrigH - nextH), 8, window.innerHeight - nextH - 8));
				}

				host.style.width = `${nextW}px`;
				host.style.height = `${nextH}px`;
				host.style.left = `${nextLeft}px`;
				host.style.top = `${nextTop}px`;
				this.controller?.resize(nextW, nextH);
			};

			const onResizeUp = (e: PointerEvent): void => {
				if (!resizing || e.pointerId !== resizePointerId) return;
				resizing = false;
				this.petInteracting = false;
				resizePointerId = null;
				if (handle.hasPointerCapture(e.pointerId)) {
					handle.releasePointerCapture(e.pointerId);
				}
				const rect = host.getBoundingClientRect();
				const finalW = Math.round(clamp(rect.width, 160, 640));
				const finalH = Math.round(clamp(rect.height, 200, 820));
				this.controller?.resize(finalW, finalH);
				this.queuePetLayoutSave({
					width: finalW,
					height: finalH,
					x: Math.round(rect.left),
					y: Math.round(rect.top),
				});
			};

			handle.addEventListener("pointerdown", onResizeDown);
			handle.addEventListener("pointermove", onResizeMove);
			handle.addEventListener("pointerup", onResizeUp);
			handle.addEventListener("pointercancel", onResizeUp);

			handleCleanups.push(() => {
				handle.removeEventListener("pointerdown", onResizeDown);
				handle.removeEventListener("pointermove", onResizeMove);
				handle.removeEventListener("pointerup", onResizeUp);
				handle.removeEventListener("pointercancel", onResizeUp);
			});
		}

		const errEl = document.createElement("div");
		errEl.className = "lh-l2d-stage-error";
		errEl.style.display = "none";
		stage.appendChild(errEl);

		// Drag & Tap interaction on opaque canvas pixels only
		let dragging = false;
		let moved = false;
		let pointerId: number | null = null;
		let startX = 0;
		let startY = 0;
		let origLeft = 0;
		let origTop = 0;

		const onCanvasPointerDown = (e: PointerEvent): void => {
			if (e.button !== 0) return;
			if (this.controller && !this.controller.hitTestClientPoint(e.clientX, e.clientY)) {
				canvas.style.pointerEvents = "none";
				return;
			}
			pointerId = e.pointerId;
			dragging = true;
			this.petInteracting = true;
			moved = false;
			startX = e.clientX;
			startY = e.clientY;
			const rect = host.getBoundingClientRect();
			origLeft = rect.left;
			origTop = rect.top;
			canvas.setPointerCapture(e.pointerId);
		};

		const onCanvasPointerMove = (e: PointerEvent): void => {
			if (!dragging || e.pointerId !== pointerId) return;
			const dx = e.clientX - startX;
			const dy = e.clientY - startY;
			if (!moved && Math.hypot(dx, dy) >= 5) {
				moved = true;
				stage.classList.add("is-dragging");
			}
			if (moved) {
				const maxLeft = Math.max(8, window.innerWidth - host.offsetWidth - 8);
				const maxTop = Math.max(8, window.innerHeight - host.offsetHeight - 8);
				const nextLeft = clamp(origLeft + dx, 8, maxLeft);
				const nextTop = clamp(origTop + dy, 8, maxTop);
				host.style.left = `${Math.round(nextLeft)}px`;
				host.style.top = `${Math.round(nextTop)}px`;
			}
		};

		const onCanvasPointerUp = (e: PointerEvent): void => {
			if (!dragging || e.pointerId !== pointerId) return;
			dragging = false;
			this.petInteracting = false;
			pointerId = null;
			stage.classList.remove("is-dragging");
			if (canvas.hasPointerCapture(e.pointerId)) {
				canvas.releasePointerCapture(e.pointerId);
			}
			if (moved) {
				const rect = host.getBoundingClientRect();
				this.controller?.updateOptions({ preferredSide: this.computePreferredSide("pet") });
				this.queuePetLayoutSave({ x: Math.round(rect.left), y: Math.round(rect.top) });
			} else {
				this.handleTapInteraction();
			}
		};

		canvas.addEventListener("pointerdown", onCanvasPointerDown);
		canvas.addEventListener("pointermove", onCanvasPointerMove);
		canvas.addEventListener("pointerup", onCanvasPointerUp);
		canvas.addEventListener("pointercancel", onCanvasPointerUp);

		// Wheel + Ctrl to zoom scale (only when cursor is on opaque character)
		const onWheel = (e: WheelEvent): void => {
			if (!e.ctrlKey) return;
			const active = this.store.activeModel;
			if (!active) return;
			e.preventDefault();
			const currentScale = this.pendingPetPatch?.scale ?? active.profile.petLayout.scale;
			const nextScale = Number(clamp(Math.round((currentScale + (e.deltaY < 0 ? 0.05 : -0.05)) * 20) / 20, 0.4, 2.5).toFixed(2));
			this.controller?.setTransform({
				scale: nextScale,
				offsetX: active.profile.petLayout.offsetX,
				offsetY: active.profile.petLayout.offsetY,
			});
			this.queuePetLayoutSave({ scale: nextScale });
		};
		canvas.addEventListener("wheel", onWheel, { passive: false });

		this.petCleanupFns = [
			() => canvas.removeEventListener("pointerdown", onCanvasPointerDown),
			() => canvas.removeEventListener("pointermove", onCanvasPointerMove),
			() => canvas.removeEventListener("pointerup", onCanvasPointerUp),
			() => canvas.removeEventListener("pointercancel", onCanvasPointerUp),
			() => canvas.removeEventListener("wheel", onWheel),
			...handleCleanups,
		];

		document.body.appendChild(host);
		this.petHostEl = host;
		this.petStageEl = stage;
		this.petCanvasEl = canvas;
		this.petBubbleEl = bubble;
		this.petErrorEl = errEl;
		this.petFramingBtnEl = framingBtn;
		this.petDockBtnEl = dockBtn;
		this.petHideBtnEl = hideBtn;
		this.petSettingsBtnEl = settingsBtn;
		this.petResetBtnEl = resetBtn;
		this.applyCanvasVisualDecor();

		if (this.currentBubbleText) {
			bubble.textContent = this.currentBubbleText;
			bubble.classList.add("is-visible");
		}
	}

	private applyPetOverlayRect(layout: PetLayout): void {
		if (!this.petHostEl || typeof window === "undefined") return;
		const w = Math.round(clamp(layout.width, 160, 640));
		const h = Math.round(clamp(layout.height, 200, 820));
		const maxX = Math.max(8, window.innerWidth - w - 8);
		const maxY = Math.max(8, window.innerHeight - h - 8);

		const x = layout.x >= 0 ? clamp(layout.x, 8, maxX) : Math.max(8, window.innerWidth - w - 24);
		const y = layout.y >= 0 ? clamp(layout.y, 8, maxY) : Math.max(8, window.innerHeight - h - 24);

		this.petHostEl.style.width = `${w}px`;
		this.petHostEl.style.height = `${h}px`;
		this.petHostEl.style.left = `${Math.round(x)}px`;
		this.petHostEl.style.top = `${Math.round(y)}px`;
		this.controller?.resize(w, h);
	}

	private clampPetIntoViewport(): void {
		if (!this.petHostEl || !this.store.activeModel) return;
		this.applyPetOverlayRect(this.store.activeModel.profile.petLayout);
	}

	private unmountPetOverlay(): void {
		if (this.petHoverGraceTimer !== null) {
			clearTimeout(this.petHoverGraceTimer);
			this.petHoverGraceTimer = null;
		}
		this.petInteracting = false;
		if (this.activeCanvas && this.activeCanvas === this.petCanvasEl) {
			this.disposeController();
		}
		for (const fn of this.petCleanupFns) {
			try {
				fn();
			} catch {
				// ignore
			}
		}
		this.petCleanupFns = [];
		if (this.petHostEl) {
			this.petHostEl.remove();
			this.petHostEl = null;
		}
		this.petStageEl = null;
		this.petCanvasEl = null;
		this.petBubbleEl = null;
		this.petErrorEl = null;
		this.petFramingBtnEl = null;
		this.petDockBtnEl = null;
		this.petHideBtnEl = null;
		this.petSettingsBtnEl = null;
		this.petResetBtnEl = null;
	}

	private queuePetLayoutSave(patch: Partial<PetLayout>): void {
		this.pendingPetPatch = { ...(this.pendingPetPatch ?? {}), ...patch };
		if (this.layoutSaveTimer !== null) {
			clearTimeout(this.layoutSaveTimer);
		}
		this.layoutSaveTimer = setTimeout(() => {
			this.layoutSaveTimer = null;
			const toSave = this.pendingPetPatch;
			this.pendingPetPatch = null;
			const active = this.store.activeModel;
			if (!toSave || !active || this.disposed || this.ctx.signal.aborted) return;
			void this.ctx
				.call<BackendState>("updateModelProfile", {
					modelId: active.id,
					patch: { petLayout: { ...active.profile.petLayout, ...toSave } },
				})
				.then((next) => {
					if (!this.disposed && !this.ctx.signal.aborted) {
						this.store.applyBackendState(next);
					}
				})
				.catch(() => {
					// ignore transient save error
				});
		}, 380);
	}

	private async resetActivePetLayout(): Promise<void> {
		const active = this.store.activeModel;
		if (!active) return;
		this.pendingPetPatch = null;
		try {
			const next = await this.ctx.call<BackendState>("updateModelProfile", {
				modelId: active.id,
				patch: {
					petLayout: {
						scale: 1,
						offsetX: 0,
						offsetY: 0,
						x: -1,
						y: -1,
						width: 280,
						height: 360,
					},
				},
			});
			if (!this.disposed && !this.ctx.signal.aborted) {
				this.store.applyBackendState(next);
			}
		} catch {
			// ignore
		}
	}

	// =========================================================================
	// Mode A: Registered Right Side Panel
	// =========================================================================
	private mountSidePanel(container: HTMLElement, panelCtx: PluginSidePanelContext): () => void {
		this.panelContainer = container;
		this.panelMountedModelId = "__none__";
		this.panelMountedMode = null;

		this.renderSidePanelContent();

		if (this.store.settings.displayMode === "panel" && this.store.activeModel && this.panelCanvasEl) {
			void this.ensureModelLoadedOnCanvas(this.panelCanvasEl, this.store.activeModel, "panel");
		}

		const cleanup = (): void => {
			if (this.panelResizeObserver) {
				this.panelResizeObserver.disconnect();
				this.panelResizeObserver = null;
			}
			if (this.activeCanvas && this.activeCanvas === this.panelCanvasEl) {
				this.disposeController();
			}
			if (this.panelContainer === container) {
				this.panelContainer = null;
				this.panelStageEl = null;
				this.panelBubbleEl = null;
				this.panelCanvasEl = null;
				this.panelErrorEl = null;
				this.panelMountedModelId = "__none__";
				this.panelMountedMode = null;
			}
			container.textContent = "";
		};

		panelCtx.signal.addEventListener("abort", cleanup, { once: true });
		return cleanup;
	}

	private renderSidePanelContent(): void {
		const container = this.panelContainer;
		if (!container) return;

		const doc = container.ownerDocument;
		const mode = this.store.settings.displayMode;
		const active = this.store.activeModel;
		const activeId = active?.id ?? null;
		const lang = resolveUiLanguage(this.store.settings.uiLanguage);
		const t = getStringsForSetting(this.store.settings.uiLanguage);

		if (this.panelMountedMode === mode && this.panelMountedModelId === activeId && this.panelMountedLang === lang) {
			return;
		}

		if (this.panelResizeObserver) {
			this.panelResizeObserver.disconnect();
			this.panelResizeObserver = null;
		}
		if (this.activeCanvas && this.activeCanvas === this.panelCanvasEl) {
			this.disposeController();
		}

		this.panelMountedMode = mode;
		this.panelMountedModelId = activeId;
		this.panelMountedLang = lang;
		this.panelStageEl = null;
		this.panelBubbleEl = null;
		this.panelCanvasEl = null;
		this.panelErrorEl = null;
		container.textContent = "";

		const root = doc.createElement("div");
		root.className = "lh-l2d-panel-root";
		container.appendChild(root);

		if (!active) {
			const empty = doc.createElement("div");
			empty.className = "lh-l2d-panel-empty";
			const title = doc.createElement("h4");
			title.className = "lh-l2d-panel-empty-title";
			title.textContent = t.panel.noModelTitle;
			const desc = doc.createElement("p");
			desc.className = "lh-l2d-panel-empty-desc";
			desc.textContent = t.panel.noModelDesc;
			const btn = doc.createElement("button");
			btn.type = "button";
			btn.className = "lh-l2d-panel-chip";
			btn.textContent = t.panel.openSettingsToImport;
			btn.addEventListener("click", () => this.ctx.app.openSettings());
			empty.appendChild(title);
			empty.appendChild(desc);
			empty.appendChild(btn);
			root.appendChild(empty);
			return;
		}

		if (mode !== "panel") {
			const paused = doc.createElement("div");
			paused.className = "lh-l2d-panel-empty";
			const title = doc.createElement("h4");
			title.className = "lh-l2d-panel-empty-title";
			title.textContent = mode === "pet" ? t.panel.petModeTitle : t.panel.hiddenModeTitle;
			const desc = doc.createElement("p");
			desc.className = "lh-l2d-panel-empty-desc";
			desc.textContent = mode === "pet" ? t.panel.petModeDesc : t.panel.hiddenModeDesc;
			const btn = doc.createElement("button");
			btn.type = "button";
			btn.className = "lh-l2d-panel-chip";
			btn.textContent = t.panel.showInPanel;
			btn.addEventListener("click", () => {
				void this.switchDisplayMode("panel");
			});
			paused.appendChild(title);
			paused.appendChild(desc);
			paused.appendChild(btn);
			root.appendChild(paused);
			return;
		}

		// Bubble slot at top
		const bubbleSlot = doc.createElement("div");
		bubbleSlot.className = "lh-l2d-panel-bubble-slot";
		const bubble = doc.createElement("div");
		bubble.className = "lh-l2d-bubble lh-l2d-bubble--panel";
		bubble.setAttribute("role", "status");
		bubble.addEventListener("click", () => this.hideBubble());
		if (this.currentBubbleText) {
			bubble.textContent = this.currentBubbleText;
			bubble.classList.add("is-visible");
		}
		bubbleSlot.appendChild(bubble);
		root.appendChild(bubbleSlot);

		// Live2D stage canvas
		const stage = doc.createElement("div");
		stage.className = "lh-l2d-panel-stage";
		const canvas = doc.createElement("canvas");
		canvas.className = "lh-l2d-canvas";
		stage.appendChild(canvas);
		stage.addEventListener("click", () => this.handleTapInteraction());

		const errEl = doc.createElement("div");
		errEl.className = "lh-l2d-stage-error";
		errEl.style.display = "none";
		stage.appendChild(errEl);
		root.appendChild(stage);

		// Compact bottom control bar
		const bar = doc.createElement("div");
		bar.className = "lh-l2d-panel-bar";

		const moodsWrap = doc.createElement("div");
		moodsWrap.className = "lh-l2d-panel-moods";
		for (const mood of PANEL_QUICK_MOOD_IDS) {
			const chip = doc.createElement("button");
			chip.type = "button";
			chip.className = "lh-l2d-panel-chip";
			chip.textContent = t.quickMoodLabels[mood];
			chip.title = t.moodLabels[mood];
			chip.addEventListener("click", () => {
				this.previewMood(mood);
			});
			moodsWrap.appendChild(chip);
		}
		bar.appendChild(moodsWrap);

		const actionsWrap = doc.createElement("div");
		actionsWrap.className = "lh-l2d-panel-actions";

		const toPetBtn = doc.createElement("button");
		toPetBtn.type = "button";
		toPetBtn.className = "lh-l2d-panel-chip";
		toPetBtn.textContent = t.panel.backToPet;
		toPetBtn.addEventListener("click", () => {
			void this.switchDisplayMode("pet");
		});
		actionsWrap.appendChild(toPetBtn);

		const settingsBtn = doc.createElement("button");
		settingsBtn.type = "button";
		settingsBtn.className = "lh-l2d-panel-chip";
		settingsBtn.textContent = t.panel.settings;
		settingsBtn.addEventListener("click", () => {
			this.ctx.app.openSettings();
		});
		actionsWrap.appendChild(settingsBtn);

		bar.appendChild(actionsWrap);
		root.appendChild(bar);

		this.panelStageEl = stage;
		this.panelBubbleEl = bubble;
		this.panelCanvasEl = canvas;
		this.panelErrorEl = errEl;

		if (typeof ResizeObserver !== "undefined") {
			this.panelResizeObserver = new ResizeObserver((entries) => {
				const entry = entries[0];
				if (entry && this.controller && this.activeCanvas === canvas) {
					const { width, height } = entry.contentRect;
					if (width > 0 && height > 0) {
						this.controller.resize(width, height);
					}
				}
			});
			this.panelResizeObserver.observe(stage);
		}
	}

	// =========================================================================
	// WebGL Live2D Engine Lifecycle
	// =========================================================================
	private setStageError(msg: string | null): void {
		for (const el of [this.petErrorEl, this.panelErrorEl]) {
			if (!el) continue;
			if (msg) {
				el.textContent = msg;
				el.style.display = "";
			} else {
				el.textContent = "";
				el.style.display = "none";
			}
		}
	}

	private async fetchModelBundleChunked(
		modelId: string,
		token: number,
	): Promise<CompanionModelBundle> {
		let manifest: CompanionModelManifest | null = null;
		try {
			const res = await this.ctx.call<CompanionModelManifest>("loadModelManifest", { modelId });
			if (res && Array.isArray(res.files)) {
				manifest = res;
			}
		} catch {
			// Fall back to legacy single-shot RPC (e.g. older mocks)
		}

		if (!manifest) {
			return this.ctx.call<CompanionModelBundle>("loadModelBundle", { modelId });
		}

		const CHUNK_SIZE = 3 * 1024 * 1024; // 3 MB raw (~4 MB base64) per RPC
		const largeEntries = manifest.files.filter((f) => f.base64 === undefined);
		const files: CompanionBundleFile[] = [];
		let largeDone = 0;

		for (const entry of manifest.files) {
			if (token !== this.loadToken || this.disposed || this.ctx.signal.aborted) {
				throw new Error("Model load aborted.");
			}
			if (entry.base64 !== undefined) {
				files.push({ path: entry.path, mime: entry.mime, base64: entry.base64 });
				continue;
			}

			largeDone += 1;
			if (largeEntries.length > 1) {
				const t = getStringsForSetting(this.store.settings.uiLanguage);
				this.setStageError(t.stage.loadingAssets(largeDone, largeEntries.length));
			}

			const out = new Uint8Array(Math.max(0, entry.size));
			let offset = 0;
			while (offset < entry.size) {
				if (token !== this.loadToken || this.disposed || this.ctx.signal.aborted) {
					throw new Error("Model load aborted.");
				}
				const chunk = await this.ctx.call<ModelFileChunkResponse>("loadModelFileChunk", {
					modelId,
					path: entry.path,
					offset,
					length: CHUNK_SIZE,
				});
				if (chunk.base64) {
					const binary = atob(chunk.base64);
					const len = Math.min(binary.length, out.length - offset);
					for (let i = 0; i < len; i++) {
						out[offset + i] = binary.charCodeAt(i);
					}
					offset += len;
				}
				if (chunk.eof || chunk.length <= 0) break;
			}

			const sliced = offset === out.length ? out.buffer : out.buffer.slice(0, offset);
			files.push({
				path: entry.path,
				mime: entry.mime,
				base64: "",
				buffer: sliced,
			});
		}

		this.setStageError(null);
		return {
			id: manifest.id,
			modelFile: manifest.modelFile,
			modelJson: manifest.modelJson,
			files,
			customAvatars: manifest.customAvatars,
			capabilities: manifest.capabilities,
		};
	}

	private async ensureModelLoadedOnCanvas(
		canvas: HTMLCanvasElement,
		model: ModelSummary,
		mode: "pet" | "panel",
	): Promise<void> {
		const layout = mode === "panel" ? model.profile.panelLayout : model.profile.petLayout;
		const preferredSide = this.computePreferredSide(mode);
		const brightness = this.store.settings.modelBrightness;
		const bindingSig = moodBindingSignature(model, brightness);
		this.applyCanvasVisualDecor();

		// Already mounted on this exact canvas & model -> just update live parameters
		if (this.controller && !this.controller.isDisposed() && this.activeCanvas === canvas && this.loadedModelId === model.id) {
			this.controller.setTransform({
				scale: layout.scale,
				offsetX: layout.offsetX,
				offsetY: layout.offsetY,
			});
			this.controller.updateOptions({
				maxFps: this.store.settings.maxFps,
				autoPauseHidden: this.store.settings.autoPauseHidden,
				mouseTracking: this.store.settings.mouseTracking,
				streamingLipSync: this.store.settings.streamingLipSync,
				framing: model.profile.framing,
				brightness,
				facing: model.profile.facing,
				preferredSide,
			});
			this.resizeActiveController();
			this.applyPauseState();
			if (!this.store.settings.mouseTracking) {
				this.controller.setPointerTarget(0, 0);
			}
			// If mood bindings, facing, or brightness changed, refresh auto-captured avatars/illustrations
			if (bindingSig !== this.loadedBindingSig && this.loadedBundle) {
				this.loadedBindingSig = bindingSig;
				invalidateModelAvatars(model.id, { keepCustom: true });
				populateFromController(model.id, this.controller, this.loadedBundle, model.profile);
			}
			return;
		}

		const token = ++this.loadToken;
		this.disposeController();
		this.setStageError(null);

		try {
			await ensureCubismCore();
			if (token !== this.loadToken || this.disposed || this.ctx.signal.aborted) return;

			let bundle = this.store.getCachedBundle(model.id);
			if (!bundle) {
				bundle = await this.fetchModelBundleChunked(model.id, token);
				if (token !== this.loadToken || this.disposed || this.ctx.signal.aborted) return;
				this.store.setCachedBundle(model.id, bundle);
			}

			populateCustomAvatars(model.id, bundle);

			const { createLive2DController } = await import("../live2d/cubism-engine.ts");
			if (token !== this.loadToken || this.disposed || this.ctx.signal.aborted) return;

			const ctrl = await createLive2DController(canvas, {
				bundle,
				maxFps: this.store.settings.maxFps,
				autoPauseHidden: this.store.settings.autoPauseHidden,
				mouseTracking: this.store.settings.mouseTracking,
				streamingLipSync: this.store.settings.streamingLipSync,
				transform: {
					scale: layout.scale,
					offsetX: layout.offsetX,
					offsetY: layout.offsetY,
				},
				framing: model.profile.framing,
				brightness,
				facing: model.profile.facing,
				preferredSide,
				onError: (err) => {
					if (!this.disposed) {
						const t = getStringsForSetting(this.store.settings.uiLanguage);
						this.setStageError(t.stage.renderError(err.message));
					}
				},
			});

			if (token !== this.loadToken || this.disposed || this.ctx.signal.aborted) {
				ctrl.dispose();
				return;
			}

			this.controller = ctrl;
			this.activeCanvas = canvas;
			this.loadedModelId = model.id;
			this.loadedBundle = bundle;
			this.loadedBindingSig = bindingSig;

			this.resizeActiveController();
			ctrl.setSpeaking(this.isSpeaking);
			this.applyPauseState();

			const initialMood = this.store.currentMood;
			ctrl.playMood(initialMood, model.profile.moodBindings, model.profile.facing, preferredSide);

			// Populate auto-captured Live2D headshots for all 8 moods into AvatarCache
			populateFromController(model.id, ctrl, bundle, model.profile);
		} catch (err) {
			if (token !== this.loadToken || this.disposed) return;
			const message = err instanceof Error ? err.message : String(err);
			const t = getStringsForSetting(this.store.settings.uiLanguage);
			this.setStageError(t.stage.loadError(message));
		}
	}

	private applyPauseState(): void {
		if (!this.controller || this.controller.isDisposed()) return;
		const hidden = typeof document !== "undefined" && document.hidden;
		this.controller.setPaused(hidden && this.store.settings.autoPauseHidden);
	}

	private handleGlobalPointerMove(e: PointerEvent): void {
		if (!this.controller || this.controller.isDisposed() || !this.activeCanvas) return;

		// 1. Pixel-accurate click-through for Mode C pet overlay
		if (this.petCanvasEl && this.activeCanvas === this.petCanvasEl && this.petStageEl && this.petHostEl) {
			if (this.petInteracting) {
				this.petCanvasEl.style.pointerEvents = "auto";
				this.petStageEl.classList.add("is-hover-ui");
			} else {
				const now = performance.now();
				if (now - this.petLastHitTestMs >= 24) {
					this.petLastHitTestMs = now;
					const hostRect = this.petHostEl.getBoundingClientRect();
					const insideBox =
						e.clientX >= hostRect.left - 8 &&
						e.clientX <= hostRect.right + 8 &&
						e.clientY >= hostRect.top - 8 &&
						e.clientY <= hostRect.bottom + 8;

					const target = e.target as HTMLElement | null;
					const onControls = Boolean(target?.closest(".lh-l2d-pet-toolbar") || target?.closest(".lh-l2d-pet-resize"));

					if (!insideBox) {
						this.petCanvasEl.style.pointerEvents = "none";
						if (this.petHoverGraceTimer !== null) {
							clearTimeout(this.petHoverGraceTimer);
							this.petHoverGraceTimer = null;
						}
						this.petStageEl.classList.remove("is-hover-ui");
					} else {
						const hitOpaque = this.controller.hitTestClientPoint(e.clientX, e.clientY);
						// Immediately disable canvas pointer-events on transparent pixels so clicks pass straight through!
						this.petCanvasEl.style.pointerEvents = hitOpaque ? "auto" : "none";
						if (hitOpaque || onControls) {
							if (this.petHoverGraceTimer !== null) {
								clearTimeout(this.petHoverGraceTimer);
								this.petHoverGraceTimer = null;
							}
							this.petStageEl.classList.add("is-hover-ui");
						} else if (this.petStageEl.classList.contains("is-hover-ui") && this.petHoverGraceTimer === null) {
							this.petHoverGraceTimer = setTimeout(() => {
								this.petHoverGraceTimer = null;
								if (!this.petInteracting) {
									this.petStageEl?.classList.remove("is-hover-ui");
								}
							}, 280);
						}
					}
				}
			}
		}

		// 2. Smooth eye/head mouse gaze tracking
		if (!this.store.settings.mouseTracking) return;
		const rect = this.activeCanvas.getBoundingClientRect();
		if (rect.width <= 0 || rect.height <= 0) return;
		const cx = rect.left + rect.width * 0.5;
		const cy = rect.top + rect.height * 0.34;
		const normX = clamp((e.clientX - cx) / Math.max(window.innerWidth * 0.45, 220), -1, 1);
		const normY = clamp(-(e.clientY - cy) / Math.max(window.innerHeight * 0.45, 220), -1, 1);
		this.controller.setPointerTarget(normX, normY);
	}

	private handleTapInteraction(): void {
		if (!this.store.settings.clickInteraction) return;
		const active = this.store.activeModel;
		if (!active) return;

		const t = getStringsForSetting(this.store.settings.uiLanguage);
		let rawLines = active.profile.bubbleTemplates.tapLines;
		if (!rawLines || (t.lang === "en" && rawLines === BUBBLE_PRESETS[active.profile.bubblePreset]?.templates.tapLines)) {
			rawLines = t.bubblePresets[active.profile.bubblePreset]?.templates.tapLines ?? t.bubblePresets.default.templates.tapLines;
		}
		const lines = rawLines
			.split(/\r?\n/)
			.map((l) => l.trim())
			.filter(Boolean);
		const line = lines.length > 0 ? lines[Math.floor(Math.random() * lines.length)] : undefined;
		const mood = TAP_MOODS[this.tapIndex % TAP_MOODS.length] ?? "happy";
		this.tapIndex += 1;

		this.playMood(mood, {
			bubble: this.store.settings.bubblesEnabled ? line : undefined,
		});
	}

	private disposeController(): void {
		if (this.controller) {
			try {
				this.controller.dispose();
			} catch {
				// ignore
			}
			this.controller = null;
		}
		this.activeCanvas = null;
		this.loadedModelId = null;
		this.loadedBundle = null;
		this.loadedBindingSig = "";
	}

	// =========================================================================
	// StageDriver Public API
	// =========================================================================
	playMood(mood: MoodId, options?: { bubble?: string; durationSec?: number; forceBubble?: boolean }): void {
		if (this.disposed) return;
		this.store.setCurrentMood(mood);

		const active = this.store.activeModel;
		if (this.controller && !this.controller.isDisposed() && active) {
			const mode = this.store.settings.displayMode === "panel" ? "panel" : "pet";
			this.controller.playMood(
				mood,
				active.profile.moodBindings,
				active.profile.facing,
				this.computePreferredSide(mode),
			);
		}

		if (options?.bubble && (options.forceBubble || this.store.settings.bubblesEnabled)) {
			this.showBubble(options.bubble, options.durationSec);
		}
	}

	previewMood(mood: MoodId, binding?: MoodBinding): void {
		if (this.disposed) return;
		this.store.setCurrentMood(mood);
		const active = this.store.activeModel;
		if (this.controller && !this.controller.isDisposed() && active) {
			const mode = this.store.settings.displayMode === "panel" ? "panel" : "pet";
			const bindings: Partial<Record<MoodId, MoodBinding>> = binding
				? { ...active.profile.moodBindings, [mood]: binding }
				: active.profile.moodBindings;
			this.controller.playMood(mood, bindings, active.profile.facing, this.computePreferredSide(mode));
		}
		this.showBubble(getStringsForSetting(this.store.settings.uiLanguage).moodLabels[mood], 2.5);
	}

	showBubble(text: string, durationSec?: number): void {
		const clean = text.trim();
		if (!clean || this.disposed) return;

		this.currentBubbleText = clean;
		for (const el of [this.petBubbleEl, this.panelBubbleEl]) {
			if (!el) continue;
			el.textContent = clean;
			el.classList.add("is-visible");
		}

		if (this.bubbleHideTimer !== null) {
			clearTimeout(this.bubbleHideTimer);
		}
		const sec = durationSec ?? this.store.settings.bubbleDurationSec;
		this.bubbleHideTimer = setTimeout(() => {
			this.bubbleHideTimer = null;
			this.hideBubble();
		}, Math.max(1.5, sec) * 1000);
	}

	hideBubble(): void {
		this.currentBubbleText = "";
		if (this.bubbleHideTimer !== null) {
			clearTimeout(this.bubbleHideTimer);
			this.bubbleHideTimer = null;
		}
		for (const el of [this.petBubbleEl, this.panelBubbleEl]) {
			if (!el) continue;
			el.classList.remove("is-visible");
		}
	}

	setSpeaking(speaking: boolean): void {
		this.isSpeaking = speaking;
		if (this.controller && !this.controller.isDisposed()) {
			this.controller.setSpeaking(speaking);
		}
	}

	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		this.loadToken += 1;

		if (this.unsubStore) {
			this.unsubStore();
			this.unsubStore = null;
		}
		if (this.bubbleHideTimer !== null) {
			clearTimeout(this.bubbleHideTimer);
			this.bubbleHideTimer = null;
		}
		if (this.layoutSaveTimer !== null) {
			clearTimeout(this.layoutSaveTimer);
			this.layoutSaveTimer = null;
		}
		if (typeof window !== "undefined") {
			window.removeEventListener("pointermove", this.onPointerMoveBound);
			window.removeEventListener("resize", this.onWindowResizeBound);
		}
		if (typeof document !== "undefined") {
			document.removeEventListener("visibilitychange", this.onVisibilityChangeBound);
		}

		this.unmountPetOverlay();
		if (this.panelResizeObserver) {
			this.panelResizeObserver.disconnect();
			this.panelResizeObserver = null;
		}
		this.disposeController();

		try {
			this.sidePanelReg.dispose();
		} catch {
			// ignore
		}
	}
}
