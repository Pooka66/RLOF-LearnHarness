import type { PluginFrontendContext, PluginNotification } from "learnharness-plugin-api";
import {
	BUBBLE_PRESETS,
	MOOD_IDS,
	formatBubbleTemplate,
	type BubbleTemplates,
	type LearningMetrics,
	type MoodBinding,
	type MoodEventPayload,
	type MoodId,
} from "../shared/contract.ts";
import { getStringsForSetting } from "../shared/i18n.ts";
import { resolveAccuracyPercent, type BackendState, type CompanionStore } from "./store.ts";

export interface StageDriver {
	playMood(mood: MoodId, options?: { bubble?: string; durationSec?: number; forceBubble?: boolean }): void;
	showBubble(text: string, durationSec?: number): void;
	setSpeaking(speaking: boolean): void;
	previewMood(mood: MoodId, binding?: MoodBinding): void;
}

const IDLE_THRESHOLD_MS = 10 * 60 * 1000;
const HEARTBEAT_MS = 30 * 1000;
const JOB_BUBBLE_COOLDOWN_MS = 8 * 1000;

function isMoodId(value: unknown): value is MoodId {
	return typeof value === "string" && (MOOD_IDS as readonly string[]).includes(value);
}

export class EventDirector {
	private readonly ctx: PluginFrontendContext;
	private readonly store: CompanionStore;
	private readonly stage: StageDriver;

	private activeSessionId: string | null = null;
	private lastSeenAnswerId: string | null;
	private lastSeenExtractionAt: number | null;
	private lastJobBubbleAt = 0;

	private lastActivityAt = Date.now();
	private idleNotified = false;
	private focusElapsedMs = 0;
	private lastTickAt = Date.now();

	private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
	private pendingTimers = new Set<ReturnType<typeof setTimeout>>();
	private unsubs: Array<() => void> = [];
	private disposed = false;

	constructor(ctx: PluginFrontendContext, store: CompanionStore, stage: StageDriver) {
		this.ctx = ctx;
		this.store = store;
		this.stage = stage;

		this.activeSessionId = store.metrics.sessionId;
		this.lastSeenAnswerId = store.metrics.lastAnswer?.id ?? null;
		this.lastSeenExtractionAt = store.metrics.lastExtraction?.startedAt ?? null;

		this.bindEvents();
		this.startHeartbeat();
	}

	private getTemplates(): BubbleTemplates {
		const t = getStringsForSetting(this.store.settings.uiLanguage);
		const profile = this.store.activeModel?.profile;
		if (!profile) return t.bubblePresets.default.templates;
		// If UI is in English and the profile still holds the untouched built-in Chinese default templates,
		// seamlessly serve the matching English preset so English users get native bubbles out of the box.
		if (t.lang === "en") {
			const zhDefault = BUBBLE_PRESETS[profile.bubblePreset]?.templates ?? BUBBLE_PRESETS.default.templates;
			const isUntouchedZh =
				profile.bubbleTemplates.combo === zhDefault.combo &&
				profile.bubbleTemplates.tapLines === zhDefault.tapLines;
			if (isUntouchedZh) {
				return t.bubblePresets[profile.bubblePreset]?.templates ?? t.bubblePresets.default.templates;
			}
		}
		return profile.bubbleTemplates;
	}

	private markActivity(): void {
		this.lastActivityAt = Date.now();
		this.idleNotified = false;
	}

	private schedule(fn: () => void, delayMs: number): void {
		const timer = setTimeout(() => {
			this.pendingTimers.delete(timer);
			if (!this.disposed && !this.ctx.signal.aborted) {
				fn();
			}
		}, delayMs);
		this.pendingTimers.add(timer);
	}

