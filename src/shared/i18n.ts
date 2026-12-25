/**
 * Bilingual i18n module (zh-CN + en) for LearnHarness Live2D Companion.
 * Pure, zero external dependencies — safe in both browser and Node environments.
 */

import type {
	BubbleEventToggles,
	BubblePresetId,
	BubbleTemplates,
	FramingMode,
	MoodId,
} from "./contract.ts";

export type UiLanguageSetting = "auto" | "zh-CN" | "en";
export type ResolvedLanguage = "zh-CN" | "en";

export function resolveUiLanguage(pref: UiLanguageSetting | undefined): ResolvedLanguage {
	if (pref === "zh-CN" || pref === "en") return pref;

	if (typeof document !== "undefined") {
		const htmlLang = (document.documentElement?.lang || "").trim().toLowerCase();
		if (htmlLang.startsWith("zh")) return "zh-CN";

		// LearnHarness ships with <html lang="en"> even when a Chinese language pack translates the DOM.
		// Inspect the host sidebar/nav text to follow LearnHarness's live display language automatically.
		const navEl = document.body?.querySelector("aside, nav");
		const navText = navEl?.textContent || "";
		if (navText) {
			if (/(?:设置|教学|练习|知识图谱)/.test(navText)) return "zh-CN";
			if (/\b(?:Settings|Teach|Practice)\b/.test(navText)) return "en";
		}
	}

	if (typeof navigator !== "undefined" && typeof navigator.language === "string") {
		if (/^zh\b/i.test(navigator.language)) return "zh-CN";
	}

	return "en";
}

export interface TranslationBundle {
	lang: ResolvedLanguage;
	actionToggleMode: string;
	sidePanelTitle: string;
	defaultSpeaker: string;
	moodLabels: Readonly<Record<MoodId, string>>;
	quickMoodLabels: Readonly<Record<"idle" | "happy" | "thinking" | "encourage" | "surprised", string>>;
	framingLabels: Readonly<Record<FramingMode, string>>;
	bubblePresets: Readonly<Record<BubblePresetId, { label: string; templates: BubbleTemplates }>>;
	petToolbar: {
		framingTitle: string;
		dock: string;
		dockTitle: string;
		hide: string;
		hideTitle: string;
		settings: string;
		settingsTitle: string;
		reset: string;
		resetTitle: string;
		resizeCorners: Readonly<Record<"nw" | "ne" | "sw" | "se", string>>;
	};
	panel: {
		noModelTitle: string;
		noModelDesc: string;
		openSettingsToImport: string;
		petModeTitle: string;
		petModeDesc: string;
		hiddenModeTitle: string;
		hiddenModeDesc: string;
		showInPanel: string;
		backToPet: string;
		settings: string;
	};
	stage: {
		loadingAssets: (done: number, total: number) => string;
		renderError: (msg: string) => string;
		loadError: (msg: string) => string;
	};
	card: {
		studying: string;
		streakAccuracy: (combo: number, rateText: string) => string;
		altWithMood: (speaker: string, moodLabel: string) => string;
	};
	settings: {
		sec1Title: string;
		sec1Desc: string;
		uiLanguageLabel: string;
		uiLanguageHint: string;
		uiLanguageAuto: string;
		uiLanguageZh: string;
		uiLanguageEn: string;
		activeModelLabel: string;
		activeModelHint: string;
		noModelOption: string;
		openModelsFolder: string;
		openedFolder: (p: string) => string;
		openFolderManual: (p: string) => string;
		rescanModels: string;
		rescanning: string;
		rescanned: (count: number) => string;
		importZip: string;
		readingZip: (name: string) => string;
		uploadingZip: (name: string, pct: number) => string;
		extractingZip: (name: string) => string;
		importSuccess: (count: number) => string;
		importFailed: (msg: string) => string;
		modelsDirPrefix: (dir: string) => string;

		sec2Title: string;
		sec2Desc: string;
		displayModeLabel: string;
		displayModeHint: string;
		modePet: string;
		modePanel: string;
		modeHidden: string;
		autoPauseLabel: string;
		autoPauseHint: string;
		maxFpsLabel: string;
		maxFpsHint: string;
		fps24: string;
		fps30: string;
		fps60: string;
		gazeLabel: string;
		gazeHint: string;
		brightnessLabel: string;
		brightnessHint: string;
		shadowLabel: string;
		shadowHint: string;
		clickLabel: string;
		clickHint: string;
		lipSyncLabel: string;
		lipSyncHint: string;

		sec3Title: string;
		sec3Desc: string;
		eventReactLabel: string;
		eventReactHint: string;
		bubblesLabel: string;
		bubblesHint: string;
		bubbleDurationLabel: string;
		bubbleDurationHint: string;
		focusReminderLabel: string;
		focusReminderHint: string;
		focusOff: string;
		focusMinutes: (m: number) => string;
		bubbleEventsDisclosure: string;
		bubbleEventLabels: Readonly<Record<keyof BubbleEventToggles, string>>;

		sec4Title: string;
		sec4Desc: string;
		cardsEnabledLabel: string;
		cardsEnabledHint: string;
		cardStyleLabel: string;
		cardStyleHint: string;
		styleIllustration: string;
		styleCard: string;
		illusSizeLabel: string;
		illusSizeHint: string;
		avatarSizeLabel: string;
		avatarSizeHint: string;
		densityLabel: string;
		densityHint: string;
		densityCompact: string;
		densityNormal: string;
		densitySpacious: string;
		progressSourceLabel: string;
		progressSourceHint: string;
		progressPlan: string;
		progressAccuracy: string;
		progressNone: string;
		avatarPriorityLabel: string;
		avatarPriorityHint: string;
		priorityCustomFirst: string;
		priorityLive2dOnly: string;

		sec5Title: string;
		sec5Desc: string;
		noModelSelectedBox: string;
		displayNameLabel: string;
		displayNameHint: string;
		save: string;
		saved: string;
		framingLabel: string;
		framingHint: string;
		scaleLabel: string;
		scaleHint: string;
		offsetXLabel: string;
		offsetYLabel: string;
		offsetRangeHint: string;
		resetLayoutLabel: string;
		resetLayoutHint: string;
		resetLayoutBtn: string;
		facingLabel: string;
		facingHint: string;
		facingC: string;
		facingAuto: string;
		facingL: string;
		facingR: string;
		personaToggleLabel: string;
		personaToggleHint: string;
		moodToolLabel: string;
		moodToolHint: string;
		personaPromptTitle: string;
		personaPromptHint: string;
		personaPromptPlaceholder: string;
		savePersona: string;
		personaSaved: string;
		bubbleCustomDisclosure: string;
		presetLabel: string;
		presetHint: string;
		applyPreset: string;
		presetApplied: (label: string) => string;
		bubbleTemplateFields: ReadonlyArray<{
			key: Exclude<keyof BubbleTemplates, "tapLines">;
			label: string;
			hint: string;
		}>;
		tapLinesLabel: string;
		saveBubbles: string;
		bubblesSaved: string;
		healthDisclosure: string;
		badgeMoc: (ver: number | null) => string;
		badgeTextures: (n: number) => string;
		badgePhysicsOn: string;
		badgePhysicsOff: string;
		badgeBlinkOn: string;
		badgeBlinkOff: string;
		badgeLipOn: string;
		badgeLipOff: string;
		badgeMotions: (n: number) => string;
		badgeExpressions: (n: number) => string;
		badgeDirectional: string;
		noMotionOption: string;
		noExpressionOption: string;
		moodMotionAria: (moodLabel: string) => string;
		moodExprAria: (moodLabel: string) => string;
		previewBtn: string;
		autoRemapBtn: string;
		autoRemapDone: string;

		sec6Title: string;
		sec6Desc: string;
		copyVoiceBtn: string;
		copiedBtn: string;
		copyVoiceOk: string;
		copyVoiceFail: string;
	};
}

