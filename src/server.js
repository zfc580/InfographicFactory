import "./polyfills.js";
import express from "express";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import multer from "multer";
import crypto from "node:crypto";
import os from "node:os";
import { exec } from "node:child_process";
import http from "node:http";
import https from "node:https";
import { GoogleGenAI } from "@google/genai";
import { dimensionsForRatio, makeMockPng } from "./png.js";
import { buildEducationPrompt } from "./promptBuilder.js";
import { imageSizes, ratios, stylePacks } from "./styles.js";
import { initDatabase, getUserById, getUserByName, createUser, deductUserQuota, logGeneration, getUserCustomItems, updateUserCustomItems, dbAll, getUnusedCode, useCode, createPaymentOrder, getOrderByNo, fulfillOrder } from "./db.js";
import { hashPassword, comparePassword, generateAccessToken, authenticateToken } from "./auth.js";
import { parseDocument, splitIntoModules } from "./documentParser.js";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = [".pdf", ".md", ".docx", ".txt", ".doc"];
    const fileName = file.originalname || file.name || "";
    const ext = path.extname(fileName).toLowerCase();
    if (allowed.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error("不支持的文件格式，仅支持 PDF、Markdown、Word (.docx) 和 TXT 文件。"));
    }
  }
});

const customItems = [];

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isPackaged = Boolean(process.pkg);

const rootDir = isPackaged
  ? path.join(path.dirname(__filename), "InfographicFactory")
  : (__dirname.endsWith("src") ? path.resolve(__dirname, "..") : __dirname);
const publicDir = path.join(rootDir, "public");
const poemPath = path.join(rootDir, "data", "poems", "primary-school-poems-75.json");
const knowledgePath = path.join(rootDir, "data", "content-packs", "primary-knowledge-1-6.json");
const plansPath = path.join(rootDir, "data", "generation-plans", "education-plans.json");

// Redirect write paths to process.cwd() when running inside packaged EXE
const localDir = isPackaged 
  ? path.join(process.cwd(), ".local")
  : path.join(rootDir, ".local");
const configPath = path.join(localDir, "config.json");
const runsDir = path.join(localDir, "runs");
const uploadsDir = path.join(localDir, "uploads");
const latestRunPath = path.join(runsDir, "latest-prompts.json");
const generatedIndexPath = path.join(localDir, "generated-index.json");
const defaultOutputDir = path.join(localDir, "output");

const app = express();
const port = Number(process.env.PORT || 5173);

app.use(express.json({ limit: "2mb" }));
app.use(express.static(publicDir));

async function ensureLocalDirs() {
  await fs.mkdir(localDir, { recursive: true });
  await fs.mkdir(runsDir, { recursive: true });
  await fs.mkdir(uploadsDir, { recursive: true });
  await fs.mkdir(defaultOutputDir, { recursive: true });
}

async function readJson(filePath) {
  const raw = await fs.readFile(filePath, "utf8");
  return JSON.parse(raw);
}

let testConfigInMemory = null;

async function readConfig() {
  if (process.env.INIT_FREE_QUOTA === "9999") {
    if (testConfigInMemory) return testConfigInMemory;
    try {
      const raw = await fs.readFile(configPath, "utf8");
      testConfigInMemory = JSON.parse(raw);
      return testConfigInMemory;
    } catch {
      return { provider: "mock", apiKey: "", model: "" };
    }
  }
  return {
    provider: process.env.DEFAULT_PROVIDER || "yunwu",
    apiKey: process.env.DEFAULT_API_KEY || "",
    model: process.env.DEFAULT_MODEL || "gpt-image-2"
  };
}

async function writeConfig(config) {
  if (process.env.INIT_FREE_QUOTA === "9999") {
    const allowedProviders = ["gpt", "gemini", "yunwu", "mock"];
    if (config.provider && !allowedProviders.includes(config.provider)) {
      throw new Error("不支持的生图平台。");
    }
    testConfigInMemory = {
      provider: config.provider || "mock",
      apiKey: config.apiKey || "",
      model: config.model || ""
    };
    await ensureLocalDirs();
    await fs.writeFile(configPath, JSON.stringify(testConfigInMemory, null, 2), "utf8");
    return testConfigInMemory;
  }
  return readConfig();
}

async function readPoems() {
  return readJson(poemPath);
}

async function readKnowledgePack() {
  return readJson(knowledgePath);
}

async function readPlans() {
  return readJson(plansPath);
}

async function readGeneratedIndex() {
  try {
    return await readJson(generatedIndexPath);
  } catch {
    return {};
  }
}

async function writeGeneratedIndex(index) {
  await ensureLocalDirs();
  await fs.writeFile(generatedIndexPath, JSON.stringify(index, null, 2), "utf8");
}

function markItemsGenerated(index, contentPackId, itemIds, planId) {
  const now = new Date().toISOString();
  index[contentPackId] ||= {};
  for (const itemId of itemIds) {
    index[contentPackId][itemId] ||= { plans: {} };
    index[contentPackId][itemId].lastGeneratedAt = now;
    index[contentPackId][itemId].plans[planId] = now;
  }
  return index;
}

function generatedState(index, contentPackId, itemId) {
  const record = index?.[contentPackId]?.[itemId];
  return {
    generated: Boolean(record?.lastGeneratedAt),
    lastGeneratedAt: record?.lastGeneratedAt || "",
    generatedPlans: record?.plans || {}
  };
}

function uniqueSorted(values) {
  return [...new Set(values.filter(Boolean))].sort((a, b) => String(a).localeCompare(String(b), "zh-CN"));
}

function inferPoemTags(poem) {
  const text = [poem.title, poem.author, poem.dynasty, ...(poem.lines || [])].join("");
  const tags = [poem.dynasty, poem.author];
  if (/月|思|乡|忆/.test(text)) tags.push("思乡");
  if (/春|柳|花|风|草/.test(text)) tags.push("写景");
  if (/江|河|湖|海|山|川/.test(text)) tags.push("山水");
  if (/送|别|故人/.test(text)) tags.push("送别");
  if (/儿童|牧童|鹅|鱼|鸟/.test(text)) tags.push("低龄友好");
  return uniqueSorted(tags);
}

