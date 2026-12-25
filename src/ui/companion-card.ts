import type { PluginCodeBlockProps } from "learnharness-plugin-api";
import { parseCompanionBlock, type CardDisplayStyle, type MoodId } from "../shared/contract.ts";
import { getStringsForSetting } from "../shared/i18n.ts";
import { resolveAccuracyPercent, type CompanionStore } from "./store.ts";

const SVG_NS = "http://www.w3.org/2000/svg";

const MOOD_GLYPHS: Readonly<Record<MoodId, string>> = {
	idle: "✦",
	thinking: "…",
	question: "?",
	happy: "♥",
	encourage: "★",
	surprised: "!",
	check: "✓",
	serious: "⚡",
};

function createSvgIcon(
	doc: Document,
	viewBox: string,
	paths: ReadonlyArray<{ d: string; fill?: string; stroke?: string; strokeWidth?: string }>,
	className?: string,
): SVGSVGElement {
	const svg = doc.createElementNS(SVG_NS, "svg");
	svg.setAttribute("viewBox", viewBox);
	svg.setAttribute("aria-hidden", "true");
	if (className) svg.setAttribute("class", className);
	for (const p of paths) {
		const path = doc.createElementNS(SVG_NS, "path");
		path.setAttribute("d", p.d);
		path.setAttribute("fill", p.fill ?? "none");
		if (p.stroke) path.setAttribute("stroke", p.stroke);
		if (p.strokeWidth) path.setAttribute("stroke-width", p.strokeWidth);
		path.setAttribute("stroke-linecap", "round");
		path.setAttribute("stroke-linejoin", "round");
		svg.appendChild(path);
	}
	return svg;
}

function createSilhouetteAvatar(doc: Document): HTMLElement {
	const wrap = doc.createElement("div");
	wrap.className = "lh-l2d-card-avatar-fallback";
	const svg = doc.createElementNS(SVG_NS, "svg");
	svg.setAttribute("viewBox", "0 0 64 64");
	svg.setAttribute("aria-hidden", "true");
	svg.setAttribute("class", "lh-l2d-card-silhouette");

	const head = doc.createElementNS(SVG_NS, "circle");
	head.setAttribute("cx", "32");
	head.setAttribute("cy", "23");
	head.setAttribute("r", "11");
	head.setAttribute("fill", "currentColor");
	svg.appendChild(head);

	const shoulders = doc.createElementNS(SVG_NS, "path");
	shoulders.setAttribute("d", "M13 56c1.5-11.5 9.5-18 19-18s17.5 6.5 19 18H13z");
	shoulders.setAttribute("fill", "currentColor");
	svg.appendChild(shoulders);

	const spark = doc.createElementNS(SVG_NS, "path");
	spark.setAttribute("d", "M49 12l1.6 3.8L54.5 17l-3.9 1.3L49 22l-1.5-3.7-3.9-1.3 3.9-1.2z");
	spark.setAttribute("fill", "currentColor");
	spark.setAttribute("opacity", "0.75");
	svg.appendChild(spark);

	wrap.appendChild(svg);
	return wrap;
}

function renderBodyParagraphs(doc: Document, bodyEl: HTMLElement, text: string, incomplete: boolean): void {
	bodyEl.textContent = "";
	if (!text) {
		if (incomplete) {
			const p = doc.createElement("p");
			p.className = "lh-l2d-card-p lh-l2d-card-typing";
			p.textContent = "…";
			bodyEl.appendChild(p);
		}
		return;
	}

	const paragraphs = text.split(/\n{2,}/);
	for (const para of paragraphs) {
		const p = doc.createElement("p");
		p.className = "lh-l2d-card-p";
		const lines = para.split("\n");
		lines.forEach((line, idx) => {
			if (idx > 0) {
				p.appendChild(doc.createElement("br"));
			}
			p.appendChild(doc.createTextNode(line));
		});
		bodyEl.appendChild(p);
	}
}