const ZH_CN: TranslationBundle = {
	lang: "zh-CN",
	actionToggleMode: "切换 Live2D 显示模式",
	sidePanelTitle: "Live2D 伴学",
	defaultSpeaker: "伴学助手",
	moodLabels: {
		idle: "待机",
		thinking: "思考",
		question: "提问 / 疑惑",
		happy: "开心 / 夸夸",
		encourage: "鼓励 / 安慰",
		surprised: "惊讶 / 提醒",
		check: "查资料 / 整理笔记",
		serious: "认真授课 / 急眼转折",
	},
	quickMoodLabels: {
		idle: "待机",
		happy: "开心",
		thinking: "思考",
		encourage: "鼓励",
		surprised: "惊讶",
	},
	framingLabels: {
		full: "全身",
		half: "半身",
		bust: "胸像",
	},
	bubblePresets: {
		default: {
			label: "默认简洁",
			templates: {
				combo: "🔥 {combo} 连对！（正确率 {rate}%）",
				overconfident: "⚡ {confidence}% 自信踩坑了，正好捉到一个盲区。",
				underconfident: "✨ 填了 {confidence}% 居然对了，比你以为的稳。",
				dontKnow: "没关系，先暴露出来，我们慢慢拆开。",
				graphGrowth: "🧠 图谱新增 +{nodes} 个知识点！",
				jobDone: "📑 后台资料整理好了，来看看吧。",
				focusReminder: "⏱️ 已连续专注 {minutes} 分钟，起来喝口水吧。",
				idleReminder: "还在思考吗？需要提示的话可以直接说。",
				tapLines: "我在旁边看着呢，继续加油。\n有卡壳的地方随时可以追问。\n保持节奏，一步一步推导！",
			},
		},
		energetic: {
			label: "元气陪伴",
			templates: {
				combo: "🌟 哇！{combo} 连对啦！正确率冲到 {rate}%！",
				overconfident: "诶？！{confidence}% 居然翻车了！快记下来别再掉坑啦～",
				underconfident: "嘿嘿，才填 {confidence}% 就答对了，你其实超懂的嘛！",
				dontKnow: "不会也很正常呀，我们一起把它拿下！",
				graphGrowth: "✨ 叮咚！知识库又多收录了 {nodes} 个新节点～",
				jobDone: "资料查完啦，快看看我帮你整理的内容！",
				focusReminder: "已经认真学了 {minutes} 分钟啦！伸个懒腰喝口水吧～",
				idleReminder: "喂——走神了吗？我可一直在旁边盯着你哦！",
				tapLines:
					"戳我干嘛，快认真看题啦！\n干得漂亮，今天状态很好哦！\n加油加油，这个概念你马上就能吃透！\n嘿嘿，有我在旁边陪你学不会无聊吧？",
			},
		},
		posttrain: {
			label: "后训练玩梗风",
			templates: {
				combo: "📈 Loss 下降！碳基小模型已达成 {combo} 连对（Acc {rate}%）",
				overconfident: "💥 检测到高置信度幻觉（{confidence}%），正在执行 RLHF 纠偏！",
				underconfident: "🎯 低温采样命中！置信度 {confidence}% 但推理正确。",
				dontKnow: "🧪 触发拒答校准，拒绝瞎蒙是好模型的品格。",
				graphGrowth: "💾 权重已持久化：+{nodes} 个命题写入长期图谱。",
				jobDone: "🔍 RAG 检索完成，上下文已注入。",
				focusReminder: "🧊 碳基算力已持续运行 {minutes} 分钟，建议散热补水。",
				idleReminder: "⏳ 检测到碳基节点心跳变慢，正在唤醒训练循环…",
				tapLines:
					"别戳梯度了，快继续下一轮反向传播！\n当前碳基小模型表现稳定，建议加大 batch。\n检测到你在摸鱼，准备调高学习率警告！",
			},
		},
		strict: {
			label: "严师极简",
			templates: {
				combo: "{combo} 连对 · 正确率 {rate}%",
				overconfident: "置信度 {confidence}% 校准偏差：已定位盲区。",
				underconfident: "置信度 {confidence}% 偏低但结论正确，可加强把握。",
				dontKnow: "已标记未知项，进入拆解。",
				graphGrowth: "图谱已更新：+{nodes} 节点。",
				jobDone: "后台检索任务已完成。",
				focusReminder: "已专注 {minutes} 分钟，建议短暂休息。",
				idleReminder: "当前停留时间较长，需要提示可直接提出。",
				tapLines: "继续推进当前节点。\n把推理过程写出来，不要只凭直觉。",
			},
		},
	},
	petToolbar: {
		framingTitle: "切换构图档位：半身 / 胸像 / 全身",
		dock: "停靠右侧栏",
		dockTitle: "切换到右侧伴随面板",
		hide: "隐藏",
		hideTitle: "暂时隐藏角色并释放 GPU",
		settings: "设置",
		settingsTitle: "打开 Live2D 伴学设置",
		reset: "复位",
		resetTitle: "恢复默认大小与位置",
		resizeCorners: {
			nw: "拖拽左上角自由缩放",
			ne: "拖拽右上角自由缩放",
			sw: "拖拽左下角自由缩放",
			se: "拖拽右下角自由缩放",
		},
	},
	panel: {
		noModelTitle: "尚未安装 Live2D 伴学模型",
		noModelDesc: "前往插件设置导入 Cubism 3 / 4 / 5 模型 ZIP，或将模型文件夹放入模型目录即可开始陪伴学习。",
		openSettingsToImport: "打开设置导入模型",
		petModeTitle: "当前为透明桌宠模式",
		petModeDesc: "角色正在页面浮窗中展示；如需停靠在此右侧栏，可点击下方按钮切换。",
		hiddenModeTitle: "Live2D 角色已隐藏",
		hiddenModeDesc: "当前已释放全部 WebGL 渲染资源（零 GPU 占用）。",
		showInPanel: "在右侧面板中显示",
		backToPet: "切回透明桌宠",
		settings: "设置",
	},
	stage: {
		loadingAssets: (done, total) => `正在加载模型资源 (${done}/${total})…`,
		renderError: (msg) => `Live2D 渲染提示：${msg}`,
		loadError: (msg) => `Live2D 加载失败：${msg}`,
	},
	card: {
		studying: "学习中",
		streakAccuracy: (combo, rateText) => `${combo}连对 · ${rateText}`,
		altWithMood: (speaker, moodLabel) => `${speaker}（${moodLabel}）`,
	},
	settings: {
		sec1Title: "1. 模型与资产管理",
		sec1Desc: "将任意 Cubism 3 / 4 / 5 Live2D 模型文件夹放入模型目录，或直接导入 ZIP 压缩包。",
		uiLanguageLabel: "插件界面语言",
		uiLanguageHint: "「自动」将跟随 LearnHarness 当前界面语言切换中文或英文",
		uiLanguageAuto: "自动跟随（Auto）",
		uiLanguageZh: "简体中文",
		uiLanguageEn: "English",
		activeModelLabel: "当前启用模型",
		activeModelHint: "切换模型会自动切换其人设提示词、气泡风格与动作映射",
		noModelOption: "暂未发现模型（请导入 ZIP 或放入模型目录）",
		openModelsFolder: "打开模型文件夹",
		openedFolder: (p) => `已打开目录：${p}`,
		openFolderManual: (p) => `请手动打开目录：${p}`,
		rescanModels: "重新扫描",
		rescanning: "正在扫描模型目录…",
		rescanned: (count) => `扫描完成，共发现 ${count} 个模型。`,
		importZip: "导入模型 ZIP",
		readingZip: (name) => `正在读取 ${name}…`,
		uploadingZip: (name, pct) => `正在上传 ${name} (${pct}%)…`,
		extractingZip: (name) => `正在解压并扫描 ${name}…`,
		importSuccess: (count) => `导入成功！当前共有 ${count} 个模型。`,
		importFailed: (msg) => `导入失败：${msg}`,
		modelsDirPrefix: (dir) => `模型目录：${dir}`,

		sec2Title: "2. 显示形态与性能",
		sec2Desc: "在透明浮窗桌宠、右侧伴随面板与完全隐藏之间随时切换。",
		displayModeLabel: "显示形态",
		displayModeHint: "透明桌宠可自由拖拽缩放；隐藏模式会释放 WebGL 零 GPU 占用",
		modePet: "透明桌宠",
		modePanel: "右侧面板",
		modeHidden: "隐藏",
		autoPauseLabel: "窗口切后台自动暂停渲染",
		autoPauseHint: "减少后台标签页的 GPU 与电量消耗",
		maxFpsLabel: "帧率上限",
		maxFpsHint: "30 FPS 对学习陪伴已非常流畅，笔记本推荐 24 或 30",
		fps24: "24 FPS（省电）",
		fps30: "30 FPS（推荐）",
		fps60: "60 FPS（高刷）",
		gazeLabel: "眼神跟随鼠标",
		gazeHint: "开启时视线柔和跟随光标；关闭后自动回归直视正前方",
		brightnessLabel: "暗色界面护眼亮度",
		brightnessHint: "高亮日系立绘在深色背景下易显得过白，建议 84%–92%（100% 为原贴图亮度）",
		shadowLabel: "立绘柔和垫影",
		shadowHint: "给桌宠与情绪插图增加轻微底部轮廓阴影，融入深色背景",
		clickLabel: "点击角色互动",
		clickHint: "点击角色触发可爱动作与随机互动气泡",
		lipSyncLabel: "回复流式口型同步",
		lipSyncHint: "老师正在生成回复时角色自动做说话口型",

		sec3Title: "3. 学习事件联动与小气泡",
		sec3Desc: "答对连击、置信度校准、图谱成长和专注休息提醒。",
		eventReactLabel: "学习事件联动动作",
		eventReactHint: "随提问、作答、查资料等学习状态自动切换情绪与动作",
		bubblesLabel: "启用浮动小气泡",
		bubblesHint: "在角色上方显示简短的即时反馈文案",
		bubbleDurationLabel: "气泡停留时长",
		bubbleDurationHint: "2–10 秒后自动淡出（点击气泡可立即关闭）",
		focusReminderLabel: "连续专注提醒间隔",
		focusReminderHint: "定时提醒喝水伸懒腰，保护注意力",
		focusOff: "关闭",
		focusMinutes: (m) => `${m} 分钟`,
		bubbleEventsDisclosure: "细分气泡触发事件（6 项）",
		bubbleEventLabels: {
			combo: "连对庆祝",
			calibration: "自信度校准（高置信踩坑 / 低置信答对）",
			graph: "知识图谱新增节点",
			jobs: "后台资料整理 / 任务完成",
			focus: "专注时长喝水提醒",
			idle: "长时间停留唤醒",
		},

		sec4Title: "4. 正文情绪插图",
		sec4Desc: "将消息中的 ```companion 代码块渲染为角色情绪插图或带头像的强调卡片；仅含 mood 无文字时始终以大图插图呈现。",
		cardsEnabledLabel: "启用正文情绪插图",
		cardsEnabledHint: "关闭后 ```companion 代码块将回退为普通代码文本",
		cardStyleLabel: "带文字时的默认样式",
		cardStyleHint: "大图插图：独立立绘+下方台词；强调卡片：带头像与进度条的高亮横卡",
		styleIllustration: "大图插图",
		styleCard: "强调卡片",
		illusSizeLabel: "情绪插图高度",
		illusSizeHint: "100–340px，调整正文中独立情绪插图的显示大小",
		avatarSizeLabel: "强调卡片头像尺寸",
		avatarSizeHint: "48–140px，调整强调卡片左侧头像大小",
		densityLabel: "强调卡片排版密度",
		densityHint: "调整强调卡片的内边距与正文字号",
		densityCompact: "紧凑",
		densityNormal: "标准",
		densitySpacious: "宽大",
		progressSourceLabel: "强调卡片进度条来源",
		progressSourceHint: "在角色名旁展示学习进度或连对状态",
		progressPlan: "本课计划进度",
		progressAccuracy: "连对与正确率",
		progressNone: "隐藏",
		avatarPriorityLabel: "插图与头像来源",
		avatarPriorityHint: "支持在模型目录下放置 avatars/<mood>.png 自定义立绘",
		priorityCustomFirst: "优先自定义 avatars/ 图片",
		priorityLive2dOnly: "仅使用 Live2D 自动截图",

		sec5Title: "5. 当前角色专属设置",
		sec5Desc: "每个模型独立保存显示名、构图偏移、人设提示词、气泡文案与动作表情映射。",
		noModelSelectedBox: "尚未选中任何模型。请先在上方导入 Live2D 模型 ZIP 或放入模型目录后点击「重新扫描」。",
		displayNameLabel: "角色显示名称",
		displayNameHint: "显示在插图标题、强调卡片和设置列表中",
		save: "保存",
		saved: "已保存",
		framingLabel: "构图档位",
		framingHint: "在全身、半身与胸像之间快速切换取景范围（可叠加下方微调缩放）",
		scaleLabel: "模型缩放",
		scaleHint: "调整当前显示模式下的画面缩放比例",
		offsetXLabel: "水平偏移 (Offset X)",
		offsetYLabel: "垂直偏移 (Offset Y)",
		offsetRangeHint: "-1.0 到 1.0",
		resetLayoutLabel: "画面与位置复位",
		resetLayoutHint: "恢复默认缩放、偏移及桌宠窗口坐标",
		resetLayoutBtn: "复位位置",
		facingLabel: "朝向动作偏好",
		facingHint: "默认直视屏幕正前方 (_C)；选「自动」会随桌宠在左右侧自动转向",
		facingC: "直视正前方 (_C)",
		facingAuto: "自动随左右位置",
		facingL: "朝左看 (_L)",
		facingR: "朝右看 (_R)",
		personaToggleLabel: "启用该角色专属人设提示词",
		personaToggleHint: "开启后自动注入当前角色人设到系统提示词，切模型即切人设",
		moodToolLabel: "允许模型调用 Live2D 情绪工具",
		moodToolHint: "注册 set_companion_mood 工具，让 AI 主动驱动角色动作与气泡",
		personaPromptTitle: "角色人设提示词（Persona Prompt）",
		personaPromptHint: "自由定义称呼、口癖、性格与互动方式；建议配合下方无冲突版 10-voice.md 使用。",
		personaPromptPlaceholder:
			"例如：你是一位活泼但严谨的伴学搭档，平时用轻松自然的语气鼓励学习者，遇到关键概念会切换认真模式提醒细节…",
		savePersona: "保存人设",
		personaSaved: "人设已保存。",
		bubbleCustomDisclosure: "小气泡文本风格自定义",
		presetLabel: "文案风格预设",
		presetHint: "一键填充整套事件气泡与点击台词",
		applyPreset: "套用预设",
		presetApplied: (label) => `已套用「${label}」预设。`,
		bubbleTemplateFields: [
			{ key: "combo", label: "连对庆祝", hint: "可用变量：{combo}、{rate}" },
			{ key: "overconfident", label: "高置信踩坑", hint: "可用变量：{confidence}、{combo}、{rate}" },
			{ key: "underconfident", label: "低置信答对", hint: "可用变量：{confidence}、{combo}、{rate}" },
			{ key: "dontKnow", label: "主动选择「我不知道」", hint: "留空则不弹气泡" },
			{ key: "graphGrowth", label: "知识图谱新增节点", hint: "可用变量：{nodes}、{chains}" },
			{ key: "jobDone", label: "后台检索 / 资料整理完成", hint: "留空则不弹气泡" },
			{ key: "focusReminder", label: "专注时长提醒", hint: "可用变量：{minutes}" },
			{ key: "idleReminder", label: "长时间未操作唤醒", hint: "留空则不弹气泡" },
		],
		tapLinesLabel: "点击角色随机台词（每行一条）",
		saveBubbles: "保存气泡文案",
		bubblesSaved: "气泡文案已保存。",
		healthDisclosure: "模型体检 & 动作/表情映射",
		badgeMoc: (ver) => (ver !== null ? `Cubism MOC v${ver}` : "Cubism 模型"),
		badgeTextures: (n) => `贴图 ×${n}`,
		badgePhysicsOn: "物理 ✓",
		badgePhysicsOff: "无物理",
		badgeBlinkOn: "自动眨眼 ✓",
		badgeBlinkOff: "无眨眼组",
		badgeLipOn: "口型同步 ✓",
		badgeLipOff: "无口型组",
		badgeMotions: (n) => `动作 ×${n}`,
		badgeExpressions: (n) => `表情 ×${n}`,
		badgeDirectional: "支持方向动作 (_L/_C/_R)",
		noMotionOption: "（不指定动作）",
		noExpressionOption: "（不指定表情）",
		moodMotionAria: (m) => `${m} 动作`,
		moodExprAria: (m) => `${m} 表情`,
		previewBtn: "试播",
		autoRemapBtn: "重新自动匹配",
		autoRemapDone: "已重新按启发式规则自动匹配全部 8 种情绪。",

		sec6Title: "6. 原厂 10-voice.md 防打架指南",
		sec6Desc:
			"LearnHarness 原厂系统提示词中的 10-voice.md 可能包含固定的语气要求。若开启了自定义伴学人设，建议替换为下方无冲突版模板：保留全部教学严谨性与纠错原则，把语气和人设交给当前角色接管。",
		copyVoiceBtn: "一键复制无冲突版 10-voice.md",
		copiedBtn: "已复制！",
		copyVoiceOk: "已复制到剪贴板，可直接覆盖粘贴至你的 10-voice.md。",
		copyVoiceFail: "浏览器拒绝访问剪贴板，请手动选中上方文本复制。",
	},
};

