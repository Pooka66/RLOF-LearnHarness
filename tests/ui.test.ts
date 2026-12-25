import test from "node:test";
import assert from "node:assert/strict";
import { parseHTML } from "linkedom";
import {
	createDefaultProfile,
	formatBubbleTemplate,
	parseCompanionBlock,
	type ModelSummary,
} from "../src/shared/contract.ts";
import { CompanionStore, EMPTY_METRICS } from "../src/ui/store.ts";
import { mountCompanionCard } from "../src/ui/companion-card.ts";
import { registerSettingsPanel } from "../src/ui/settings-panel.ts";
import type { PluginFrontendContext, PluginSliderProps } from "learnharness-plugin-api";

function makeTestModel(id = "hiyori", displayName = "日和"): ModelSummary {
	return {
		id,
		displayName,
		capabilities: {
			modelId: id,
			modelFile: "hiyori.model3.json",
			mocVersion: 4,
			textureCount: 2,
			hasPhysics: true,
			hasPose: false,
			hasEyeBlink: true,
			hasLipSync: true,
			motionCount: 6,
			expressionCount: 4,
			motions: ["Idle:0", "TapBody:0"],
			expressions: ["f01", "f02"],
			hasDirectionalMotions: false,
			customAvatars: {},
		},
		profile: createDefaultProfile(displayName),
	};
}

test("parseCompanionBlock parses mood aliases, speaker override, and multiline body", () => {
	const parsed = parseCompanionBlock(
		"mood: praise\nspeaker: 小助手\ntext: 第一行说明\n第二行补充\n\n第二段正文",
	);
	assert.equal(parsed.mood, "happy");
	assert.equal(parsed.speaker, "小助手");
	assert.equal(parsed.text, "第一行说明\n第二行补充\n\n第二段正文");

	const aliasCheck = parseCompanionBlock("mood: shock\r\nname: 导学官\r\n这里要注意反例！");
	assert.equal(aliasCheck.mood, "surprised");
	assert.equal(aliasCheck.speaker, "导学官");
	assert.equal(aliasCheck.text, "这里要注意反例！");

	const seriousAlias = parseCompanionBlock("mood: twist\n等等，前面那个假设有漏洞。");
	assert.equal(seriousAlias.mood, "serious");
	assert.equal(seriousAlias.text, "等等，前面那个假设有漏洞。");
});

test("parseCompanionBlock falls back cleanly for bare text without headers", () => {
	const parsed = parseCompanionBlock("直接写一段纯文本对话\n第二行");
	assert.equal(parsed.mood, "idle");
	assert.equal(parsed.speaker, undefined);
	assert.equal(parsed.text, "直接写一段纯文本对话\n第二行");
});

test("formatBubbleTemplate substitutes placeholders and returns empty string for blank template", () => {
	assert.equal(
		formatBubbleTemplate("🔥 {combo} 连对！（正确率 {rate}%）", { combo: 5, rate: 88 }),
		"🔥 5 连对！（正确率 88%）",
	);
	assert.equal(
		formatBubbleTemplate("{nodes}+{nodes}={chains}", { nodes: 3, chains: 6 }),
		"3+3=6",
	);
	assert.equal(formatBubbleTemplate("   \n\t  ", { combo: 3 }), "");
});

