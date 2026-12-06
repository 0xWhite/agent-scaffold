import { BRAND_NAME, type Locale } from "../config";

export type QuickPromptItem = {
  id: "research" | "draft" | "cover" | "title";
  label: string;
  prompt: string;
};

export type ShowcaseCaseContent = {
  id: string;
  artKey: "research" | "draft" | "cover";
  kindLabel: string;
  badge: string;
  title: string;
  summary: string;
  prompt: string;
  ctaLabel: string;
  preview:
    | {
        type: "research";
        scope: string;
        angles: { heading: string; audience: string; hook: string; reason: string }[];
      }
    | {
        type: "draft";
        previousTitle: string;
        refinedTitle: string;
        body: string[];
        tags: string[];
      }
    | {
        type: "cover";
        direction: string;
        candidates: { label: string; headline: string; style: string; selected?: boolean }[];
      };
};

export type CapabilityItem = {
  iconKey: "layers" | "brain" | "sparkles" | "folder";
  title: string;
  description: string;
};

export type WorkflowStepItem = {
  step: string;
  title: string;
  description: string;
};

export type LandingBundle = {
  quickPrompts: QuickPromptItem[];
  showcaseCases: ShowcaseCaseContent[];
  capabilities: CapabilityItem[];
  workflowSteps: WorkflowStepItem[];
  starterShortcuts: {
    kind: "research" | "draft" | "cover";
    label: string;
    description: string;
    text: string;
  }[];
};