function normalizePoem(poem) {
  const originalText = (poem.lines || []).join("\n");
  const tags = inferPoemTags(poem);
  return {
    id: poem.id,
    sequence: poem.sequence,
    type: "poem",
    title: poem.title,
    subtitle: `${poem.dynasty} · ${poem.author}`,
    subject: "语文",
    grade: "1-6年级",
    semester: "通用",
    unit: "古诗词",
    tags,
    searchText: [poem.title, poem.author, poem.dynasty, ...(poem.aliases || []), ...tags, originalText].join(" "),
    previewText: originalText.replace(/\n/g, " "),
    fields: {
      dynasty: poem.dynasty,
      author: poem.author,
      aliases: poem.aliases || [],
      originalText,
      body: `这是一首适合小学阶段背诵与理解的古诗词，可根据方案生成原文、注释、译文、考点、背诵或诗意插画。`,
      practice: ["补全诗句", "写出作者和朝代", "说说诗句描写的画面"],
      pitfall: "注意不要写错诗句中的关键字，理解诗句时要结合画面和作者情感。"
    },
    source: poem
  };
}

function normalizeKnowledgeItem(item) {
  const tags = uniqueSorted([item.subject, item.grade, item.unit, ...(item.tags || [])]);
  return {
    id: item.id,
    sequence: item.sequence,
    type: "knowledge",
    title: item.title,
    subtitle: `${item.grade} · ${item.subject}`,
    subject: item.subject,
    grade: item.grade,
    semester: item.semester,
    unit: item.unit,
    tags,
    searchText: [
      item.title,
      item.subject,
      item.grade,
      item.semester,
      item.unit,
      item.body,
      item.example,
      item.answer,
      item.pitfall,
      item.mnemonic,
      ...(item.tags || [])
    ].join(" "),
    previewText: item.body,
    fields: {
      body: item.body,
      example: item.example,
      steps: item.steps || [],
      answer: item.answer,
      pitfall: item.pitfall,
      mnemonic: item.mnemonic,
      practice: item.practice || []
    },
    source: item
  };
}

async function getContentPack(contentPackId) {
  if (contentPackId === "primary_poems_75") {
    const poemData = await readPoems();
    const items = poemData.poems.map(normalizePoem);
    return {
      id: "primary_poems_75",
      name: "小学必背古诗词 75 首",
      description: poemData.description,
      type: "poem",
      gradeBand: "1-6",
      itemCount: items.length,
      items
    };
  }

  if (contentPackId === "primary_knowledge_1_6") {
    const packData = await readKnowledgePack();
    const items = packData.items.map(normalizeKnowledgeItem);
    return {
      id: packData.id,
      name: packData.name,
      description: packData.description,
      type: "knowledge",
      gradeBand: packData.gradeBand,
      itemCount: items.length,
      items
    };
  }

  throw new Error(`未知内容包：${contentPackId}`);
}

async function getAllContentPacks() {
  return Promise.all([
    getContentPack("primary_poems_75"),
    getContentPack("primary_knowledge_1_6")
  ]);
}

function summarizePack(pack, plans, generatedIndex) {
  const relatedPlans = plans.filter((plan) => plan.contentPackIds.includes(pack.id));
  const generatedCount = pack.items.filter((item) => generatedState(generatedIndex, pack.id, item.id).generated).length;
  return {
    id: pack.id,
    name: pack.name,
    description: pack.description,
    type: pack.type,
    gradeBand: pack.gradeBand,
    itemCount: pack.itemCount,
    generatedCount,
    filters: {
      subjects: uniqueSorted(pack.items.map((item) => item.subject)),
      grades: uniqueSorted(pack.items.map((item) => item.grade)),
      units: uniqueSorted(pack.items.map((item) => item.unit)),
      tags: uniqueSorted(pack.items.flatMap((item) => item.tags || []))
    },
    recommendedPlanIds: relatedPlans.map((plan) => plan.id)
  };
}

function sanitizeSegment(value) {
  return String(value)
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "")
    .replace(/\s+/g, "")
    .slice(0, 48) || "未命名";
}

function makeFileBaseName({ item, plan, page, styleId, ratio, imageSize }) {
  const seq = String(item.sequence).padStart(3, "0");
  const ratioPart = ratio.replace(":", "x");
  const sizePart = sanitizeSegment(imageSize);
  return [
    seq,
    sanitizeSegment(item.title),
    sanitizeSegment(plan.id),
    sanitizeSegment(page.id),
    sanitizeSegment(styleId),
    ratioPart,
    sizePart
  ].join("_");
}

function extensionForMimeType(mimeType) {
  const map = {
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/png": "png",
    "image/webp": "webp"
  };
  return map[mimeType] ?? "png";
}

function mimeTypeForFile(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const map = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp"
  };
  return map[ext] ?? "application/octet-stream";
}

function makePreviewUrl(outputPath) {
  return `/api/preview-image?path=${encodeURIComponent(outputPath)}`;
}

function mapRatioToDalleSize(ratio) {
  if (ratio === "9:16") return "1024x1792";
  if (ratio === "16:9") return "1792x1024";
  return "1024x1024"; // DALL-E 3 default square
}

function callPostApi(url, headers, body) {
  console.log(`[callPostApi] Initializing POST request to ${url}...`);
  return new Promise((resolve, reject) => {
    const urlObj = new URL(url);
    const options = {
      method: "POST",
      hostname: urlObj.hostname,
      path: urlObj.pathname + urlObj.search,
      headers: headers
    };

    const req = https.request(options, (res) => {
      console.log(`[callPostApi] Response headers received. Status code: ${res.statusCode}`);
      let chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const resBody = Buffer.concat(chunks).toString("utf8");
        console.log(`[callPostApi] Response body fully read. Length: ${resBody.length} bytes.`);
        if (res.statusCode >= 200 && res.statusCode < 300) {
          try {
            resolve(JSON.parse(resBody));
          } catch (e) {
            reject(new Error(`解析响应 JSON 失败：${e.message}，响应内容：${resBody.slice(0, 500)}`));
          }
        } else {
          reject(new Error(`接口响应状态错误 (${res.statusCode})：${resBody.slice(0, 500)}`));
        }
      });
    });

    // Set connection/socket timeout of 30 seconds to prevent hanging
    req.setTimeout(30000, () => {
      console.error(`[callPostApi] POST request to ${url} timed out after 30s.`);
      req.destroy();
      reject(new Error("连接大模型生图接口超时。如果您正在使用海外云服务器，国内中转商的 IP 防火墙可能会拦截境外云主机访问，建议配置并切换为海外直接提供商（如 gpt 或 gemini）。"));
    });

    req.on("error", (err) => {
      console.error(`[callPostApi] POST request failed: ${err.message}`);
      reject(err);
    });
    req.write(JSON.stringify(body));
    req.end();
  });
}