test("mountCompanionCard renders avatar size, density, progress bar, live updates, and aborts cleanly", () => {
	const { document } = parseHTML("<!doctype html><html><body><div id='root'></div></body></html>");
	const container = document.getElementById("root") as unknown as HTMLElement;

	const store = new CompanionStore();
	const model = makeTestModel("hiyori", "日和老师");
	store.applyBackendState({
		settings: {
			...store.settings,
			uiLanguage: "zh-CN",
			activeModelId: model.id,
			cardDisplayStyle: "card",
			cardAvatarSize: 84,
			cardDensity: "spacious",
			cardProgressSource: "plan",
		},
		models: [model],
		activeModelId: model.id,
		metrics: {
			...EMPTY_METRICS,
			planVisited: 3,
			planTotal: 10,
			combo: 4,
			sessionCorrect: 17,
			sessionTotal: 20,
			sessionAccuracy: 85,
		},
		modelsDir: "/tmp/models",
	});

	const controller = new AbortController();
	const cleanup = mountCompanionCard(
		container,
		{
			language: "companion",
			source: "mood: happy\n干得漂亮！\n\n继续推导下一步。",
			meta: "",
			incomplete: false,
			signal: controller.signal,
		},
		store,
	);

	const card = container.querySelector(".lh-l2d-card") as unknown as HTMLElement | null;
	assert.ok(card, "card element should be mounted");
	assert.equal(card.getAttribute("data-mood"), "happy");
	assert.ok(card.className.includes("lh-l2d-card--spacious"), "density class should match spacious");

	const avatarWrap = container.querySelector(".lh-l2d-card-avatar-wrap") as unknown as HTMLElement | null;
	assert.ok(avatarWrap, "avatar wrapper should exist");
	assert.equal(avatarWrap.style.width, "84px");
	assert.equal(avatarWrap.style.height, "84px");

	// Initially uses SVG silhouette fallback because no avatar is cached yet
	assert.ok(container.querySelector(".lh-l2d-card-avatar-fallback"), "fallback silhouette should render");

	// Speaker name comes from activeModel displayName
	const nameEl = container.querySelector(".lh-l2d-card-name");
	assert.equal(nameEl?.textContent, "日和老师");

	// Plan progress bar shows visited / total
	const progressLabel = container.querySelector(".lh-l2d-card-progress-label");
	assert.equal(progressLabel?.textContent, "3 / 10");

	// Multi-paragraph body
	const paragraphs = container.querySelectorAll(".lh-l2d-card-p");
	assert.equal(paragraphs.length, 2);
	assert.equal(paragraphs[0]?.textContent, "干得漂亮！");
	assert.equal(paragraphs[1]?.textContent, "继续推导下一步。");

	// Live update 1: avatar arrives in cache
	store.avatarCache.setGeneratedAvatar(model.id, "happy", "data:image/png;base64,AAAA");
	const img = container.querySelector(".lh-l2d-card-avatar-img") as unknown as HTMLImageElement | null;
	assert.ok(img, "avatar img should appear live after avatarCache update");
	assert.equal(img.src, "data:image/png;base64,AAAA");

	// Live update 2: settings change avatar size, density, and progress source -> accuracy
	store.updateSettingsLocal({
		cardAvatarSize: 96,
		cardDensity: "compact",
		cardProgressSource: "accuracy",
	});
	assert.equal(avatarWrap.style.width, "96px");
	assert.equal(avatarWrap.style.height, "96px");
	assert.ok(card.className.includes("lh-l2d-card--compact"));
	assert.equal(progressLabel?.textContent, "4连对 · 85%");

	// Live update 3: progress source -> none hides progress bar
	store.updateSettingsLocal({ cardProgressSource: "none" });
	const progressWrap = container.querySelector(".lh-l2d-card-progress") as unknown as HTMLElement | null;
	assert.equal(progressWrap?.style.display, "none");

	// Live update 4: planTotal === 0 displays "学习中"
	store.updateSettingsLocal({ cardProgressSource: "plan" });
	store.setMetrics({ ...EMPTY_METRICS, planVisited: 0, planTotal: 0 });
	assert.equal(progressLabel?.textContent, "学习中");

	// Abort signal unsubscribes listeners cleanly
	controller.abort();
	store.updateSettingsLocal({ cardAvatarSize: 48, cardDensity: "normal" });
	assert.equal(avatarWrap.style.width, "96px", "aborted card should not react to further store updates");
	assert.ok(card.className.includes("lh-l2d-card--compact"));

	// Cleanup is idempotent
	cleanup();
});

