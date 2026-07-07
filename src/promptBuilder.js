import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isPackaged = Boolean(process.pkg);

const rootDir = isPackaged
  ? path.join(path.dirname(__filename), "InfographicFactory")
  : (__dirname.endsWith("src") ? path.resolve(__dirname, "..") : __dirname);
const promptDir = path.join(rootDir, "prompts");

const templateByContentType = {
  poem: "poem-card.md",
  education: "education-card.md"
};

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function renderTemplate(template, variables) {
  let output = template;
  for (const [key, value] of Object.entries(variables)) {
    output = output.replace(new RegExp(`{{\\s*${escapeRegExp(key)}\\s*}}`, "g"), String(value ?? ""));
  }
  return output;
}

function getStyleVariables(style) {
  return {
    style_id: style.id,
    style_name: style.name,
    style_description: style.description,
    style_layout: style.layout,
    style_visual_keywords: style.visualKeywords,
    style_colors: style.colors,
    style_illustration: style.illustration,
    style_typography: style.typography,
    style_negative: style.negative
  };
}

async function loadTemplate(contentType) {
  const fileName = templateByContentType[contentType];
  if (!fileName) {
    throw new Error(`未找到内容类型对应的提示词模板：${contentType}`);
  }
  return fs.readFile(path.join(promptDir, fileName), "utf8");
}

export async function buildPoemPrompt({ poem, style, ratio, imageSize }) {
  const template = await loadTemplate("poem");
  return renderTemplate(template, {
    ratio,
    image_size: imageSize,
    title: poem.title,
    dynasty: poem.dynasty,
    author: poem.author,
    poem_text: poem.lines.join("\n"),
    ...getStyleVariables(style)
  });
}

const purposeLabels = {
  memory: "记忆型，方便收藏、背诵和复习",
  explain: "讲解型，把知识讲清楚",
  practice: "练习型，用于做题、打卡或检测",
  understand: "理解型，把抽象内容变直观",
  combo: "组合型，适合小红书多页笔记或合集"
};

function listValue(value) {
  if (Array.isArray(value)) {
    return value.join("；");
  }
  return value ?? "";
}

function formatItemContent(item) {
  const fields = item.fields || {};
  const lines = [
    `标题：${item.title}`,
    item.subtitle ? `副标题：${item.subtitle}` : "",
    item.subject ? `学科：${item.subject}` : "",
    item.grade ? `年级：${item.grade}` : "",
    fields.dynasty || fields.author ? `作者朝代：${[fields.dynasty, fields.author].filter(Boolean).join(" · ")}` : "",
    fields.originalText ? `原文：\n${fields.originalText}` : "",
    fields.body ? `知识说明：${fields.body}` : "",
    fields.example ? `示例/题目：${fields.example}` : "",
    fields.steps ? `步骤：${listValue(fields.steps)}` : "",
    fields.answer ? `答案：${fields.answer}` : "",
    fields.pitfall ? `易错点：${fields.pitfall}` : "",
    fields.mnemonic ? `记忆口诀：${fields.mnemonic}` : "",
    fields.practice ? `练习题：${listValue(fields.practice)}` : "",
    item.tags?.length ? `标签：${item.tags.join("、")}` : ""
  ].filter(Boolean);
  return lines.join("\n");
}

export async function buildEducationPrompt({ contentPack, item, plan, page, style, ratio, imageSize }) {
  const template = await loadTemplate("education");
  return renderTemplate(template, {
    ratio,
    image_size: imageSize,
    content_pack_name: contentPack.name,
    plan_name: plan.name,
    page_name: page.name,
    purpose_label: purposeLabels[plan.purpose] || plan.purpose,
    page_instruction: page.instruction,
    item_content: formatItemContent(item),
    included_fields: (plan.includedFields || []).join("、"),
    ...getStyleVariables(style)
  });
}