function callGetApi(url, headers) {
  console.log(`[callGetApi] Initializing GET request to ${url}...`);
  return new Promise((resolve, reject) => {
    const urlObj = new URL(url);
    const options = {
      method: "GET",
      hostname: urlObj.hostname,
      path: urlObj.pathname + urlObj.search,
      headers: headers
    };

    const req = https.request(options, (res) => {
      console.log(`[callGetApi] Response headers received. Status code: ${res.statusCode}`);
      let chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const resBody = Buffer.concat(chunks).toString("utf8");
        console.log(`[callGetApi] Response body fully read. Length: ${resBody.length} bytes.`);
        if (res.statusCode >= 200 && res.statusCode < 300) {
          try {
            resolve(JSON.parse(resBody));
          } catch (e) {
            reject(new Error(`解析响应 JSON 失败：${e.message}，响应内容：${resBody.slice(0, 500)}`));
          }
        } else {
          reject(new Error(`接口响应状态错误 (${res.statusCode})：${resBody.slice(0, 500)}`));
        }
      });
    });

    req.setTimeout(15000, () => {
      console.error(`[callGetApi] GET request to ${url} timed out after 15s.`);
      req.destroy();
      reject(new Error("连接大模型状态接口超时，请检查网络状态。"));
    });

    req.on("error", (err) => {
      console.error(`[callGetApi] GET request failed: ${err.message}`);
      reject(err);
    });
    req.end();
  });
}

function downloadImage(url) {
  console.log(`[downloadImage] Starting HTTP GET request to: ${url}`);
  return new Promise((resolve, reject) => {
    const client = url.startsWith("https") ? https : http;
    const req = client.get(url, (res) => {
      console.log(`[downloadImage] HTTP response status: ${res.statusCode}`);
      if (res.statusCode !== 200) {
        reject(new Error(`下载图片失败，状态码：${res.statusCode}`));
        return;
      }
      let chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        resolve(Buffer.concat(chunks));
      });
    });

    // Set download timeout of 20 seconds
    req.setTimeout(20000, () => {
      console.error(`[downloadImage] Download from ${url} timed out after 20s.`);
      req.destroy();
      reject(new Error("下载生成结果图片超时，请重试。"));
    });

    req.on("error", (err) => {
      console.error(`[downloadImage] Download failed with error: ${err.message}`);
      reject(err);
    });
  });
}

async function callEvolinkImageApi({ apiKey, prompt, ratio, model }) {
  const url = "https://api.evolink.ai/v1/images/generations";
  console.log(`[EvoLink API] Sending task creation to ${url} using model: ${model || "z-image-turbo"}`);

  const headers = {
    "Authorization": `Bearer ${apiKey}`,
    "Content-Type": "application/json"
  };
  const size = ratio || "1:1";
  const body = {
    model: model || "z-image-turbo",
    prompt: prompt,
    size: size
  };

  const createRes = await callPostApi(url, headers, body);
  const taskId = createRes?.id;
  if (!taskId) {
    throw new Error(`创建 EvoLink 任务失败，响应未包含 id。完整响应：${JSON.stringify(createRes)}`);
  }

  console.log(`[EvoLink API] Task created. Task ID: ${taskId}. Starting status polling...`);

  const maxRetries = 80;
  const pollIntervalMs = 3000;
  const statusUrl = `https://api.evolink.ai/v1/tasks/${taskId}`;
  const statusHeaders = {
    "Authorization": `Bearer ${apiKey}`
  };

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    if (attempt > 1) {
      await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    }

    console.log(`[EvoLink API] Polling status (Attempt ${attempt}/${maxRetries})...`);
    const statusRes = await callGetApi(statusUrl, statusHeaders);
    const status = statusRes?.status;
    const progress = statusRes?.progress ?? 0;

    console.log(`[EvoLink API] Task ID: ${taskId}, Status: ${status}, Progress: ${progress}%`);

    if (status === "completed") {
      const imageUrl = statusRes?.results?.[0];
      if (!imageUrl) {
        throw new Error(`EvoLink 任务已完成，但未包含结果图片 URL。完整响应：${JSON.stringify(statusRes)}`);
      }

      console.log(`[EvoLink API] Task completed! Downloading image: ${imageUrl}`);
      const buffer = await downloadImage(imageUrl);
      return {
        model: model || "z-image-turbo",
        mimeType: "image/png",
        buffer: buffer
      };
    }

    if (status === "failed") {
      const errorDetail = statusRes?.error;
      const errMsg = errorDetail?.message || "未知原因";
      const errCode = errorDetail?.code || "unknown_error";
      throw new Error(`EvoLink 任务生成失败 (${errCode}): ${errMsg}`);
    }
  }

  throw new Error(`EvoLink 任务生成超时，已重试 ${maxRetries} 次。`);
}

async function callYunwuImageApi({ apiKey, prompt, ratio, model }) {
  const url = "https://www.yunwuai.cc/v1/images/generations";
  console.log(`[Yunwu API] Sending request to ${url} using model: ${model || "dall-e-3"}`);
  
  const headers = {
    "Authorization": `Bearer ${apiKey}`,
    "Content-Type": "application/json"
  };
  const size = mapRatioToDalleSize(ratio);
  const body = {
    model: model || "dall-e-3",
    prompt: prompt,
    n: 1,
    size: size
  };

  const response = await callPostApi(url, headers, body);
  console.log("[Yunwu API] Response received successfully.");
  
  const imgData = response?.data?.[0];
  if (!imgData) {
    throw new Error(`云雾 API 响应成功但未包含图像数据。完整响应：${JSON.stringify(response)}`);
  }

  let buffer;
  if (imgData.b64_json) {
    console.log("[Yunwu API] Image data returned as b64_json.");
    buffer = Buffer.from(imgData.b64_json, "base64");
  } else if (imgData.url) {
    console.log(`[Yunwu API] Image URL returned: ${imgData.url}. Downloading...`);
    buffer = await downloadImage(imgData.url);
    console.log(`[Yunwu API] Download completed, buffer size: ${buffer.length} bytes.`);
  } else {
    throw new Error(`云雾 API 响应数据既不包含 url 也不包含 b64_json。完整响应：${JSON.stringify(response)}`);
  }

  return {
    model: model || "dall-e-3",
    mimeType: "image/png",
    buffer: buffer
  };
}