test("mountCompanionCard renders standalone large mood illustration when mood-only or illustration style", () => {
	const { document } = parseHTML("<!doctype html><html><body><div id='root'></div></body></html>");
	const container = document.getElementById("root") as unknown as HTMLElement;

	const store = new CompanionStore();
	const model = makeTestModel("demo-char", "示例角色");
	store.applyBackendState({
		settings: {
			...store.settings,
			uiLanguage: "zh-CN",
			activeModelId: model.id,
			cardDisplayStyle: "illustration",
			illustrationSize: 220,
			dropShadow: true,
		},
		models: [model],
		activeModelId: model.id,
		metrics: { ...EMPTY_METRICS },
		modelsDir: "/tmp/models",
	});
	store.avatarCache.setGeneratedAvatar(model.id, "surprised", "data:image/webp;base64,BBBB");

	const controller = new AbortController();
	const cleanup = mountCompanionCard(
		container,
		{
			language: "companion",
			source: "mood: surprised\ntext: （这里有个关键转折！）",
			meta: "",
			incomplete: false,
			signal: controller.signal,
		},
		store,
	);

	const figure = container.querySelector(".lh-l2d-illus") as unknown as HTMLElement | null;
	assert.ok(figure, "standalone illustration figure should render");
	assert.equal(figure.getAttribute("data-mood"), "surprised");
	assert.ok(figure.classList.contains("has-shadow"));

	const img = container.querySelector(".lh-l2d-illus-img") as unknown as HTMLImageElement | null;
	assert.ok(img, "illustration image should render");
	assert.equal(img.style.height, "220px");
	assert.equal(container.querySelector(".lh-l2d-illus-speaker")?.textContent, "示例角色：");
	assert.equal(container.querySelector(".lh-l2d-illus-text")?.textContent, "（这里有个关键转折！）");

	// Resizing illustration updates height live
	store.updateSettingsLocal({ illustrationSize: 260 });
	assert.equal(img.style.height, "260px");

	// Mood-only block always uses illustration even if global default is card
	const c2 = document.createElement("div") as unknown as HTMLElement;
	store.updateSettingsLocal({ cardDisplayStyle: "card" });
	const cleanup2 = mountCompanionCard(
		c2,
		{
			language: "companion",
			source: "mood: surprised",
			meta: "",
			incomplete: false,
			signal: controller.signal,
		},
		store,
	);
	assert.ok(c2.querySelector(".lh-l2d-illus"), "mood-only block should render as standalone illustration");
	assert.equal(c2.querySelector(".lh-l2d-illus-caption"), null, "mood-only illustration has no empty caption");

	controller.abort();
	cleanup();
	cleanup2();
});

