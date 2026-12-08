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
        label: "深度调研分析",
        prompt: "帮我拆解一个新业务落地方案，先从目标用户、现状痛点和关键约束条件聊起。",
      },
      {
        id: "draft",
        label: "撰写方案文档",
        prompt: "帮我撰写一份 AI 知识库与工作流升级方案，突出阶段目标、架构设计与预期收益。",
      },
      {
        id: "cover",
        label: "生成视觉方案",
        prompt: "帮我围绕「年度产品发布会主视觉」生成一组 3:4 极简科技感候选图，留白干净克制。",
      },
      {
        id: "title",
        label: "精修核心表述",
        prompt: "我有一份产品升级说明草稿，帮我提炼 5 个更清晰有力、面向管理层与客户的核心标题。",
      },
    ],
    showcaseCases: [
      {
        id: "research-rollout",
        artKey: "research",
        kindLabel: "深度调研",
        badge: "3 个切入方向",
        title: "企业内部 AI 知识助手 · 落地优先级与切入路径分析",
        summary: "围绕高频业务痛点与现有资料拆解可行路径，先对齐结论与约束，再展开完整方案。",
        prompt: "帮我分析团队引入 AI Agent 工作台的三个高 ROI 落地切入点，面向 50 人规模的产研与运营团队。",
        ctaLabel: "按这个分析框架开始对话",
        preview: {
          type: "research",
          scope: "结合「高频重复检索、跨部门文档协作、人工确认闭环」三个维度评估团队首批落地场景。",
          angles: [
            {
              heading: "方向 01 · 知识库问答：沉淀 SOP 与历史方案",
              audience: "新入职成员与一线支持团队",
              hook: "“把分散在 PDF、Wiki 和群聊里的规范统一入库，提问直接带出处角标溯源”",
              reason: "接入成本最低、见效最快，可量化降低 60% 以上重复咨询与找文档耗时。",
            },
            {
              heading: "方向 02 · 结构化文档协作：周报、PRD 与方案初稿",
              audience: "产品经理、项目负责人与运营团队",
              hook: "“挂载团队专属 Skill 模板，左侧对话补背景，右侧直接产出可逐句精修的方案稿”",
              reason: "结合长期记忆与版本 Diff 对比，输出稳定贴合团队口径，显著压缩初稿周期。",
            },
            {
              heading: "方向 03 · 工具调用 + 人工确认：串联外部业务系统",
              audience: "技术运维与自动化流程负责人",
              hook: "“通过标准 MCP 接入工单与数据接口，高风险写操作自动挂起等待人工审批”",
              reason: "在保证安全边界和可观测审计的前提下，把 Agent 从对话问答升级为可执行工作流。",
            },
          ],
        },
      },
      {
        id: "draft-proposal",
        artKey: "draft",
        kindLabel: "结构化文档",
        badge: "划词精修 · v2",
        title: "Q3 智能工作台升级方案：打通知识库、技能包与人工确认闭环",
        summary: "根据已知事实生成结构清晰的方案文稿，支持划词局部改写、版本 Diff 对比与一键回滚。",
        prompt: "帮我撰写一份 Q3 智能工作台升级方案摘要，面向团队评审，重点说明架构收益与分阶段节奏。",
        ctaLabel: "按这个结构生成文档",
        preview: {
          type: "draft",
          previousTitle: "关于 Q3 升级公司内部 AI 工具和知识库的一些想法说明",
          refinedTitle: "Q3 智能工作台升级方案：打通知识库、技能包与人工确认闭环",
          body: [
            "过去两个季度，团队已在多个场景尝试大模型对话，但普遍停留在单次问答——背景每次重说、规范散落各处、产出质量高度依赖个人提示词经验。",
            "本季度升级聚焦三项底座能力：首先将产品手册与规范统一接入 RAG 知识库，所有回答强制带引用溯源；其次把高频作业流程封装为可复用 Skill，按需一键挂载。",
            "针对涉及外部系统或高成本多模态调用的环节，引入执行中 Checkpoint 人工确认机制，参数可现场修订后再放行，兼顾执行效率与风控边界。",
            "整体分两阶段推进：第 1–3 周完成知识库与技能迁移，第 4–6 周接入核心 MCP 工具并上线成本与耗时可观测看板。欢迎在评论区补充各业务线优先接入清单。",
          ],
          tags: ["#AI工作台", "#RAG知识库", "#Skill技能包", "#人机协作"],
        },
      },
      {
        id: "visual-key-art",
        artKey: "cover",
        kindLabel: "视觉方案",
        badge: "3 组候选 · 3:4",
        title: "年度产品发布会 · 极简科技感主视觉候选方案",
        summary: "一次生成多版视觉构图并支持选中单张微调，确保输出严格贴合品牌视觉调性。",
        prompt: "帮我围绕「年度产品发布会」生成一组 3:4 极简科技感主视觉候选图，突出秩序感与通透光影。",
        ctaLabel: "生成同款风格视觉",
        preview: {
          type: "cover",
          direction: "采用 3:4 竖版静物与几何光影构图，保留上方呼吸感留白区用于主标题排布，整体克制高级。",
          candidates: [
            {
              label: "方案 01",
              headline: "下一代 AI Agent 工作台：从对话到可信交付",
              style: "柔和侧逆光 + 居中几何玻璃体，适合官网头图与发布会海报",
              selected: true,
            },
            {
              label: "方案 02",
              headline: "让知识、工具与记忆在同一画布协同运转",
              style: "大面积留白 + 细衬线排版层次，适合白皮书与活动邀请函",
            },
            {
              label: "方案 03",
              headline: "模块化全栈架构 · 5 分钟定制你的专属 Agent",
              style: "微距材质特写 + 结构化标签注释，适合产品特性页与功能演示",
            },
          ],
        },
      },
    ],
    capabilities: [
      {
        iconKey: "layers",
        title: "双栏成果工作区",
        description: "左侧多轮对话与执行时间线，右侧实时沉淀调研、文档与视觉成果；支持划词改写、版本对比与回滚。",
      },
      {
        iconKey: "brain",
        title: "知识库与长期记忆",
        description: "内置个人与公共 RAG 知识库，并自动提炼跨会话长期记忆，新开对话无缝沿用上下文与偏好。",
      },
      {
        iconKey: "sparkles",
        title: "可插拔技能与 MCP 生态",
        description: "将标准作业流程封装为多文件 Skill，配合标准 MCP 外部工具与人工确认机制，按需灵活组装。",
      },
      {
        iconKey: "folder",
        title: "资产库与多模态协作",
        description: "统一沉淀文档、图片、视频与参考素材，随时回溯来源对话或直接调取用于下一轮任务。",
      },
    ],
    workflowSteps: [
      {
        step: "01",
        title: "输入目标与上下文",
        description: "说明任务目标、上传参考资料或勾选知识库与技能包，也可以从预设示例快速起步。",
      },
      {
        step: "02",
        title: "自主执行与关键确认",
        description: "Agent 自动检索知识、调用工具并流式输出进度；涉及关键参数或外部动作时暂停交由你确认。",
      },
      {
        step: "03",
        title: "精修对比与一键交付",
        description: "在右侧工作区划词改写、微调视觉候选、查看版本 Diff，满意后直接复制、下载或沉淀入库。",
      },
    ],
    starterShortcuts: [
      {
        kind: "research",
        label: "深度调研",
        description: "结合资料与参考梳理清晰结论",
        text: "帮我拆解一个业务落地方案，先从目标、现状和关键约束聊起。",
      },
      {
        kind: "draft",
        label: "撰写文档",
        description: "基于已知事实生成结构化文稿",
        text: "帮我根据已有资料，撰写一份结构清晰的方案说明文档。",
      },
      {
        kind: "cover",
        label: "视觉生成",
        description: "生成多组视觉候选，支持单张微调",
        text: "帮我设计并生成一组简洁高级的产品展示视觉候选图。",
      },
    ],
  },
  en: {
    quickPrompts: [
      {
        id: "research",
        label: "Deep Research",
        prompt: "Help me break down a project rollout plan, starting from goals, current bottlenecks, and key constraints.",
      },
      {
        id: "draft",
        label: "Draft Proposal",
        prompt: "Write a structured proposal for upgrading our internal AI workspace with RAG, Skills, and human approvals.",
      },
      {
        id: "cover",
        label: "Generate Visuals",
        prompt: "Generate a set of 3:4 minimalist tech key visual candidates for our annual product keynote.",
      },
      {
        id: "title",
        label: "Refine Copy",
        prompt: "I have a draft product release summary. Craft 5 crisp, executive-ready headlines without fluff.",
      },
    ],
    showcaseCases: [
      {
        id: "research-rollout",
        artKey: "research",
        kindLabel: "Deep Research",
        badge: "3 Rollout Tracks",
        title: "Internal AI Knowledge Agent · Rollout Priorities & Value Breakdown",
        summary: "Evaluate high-impact use cases against real constraints before committing to a full build.",
        prompt: "Analyze three high-ROI rollout tracks for adopting an internal AI Agent workspace across a 50-person product & ops team.",
        ctaLabel: "Start with this analysis framework",
        preview: {
          type: "research",
          scope: "Assessed across three dimensions: recurring knowledge lookup, structured document workflows, and approval-gated automation.",
          angles: [
            {
              heading: "Track 01 · Grounded Knowledge Q&A for SOPs & Docs",
              audience: "New hires & frontline support teams",
              hook: "\"Unify scattered PDFs, wikis, and playbooks into one RAG index with clickable source citations\"",
              reason: "Fastest time to value—measurably cuts repetitive lookup questions by over 60%.",
            },
            {
              heading: "Track 02 · Structured Docs: Specs, Proposals & Briefs",
              audience: "Product managers, team leads & operations",
              hook: "\"Attach team Skills on demand—chat on the left while refining versioned deliverables on the right\"",
              reason: "Long-term memory and inline diffs keep tone consistent and compress first-draft turnaround.",
            },
            {
              heading: "Track 03 · Tool Execution with Human-in-the-Loop",
              audience: "Engineering & workflow automation leads",
              hook: "\"Connect tickets and APIs via standard MCP while pausing high-impact writes for explicit approval\"",
              reason: "Moves the agent from passive Q&A to auditable execution without compromising safety.",
            },
          ],
        },
      },
      {
        id: "draft-proposal",
        artKey: "draft",
        kindLabel: "Structured Doc",
        badge: "Inline Edit · v2",
        title: "Q3 AI Workspace Upgrade: Unifying RAG, Skills & Approval Checkpoints",
        summary: "Generates executive-ready documents grounded in facts, complete with inline rewrite and version diffs.",
        prompt: "Draft a concise Q3 AI workspace upgrade proposal covering architecture gains and a two-phase rollout plan.",
        ctaLabel: "Draft a document with this structure",
        preview: {
          type: "draft",
          previousTitle: "Some thoughts on upgrading our internal AI tools and knowledge base in Q3",
          refinedTitle: "Q3 AI Workspace Upgrade: Unifying RAG, Skills & Approval Checkpoints",
          body: [
            "Over the past two quarters, team members experimented with LLM chat across workflows, yet usage remained ad-hoc—repeating context every session with inconsistent output quality.",
            "This upgrade focuses on three durable primitives: indexing manuals and specs into a citation-backed RAG knowledge base, and packaging repeatable workflows into reusable Skills.",
            "For external tool calls and costly multimodal tasks, execution checkpoints pause automatically so reviewers can inspect or edit parameters before proceeding.",
            "Rollout spans two phases: weeks 1–3 migrate core docs and Skills; weeks 4–6 connect priority MCP servers with execution tracing and cost visibility.",
          ],
          tags: ["#AIAgent", "#RAG", "#Skills", "#HumanInTheLoop"],
        },
      },
      {
        id: "visual-key-art",
        artKey: "cover",
        kindLabel: "Visual Suite",
        badge: "3 Concepts · 3:4",
        title: "Annual Product Keynote · Minimalist Editorial Key Visuals",
        summary: "Generate multiple art directions in one pass and refine individual frames while keeping brand consistency.",
        prompt: "Create 3:4 minimalist tech key visual candidates for an annual product keynote with clean lighting and generous space.",
        ctaLabel: "Generate visuals in this style",
        preview: {
          type: "cover",
          direction: "3:4 vertical geometric composition with clean upper negative space for typography and translucent studio lighting.",
          candidates: [
            {
              label: "Concept 01",
              headline: "Next-Gen AI Agent Workspace: From Chat to Trusted Delivery",
              style: "Soft side-backlight + centered glass prism, ideal for hero banners & keynote posters",
              selected: true,
            },
            {
              label: "Concept 02",
              headline: "Knowledge, Tools, and Memory Working on One Canvas",
              style: "Airy negative space + refined typography hierarchy, suited for whitepapers & invites",
            },
            {
              label: "Concept 03",
              headline: "Modular Full-Stack Architecture · Ship Your Agent Faster",
              style: "Macro material close-up + crisp callout badges, great for feature spotlights",
            },
          ],
        },
      },
    ],
    capabilities: [
      {
        iconKey: "layers",
        title: "Split-View Artifact Workspace",
        description: "Multi-turn chat and live execution timeline on the left; versioned research, docs, and visuals on the right with inline diffs.",
      },
      {
        iconKey: "brain",
        title: "Knowledge Base & Long-Term Memory",
        description: "Combine personal and shared RAG indexes with cross-session memory so context carries forward automatically.",
      },
      {
        iconKey: "sparkles",
        title: "Pluggable Skills & MCP Tools",
        description: "Package workflows into reusable multi-file Skills, connect external MCP servers, and guard critical actions with approvals.",
      },
      {
        iconKey: "folder",
        title: "Unified Asset Library",
        description: "Organize documents, images, videos, and source materials to trace provenance or reuse in any conversation.",
      },
    ],
    workflowSteps: [
      {
        step: "01",
        title: "Share Goal & Context",
        description: "Describe your task, attach reference materials, or toggle knowledge bases and Skills—or start from a built-in example.",
      },
      {
        step: "02",
        title: "Autonomous Run & Checkpoints",
        description: `${BRAND_NAME} retrieves context, invokes tools, and streams step-by-step progress—pausing for your sign-off on key decisions.`,
      },
      {
        step: "03",
        title: "Refine, Compare & Deliver",
        description: "Highlight passages to rewrite, fine-tune visuals, inspect version diffs, then copy, download, or save to your library.",
      },
    ],
    starterShortcuts: [
      {
        kind: "research",
        label: "Deep Research",
        description: "Synthesize facts & sources into clear angles",
        text: "Help me break down a project plan, starting from our goals, context, and key constraints.",
      },
      {
        kind: "draft",
        label: "Draft Document",
        description: "Turn structured facts into polished copy",
        text: "Help me draft a clear, structured proposal based on my notes.",
      },
      {
        kind: "cover",
        label: "Visual Generation",
        description: "Generate visual options and refine each frame",
        text: "Generate a set of clean, editorial visual concepts for our product showcase.",
      },
    ],
  },
};