	private bindEvents(): void {
		const unsubApp = this.ctx.onAppEvent((event) => {
			if (this.disposed || this.ctx.signal.aborted) return;

			switch (event.type) {
				case "turn-started": {
					this.activeSessionId = event.chatId;
					this.markActivity();
					if (this.store.settings.eventReactions) {
						this.stage.playMood("thinking");
					}
					if (this.store.settings.streamingLipSync) {
						this.stage.setSpeaking(true);
					}
					break;
				}
				case "turn-settled": {
					this.activeSessionId = event.chatId;
					this.markActivity();
					this.stage.setSpeaking(false);
					void this.handleTurnSettled(event.chatId);
					break;
				}
				case "activity-changed": {
					void this.handleActivityChanged();
					break;
				}
				case "jobs-changed": {
					this.handleJobsChanged();
					break;
				}
				case "compaction-changed": {
					if (this.store.settings.eventReactions) {
						this.stage.playMood(event.running ? "check" : "idle");
					}
					break;
				}
				case "side-chats-changed": {
					this.markActivity();
					if (this.store.settings.eventReactions) {
						this.stage.playMood("question");
					}
					break;
				}
				default:
					break;
			}
		});
		this.unsubs.push(unsubApp);

		const unsubNotif = this.ctx.onNotification((notif: PluginNotification) => {
			if (this.disposed || this.ctx.signal.aborted) return;
			if (notif.topic === "mood") {
				this.handleMoodNotification(notif.data);
			} else if (notif.topic === "state-changed" && notif.data && typeof notif.data === "object") {
				this.store.applyBackendState(notif.data as BackendState);
			}
		});
		this.unsubs.push(unsubNotif);

		if (typeof document !== "undefined") {
			const onUserAction = (): void => {
				this.markActivity();
			};
			document.addEventListener("pointerdown", onUserAction, { passive: true });
			document.addEventListener("keydown", onUserAction, { passive: true });
			this.unsubs.push(() => {
				document.removeEventListener("pointerdown", onUserAction);
				document.removeEventListener("keydown", onUserAction);
			});
		}
	}

	private handleMoodNotification(data: unknown): void {
		if (!data || typeof data !== "object") return;
		const payload = data as Partial<MoodEventPayload>;
		if (!isMoodId(payload.mood)) return;
		const bubble =
			typeof payload.bubble === "string" && payload.bubble.trim()
				? payload.bubble.trim()
				: undefined;
		const forceBubble = payload.source === "manual";
		this.stage.playMood(payload.mood, {
			bubble: forceBubble || this.store.settings.bubblesEnabled ? bubble : undefined,
			forceBubble,
		});
	}

	private async fetchMetrics(sessionId?: string | null): Promise<LearningMetrics | null> {
		try {
			const fresh = await this.ctx.call<LearningMetrics>("getMetrics", {
				sessionId: sessionId ?? this.activeSessionId,
			});
			if (this.disposed || this.ctx.signal.aborted) return null;
			this.store.setMetrics(fresh);
			return fresh;
		} catch {
			return null;
		}
	}

	private async handleTurnSettled(sessionId: string): Promise<void> {
		const fresh = await this.fetchMetrics(sessionId);
		if (!fresh) {
			if (this.store.settings.eventReactions) {
				this.stage.playMood("idle");
			}
			return;
		}

		const { settings } = this.store;
		const templates = this.getTemplates();
		let playedAnswerReaction = false;

		const ans = fresh.lastAnswer;
		if (ans && ans.id !== this.lastSeenAnswerId) {
			this.lastSeenAnswerId = ans.id;

			if (!ans.dismissed && settings.eventReactions) {
				const rate = resolveAccuracyPercent(fresh) ?? 0;
				const vars = {
					combo: fresh.combo,
					rate,
					confidence: ans.confidence ?? 0,
				};

				let mood: MoodId = "idle";
				let bubble = "";

				if (ans.dontKnow) {
					mood = "encourage";
					if (settings.bubblesEnabled) {
						bubble = formatBubbleTemplate(templates.dontKnow, vars);
					}
				} else if (ans.correct === true && ans.confidence !== undefined && ans.confidence <= 50) {
					mood = "happy";
					if (settings.bubblesEnabled && settings.bubbleEvents.calibration) {
						bubble = formatBubbleTemplate(templates.underconfident, vars);
					}
				} else if (ans.correct === true) {
					mood = "happy";
					if (settings.bubblesEnabled && settings.bubbleEvents.combo && fresh.combo >= 2) {
						bubble = formatBubbleTemplate(templates.combo, vars);
					}
				} else if (ans.correct === false && ans.confidence !== undefined && ans.confidence >= 70) {
					mood = "surprised";
					if (settings.bubblesEnabled && settings.bubbleEvents.calibration) {
						bubble = formatBubbleTemplate(templates.overconfident, vars);
					}
				} else if (ans.correct === false) {
					mood = "encourage";
				}

				this.stage.playMood(mood, { bubble: bubble || undefined });
				playedAnswerReaction = true;
			}
		} else if (settings.eventReactions) {
			this.stage.playMood("idle");
		}

		this.checkExtractionDiff(fresh, playedAnswerReaction ? 2600 : 0);
	}

