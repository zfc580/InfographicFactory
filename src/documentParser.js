import fs from "node:fs/promises";
import path from "node:path";
import * as pdfParseModule from "pdf-parse";
const pdfParse = pdfParseModule.default || pdfParseModule;
import mammoth from "mammoth";
import { GoogleGenAI } from "@google/genai";
import https from "node:https";

const MIN_TOTAL_CHARS = 50;

export async function parseDocument(filePath, originalName) {
  const ext = path.extname(originalName).toLowerCase();
  let text = "";

  if (ext === ".pdf") {
    const buffer = await fs.readFile(filePath);
    let data;
    if (typeof pdfParse === "function") {
      data = await pdfParse(buffer);
    } else if (pdfParse && typeof pdfParse.PDFParse === "function") {
      const parser = new pdfParse.PDFParse({ data: buffer });
      data = await parser.getText();
      await parser.destroy();
    } else {
      throw new Error("无法初始化 pdf-parse 工具");
    }
    text = data.text || "";
  } else if (ext === ".docx") {
    const buffer = await fs.readFile(filePath);
    const result = await mammoth.extractRawText({ buffer });
    text = result.value || "";
  } else if (ext === ".md") {
    const raw = await fs.readFile(filePath, "utf-8");
    text = stripMarkdown(raw);
  } else if (ext === ".txt") {
    text = await fs.readFile(filePath, "utf-8");
  } else {
    throw new Error(`不支持的文件格式: ${ext}`);
  }

  text = normalizeText(text);

  return { text, fileName: originalName };
}

function stripMarkdown(md) {
  let text = md;
  text = text.replace(/^#{1,6}\s+.*/gm, "");
  text = text.replace(/\*\*(.+?)\*\*/g, "$1");
  text = text.replace(/\*(.+?)\*/g, "$1");
  text = text.replace(/~~(.+?)~~/g, "$1");
  text = text.replace(/`{3}[\s\S]*?`{3}/g, "");
  text = text.replace(/`(.+?)`/g, "$1");
  text = text.replace(/!\[.*?\]\(.*?\)/g, "");
  text = text.replace(/\[(.+?)\]\(.*?\)/g, "$1");
  text = text.replace(/^\s*[-*+]\s+/gm, "");
  text = text.replace(/^\s*\d+\.\s+/gm, "");
  text = text.replace(/^\s*>\s?/gm, "");
  text = text.replace(/^---+$/gm, "");
  text = text.replace(/\n{3,}/g, "\n\n");
  return text.trim();
}

function normalizeText(text) {
  text = text.replace(/\r\n/g, "\n");
  text = text.replace(/\t/g, "  ");
  text = text.replace(/[ \u3000]+/g, " ");
  text = text.replace(/\n /g, "\n");
  text = text.replace(/ \n/g, "\n");
  text = text.replace(/\n{3,}/g, "\n\n");
  return text.trim();
}

export async function splitIntoModules(text, apiKey) {
  const warnings = [];

  if (text.length < MIN_TOTAL_CHARS) {
    warnings.push("文档内容过少（不足50字），无法进行处理，请补充更多内容。");
    return { modules: [], warnings };
  }

  if (apiKey) {
    try {
      return await aiSplit(text, apiKey, warnings);
    } catch (error) {
      warnings.push(`AI 拆分失败，已回退到基础拆分：${error.message}`);
    }
  } else {
    // No API key: use basic split but inform the user clearly
    warnings.push(
      "⚠️ 当前未配置 API Key，已使用基础段落拆分。" +
      "如需 AI 智能主题提炼拆分（按语义自动归纳模块、浓缩内容），" +
      "请点击右上角「⚙ 模型设置」，填写 Gemini API Key 并保存后再试。"
    );
  }

  return basicSplit(text, warnings);
}

function callEvolinkChatApi(apiKey, body) {
  return new Promise((resolve, reject) => {
    const url = "https://api.evolink.ai/v1/chat/completions";
    const urlObj = new URL(url);
    const options = {
      method: "POST",
      hostname: urlObj.hostname,
      path: urlObj.pathname + urlObj.search,
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json"
      }
    };

    const req = https.request(options, (res) => {
      let chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const resBody = Buffer.concat(chunks).toString("utf8");
        if (res.statusCode >= 200 && res.statusCode < 300) {
          try {
            resolve(JSON.parse(resBody));
          } catch (e) {
            reject(new Error(`解析 JSON 失败：${e.message}，响应：${resBody.slice(0, 500)}`));
          }
        } else {
          reject(new Error(`EvoLink 接口返回状态码 ${res.statusCode}：${resBody.slice(0, 500)}`));
        }
      });
    });

    req.setTimeout(30000, () => {
      req.destroy();
      reject(new Error("连接 EvoLink 文本分析接口超时"));
    });

    req.on("error", (err) => {
      reject(err);
    });

    req.write(JSON.stringify(body));
    req.end();
  });
}

