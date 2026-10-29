import fs from "node:fs/promises";
import path from "node:path";
import * as pdfParseModule from "pdf-parse";
import mammoth from "mammoth";
import { contentLength } from "../public/content-policy.js";
const pdfParse = pdfParseModule.default || pdfParseModule;

export async function parseDocument(filePath, originalName, { preservePages = false } = {}) {
  const ext = path.extname(originalName).toLowerCase();
  let text = "";
  if (ext === ".pdf") {
    const buffer = await fs.readFile(filePath);
    if (typeof pdfParse === "function") text = (await pdfParse(buffer)).text || "";
    else if (typeof pdfParse.PDFParse === "function") {
      const parser = new pdfParse.PDFParse({ data: buffer });
      try { text = (await parser.getText()).text || ""; } finally { await parser.destroy(); }
    } else throw new Error("无法初始化PDF解析");
    if (!text.trim()) throw new Error("未提取到文字，扫描件请先识别成文字后再导入。");
  } else if (ext === ".docx") {
    text = (await mammoth.extractRawText({ buffer: await fs.readFile(filePath) })).value || "";
  } else if (ext === ".md" || ext === ".txt") {
    text = await fs.readFile(filePath, "utf8");
    if (ext === ".md" && !preservePages) text = stripMarkdown(text);
  } else throw new Error("不支持的文件格式：" + ext);
  return { text: normalizeText(text), fileName: originalName };
}

function stripMarkdown(text) {
  return text.replace(/^#{1,6}\s+/gm, "").replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/~~(.+?)~~/g, "$1").replace(/\x60{3}[^\n]*\n/g, "").replace(/\x60/g, "")
    .replace(/!\[.*?\]\(.*?\)/g, "").replace(/\[(.+?)\]\(.*?\)/g, "$1")
    .replace(/^\s*>\s?/gm, "");
}
function normalizeText(text) {
  return String(text).replace(/\r\n/g, "\n").replace(/\t/g, "  ")
    .replace(/[ \u3000]+/g, " ").replace(/\n /g, "\n").replace(/ \n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}
export const countCharacters = contentLength;

// Splitting retains source excerpts. Enrichment is a separate, explicit workflow.
export async function splitIntoModules(input, _apiKey) {
  const text = normalizeText(input);
  const count = contentLength(text);
  if (!count) return { modules: [], warnings: ["请先输入内容。"] };
  if (count > 12000) throw new Error("内容超过12000字，请分批导入；原文不会被静默截断。");
  if (count <= 500) return {
    mode: "single_summary", sourceCharCount: count,
    modules: [{ id: "custom_001", title: Array.from(text.split(/[。！？\n]/u)[0]).slice(0, 24).join("") || "一图读懂",
      content: text, charCount: count, mode: "single_summary" }],
    warnings: ["原文" + count + "字 · 单图呈现，不自动拆页；可选择AI丰富内容。"]
  };
  const chunks = [];
  let current = "";
  const flush = () => { if (current.trim()) chunks.push(current.trim()); current = ""; };
  const parts = text.match(/[^。！？.!?\n]+[。！？.!?\n]*|[。！？.!?\n]+/gu) || [text];
  for (const part of parts) {
    if (contentLength(current + part) > 800) flush();
    if (contentLength(part) <= 800) { current += part; continue; }
    for (const char of Array.from(part)) {
      if (contentLength(current + char) > 800) flush();
      current += char;
    }
  }
  flush();
  let offset = 0;
  return { mode: "source_excerpts", sourceCharCount: count, modules: chunks.map((content, i) => {
    const start = text.indexOf(content, offset); offset = start + content.length;
    return { id: "custom_" + String(i + 1).padStart(3, "0"), title: Array.from(content.split(/[。！？\n]/u)[0]).slice(0, 24).join(""),
      content, charCount: contentLength(content), sourceStart: start, sourceEnd: offset };
  }), warnings: ["已按原文段落与句子整理，保留全部内容；可逐项编辑后生成。"] };
}
