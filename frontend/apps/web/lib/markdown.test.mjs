import assert from "node:assert/strict";
import test from "node:test";
import { parseMarkdownBlocks } from "./markdown.ts";

test("parseMarkdownBlocks parses headings, lists, quotes, and paragraphs", () => {
  const blocks = parseMarkdownBlocks([
    "# 选题方向",
    "",
    "1. 通勤容量切入",
    "2. 可拆洗结构切入",
    "",
    "- 重点卖点",
    "- 使用场景",
    "",
    "> 仅基于已提供资料",
    "",
    "普通段落",
  ].join("\n"));

  assert.deepEqual(blocks, [
    { type: "heading", level: 1, text: "选题方向" },
    { type: "ol", items: ["通勤容量切入", "可拆洗结构切入"] },
    { type: "ul", items: ["重点卖点", "使用场景"] },
    { type: "quote", lines: ["仅基于已提供资料"] },
    { type: "paragraph", lines: ["普通段落"] },
  ]);
});