const EN: TranslationBundle = {
	lang: "en",
	actionToggleMode: "Toggle Live2D Display Mode",
	sidePanelTitle: "Live2D Companion",
	defaultSpeaker: "Companion",
	moodLabels: {
		idle: "Idle",
		thinking: "Thinking",
		question: "Question / Curious",
		happy: "Happy / Praise",
		encourage: "Encourage / Support",
		surprised: "Surprised / Twist",
		check: "Check / Notes",
		serious: "Serious / Warning",
	},
	quickMoodLabels: {
		idle: "Idle",
		happy: "Happy",
		thinking: "Think",
		encourage: "Cheer",
		surprised: "Wow",
	},
	framingLabels: {
		full: "Full",
		half: "Half",
		bust: "Bust",
	},
	bubblePresets: {
		default: {
			label: "Clean Default",
			templates: {
				combo: "🔥 {combo} in a row! ({rate}% accuracy)",
				overconfident: "⚡ {confidence}% confident miss — great catch on a blind spot.",
				underconfident: "✨ Correct at {confidence}% confidence — stronger than you thought!",
				dontKnow: "No worries — surfacing gaps is the fastest way to close them.",
				graphGrowth: "🧠 +{nodes} new concept(s) added to your graph!",
				jobDone: "📑 Background notes are ready to review.",
				focusReminder: "⏱️ {minutes} min of focused study — grab some water!",
				idleReminder: "Still thinking it through? Ask for a hint anytime.",
				tapLines: "Watching along — keep going!\nStuck on a step? Feel free to ask.\nSteady pace, one deduction at a time!",
			},
		},
		energetic: {
			label: "Energetic Buddy",
			templates: {
				combo: "🌟 Awesome! {combo} streak — accuracy up to {rate}%!",
				overconfident: "Whoa! Missed at {confidence}% — let's lock this trap down!",
				underconfident: "Hehe, nailed it at {confidence}% confidence — you totally know this!",
				dontKnow: "Totally fine not to know yet — let's crack it together!",
				graphGrowth: "✨ Ding! +{nodes} fresh node(s) logged in your knowledge graph!",
				jobDone: "All done researching — come take a look!",
				focusReminder: "You've been studying hard for {minutes} min! Time for a quick stretch!",
				idleReminder: "Hey—zoning out? I'm keeping an eye on you over here!",
				tapLines:
					"Hey, don't poke me—eyes on the problem!\nGreat momentum today, keep it rolling!\nYou're super close to mastering this!\nStudying's way less boring with company, right?",
			},
		},
		posttrain: {
			label: "Post-Training Meme",
			templates: {
				combo: "📈 Loss dropping! Carbon-based LLM hit {combo} streak (Acc {rate}%)",
				overconfident: "💥 High-confidence hallucination ({confidence}%) detected — applying RLHF!",
				underconfident: "🎯 Low-temperature hit! {confidence}% confidence, valid reasoning.",
				dontKnow: "🧪 Calibrated abstention triggered — refusing to guess is SOTA behavior.",
				graphGrowth: "💾 Weights persisted: +{nodes} proposition(s) written to long-term graph.",
				jobDone: "🔍 RAG retrieval complete — context injected.",
				focusReminder: "🧊 Carbon compute running for {minutes} min — cool down & hydrate.",
				idleReminder: "⏳ Slow heartbeat detected on carbon node — waking training loop…",
				tapLines:
					"Stop poking the gradients and run the next backward pass!\nCarbon model metrics look stable — consider raising batch size.\nSlacking detected — increasing learning rate warning!",
			},
		},
		strict: {
			label: "Minimalist Coach",
			templates: {
				combo: "{combo} streak · {rate}% accuracy",
				overconfident: "Calibration miss at {confidence}%: blind spot isolated.",
				underconfident: "Correct at {confidence}% confidence; reinforce certainty.",
				dontKnow: "Marked unknown; breaking down from first principles.",
				graphGrowth: "Graph updated: +{nodes} node(s).",
				jobDone: "Background job finished.",
				focusReminder: "{minutes} min elapsed. Take a brief break.",
				idleReminder: "Extended pause detected. Request a hint if blocked.",
				tapLines: "Stay on the current node.\nWrite out the reasoning instead of guessing.",
			},
		},
	},
	petToolbar: {
		framingTitle: "Cycle framing: Half / Bust / Full",
		dock: "Dock Panel",
		dockTitle: "Dock into the right side panel",
		hide: "Hide",
		hideTitle: "Hide companion and free GPU resources",
		settings: "Settings",
		settingsTitle: "Open Live2D Companion settings",
		reset: "Reset",
		resetTitle: "Reset default window size and position",
		resizeCorners: {
			nw: "Drag top-left corner to resize",
			ne: "Drag top-right corner to resize",
			sw: "Drag bottom-left corner to resize",
			se: "Drag bottom-right corner to resize",
		},
	},
	panel: {
		noModelTitle: "No Live2D Model Installed",
		noModelDesc:
			"Open plugin settings to import a Cubism 3 / 4 / 5 Live2D ZIP archive, or place a model folder in the models directory.",
		openSettingsToImport: "Open Settings to Import",
		petModeTitle: "Floating Pet Mode Active",
		petModeDesc: "The companion is floating on screen. Click below to dock it into this side panel.",
		hiddenModeTitle: "Live2D Companion Hidden",
		hiddenModeDesc: "WebGL rendering is paused and GPU resources are released.",
		showInPanel: "Show in Side Panel",
		backToPet: "Floating Pet",
		settings: "Settings",
	},
	stage: {
		loadingAssets: (done, total) => `Loading model assets (${done}/${total})…`,
		renderError: (msg) => `Live2D render notice: ${msg}`,
		loadError: (msg) => `Failed to load Live2D model: ${msg}`,
	},
	card: {
		studying: "Studying",
		streakAccuracy: (combo, rateText) => `${combo} streak · ${rateText}`,
		altWithMood: (speaker, moodLabel) => `${speaker} (${moodLabel})`,
	},
	settings: {
		sec1Title: "1. Models & Assets",
		sec1Desc: "Drop any Cubism 3 / 4 / 5 Live2D model folder into the models directory, or import a ZIP archive directly.",
		uiLanguageLabel: "Plugin UI Language",
		uiLanguageHint: '"Auto" follows LearnHarness\'s active interface language (Chinese / English)',
		uiLanguageAuto: "Auto",
		uiLanguageZh: "简体中文",
		uiLanguageEn: "English",
		activeModelLabel: "Active Model",
		activeModelHint: "Switching models automatically switches persona prompt, bubble style, and mood bindings",
		noModelOption: "No models found (import a ZIP or open the models folder)",
		openModelsFolder: "Open Models Folder",
		openedFolder: (p) => `Opened folder: ${p}`,
		openFolderManual: (p) => `Please open folder manually: ${p}`,
		rescanModels: "Rescan",
		rescanning: "Scanning models directory…",
		rescanned: (count) => `Scan complete: ${count} model(s) found.`,
		importZip: "Import Model ZIP",
		readingZip: (name) => `Reading ${name}…`,
		uploadingZip: (name, pct) => `Uploading ${name} (${pct}%)…`,
		extractingZip: (name) => `Extracting and scanning ${name}…`,
		importSuccess: (count) => `Import complete! ${count} model(s) available.`,
		importFailed: (msg) => `Import failed: ${msg}`,
		modelsDirPrefix: (dir) => `Models folder: ${dir}`,

		sec2Title: "2. Display & Performance",
		sec2Desc: "Switch anytime between the floating desktop pet, docked side panel, or hidden zero-GPU mode.",
		displayModeLabel: "Display Mode",
		displayModeHint: "Drag and corner-resize the floating pet freely; Hidden mode releases WebGL completely",
		modePet: "Floating Pet",
		modePanel: "Side Panel",
		modeHidden: "Hidden",
		autoPauseLabel: "Auto-pause when window is hidden",
		autoPauseHint: "Saves GPU and battery while LearnHarness is in the background",
		maxFpsLabel: "Max Frame Rate",
		maxFpsHint: "30 FPS is smooth for study companionship; 24 or 30 is recommended on laptops",
		fps24: "24 FPS (Power Saver)",
		fps30: "30 FPS (Recommended)",
		fps60: "60 FPS (Smooth)",
		gazeLabel: "Eye & Head Gaze Tracking",
		gazeHint: "Softly follows the cursor when enabled; smoothly returns to straight ahead when disabled",
		brightnessLabel: "Dark-Theme Comfort Brightness",
		brightnessHint: "Softens high-key anime textures on dark themes; 84%–92% recommended (100% = raw texture)",
		shadowLabel: "Soft Drop Shadow",
		shadowHint: "Adds subtle contour shadow beneath the pet and inline mood illustrations",
		clickLabel: "Click-to-Interact",
		clickHint: "Click the character to trigger playful reactions and random lines",
		lipSyncLabel: "Streaming Lip-Sync",
		lipSyncHint: "Animates mouth movement while the tutor is streaming a reply",

		sec3Title: "3. Learning Reactions & Speech Bubbles",
		sec3Desc: "Celebrate answer streaks, confidence calibration, knowledge graph growth, and focus breaks.",
		eventReactLabel: "React to Learning Events",
		eventReactHint: "Automatically plays moods on questions, answers, tool runs, and graph updates",
		bubblesLabel: "Enable Speech Bubbles",
		bubblesHint: "Show concise feedback lines above the companion",
		bubbleDurationLabel: "Bubble Duration",
		bubbleDurationHint: "Auto-fades after 2–10s (click a bubble to dismiss immediately)",
		focusReminderLabel: "Focus Break Reminder",
		focusReminderHint: "Gentle hydration & stretch reminder during long study stretches",
		focusOff: "Off",
		focusMinutes: (m) => `${m} min`,
		bubbleEventsDisclosure: "Per-Event Bubble Triggers (6)",
		bubbleEventLabels: {
			combo: "Answer streak celebration",
			calibration: "Confidence calibration (high-conf miss / low-conf hit)",
			graph: "New knowledge graph nodes",
			jobs: "Background research / job finished",
			focus: "Focus hydration reminder",
			idle: "Idle wake-up nudge",
		},

		sec4Title: "4. Inline Mood Illustrations",
		sec4Desc:
			"Renders ```companion code blocks as expressive bust illustrations or highlighted emphasis cards; mood-only blocks always render as standalone illustrations.",
		cardsEnabledLabel: "Enable Inline Mood Illustrations",
		cardsEnabledHint: "When disabled, ```companion blocks fall back to plain code blocks",
		cardStyleLabel: "Default Style (With Text)",
		cardStyleHint: "Illustration: clean bust portrait + caption; Emphasis Card: bordered callout box with avatar & progress bar",
		styleIllustration: "Illustration",
		styleCard: "Emphasis Card",
		illusSizeLabel: "Illustration Height",
		illusSizeHint: "100–340px display height for standalone mood illustrations",
		avatarSizeLabel: "Emphasis Card Avatar Size",
		avatarSizeHint: "48–140px avatar size on the left of emphasis cards",
		densityLabel: "Emphasis Card Density",
		densityHint: "Adjusts padding and text sizing inside emphasis cards",
		densityCompact: "Compact",
		densityNormal: "Normal",
		densitySpacious: "Spacious",
		progressSourceLabel: "Card Progress Bar Source",
		progressSourceHint: "Displayed next to the speaker name on emphasis cards",
		progressPlan: "Lesson Plan Progress",
		progressAccuracy: "Streak & Accuracy",
		progressNone: "Hidden",
		avatarPriorityLabel: "Portrait & Avatar Source",
		avatarPriorityHint: "Place custom avatars/<mood>.png files in a model folder to override Live2D captures",
		priorityCustomFirst: "Prefer custom avatars/ images",
		priorityLive2dOnly: "Live2D auto-capture only",

		sec5Title: "5. Active Character Settings",
		sec5Desc: "Saved per model: display name, framing & offset, persona prompt, bubble copy, and mood bindings.",
		noModelSelectedBox: "No model selected. Import a Live2D ZIP above or drop a model folder in the models directory and click Rescan.",
		displayNameLabel: "Character Display Name",
		displayNameHint: "Shown in illustration captions, emphasis cards, and the model selector",
		save: "Save",
		saved: "Saved",
		framingLabel: "Framing Preset",
		framingHint: "Switch quickly between Full Body, Half Body, and Bust framing (stacks with fine zoom below)",
		scaleLabel: "Model Scale",
		scaleHint: "Fine zoom multiplier for the current display mode",
		offsetXLabel: "Horizontal Offset (X)",
		offsetYLabel: "Vertical Offset (Y)",
		offsetRangeHint: "-1.0 to 1.0",
		resetLayoutLabel: "Reset Framing & Position",
		resetLayoutHint: "Restores default scale, offset, and floating window coordinates",
		resetLayoutBtn: "Reset Layout",
		facingLabel: "Directional Motion Facing",
		facingHint: "Defaults to straight ahead (_C); Auto turns toward the screen based on left/right pet placement",
		facingC: "Straight Ahead (_C)",
		facingAuto: "Auto by Screen Side",
		facingL: "Face Left (_L)",
		facingR: "Face Right (_R)",
		personaToggleLabel: "Enable Character Persona Prompt",
		personaToggleHint: "Automatically injects this character's persona into tutor instructions; switches with the model",
		moodToolLabel: "Allow AI Mood Tool (set_companion_mood)",
		moodToolHint: "Registers set_companion_mood so the tutor can trigger live animations and bubbles",
		personaPromptTitle: "Character Persona Prompt",
		personaPromptHint: "Define voice, quirks, and interaction style; pair with the non-conflicting 10-voice.md template below.",
		personaPromptPlaceholder:
			"e.g., Speak as a lively yet rigorous study buddy who encourages the learner warmly while flagging subtle traps clearly…",
		savePersona: "Save Persona",
		personaSaved: "Persona saved.",
		bubbleCustomDisclosure: "Customize Speech Bubble Lines",
		presetLabel: "Tone Preset",
		presetHint: "One-click fill for all event bubbles and click lines",
		applyPreset: "Apply Preset",
		presetApplied: (label) => `Applied "${label}" preset.`,
		bubbleTemplateFields: [
			{ key: "combo", label: "Streak celebration", hint: "Variables: {combo}, {rate}" },
			{ key: "overconfident", label: "High-confidence miss", hint: "Variables: {confidence}, {combo}, {rate}" },
			{ key: "underconfident", label: "Low-confidence hit", hint: "Variables: {confidence}, {combo}, {rate}" },
			{ key: "dontKnow", label: 'Selected "I don\'t know"', hint: "Leave blank to disable" },
			{ key: "graphGrowth", label: "Knowledge graph growth", hint: "Variables: {nodes}, {chains}" },
			{ key: "jobDone", label: "Background job finished", hint: "Leave blank to disable" },
			{ key: "focusReminder", label: "Focus reminder", hint: "Variable: {minutes}" },
			{ key: "idleReminder", label: "Idle wake-up", hint: "Leave blank to disable" },
		],
		tapLinesLabel: "Click-to-interact lines (one per line)",
		saveBubbles: "Save Bubble Lines",
		bubblesSaved: "Bubble lines saved.",
		healthDisclosure: "Model Diagnostics & Mood Bindings",
		badgeMoc: (ver) => (ver !== null ? `Cubism MOC v${ver}` : "Cubism Model"),
		badgeTextures: (n) => `Textures ×${n}`,
		badgePhysicsOn: "Physics ✓",
		badgePhysicsOff: "No Physics",
		badgeBlinkOn: "Auto Blink ✓",
		badgeBlinkOff: "No EyeBlink",
		badgeLipOn: "LipSync ✓",
		badgeLipOff: "No LipSync",
		badgeMotions: (n) => `Motions ×${n}`,
		badgeExpressions: (n) => `Expressions ×${n}`,
		badgeDirectional: "Directional (_L/_C/_R)",
		noMotionOption: "(No motion)",
		noExpressionOption: "(No expression)",
		moodMotionAria: (m) => `${m} motion`,
		moodExprAria: (m) => `${m} expression`,
		previewBtn: "Play",
		autoRemapBtn: "Auto-Map Moods",
		autoRemapDone: "Auto-mapped all 8 moods heuristically.",

		sec6Title: "6. Non-Conflicting 10-voice.md Guide",
		sec6Desc:
			"LearnHarness's built-in 10-voice.md enforces fixed tone rules. If you enable a custom character persona, replace 10-voice.md with this template to preserve full pedagogical rigor while letting your companion control voice & style.",
		copyVoiceBtn: "Copy Non-Conflicting 10-voice.md",
		copiedBtn: "Copied!",
		copyVoiceOk: "Copied to clipboard — paste into your 10-voice.md.",
		copyVoiceFail: "Clipboard access denied — please copy the template text manually.",
	},
};

export function getStrings(lang: ResolvedLanguage): TranslationBundle {
	return lang === "zh-CN" ? ZH_CN : EN;
}

export function getStringsForSetting(pref: UiLanguageSetting | undefined): TranslationBundle {
	return getStrings(resolveUiLanguage(pref));
}