async function aiSplit(text, apiKey, warnings) {
  const truncatedText = text.length > 12000 ? text.slice(0, 12000) + "\n\n（内容已截断）" : text;

  const prompt = `你是一个内容分析和拆分专家。用户上传了一份文档，需要你分析文档内容，将其拆分为多个独立的"模块"，每个模块适合生成一张信息图图片。

## 分析步骤

1. **通读全文**，理解文档的整体结构和主题
2. **识别主题边界**，找出可以独立成模块的内容段落
3. **按主题拆分**，确保每个模块只讲述一个明确的主题或知识点
4. **提炼模块内容**，对每个模块的内容进行适当浓缩和概括，保留核心信息，去除冗余

## 拆分规则

- 每个模块应该是一个**独立、完整、自包含**的知识单元
- 模块之间**不重叠**，内容不重复
- 每个模块的内容控制在 **100-600 字**之间
- 如果某段内容太短（不足100字），尝试与相关内容合并
- 如果某段内容太长（超过600字），提炼核心要点进行浓缩
- 模块标题应该**简洁明确**，能概括该模块的核心内容

## 输出格式

请严格按照以下 JSON 格式输出，不要输出任何其他内容：

\`\`\`json
{
  "summary": "文档整体内容概述（一句话）",
  "modules": [
    {
      "title": "模块标题",
      "content": "模块的完整内容（100-600字）"
    }
  ]
}
\`\`\`

## 文档内容

${truncatedText}`;

  let jsonStr = "";
  const provider = process.env.DEFAULT_PROVIDER || "yunwu";

  if (provider === "evolink" || provider === "z-image-turbo") {
    console.log(`[aiSplit] Using EvoLink Gemini-2.5-Flash for text analysis...`);
    const body = {
      model: "gemini-2.5-flash",
      messages: [
        { role: "user", content: prompt }
      ],
      temperature: 0.3
    };
    const response = await callEvolinkChatApi(apiKey, body);
    const content = response?.choices?.[0]?.message?.content;
    if (!content) {
      throw new Error("EvoLink AI 未返回有效文本");
    }
    jsonStr = content.trim();
  } else {
    console.log(`[aiSplit] Using Google GenAI SDK for text analysis...`);
    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: prompt,
      config: {
        responseModalities: ["TEXT"],
        temperature: 0.3
      }
    });

    const textPart = response?.candidates?.[0]?.content?.parts?.find((p) => p.text);
    if (!textPart?.text) {
      throw new Error("AI 未返回有效文本");
    }
    jsonStr = textPart.text.trim();
  }

  const jsonMatch = jsonStr.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (jsonMatch) {
    jsonStr = jsonMatch[1].trim();
  }

  if (jsonStr.startsWith("```")) {
    jsonStr = jsonStr.replace(/^```(?:json)?\s*/, "").replace(/\s*```$/, "").trim();
  }

  let parsed;
  try {
    parsed = JSON.parse(jsonStr);
  } catch {
    const braceStart = jsonStr.indexOf("{");
    const braceEnd = jsonStr.lastIndexOf("}");
    if (braceStart >= 0 && braceEnd > braceStart) {
      parsed = JSON.parse(jsonStr.slice(braceStart, braceEnd + 1));
    } else {
      throw new Error("AI 返回的内容无法解析为 JSON");
    }
  }

  const rawModules = parsed.modules || [];

  if (rawModules.length === 0) {
    warnings.push("AI 未能识别出有效的内容模块，已回退到基础拆分。");
    return basicSplit(text, warnings);
  }

  const modules = rawModules.map((mod, index) => {
    const id = `custom_${String(index + 1).padStart(3, "0")}`;
    const content = (mod.content || "").trim();
    const title = (mod.title || "").trim() || content.slice(0, 50);
    return {
      id,
      title: title.length > 50 ? title.slice(0, 50) + "..." : title,
      content,
      charCount: content.length
    };
  }).filter((mod) => mod.content.length >= 10);

  if (modules.length === 0) {
    warnings.push("AI 拆分结果为空，已回退到基础拆分。");
    return basicSplit(text, warnings);
  }

  if (modules.length === 1) {
    warnings.push("AI 分析后认为内容较少，仅能生成 1 张图片。");
  }

  if (parsed.summary) {
    warnings.push(`AI 概述：${parsed.summary}`);
  }

  return { modules, warnings };
}