test("registerSettingsPanel snaps all slider values strictly to step alignment", () => {
	const { document } = parseHTML("<!doctype html><html><body><div id='settings'></div></body></html>");
	const container = document.getElementById("settings") as unknown as HTMLElement;

	const store = new CompanionStore();
	const model = makeTestModel("demo-char", "Demo Buddy");
	model.profile.petLayout.scale = 1.08;
	model.profile.petLayout.offsetX = 0.13;
	model.profile.petLayout.offsetY = -0.27;
	store.applyBackendState({
		settings: {
			...store.settings,
			activeModelId: model.id,
			modelBrightness: 0.91,
			bubbleDurationSec: 4,
			illustrationSize: 205,
			cardAvatarSize: 73,
		},
		models: [model],
		activeModelId: model.id,
		metrics: { ...EMPTY_METRICS },
		modelsDir: "/tmp/models",
	});

	const assertSliderAligned = (props: Partial<PluginSliderProps>, min: number, max: number, step: number) => {
		if (props.value === undefined) return;
		assert.ok(props.value >= min && props.value <= max, `${props.label}: ${props.value} out of [${min}, ${max}]`);
		const ratio = (props.value - min) / step;
		assert.ok(
			Math.abs(ratio - Math.round(ratio)) < 1e-6,
			`Slider "${props.label}" value ${props.value} not aligned with min=${min}, step=${step}`,
		);
	};

	const noopHandle = () => ({ update() {}, dispose() {}, focus() {} });
	let capturedMount: ((c: HTMLElement, s: AbortSignal) => void | (() => void)) | null = null;
	let sliderCount = 0;

	const mockCtx = {
		registerSettings(mount: (c: HTMLElement, s: AbortSignal) => void | (() => void)) {
			capturedMount = mount;
			return () => {};
		},
		call: async () => ({
			settings: store.settings,
			models: store.models,
			activeModelId: store.activeModelId,
			metrics: store.metrics,
			modelsDir: store.modelsDir,
		}),
		ui: {
			mountSelect: noopHandle,
			mountButton: noopHandle,
			mountToggle: noopHandle,
			mountSegmentedControl: noopHandle,
			mountCheckbox: noopHandle,
			mountInput: noopHandle,
			mountTextarea: noopHandle,
			mountDisclosure: noopHandle,
			mountBadge: noopHandle,
			mountSlider(_c: HTMLElement, props: PluginSliderProps) {
				sliderCount += 1;
				const step = props.step ?? 1;
				assertSliderAligned(props, props.min, props.max, step);
				return {
					update(next: Partial<PluginSliderProps>) {
						assertSliderAligned(next, next.min ?? props.min, next.max ?? props.max, next.step ?? step);
					},
					dispose() {},
					focus() {},
				};
			},
		},
	} as unknown as PluginFrontendContext;

	const mockStage = {
		playMood() {},
		previewMood() {},
		showBubble() {},
		hideBubble() {},
		setSpeaking() {},
	};

	registerSettingsPanel(mockCtx, store, mockStage);
	assert.ok(capturedMount, "settings mount callback should be registered");
	const ac = new AbortController();
	const unmount = (capturedMount as (c: HTMLElement, s: AbortSignal) => void | (() => void))(container, ac.signal);
	assert.ok(sliderCount >= 7, `expected >= 7 sliders validated, got ${sliderCount}`);

	// Verify live i18n switching (en <-> zh-CN) in settings panel
	store.updateSettingsLocal({ uiLanguage: "en" });
	assert.match(container.textContent ?? "", /1\. Models & Assets/);
	assert.match(container.textContent ?? "", /Plugin UI Language/);

	store.updateSettingsLocal({ uiLanguage: "zh-CN" });
	assert.match(container.textContent ?? "", /1\. 模型与资产管理/);
	assert.match(container.textContent ?? "", /插件界面语言/);

	ac.abort();
	if (typeof unmount === "function") unmount();
});

test("mountCompanionCard renders English labels when uiLanguage is en", () => {
	const { document } = parseHTML("<!doctype html><html><body><div id='en-card'></div></body></html>");
	const container = document.getElementById("en-card") as unknown as HTMLElement;

	const store = new CompanionStore();
	const model = makeTestModel("demo-en", "Study Buddy");
	store.applyBackendState({
		settings: {
			...store.settings,
			uiLanguage: "en",
			activeModelId: model.id,
			cardDisplayStyle: "card",
			cardProgressSource: "accuracy",
		},
		models: [model],
		activeModelId: model.id,
		metrics: {
			...EMPTY_METRICS,
			combo: 3,
			sessionCorrect: 9,
			sessionTotal: 10,
			sessionAccuracy: 90,
		},
		modelsDir: "/tmp/models",
	});

	const ac = new AbortController();
	const cleanup = mountCompanionCard(
		container,
		{
			language: "companion",
			source: "mood: serious\nstyle: card\ntext: Correlation does not imply causation.",
			meta: "",
			incomplete: false,
			signal: ac.signal,
		},
		store,
	);

	assert.equal(container.querySelector(".lh-l2d-card-mood-pill")?.textContent, "Serious / Warning");
	assert.equal(container.querySelector(".lh-l2d-card-progress-label")?.textContent, "3 streak · 90%");
	ac.abort();
	cleanup();
});