async function generateMockImage({ outputDir, fileName, item, page, styleId, ratio }) {
  const [width, height] = dimensionsForRatio(ratio);
  const buffer = makeMockPng({ width, height, title: `${item.title}:${page.id}`, styleId, ratio });
  const outputPath = path.join(outputDir, fileName);
  await fs.writeFile(outputPath, buffer);
  return outputPath;
}

function findInlineImagePart(responseJson) {
  const parts = responseJson?.candidates?.[0]?.content?.parts ?? responseJson?.parts ?? [];
  return parts.find((part) => part.inlineData?.data || part.inline_data?.data);
}

async function callGeminiImageApi({ apiKey, prompt, ratio, imageSize }) {
  const models = ["gemini-3.1-flash-image", "gemini-2.5-flash-image"];
  const errors = [];
  const ai = new GoogleGenAI({ apiKey });

  for (const model of models) {
    try {
      const imageConfig = model === "gemini-2.5-flash-image"
        ? { aspectRatio: ratio }
        : { aspectRatio: ratio, imageSize };
      const response = await ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          responseModalities: ["TEXT", "IMAGE"],
          responseFormat: {
            image: imageConfig
          }
        }
      });

      const imagePart = findInlineImagePart(response);
      if (!imagePart) {
        const textPart = response?.candidates?.[0]?.content?.parts?.find((part) => part.text);
        const textMessage = textPart?.text ? `返回了文字但没有图片：${textPart.text.slice(0, 160)}` : "返回结果中没有图片数据";
        errors.push(`${model}: ${textMessage}`);
        continue;
      }

      const inlineData = imagePart.inlineData ?? imagePart.inline_data;
      return {
        model,
        mimeType: inlineData.mimeType ?? inlineData.mime_type ?? "image/png",
        buffer: Buffer.from(inlineData.data, "base64")
      };
    } catch (error) {
      errors.push(`${model}: ${error.message}`);
      continue;
    }
  }

  throw new Error(`Gemini 生图失败：${errors.join("；")}`);
}

async function generateImage({ config, outputDir, fileBaseName, item, page, styleId, ratio, imageSize, prompt }) {
  if (config.provider === "gemini") {
    const result = await callGeminiImageApi({ apiKey: config.apiKey, prompt, ratio, imageSize });
    const fileName = `${fileBaseName}.${extensionForMimeType(result.mimeType)}`;
    const outputPath = path.join(outputDir, fileName);
    await fs.writeFile(outputPath, result.buffer);
    return { fileName, outputPath, model: result.model, mimeType: result.mimeType, mock: false };
  }

  if (config.provider === "yunwu") {
    const result = await callYunwuImageApi({ apiKey: config.apiKey, prompt, ratio, model: config.model });
    const fileName = `${fileBaseName}.png`;
    const outputPath = path.join(outputDir, fileName);
    await fs.writeFile(outputPath, result.buffer);
    return { fileName, outputPath, model: result.model, mimeType: result.mimeType, mock: false };
  }

  if (config.provider === "evolink" || config.provider === "z-image-turbo") {
    const result = await callEvolinkImageApi({ apiKey: config.apiKey, prompt, ratio, model: config.model });
    const fileName = `${fileBaseName}.png`;
    const outputPath = path.join(outputDir, fileName);
    await fs.writeFile(outputPath, result.buffer);
    return { fileName, outputPath, model: result.model, mimeType: result.mimeType, mock: false };
  }

  const fileName = `${fileBaseName}.png`;
  const outputPath = await generateMockImage({ outputDir, fileName, item, page, styleId, ratio });
  return { fileName, outputPath, model: "mock", mimeType: "image/png", mock: true };
}

app.get("/api/health", async (_req, res) => {
  res.json({ ok: true });
});

app.get("/api/poems", async (_req, res) => {
  try {
    const data = await readPoems();
    res.json(data);
  } catch (error) {
    res.status(500).json({ error: `无法读取古诗词内容包：${error.message}` });
  }
});

app.post("/api/log", (req, res) => {
  console.log("[Client Log]", req.body.message || "");
  res.json({ ok: true });
});

app.get("/api/content-packs", async (_req, res) => {
  try {
    const [packs, plans, generatedIndex] = await Promise.all([
      getAllContentPacks(),
      readPlans(),
      readGeneratedIndex()
    ]);
    res.json({
      contentPacks: packs.map((pack) => summarizePack(pack, plans, generatedIndex)),
      generationPlans: plans,
      styles: stylePacks,
      ratios,
      imageSizes
    });
  } catch (error) {
    res.status(500).json({ error: `无法读取内容配置：${error.message}` });
  }
});

app.get("/api/content-items", async (req, res) => {
  try {
    const contentPackId = String(req.query.packId || "primary_poems_75");
    const [pack, generatedIndex] = await Promise.all([
      getContentPack(contentPackId),
      readGeneratedIndex()
    ]);
    const items = pack.items.map((item) => ({
      ...item,
      ...generatedState(generatedIndex, pack.id, item.id)
    }));
    res.json({
      pack: {
        id: pack.id,
        name: pack.name,
        description: pack.description,
        type: pack.type,
        gradeBand: pack.gradeBand,
        itemCount: pack.itemCount
      },
      items
    });
  } catch (error) {
    res.status(500).json({ error: `无法读取内容条目：${error.message}` });
  }
});

app.get("/api/styles", (_req, res) => {
  res.json({ styles: stylePacks, ratios, imageSizes });
});

app.get("/api/config", async (_req, res) => {
  const config = await readConfig();
  const responseData = { 
    provider: config.provider, 
    hasApiKey: Boolean(config.apiKey), 
    model: config.model,
    defaultOutputDir: defaultOutputDir 
  };
  if (process.env.INIT_FREE_QUOTA === "9999") {
    responseData.apiKey = config.apiKey;
  }
  res.json(responseData);
});

app.post("/api/config", async (req, res) => {
  if (process.env.INIT_FREE_QUOTA === "9999") {
    const { provider, apiKey, model } = req.body;
    try {
      const config = await writeConfig({ provider, apiKey, model });
      return res.json({ provider: config.provider, hasApiKey: Boolean(config.apiKey), model: config.model });
    } catch (e) {
      if (e.message === "不支持的生图平台。") {
        return res.status(400).json({ error: e.message });
      }
      return res.status(500).json({ error: `保存配置失败：${e.message}` });
    }
  }
  res.json({ message: "配置已在服务端通过环境变量托管，不支持客户端在线修改。" });
});

// --- Authentication & SaaS Quota Routes ---