function basicSplit(text, warnings) {
  const paragraphs = text.split(/\n\n+/).map((p) => p.trim()).filter((p) => p.length > 0);

  if (paragraphs.length === 0) {
    warnings.push("文档内容过少，无法进行处理。");
    return { modules: [], warnings };
  }

  const chunks = groupParagraphs(paragraphs);

  const modules = chunks.map((chunk, index) => {
    const id = `custom_${String(index + 1).padStart(3, "0")}`;
    const firstLine = chunk.split("\n")[0].trim();
    const title = firstLine.length > 50 ? firstLine.slice(0, 50) + "..." : firstLine;
    return {
      id,
      title,
      content: chunk,
      charCount: chunk.length
    };
  });

  if (modules.length === 1) {
    warnings.push("内容较少，仅能生成 1 张图片。");
  }

  return { modules, warnings };
}

function groupParagraphs(paragraphs) {
  const MAX = 800;
  const chunks = [];
  let current = "";

  for (const para of paragraphs) {
    if (para.length > MAX) {
      if (current.length > 0) {
        chunks.push(current);
        current = "";
      }
      chunks.push(...splitLongParagraph(para));
      continue;
    }

    if (current.length === 0) {
      current = para;
    } else if (current.length + para.length <= MAX) {
      current = current + "\n\n" + para;
    } else {
      chunks.push(current);
      current = para;
    }
  }

  if (current.length > 0) {
    chunks.push(current);
  }

  return chunks;
}

function splitLongParagraph(text) {
  const MAX = 800;
  const sentences = [];
  const parts = text.split(/(?<=[。！？.!?\n])/);

  let current = "";
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;

    if (current.length === 0) {
      current = trimmed;
    } else if (current.length + trimmed.length <= MAX) {
      current = current + trimmed;
    } else {
      sentences.push(current);
      current = trimmed;
    }
  }

  if (current.length > 0) {
    sentences.push(current);
  }

  if (sentences.length === 0) {
    const words = text.split(/(?<=[，,；;、])/);
    let buf = "";
    for (const w of words) {
      const trimmed = w.trim();
      if (!trimmed) continue;
      if (buf.length === 0) {
        buf = trimmed;
      } else if (buf.length + trimmed.length <= MAX) {
        buf = buf + trimmed;
      } else {
        sentences.push(buf);
        buf = trimmed;
      }
    }
    if (buf.length > 0) {
      sentences.push(buf);
    }
  }

  return sentences.length > 0 ? sentences : [text];
}