function resolveEffectiveStyle(
	parsedStyle: CardDisplayStyle | undefined,
	hasText: boolean,
	defaultStyle: CardDisplayStyle,
): CardDisplayStyle {
	if (parsedStyle) return parsedStyle;
	// Pure mood blocks without text always render as clean standalone mood illustrations
	if (!hasText) return "illustration";
	return defaultStyle;
}

export function mountCompanionCard(
	container: HTMLElement,
	block: PluginCodeBlockProps,
	store: CompanionStore,
): () => void {
	const doc = container.ownerDocument;
	const parsed = parseCompanionBlock(block.source);
	const hasText = parsed.text.length > 0;

	container.textContent = "";

	const host = doc.createElement("div");
	host.className = "lh-l2d-inline-host";
	container.appendChild(host);

	let activeStyle: CardDisplayStyle | null = null;
	let disposed = false;

	// Illustration-mode refs
	let illusFigure: HTMLElement | null = null;
	let illusImgWrap: HTMLElement | null = null;
	let illusCaptionEl: HTMLElement | null = null;
	let illusSpeakerEl: HTMLElement | null = null;
	let illusTextEl: HTMLElement | null = null;
	let lastIllusSrc: string | null | undefined = undefined;

	// Emphasis-card-mode refs
	let cardEl: HTMLElement | null = null;
	let avatarWrap: HTMLElement | null = null;
	let avatarSlot: HTMLElement | null = null;
	let nameEl: HTMLElement | null = null;
	let moodCornerEl: HTMLElement | null = null;
	let moodPillEl: HTMLElement | null = null;
	let progressWrap: HTMLElement | null = null;
	let progressIconSlot: HTMLElement | null = null;
	let progressFill: HTMLElement | null = null;
	let progressLabel: HTMLElement | null = null;
	let lastAvatarSrc: string | null | undefined = undefined;
	let lastProgressKind: string | null = null;

	const buildIllustrationDom = (): void => {
		host.textContent = "";
		lastIllusSrc = undefined;
		cardEl = null;

		const figure = doc.createElement("figure");
		figure.className = "lh-l2d-illus";
		figure.setAttribute("data-mood", parsed.mood);
		figure.setAttribute("role", "region");

		const imgWrap = doc.createElement("div");
		imgWrap.className = "lh-l2d-illus-art";
		figure.appendChild(imgWrap);

		const caption = doc.createElement("figcaption");
		caption.className = "lh-l2d-illus-caption";

		const speaker = doc.createElement("span");
		speaker.className = "lh-l2d-illus-speaker";
		caption.appendChild(speaker);

		const textEl = doc.createElement("span");
		textEl.className = "lh-l2d-illus-text";
		caption.appendChild(textEl);

		if (hasText || block.incomplete) {
			figure.appendChild(caption);
		}

		host.appendChild(figure);
		illusFigure = figure;
		illusImgWrap = imgWrap;
		illusCaptionEl = caption;
		illusSpeakerEl = speaker;
		illusTextEl = textEl;
	};

	const buildCardDom = (): void => {
		host.textContent = "";
		lastAvatarSrc = undefined;
		lastProgressKind = null;
		illusFigure = null;

		const card = doc.createElement("div");
		card.className = "lh-l2d-card";
		card.setAttribute("data-mood", parsed.mood);
		card.setAttribute("role", "region");

		const ribbon = doc.createElement("span");
		ribbon.className = "lh-l2d-card-ribbon";
		ribbon.setAttribute("aria-hidden", "true");
		ribbon.appendChild(
			createSvgIcon(doc, "0 0 24 24", [
				{
					d: "M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1z",
					fill: "currentColor",
				},
			]),
		);
		card.appendChild(ribbon);

		const inner = doc.createElement("div");
		inner.className = "lh-l2d-card-inner";
		card.appendChild(inner);

		const avWrap = doc.createElement("div");
		avWrap.className = "lh-l2d-card-avatar-wrap";

		const avSlot = doc.createElement("div");
		avSlot.className = "lh-l2d-card-avatar-slot";
		avWrap.appendChild(avSlot);

		const moodCorner = doc.createElement("span");
		moodCorner.className = "lh-l2d-card-mood-corner";
		moodCorner.textContent = MOOD_GLYPHS[parsed.mood];
		moodCorner.setAttribute("title", getStringsForSetting(store.settings.uiLanguage).moodLabels[parsed.mood]);
		avWrap.appendChild(moodCorner);

		inner.appendChild(avWrap);

		const content = doc.createElement("div");
		content.className = "lh-l2d-card-content";
		inner.appendChild(content);

		const header = doc.createElement("div");
		header.className = "lh-l2d-card-header";
		content.appendChild(header);

		const nEl = doc.createElement("span");
		nEl.className = "lh-l2d-card-name";
		header.appendChild(nEl);

		const pWrap = doc.createElement("div");
		pWrap.className = "lh-l2d-card-progress";

		const pIcon = doc.createElement("span");
		pIcon.className = "lh-l2d-card-progress-icon";
		pWrap.appendChild(pIcon);

		const pTrack = doc.createElement("div");
		pTrack.className = "lh-l2d-card-progress-track";
		const pFill = doc.createElement("div");
		pFill.className = "lh-l2d-card-progress-fill";
		pTrack.appendChild(pFill);
		pWrap.appendChild(pTrack);

		const pLabel = doc.createElement("span");
		pLabel.className = "lh-l2d-card-progress-label";
		pWrap.appendChild(pLabel);

		header.appendChild(pWrap);

		const moodPill = doc.createElement("span");
		moodPill.className = "lh-l2d-card-mood-pill";
		moodPill.textContent = getStringsForSetting(store.settings.uiLanguage).moodLabels[parsed.mood];
		header.appendChild(moodPill);

		const bodyEl = doc.createElement("div");
		bodyEl.className = "lh-l2d-card-body";
		renderBodyParagraphs(doc, bodyEl, parsed.text, block.incomplete);
		content.appendChild(bodyEl);

		host.appendChild(card);

		cardEl = card;
		avatarWrap = avWrap;
		avatarSlot = avSlot;
		nameEl = nEl;
		moodCornerEl = moodCorner;
		moodPillEl = moodPill;
		progressWrap = pWrap;
		progressIconSlot = pIcon;
		progressFill = pFill;
		progressLabel = pLabel;
	};

	const sync = (): void => {
		if (disposed) return;
		const { settings, metrics, activeModel } = store;
		const t = getStringsForSetting(settings.uiLanguage);
		const moodLabel = t.moodLabels[parsed.mood];
		const speakerName = parsed.speaker || activeModel?.profile.displayName || activeModel?.displayName || t.defaultSpeaker;
		const desiredStyle = resolveEffectiveStyle(parsed.style, hasText, settings.cardDisplayStyle);

		if (desiredStyle !== activeStyle) {
			activeStyle = desiredStyle;
			if (desiredStyle === "illustration") {
				buildIllustrationDom();
			} else {
				buildCardDom();
			}
		}

		if (desiredStyle === "illustration" && illusFigure && illusImgWrap) {
			const sizePx = `${settings.illustrationSize}px`;
			illusFigure.style.setProperty("--lh-l2d-illus-size", sizePx);
			illusFigure.classList.toggle("has-shadow", settings.dropShadow);
			illusFigure.setAttribute("aria-label", `${speakerName} · ${moodLabel}`);

			const illusSrc = activeModel
				? store.avatarCache.getIllustrationForMood(activeModel.id, parsed.mood, settings.cardAvatarPriority)
				: null;

			if (illusSrc !== lastIllusSrc) {
				lastIllusSrc = illusSrc;
				illusImgWrap.textContent = "";
				if (illusSrc) {
					const img = doc.createElement("img");
					img.className = "lh-l2d-illus-img";
					img.src = illusSrc;
					img.alt = t.card.altWithMood(speakerName, moodLabel);
					img.style.height = sizePx;
					illusImgWrap.appendChild(img);
				} else {
					const fallback = createSilhouetteAvatar(doc);
					fallback.style.width = sizePx;
					fallback.style.height = sizePx;
					fallback.style.borderRadius = "14px";
					illusImgWrap.appendChild(fallback);
				}
			} else {
				const existingImg = illusImgWrap.querySelector<HTMLImageElement>("img.lh-l2d-illus-img");
				if (existingImg) {
					existingImg.style.height = sizePx;
					existingImg.alt = t.card.altWithMood(speakerName, moodLabel);
				}
			}

			if (illusCaptionEl && illusSpeakerEl && illusTextEl) {
				const colon = t.lang === "zh-CN" ? "：" : ": ";
				if (hasText) {
					illusSpeakerEl.textContent = `${speakerName}${colon}`;
					illusTextEl.textContent = parsed.text;
				} else if (block.incomplete) {
					illusSpeakerEl.textContent = `${speakerName}${colon}`;
					illusTextEl.textContent = "…";
				}
			}
			return;
		}

		// Emphasis card sync
		if (!cardEl || !avatarWrap || !avatarSlot || !nameEl || !progressWrap || !progressIconSlot || !progressFill || !progressLabel) {
			return;
		}

		cardEl.className = `lh-l2d-card lh-l2d-card--${settings.cardDensity}`;
		const avatarPx = `${settings.cardAvatarSize}px`;
		cardEl.style.setProperty("--lh-l2d-avatar-size", avatarPx);
		avatarWrap.style.width = avatarPx;
		avatarWrap.style.height = avatarPx;

		nameEl.textContent = speakerName;
		if (moodCornerEl) moodCornerEl.setAttribute("title", moodLabel);
		if (moodPillEl) moodPillEl.textContent = moodLabel;
		cardEl.setAttribute("aria-label", `${speakerName} · ${moodLabel}`);

		const avatarSrc = activeModel
			? store.avatarCache.getAvatarForMood(activeModel.id, parsed.mood, settings.cardAvatarPriority)
			: null;

		if (avatarSrc !== lastAvatarSrc) {
			lastAvatarSrc = avatarSrc;
			avatarSlot.textContent = "";
			if (avatarSrc) {
				const img = doc.createElement("img");
				img.className = "lh-l2d-card-avatar-img";
				img.src = avatarSrc;
				img.alt = speakerName;
				avatarSlot.appendChild(img);
			} else {
				avatarSlot.appendChild(createSilhouetteAvatar(doc));
			}
		}

		const source = settings.cardProgressSource;
		if (source === "none") {
			progressWrap.style.display = "none";
		} else {
			progressWrap.style.display = "";
			if (source !== lastProgressKind) {
				lastProgressKind = source;
				progressIconSlot.textContent = "";
				if (source === "plan") {
					progressIconSlot.appendChild(
						createSvgIcon(doc, "0 0 24 24", [
							{
								d: "M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z",
								fill: "currentColor",
							},
						]),
					);
				} else {
					progressIconSlot.appendChild(
						createSvgIcon(doc, "0 0 24 24", [
							{
								d: "M13 2L4 14h7l-1 8 10-12h-7l0-8z",
								fill: "currentColor",
							},
						]),
					);
				}
			}

			if (source === "plan") {
				if (metrics.planTotal > 0) {
					const pct = Math.max(0, Math.min(100, Math.round((metrics.planVisited / metrics.planTotal) * 100)));
					progressFill.style.width = `${pct}%`;
					progressLabel.textContent = `${metrics.planVisited} / ${metrics.planTotal}`;
				} else {
					progressFill.style.width = "18%";
					progressLabel.textContent = t.card.studying;
				}
			} else {
				const ratePct = resolveAccuracyPercent(metrics);
				progressFill.style.width = ratePct !== null ? `${ratePct}%` : "0%";
				progressLabel.textContent = t.card.streakAccuracy(metrics.combo, ratePct !== null ? `${ratePct}%` : "--%");
			}
		}
	};

	sync();

	if (block.signal.aborted) {
		disposed = true;
		return () => {};
	}

	const unsubStore = store.subscribe(sync);
	const unsubAvatar = store.avatarCache.subscribe(sync);

	const cleanup = (): void => {
		if (disposed) return;
		disposed = true;
		unsubStore();
		unsubAvatar();
		block.signal.removeEventListener("abort", cleanup);
	};

	block.signal.addEventListener("abort", cleanup, { once: true });

	return cleanup;
}