app.post("/api/auth/register", async (req, res) => {
  try {
    const username = String(req.body.username || "").trim();
    const password = String(req.body.password || "").trim();
    const registrationCode = String(req.body.registrationCode || "").trim();

    if (!registrationCode) {
      return res.status(400).json({ error: "注册失败：邀请码/验证码不能为空。" });
    }
    const codeRecord = await getUnusedCode(registrationCode);
    if (!codeRecord) {
      return res.status(400).json({ error: "注册失败：邀请码/验证码不存在或已被使用。" });
    }

    if (!username || !password) {
      return res.status(400).json({ error: "用户名和密码不能为空。" });
    }
    if (username.length < 3 || username.length > 20) {
      return res.status(400).json({ error: "用户名长度限制为 3-20 位。" });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: "密码长度不能低于 6 位。" });
    }

    const existingUser = await getUserByName(username);
    if (existingUser) {
      return res.status(400).json({ error: "用户名已存在，请换一个。" });
    }

    const passwordHash = await hashPassword(password);
    const initialQuota = parseInt(process.env.INIT_FREE_QUOTA || "10", 10);
    
    const result = await createUser(username, passwordHash, initialQuota);
    await useCode(registrationCode, result.id);
    
    const token = generateAccessToken(result.id, username);

    res.json({
      message: "注册成功并已自动登录",
      token,
      username,
      quota: initialQuota
    });
  } catch (error) {
    res.status(500).json({ error: `注册失败：${error.message}` });
  }
});

app.post("/api/auth/login", async (req, res) => {
  try {
    const username = String(req.body.username || "").trim();
    const password = String(req.body.password || "").trim();

    if (!username || !password) {
      return res.status(400).json({ error: "用户名和密码不能为空。" });
    }

    const user = await getUserByName(username);
    if (!user) {
      return res.status(401).json({ error: "用户名或密码错误。" });
    }

    const isMatch = await comparePassword(password, user.password_hash);
    if (!isMatch) {
      return res.status(401).json({ error: "用户名或密码错误。" });
    }

    const token = generateAccessToken(user.id, user.username);
    res.json({
      message: "登录成功",
      token,
      username: user.username,
      quota: user.quota
    });
  } catch (error) {
    res.status(500).json({ error: `登录失败：${error.message}` });
  }
});

app.get("/api/auth/me", authenticateToken, async (req, res) => {
  try {
    const user = await getUserById(req.user.id);
    if (!user) {
      return res.status(404).json({ error: "用户不存在。" });
    }
    res.json({
      username: user.username,
      quota: user.quota
    });
  } catch (error) {
    res.status(500).json({ error: `获取用户信息失败：${error.message}` });
  }
});

app.get("/api/last-prompts", async (_req, res) => {
  try {
    const raw = await fs.readFile(latestRunPath, "utf8");
    res.type("json").send(raw);
  } catch {
    res.json({ prompts: [] });
  }
});

app.get("/api/preview-image", async (req, res) => {
  try {
    const filePath = String(req.query.path || "");
    if (!filePath) {
      res.status(400).send("Missing image path.");
      return;
    }
    let targetPath = filePath;
    // Fallback: If path contains "output", resolve it relative to our defaultOutputDir (handles local DB paths on Railway)
    if (filePath.includes('/output/') || filePath.includes('\\output\\') || filePath.endsWith('/output') || filePath.endsWith('\\output')) {
      const fileName = path.basename(filePath);
      targetPath = path.join(defaultOutputDir, fileName);
    }
    const resolvedPath = path.resolve(targetPath);

    // Path Traversal Prevention
    const allowedDirs = [
      path.resolve(rootDir),
      path.resolve(localDir),
      path.resolve(os.tmpdir())
    ];
    const isAllowed = allowedDirs.some(dir => {
      const relative = path.relative(dir, resolvedPath);
      if (path.isAbsolute(relative)) return false;
      if (relative === "") return true;
      const parts = relative.split(/[\\/]/);
      return parts[0] !== '..';
    });

    if (!isAllowed) {
      res.status(403).send("Access denied.");
      return;
    }

    await fs.access(resolvedPath);
    res.type(mimeTypeForFile(resolvedPath));
    res.send(await fs.readFile(resolvedPath));
  } catch (error) {
    res.status(404).send(`Image not found: ${error.message}`);
  }
});

app.post("/api/upload-document", authenticateToken, upload.single("file"), async (req, res) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: "请上传一个文件。" });
      return;
    }
    await ensureLocalDirs();
    const originalName = req.file.originalname || req.file.name || "upload.txt";
    const filePath = path.join(uploadsDir, originalName);
    await fs.writeFile(filePath, req.file.buffer);

    const parsed = await parseDocument(filePath, originalName);
    const text = parsed.text;
    const config = await readConfig();
    const apiKey = config.apiKey || "";
    const { modules, warnings } = await splitIntoModules(text, apiKey);
    if (config.provider !== "mock" && !apiKey) {
      warnings.push("AI 拆分失败，已回退到基础拆分：未配置 API Key。");
    }

    res.json({ fileName: originalName, text, modules, warnings });
  } catch (error) {
    res.status(500).json({ error: `文件上传解析失败：${error.message}` });
  }
});

app.post("/api/parse-text", authenticateToken, async (req, res) => {
  try {
    const text = String(req.body.text || "");
    if (!text.trim()) {
      res.status(400).json({ error: "请提供要解析的文本内容。" });
      return;
    }
    const config = await readConfig();
    const apiKey = config.apiKey || "";
    const { modules, warnings } = await splitIntoModules(text, apiKey);
    if (config.provider !== "mock" && !apiKey) {
      warnings.push("AI 拆分失败，已回退到基础拆分：未配置 API Key。");
    }
    res.json({ modules, warnings });
  } catch (error) {
    res.status(500).json({ error: `文本解析失败：${error.message}` });
  }
});

app.get("/api/custom-items", authenticateToken, async (req, res) => {
  try {
    const items = await getUserCustomItems(req.user.id);
    res.json({ items });
  } catch (error) {
    res.status(500).json({ error: `拉取自定义条目失败：${error.message}` });
  }
});

app.post("/api/custom-items", authenticateToken, async (req, res) => {
  try {
    const items = Array.isArray(req.body.items) ? req.body.items : [];
    await updateUserCustomItems(req.user.id, items);
    res.json({ ok: true, count: items.length });
  } catch (error) {
    res.status(500).json({ error: `保存自定义条目失败：${error.message}` });
  }
});