export const landingContent: Record<Locale, LandingBundle> = {
  zh: {
    quickPrompts: [
      {
        id: "research",
        label: "找爆款选题",
        prompt: "帮我想三个差异化选题，先从我的产品和目标人群聊起。",
      },
      {
        id: "draft",
        label: "写种草稿件",
        prompt: "帮我写一篇 500ml 可拆洗通勤水杯的种草稿件，突出早八通勤和办公室使用场景。",
      },
      {
        id: "cover",
        label: "做封面候选",
        prompt: "帮我围绕「极简磨砂修护精华」生成一组 3:4 封面候选图，风格干净通透。",
      },
      {
        id: "title",
        label: "改爆款标题",
        prompt: "我有一篇关于敏感肌换季修护的草稿，帮我打磨 5 个更有点击欲但不过度夸张的标题。",
      },
    ],
    showcaseCases: [
      {
        id: "research-cup",
        artKey: "research",
        kindLabel: "选题调研",
        badge: "3 个差异化角度",
        title: "500ml 可拆洗通勤水杯 · 早八人种草选题拆解",
        summary: "围绕高频痛点与真实讨论提炼切入方向，先定准角度再动笔，避免泛泛夸产品。",
        prompt: "帮我想三个差异化选题，产品是一款 500ml 可拆洗杯盖的通勤水杯，面向一二线早八通勤白领。",
        ctaLabel: "用这个选题方向开始创作",
        preview: {
          type: "research",
          scope: "聚焦早八通勤水杯在「清洁卫生、放包防漏、轻量化手感」三个高频痛点上的内容切入点。",
          angles: [
            {
              heading: "角度 01 · 痛点反转：杯盖发霉劝退清单",
              audience: "每天带咖啡/果茶上班的职场人",
              hook: "“喝了半年才敢拆开看杯盖胶圈，我直接换掉了办公室所有保温杯”",
              reason: "强共鸣切入，天然带出「整颗杯盖可拆洗」这一核心卖点。",
            },
            {
              heading: "角度 02 · 场景实测：单手开盖 + 放进通勤托特包",
              audience: "挤地铁、背电脑包的通勤族",
              hook: "“装满 500ml 倒置塞进包里坐 40 分钟地铁，它居然一滴没漏”",
              reason: "用真实通勤动线做测试画面，转化意愿高、适合图文或实拍短片。",
            },
            {
              heading: "角度 03 · 工位好物清单：百元内提升喝水频率",
              audience: "关注桌面美学与轻养生的年轻人",
              hook: "“工位上最容易被忽略的 3 件小事，换完水杯我每天多喝 1 升水”",
              reason: "以生活方式合集切入，软植入更自然，收藏率通常高于单品硬广。",
            },
          ],
        },
      },
      {
        id: "draft-note",
        artKey: "draft",
        kindLabel: "图文稿件",
        badge: "划词精修 · v2",
        title: "早八通勤救星！杯盖能整颗拆洗的水杯终于找到了",
        summary: "从产品卖点生成完整标题、正文与互动收尾，支持划词局部改写与版本逐行对比。",
        prompt: "帮我写一篇 500ml 可拆洗通勤水杯的种草稿件，口吻真实克制，不要堆砌夸张感叹号。",
        ctaLabel: "按这个结构写一篇笔记",
        preview: {
          type: "draft",
          previousTitle: "推荐一款非常好用的 500ml 通勤水杯，杯盖可以拆下来清洗",
          refinedTitle: "早八通勤救星！杯盖能整颗拆洗的水杯终于找到了",
          body: [
            "之前买过好几个颜值很高的保温杯，用不到一个月就被杯盖缝隙里的咖啡渍劝退——刷子伸不进去，胶圈又扣不出来，越用越膈应。",
            "最近换了这只 500ml 的通勤水杯，最戳我的是杯盖能直接整颗拆开冲洗，晚上回家 10 秒冲干净晾干，第二天装冰美式完全不串味。",
            "容量也刚好卡在平衡点：装满放进 14 寸通勤托特包不坠手，早八开会一上午刚好喝完一杯，不用频繁跑茶水间。",
            "如果你也在找一只放包里安心、清洗不费劲的日常水杯，可以先收藏这篇做个参考。你们平时装咖啡最多的是多大容量？评论区聊聊。",
          ],
          tags: ["#通勤好物", "#工位水杯推荐", "#早八人的日常", "#实用好物分享"],
        },
      },
      {
        id: "cover-visual",
        artKey: "cover",
        kindLabel: "封面组",
        badge: "3 张候选 · 3:4",
        title: "极简磨砂修护精华 · 高质感通透风封面方案",
        summary: "一次生成多张候选构图并支持选中单张微调，把视觉统一在品牌自己的调性里。",
        prompt: "帮我围绕极简磨砂修护精华生成一组 3:4 封面候选图，想要干净高级的通透光影感。",
        ctaLabel: "生成同款风格封面",
        preview: {
          type: "cover",
          direction: "采用 3:4 竖版静物构图，保留上部留白区放精简主标题，突出磨砂玻璃瓶身通透光感与克制高级感。",
          candidates: [
            {
              label: "候选 01",
              headline: "换季烂脸自救：这瓶磨砂精华让我稳了一整个月",
              style: "柔光侧逆光 + 居中展台构图，适合成分党与实测笔记",
              selected: true,
            },
            {
              label: "候选 02",
              headline: "精简护肤留一瓶，敏感肌秋冬安心底气",
              style: "大面积呼吸感留白 + 顶部细衬线大字，适合氛围感种草",
            },
            {
              label: "候选 03",
              headline: "连续空瓶 3 支的修护精华，到底值不值得冲？",
              style: "局部近景微距 + 对比标签贴纸，适合测评与复购分享",
            },
          ],
        },
      },
    ],
    capabilities: [
      {
        iconKey: "layers",
        title: "双栏成果工作区",
        description: "左侧多轮对话，右侧实时沉淀调研、稿件与封面组；支持划词改写、版本对比与一键回滚。",
      },
      {
        iconKey: "brain",
        title: "知识库与长期记忆",
        description: "导入品牌文档并沉淀账号人设、受众偏好与禁用词，新开对话自动沿用，无需反复交代背景。",
      },
      {
        iconKey: "sparkles",
        title: "可复用创作技能",
        description: "把爆款标题公式、垂类测评框架或团队审美规范沉淀为技能，每次创作按需一键挂载。",
      },
      {
        iconKey: "folder",
        title: "资料库与多模态素材",
        description: "集中管理商品实拍图、参考视频与历史成果，在对话中随时调取并继续二次创作。",
      },
    ],
    workflowSteps: [
      {
        step: "01",
        title: "抛出商品与目标",
        description: "一句话说明卖点、人群或上传商品实拍素材，也可以直接套用预设创作场景。",
      },
      {
        step: "02",
        title: "实时调研与多轮共创",
        description: "Agent 拆解选题角度、生成结构化笔记与封面候选，过程中关键决策随时确认。",
      },
      {
        step: "03",
        title: "成果区精修与发布",
        description: "对单句划词改写、逐张微调封面、查看版本差异，满意后一键复制或下载成品。",
      },
    ],
    starterShortcuts: [
      {
        kind: "research",
        label: "找选题",
        description: "调研参考，提炼内容角度",
        text: "帮我想三个差异化选题，先从我的产品和目标人群聊起。",
      },
      {
        kind: "draft",
        label: "写稿件",
        description: "从核心卖点到标题和正文",
        text: "帮我写一篇完整的内容草稿。",
      },
      {
        kind: "cover",
        label: "做封面",
        description: "生成多张候选，逐张调整",
        text: "帮我做一组视觉封面候选。",
      },
    ],
  },
  en: {
    quickPrompts: [
      {
        id: "research",
        label: "Find viral angles",
        prompt: "Brainstorm three content angles for my product, starting from our core features and target audience.",
      },
      {
        id: "draft",
        label: "Write a product post",
        prompt: "Write a social post for a 500ml commuter tumbler with a fully detachable lid, focusing on morning commute and desk use.",
      },
      {
        id: "cover",
        label: "Design cover options",
        prompt: "Generate a set of 3:4 minimalist frosted repair serum cover candidates with clean, airy lighting.",
      },
      {
        id: "title",
        label: "Polish headlines",
        prompt: "I have a skincare post on seasonal barrier repair. Craft 5 click-worthy yet grounded headlines without hype.",
      },
    ],
    showcaseCases: [
      {
        id: "research-cup",
        artKey: "research",
        kindLabel: "Topic Research",
        badge: "3 Distinct Angles",
        title: "500ml Detachable-Lid Tumbler · Commuter Content Breakdown",
        summary: "Distill high-resonance hooks from real pain points before writing — no generic feature dumps.",
        prompt: "Suggest three content angles for a 500ml commuter tumbler with a fully detachable lid aimed at young office commuters.",
        ctaLabel: "Start creating with this angle",
        preview: {
          type: "research",
          scope: "Focused on three high-frequency commuter pain points: lid hygiene, leak-proof bag carry, and lightweight feel.",
          angles: [
            {
              heading: "Angle 01 · Pain-Point Reveal: Hidden Mold Under Tumbler Lids",
              audience: "Daily iced-coffee & tea office commuters",
              hook: "\"I finally pried open my old tumbler lid gasket after 6 months—and replaced every mug at my desk\"",
              reason: "High-relatability hook that naturally highlights the fully detachable, easy-rinse lid.",
            },
            {
              heading: "Angle 02 · Real-World Test: Upside-Down in a Subway Tote",
              audience: "Subway & laptop-bag commuters",
              hook: "\"Filled 500ml, tossed upside down in my work tote for a 40-minute ride—not a single drop leaked\"",
              reason: "Visual commute proof drives high purchase intent for both carousel posts and short clips.",
            },
            {
              heading: "Angle 03 · Desk Upgrade List: Drink 1L More Without Trying",
              audience: "Aesthetic-minded wellness & desk-setup fans",
              hook: "\"Three tiny desk upgrades that quietly got me drinking an extra liter of water every day\"",
              reason: "Lifestyle roundup framing feels organic and typically earns higher save rates than hard ads.",
            },
          ],
        },
      },
      {
        id: "draft-note",
        artKey: "draft",
        kindLabel: "Copy Draft",
        badge: "Inline Edit · v2",
        title: "Morning Commute Lifesaver: A Tumbler Whose Lid Comes Completely Apart",
        summary: "Generates complete headlines, body copy, and engagement closers with inline rewrite and version diffs.",
        prompt: "Write a grounded, authentic product review post for a 500ml detachable-lid commuter tumbler without over-the-top hype.",
        ctaLabel: "Write a post with this structure",
        preview: {
          type: "draft",
          previousTitle: "Recommending a really great 500ml commuter tumbler with a removable lid",
          refinedTitle: "Morning Commute Lifesaver: A Tumbler Whose Lid Comes Completely Apart",
          body: [
            "I've bought plenty of aesthetic insulated mugs before, only to give up on them within a month because of coffee stains trapped inside the lid crevices—no brush fits, and the silicone ring won't budge.",
            "Switching to this 500ml commuter tumbler solved my biggest pet peeve: the entire lid disassembles in seconds for a thorough rinse, leaving zero lingering smell for tomorrow's iced Americano.",
            "The capacity hits the sweet spot too: light enough for a 14-inch work tote, and one full pour carries me smoothly through morning stand-ups without constant pantry trips.",
            "If you want a worry-free daily tumbler that's effortless to clean, bookmark this for later. What tumbler size do you usually carry for coffee? Drop it below.",
          ],
          tags: ["#CommuteEssentials", "#DeskSetup", "#DailyCarry", "#HonestFinds"],
        },
      },
      {
        id: "cover-visual",
        artKey: "cover",
        kindLabel: "Cover Series",
        badge: "3 Candidates · 3:4",
        title: "Minimalist Frosted Repair Serum · Clean Editorial Cover Suite",
        summary: "Generate multiple compositions in one pass and fine-tune individual slides while keeping brand consistency.",
        prompt: "Create a set of 3:4 editorial cover candidates for a minimalist frosted glass repair serum with clean translucent lighting.",
        ctaLabel: "Generate covers in this style",
        preview: {
          type: "cover",
          direction: "3:4 vertical still-life framing with generous top breathing room for crisp headlines, spotlighting frosted-glass translucency.",
          candidates: [
            {
              label: "Option 01",
              headline: "Seasonal Skin SOS: The Frosted Serum That Kept My Barrier Calm All Month",
              style: "Soft side-backlight + centered plinth, ideal for ingredient breakdowns and reviews",
              selected: true,
            },
            {
              label: "Option 02",
              headline: "One Essential Bottle for Calm, Resilient Cold-Weather Skin",
              style: "Airy negative space + fine serif top title, built for editorial aesthetic feeds",
            },
            {
              label: "Option 03",
              headline: "3 Empty Bottles Later: Is This Repair Serum Actually Worth Restocking?",
              style: "Macro texture close-up + subtle comparison tags, great for repurchase reviews",
            },
          ],
        },
      },
    ],
    capabilities: [
      {
        iconKey: "layers",
        title: "Split-View Artifact Workspace",
        description: "Multi-turn chat on the left; live research, drafts, covers, and videos on the right with inline edits and version rollback.",
      },
      {
        iconKey: "brain",
        title: "Knowledge Base & Long-Term Memory",
        description: "Import brand docs and retain tone, audience preferences, and guardrails automatically across every new chat.",
      },
      {
        iconKey: "sparkles",
        title: "Reusable Creative Skills",
        description: "Package headline formulas, review frameworks, and visual guidelines into Skills you can attach on demand.",
      },
      {
        iconKey: "folder",
        title: "Unified Asset Library",
        description: "Organize product photos, reference clips, and generated deliverables to pull straight back into any conversation.",
      },
    ],
    workflowSteps: [
      {
        step: "01",
        title: "Share Product & Goal",
        description: "Describe your product, audience, or drop in reference assets—or kick off from a built-in prompt starter.",
      },
      {
        step: "02",
        title: "Research & Co-Create",
        description: `${BRAND_NAME} maps out angles, structured drafts, and cover sets while checking in before costly media runs.`,
      },
      {
        step: "03",
        title: "Refine & Export",
        description: "Highlight sentences to rewrite, tweak individual covers, compare versions, then copy or download in one click.",
      },
    ],
    starterShortcuts: [
      {
        kind: "research",
        label: "Research Angles",
        description: "Explore references and shape fresh hooks",
        text: "Brainstorm three content angles for my product, starting from our specs and target audience.",
      },
      {
        kind: "draft",
        label: "Write a Post",
        description: "Turn product facts into headline & body copy",
        text: "Help me write a product post.",
      },
      {
        kind: "cover",
        label: "Create Covers",
        description: "Generate cover candidates and tweak each slide",
        text: "Generate a set of cover candidates for my post.",
      },
    ],
  },
};
