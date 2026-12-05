/**
 * Central brand & starter configuration for the Agent Scaffold.
 * Edit this single file to rebrand both the user workspace and admin console.
 */
export const SITE_CONFIG = {
  appName: "Agent Studio",
  appDescription: "通用全栈 AI Agent 工作台",
  adminTitle: "Agent Studio 管理后台",
  adminSubtitle: "后台管理",
  workspaceLabel: "智能工作台",
  welcomeTitle: "今天想一起完成什么？",
  welcomeSubtitle: "支持知识库检索、技能包、MCP 外部工具与多模态生成。",
  composerPlaceholder: "输入你的问题、任务目标，或上传资料开始协作…",
  loginSubtitle: "使用你的账号登录以继续工作。",
  loginFootnote: "账户由系统管理员创建；如需开通请联系管理员。",
  starterExamples: [
    {
      kind: "research" as const,
      label: "深度分析",
      description: "结合资料与工具梳理清晰结论",
      text: "帮我拆解一个项目方案，先从目标、现状和约束条件聊起。",
    },
    {
      kind: "draft" as const,
      label: "撰写文档",
      description: "基于已知事实生成结构化文稿",
      text: "帮我根据我提供的资料，撰写一份结构清晰的产品介绍文档。",
    },
    {
      kind: "cover" as const,
      label: "视觉生成",
      description: "按需求生成配图或视觉方案",
      text: "帮我设计并生成一张简洁高级的产品展示视觉图。",
    },
  ],
};