app.get("/api/history", authenticateToken, async (req, res) => {
  try {
    const rows = await dbAll(
      "SELECT id, item_title as itemTitle, plan_name as planName, style_name as styleName, ratio, file_name as fileName, preview_url as previewUrl, created_at as createdAt FROM generation_logs WHERE user_id = ? AND status = 'success' ORDER BY created_at DESC",
      [req.user.id]
    );
    res.json({ history: rows });
  } catch (error) {
    res.status(500).json({ error: `拉取生成历史失败：${error.message}` });
  }
});

// --- Payment Order & Checkout Routes ---

app.post("/api/payment/create-order", authenticateToken, async (req, res) => {
  try {
    const { amount, points, paymentMethod } = req.body;
    if (!amount || !points || !paymentMethod) {
      return res.status(400).json({ error: "参数不完整。" });
    }

    const orderNo = "ORDER-" + Date.now() + "-" + crypto.randomBytes(4).toString("hex").toUpperCase();
    await createPaymentOrder({
      userId: req.user.id,
      orderNo,
      amount,
      points,
      paymentMethod
    });

    // Currently we only have mock payment, we return the mock pay URL
    const mockPayUrl = `/api/payment/mock-checkout?orderNo=${orderNo}&amount=${amount}&points=${points}&method=${paymentMethod}`;
    res.json({ orderNo, payUrl: mockPayUrl, mock: true });
  } catch (error) {
    res.status(500).json({ error: `创建支付订单失败：${error.message}` });
  }
});

app.get("/api/payment/mock-checkout", async (req, res) => {
  const { orderNo, amount, points, method } = req.query;
  const qrColor = method === "wechat" ? "#07c160" : "#1677ff";
  const methodLabel = method === "wechat" ? "微信支付" : "支付宝";

  res.send(`
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="UTF-8">
      <title>模拟收银台</title>
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <style>
        body { font-family: -apple-system, system-ui, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #f0f2f5; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; }
        .card { background: #fff; border-radius: 8px; box-shadow: 0 4px 12px rgba(0,0,0,0.1); padding: 30px; text-align: center; max-width: 400px; width: 90%; }
        h2 { margin-top: 0; color: #1f2937; }
        .amount { font-size: 32px; font-weight: 800; color: #ef4444; margin: 15px 0; }
        .qr-placeholder { width: 200px; height: 200px; margin: 20px auto; border: 1px solid #e5e7eb; border-radius: 8px; display: flex; flex-direction: column; align-items: center; justify-content: center; color: #fff; font-weight: bold; background: ${qrColor}; }
        .btn { background: #1f2937; color: #fff; border: none; padding: 12px 24px; border-radius: 6px; font-weight: bold; cursor: pointer; width: 100%; font-size: 16px; margin-top: 20px; transition: opacity 0.2s; }
        .btn:hover { opacity: 0.9; }
        .info { font-size: 13px; color: #6b7280; margin-top: 10px; }
      </style>
    </head>
    <body>
      <div class="card">
        <h2>模拟收银台 (${methodLabel})</h2>
        <div class="info">订单号: ${orderNo}</div>
        <div class="amount">￥${amount}</div>
        <div class="info">充值积分: <strong>${points}</strong></div>
        <div class="qr-placeholder">
          <div style="font-size: 16px;">模拟扫码支付</div>
          <div style="font-size: 12px; margin-top: 5px;">扫码无效，请点击下方按钮</div>
        </div>
        <button class="btn" onclick="payNow()">我已支付 (模拟回调)</button>
        <div class="info" style="margin-top: 15px; font-style: italic;">注意：此为开发者模拟沙箱页面，不产生真实扣款。</div>
      </div>
      <script>
        function payNow() {
          fetch('/api/payment/notify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ orderNo: '${orderNo}' })
          })
          .then(res => res.json())
          .then(data => {
            if (data.ok) {
              alert('支付成功！积分已到账。请返回主页并关闭此窗口。');
              window.close();
            } else {
              alert('支付处理失败：' + data.error);
            }
          })
          .catch(err => alert('网络错误：' + err.message));
        }
      </script>
    </body>
    </html>
  `);
});

app.post("/api/payment/notify", async (req, res) => {
  try {
    const { orderNo } = req.body;
    if (!orderNo) {
      return res.status(400).json({ error: "订单号为空。" });
    }

    const order = await getOrderByNo(orderNo);
    if (!order) {
      return res.status(404).json({ error: "订单未找到。" });
    }

    if (order.status === "paid") {
      return res.json({ ok: true, message: "订单已支付。" });
    }

    const result = await fulfillOrder(orderNo);
    if (result.changes > 0) {
      console.log(`[Payment] Order ${orderNo} processed successfully. Credited ${order.points} points to user ${order.user_id}`);
      res.json({ ok: true, message: "支付成功，积分已到账。" });
    } else {
      res.status(400).json({ error: "订单核销失败。" });
    }
  } catch (error) {
    res.status(500).json({ error: `核销失败：${error.message}` });
  }
});

// --- Admin Invitation Codes Dashboard ---