	private async handleActivityChanged(): Promise<void> {
		const fresh = await this.fetchMetrics(this.activeSessionId);
		if (!fresh) return;
		this.checkExtractionDiff(fresh, 0);
	}

	private checkExtractionDiff(metrics: LearningMetrics, delayMs: number): void {
		const ext = metrics.lastExtraction;
		if (!ext || ext.startedAt === this.lastSeenExtractionAt) return;
		this.lastSeenExtractionAt = ext.startedAt;

		if (ext.nodes <= 0) return;
		const { settings } = this.store;
		if (!settings.eventReactions && !settings.bubblesEnabled) return;

		const fire = (): void => {
			const templates = this.getTemplates();
			const bubble =
				settings.bubblesEnabled && settings.bubbleEvents.graph
					? formatBubbleTemplate(templates.graphGrowth, {
							nodes: ext.nodes,
							chains: ext.chains,
						})
					: "";
			if (settings.eventReactions) {
				this.stage.playMood("check", { bubble: bubble || undefined });
			} else if (bubble) {
				this.stage.showBubble(bubble);
			}
		};

		if (delayMs > 0) {
			this.schedule(fire, delayMs);
		} else {
			fire();
		}
	}

	private handleJobsChanged(): void {
		const { settings } = this.store;
		if (!settings.eventReactions && !settings.bubblesEnabled) return;

		const now = Date.now();
		const allowBubble =
			settings.bubblesEnabled &&
			settings.bubbleEvents.jobs &&
			now - this.lastJobBubbleAt >= JOB_BUBBLE_COOLDOWN_MS;

		const bubble = allowBubble ? formatBubbleTemplate(this.getTemplates().jobDone, {}) : "";
		if (bubble) {
			this.lastJobBubbleAt = now;
		}

		if (settings.eventReactions) {
			this.stage.playMood("check", { bubble: bubble || undefined });
		} else if (bubble) {
			this.stage.showBubble(bubble);
		}
	}

	private startHeartbeat(): void {
		this.lastTickAt = Date.now();
		this.heartbeatTimer = setInterval(() => {
			if (this.disposed || this.ctx.signal.aborted) return;

			const now = Date.now();
			const delta = Math.max(0, Math.min(now - this.lastTickAt, HEARTBEAT_MS * 3));
			this.lastTickAt = now;

			const hidden = typeof document !== "undefined" && document.hidden;
			if (hidden) return;

			const { settings } = this.store;
			const templates = this.getTemplates();

			// 1. Focus reminder
			if (settings.focusReminderMinutes > 0) {
				this.focusElapsedMs += delta;
				const thresholdMs = settings.focusReminderMinutes * 60 * 1000;
				if (this.focusElapsedMs >= thresholdMs) {
					this.focusElapsedMs = 0;
					if (settings.bubblesEnabled && settings.bubbleEvents.focus) {
						const bubble = formatBubbleTemplate(templates.focusReminder, {
							minutes: settings.focusReminderMinutes,
						});
						if (settings.eventReactions) {
							this.stage.playMood("encourage", { bubble: bubble || undefined });
						} else if (bubble) {
							this.stage.showBubble(bubble);
						}
					}
				}
			} else {
				this.focusElapsedMs = 0;
			}

			// 2. Idle reminder (10 min inactivity)
			if (!this.idleNotified && now - this.lastActivityAt >= IDLE_THRESHOLD_MS) {
				this.idleNotified = true;
				if (settings.bubblesEnabled && settings.bubbleEvents.idle) {
					const bubble = formatBubbleTemplate(templates.idleReminder, {});
					if (settings.eventReactions) {
						this.stage.playMood("question", { bubble: bubble || undefined });
					} else if (bubble) {
						this.stage.showBubble(bubble);
					}
				}
			}
		}, HEARTBEAT_MS);
	}

	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		if (this.heartbeatTimer !== null) {
			clearInterval(this.heartbeatTimer);
			this.heartbeatTimer = null;
		}
		for (const timer of this.pendingTimers) {
			clearTimeout(timer);
		}
		this.pendingTimers.clear();
		for (const unsub of this.unsubs) {
			try {
				unsub();
			} catch {
				// ignore
			}
		}
		this.unsubs = [];
	}
}