app.get("/api/admin/invitation-codes", async (req, res) => {
  try {
    const adminToken = req.query.token;
    const expectedToken = process.env.REGISTRATION_CODE || "InfographicFactory2026";
    if (!adminToken || adminToken !== expectedToken) {
      return res.status(403).send("<h1>403 Forbidden</h1><p>未授权访问，请输入正确的管理员 Token 校验码。</p>");
    }

    const rows = await dbAll(`
      SELECT ic.code, ic.is_used as isUsed, ic.used_at as usedAt, u.username 
      FROM invitation_codes ic
      LEFT JOIN users u ON ic.used_by = u.id
      ORDER BY ic.is_used ASC, ic.id ASC
    `);

    const unusedCodes = rows.filter(r => !r.isUsed);
    const usedCodes = rows.filter(r => r.isUsed);

    res.send(`
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="UTF-8">
        <title>验证码管理看板 - 管理员专属</title>
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <style>
          body { font-family: -apple-system, system-ui, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", sans-serif; background: #f8fafc; color: #1e293b; margin: 0; padding: 40px 20px; }
          .container { max-width: 1000px; margin: 0 auto; }
          header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 30px; border-bottom: 2px solid #e2e8f0; padding-bottom: 20px; }
          h1 { margin: 0; font-size: 26px; font-weight: 800; }
          .stats { display: flex; gap: 15px; }
          .stat-card { background: #fff; padding: 10px 20px; border-radius: 8px; border: 1px solid #e2e8f0; font-weight: bold; }
          .stat-card.unused { border-left: 4px solid #10b981; }
          .stat-card.used { border-left: 4px solid #64748b; }
          
          .section-title { font-size: 18px; font-weight: 800; margin: 30px 0 15px; display: flex; align-items: center; gap: 10px; }
          .badge { background: #e2e8f0; padding: 2px 8px; border-radius: 99px; font-size: 12px; font-weight: normal; }
          
          .code-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 15px; }
          .code-card { background: #fff; border: 1px solid #e2e8f0; padding: 15px; border-radius: 8px; display: flex; justify-content: space-between; align-items: center; box-shadow: 0 1px 3px rgba(0,0,0,0.05); transition: transform 0.15s; }
          .code-card:hover { transform: translateY(-2px); border-color: #cbd5e1; }
          .code-text { font-family: monospace; font-size: 15px; font-weight: bold; color: #0f172a; }
          .copy-btn { background: #f1f5f9; color: #475569; border: none; padding: 6px 12px; border-radius: 6px; font-size: 12px; font-weight: bold; cursor: pointer; transition: all 0.2s; }
          .copy-btn:hover { background: #3b82f6; color: #fff; }
          
          table { width: 100%; border-collapse: collapse; background: #fff; border-radius: 8px; overflow: hidden; border: 1px solid #e2e8f0; box-shadow: 0 1px 3px rgba(0,0,0,0.05); }
          th, td { padding: 12px 15px; text-align: left; border-bottom: 1px solid #e2e8f0; }
          th { background: #f1f5f9; font-weight: bold; color: #475569; font-size: 13px; }
          tr:last-child td { border-bottom: none; }
          
          .notification { position: fixed; bottom: 20px; right: 20px; background: #1e293b; color: #fff; padding: 10px 20px; border-radius: 6px; font-size: 13px; font-weight: bold; opacity: 0; transition: opacity 0.3s; z-index: 9999; }
          .notification.show { opacity: 1; }
        </style>
      </head>
      <body>
        <div class="container">
          <header>
            <div>
              <h1>🎫 验证码管理看板</h1>
              <p style="margin: 5px 0 0; color: #64748b; font-size: 13px;">个体工商户注册码分发与追踪系统</p>
            </div>
            <div class="stats">
              <div class="stat-card unused">未使用：${unusedCodes.length} 个</div>
              <div class="stat-card used">已使用：${usedCodes.length} 个</div>
            </div>
          </header>

          <div class="section-title">
            <span>🟢 未使用验证码（点击右侧可直接复制）</span>
            <span class="badge">${unusedCodes.length}</span>
          </div>
          
          <div class="code-grid">
            ${unusedCodes.map(c => `
              <div class="code-card">
                <span class="code-text">${c.code}</span>
                <button class="copy-btn" onclick="copyToClipboard('${c.code}', this)">复制</button>
              </div>
            `).join('')}
          </div>

          <div class="section-title">
            <span>⚪ 已使用验证码追踪记录</span>
            <span class="badge">${usedCodes.length}</span>
          </div>

          <table>
            <thead>
              <tr>
                <th>验证码 (Code)</th>
                <th>使用用户 (User)</th>
                <th>使用时间 (Time)</th>
              </tr>
            </thead>
            <tbody>
              ${usedCodes.length === 0 ? '<tr><td colspan="3" style="text-align: center; color: #64748b;">暂无已使用记录</td></tr>' : usedCodes.map(c => `
                <tr>
                  <td style="font-family: monospace; font-weight: bold;">${c.code}</td>
                  <td><span style="background: #eff6ff; color: #1d4ed8; padding: 2px 8px; border-radius: 4px; font-size: 12px; font-weight: bold;">${c.username}</span></td>
                  <td style="color: #64748b; font-size: 13px;">${c.usedAt ? (c.usedAt.includes('T') ? new Date(c.usedAt) : new Date(c.usedAt.replace(' ', 'T') + 'Z')).toLocaleString() : ''}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>

        <div id="toast" class="notification">已复制到剪贴板！</div>

        <script>
          function copyToClipboard(text, btn) {
            navigator.clipboard.writeText(text).then(() => {
              const toast = document.getElementById('toast');
              toast.classList.add('show');
              setTimeout(() => toast.classList.remove('show'), 2000);
              
              const oldText = btn.textContent;
              btn.textContent = '已复制';
              btn.style.background = '#10b981';
              btn.style.color = '#fff';
              setTimeout(() => {
                btn.textContent = oldText;
                btn.style.background = '';
                btn.style.color = '';
              }, 1000);
            });
          }
        </script>
      </body>
      </html>
    `);
  } catch (error) {
    res.status(500).send(`<h1>500 Internal Error</h1><p>${error.message}</p>`);
  }
});

app.post("/api/generate", authenticateToken, async (req, res) => {
  try {
    const config = await readConfig();
    const contentPackId = String(req.body.contentPackId || "primary_poems_75");
    const itemIds = Array.isArray(req.body.itemIds)
      ? req.body.itemIds
      : Array.isArray(req.body.poemIds)
        ? req.body.poemIds
        : [];
    const planId = String(req.body.planId || "poem_review_card");
    const ratio = String(req.body.ratio || "");
    const imageSize = String(req.body.imageSize || "1K");
    const rawOutputDir = String(req.body.outputDir || "").trim();
    const outputDir = (rawOutputDir === "default_saas_output" || (!rawOutputDir && process.env.INIT_FREE_QUOTA !== "9999"))
      ? defaultOutputDir
      : rawOutputDir;
    const reqModel = String(req.body.model || "").trim();

    let contentPack;
    let plans;
    if (contentPackId === "custom") {
      const userItems = await getUserCustomItems(req.user.id);
      contentPack = {
        id: "custom",
        name: "自定义内容",
        description: "用户上传或输入的自定义内容",
        type: "custom",
        gradeBand: "custom",
        itemCount: userItems.length,
        items: userItems
      };
      plans = await readPlans();
    } else {
      [contentPack, plans] = await Promise.all([
        getContentPack(contentPackId),
        readPlans()
      ]);
    }
    const plan = contentPackId === "custom"
      ? plans.find((item) => item.id === planId)
      : plans.find((item) => item.id === planId && item.contentPackIds.includes(contentPack.id));
    const styleId = String(req.body.styleId || plan?.defaultStyleId || "");

    if (!config.provider || (config.provider !== "mock" && !config.apiKey)) {
      const errorMsg = process.env.INIT_FREE_QUOTA === "9999" ? "请先保存模型平台和 API Key。" : "服务器生图平台或密钥未配置，请联系管理员。";
      res.status(400).json({ error: errorMsg });
      return;
    }
    if (itemIds.length === 0) {
      res.status(400).json({ error: "请至少选择一条内容。" });
      return;
    }
    if (!plan) {
      res.status(400).json({ error: "请选择一个适用于当前内容包的生成方案。" });
      return;
    }
    const style = stylePacks.find((item) => item.id === styleId);
    if (!style) {
      res.status(400).json({ error: "请选择一个有效风格包。" });
      return;
    }
    if (!ratios.includes(ratio)) {
      res.status(400).json({ error: "请选择一个有效图片比例。" });
      return;
    }
    if (!imageSizes.some((item) => item.value === imageSize)) {
      res.status(400).json({ error: "请选择一个有效图片分辨率。" });
      return;
    }
    if (!outputDir) {
      res.status(400).json({ error: "请填写本地输出目录。" });
      return;
    }

    await fs.mkdir(outputDir, { recursive: true });
    await ensureLocalDirs();

    const itemMap = new Map(contentPack.items.map((item) => [item.id, item]));
    const selectedItems = itemIds.map((id) => itemMap.get(id)).filter(Boolean);
    if (selectedItems.length !== itemIds.length) {
      res.status(400).json({ error: "选中的内容中包含无效条目。" });
      return;
    }

    // Points cost calculation based on model and resolution size
    let pointsPerImage = 1;
    const activeModel = reqModel || config.model;

    if (activeModel === "z-image-turbo" || activeModel === "z-image") {
      if (imageSize === "512") {
        pointsPerImage = 1;
      } else {
        pointsPerImage = 2;
      }
    } else if (activeModel === "dall-e-3" || activeModel === "gpt-image-2") {
      if (imageSize === "512") {
        pointsPerImage = 5;
      } else {
        pointsPerImage = 10;
      }
    }

    const totalImagesToGenerate = selectedItems.length * plan.pages.length;
    const totalPointsToDeduct = totalImagesToGenerate * pointsPerImage;

    const user = await getUserById(req.user.id);
    if (!user) {
      res.status(401).json({ error: "用户账户不存在或登录已失效，请重新登录。" });
      return;
    }
    if (user.points < totalPointsToDeduct) {
      res.status(403).json({ error: `积分不足。本次任务共需 ${totalPointsToDeduct} 积分（单张消耗 ${pointsPerImage} 积分），您当前仅剩 ${user.points} 积分。` });
      return;
    }

    const outputs = [];
    const prompts = [];
    for (const item of selectedItems) {
      for (const page of plan.pages) {
        try {
          const fileBaseName = makeFileBaseName({ item, plan, page, styleId: style.id, ratio, imageSize });
          const prompt = await buildEducationPrompt({ contentPack, item, plan, page, style, ratio, imageSize });
          const activeConfig = {
            ...config,
            model: reqModel || config.model
          };
          const imageResult = await generateImage({ config: activeConfig, outputDir, fileBaseName, item, page, styleId: style.id, ratio, imageSize, prompt });
          
          // Deduct points
          await deductUserQuota(req.user.id, pointsPerImage);
          await logGeneration({
            userId: req.user.id,
            contentPack: contentPack.id,
            itemTitle: item.title,
            planName: plan.name,
            status: "success",
            fileName: imageResult.fileName,
            previewUrl: makePreviewUrl(imageResult.outputPath),
            styleName: style.name,
            ratio: ratio
          });

          outputs.push({
            contentPackId: contentPack.id,
            itemId: item.id,
            poemId: contentPack.type === "poem" ? item.id : undefined,
            itemTitle: item.title,
            planId: plan.id,
            planName: plan.name,
            pageId: page.id,
            pageName: page.name,
            fileName: imageResult.fileName,
            outputPath: imageResult.outputPath,
            previewUrl: makePreviewUrl(imageResult.outputPath),
            model: imageResult.model,
            mimeType: imageResult.mimeType,
            mock: imageResult.mock,
            imageSize
          });
          prompts.push({
            contentPackId: contentPack.id,
            itemId: item.id,
            poemId: contentPack.type === "poem" ? item.id : undefined,
            title: item.title,
            planId: plan.id,
            planName: plan.name,
            pageId: page.id,
            pageName: page.name,
            styleId: style.id,
            ratio,
            imageSize,
            prompt
          });
        } catch (err) {
          console.error(`Error generating image for ${item.title}:`, err.message);
          await logGeneration(req.user.id, contentPack.id, item.title, plan.name, "failed", err.message);
          throw err;
        }
      }
    }

    const generatedIndex = await readGeneratedIndex();
    await writeGeneratedIndex(markItemsGenerated(generatedIndex, contentPack.id, selectedItems.map((item) => item.id), plan.id));

    const freshUser = await getUserById(req.user.id);
    const run = {
      createdAt: new Date().toISOString(),
      provider: config.provider,
      outputDir,
      contentPackId: contentPack.id,
      contentPackName: contentPack.name,
      itemTotal: selectedItems.length,
      total: outputs.length,
      planId: plan.id,
      planName: plan.name,
      pageCountPerItem: plan.pages.length,
      styleId: style.id,
      ratio,
      imageSize,
      outputs,
      prompts,
      remainingQuota: freshUser.quota
    };
    await fs.writeFile(latestRunPath, JSON.stringify(run, null, 2), "utf8");
    res.json(run);
  } catch (error) {
    res.status(500).json({ error: `生成失败：${error.message}` });
  }
});

// Multer and general error-handling middleware
app.use((err, req, res, next) => {
  if (res.headersSent) {
    return next(err);
  }
  const status = err.status || err.statusCode || (err instanceof multer.MulterError || err.name === 'MulterError' || err.message?.includes("不支持的文件格式") ? 400 : 500);
  res.status(status).json({ error: err.message || "An unexpected error occurred." });
});

function openBrowser(url) {
  const startCmd = process.platform === "win32" ? "start" : process.platform === "darwin" ? "open" : "xdg-open";
  exec(`${startCmd} ${url}`, (err) => {
    if (err) {
      console.error(`无法自动打开浏览器：${err.message}`);
    }
  });
}

initDatabase()
  .then(() => {
    app.listen(port, () => {
      const localUrl = `http://localhost:${port}`;
      console.log(`Infographic Factory running at ${localUrl}`);
      if (!process.env.PORT) {
        openBrowser(localUrl);
      }
    });
  })
  .catch((err) => {
    console.error("数据库初始化失败，服务器无法启动：", err.message);
    process.exit(1);
  });
