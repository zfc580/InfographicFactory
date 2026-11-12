import { imageModels, generationSizes, generationRatios, imagePoints } from "../public/image-models.js";
import { buildEvolinkImageRequest } from "./evolinkRequest.js";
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
import { buildEducationPrompt, promptVersion } from "./promptBuilder.js";
import { enrichCustomContent, prepareEducationContent } from "./contentPreparation.js";
import { contentLength, contentPolicies } from "../public/content-policy.js";
import { imageSizes, ratios, stylePacks, resolveStyleId } from "./styles.js";
import { initDatabase, getUserById, getUserByName, createUser, deductUserQuota, logGeneration, getUserCustomItems, updateUserCustomItems, dbAll, getUnusedCode, useCode, createPaymentOrder, getOrderByNo, fulfillOrder } from "./db.js";
import { hashPassword, comparePassword, generateAccessToken, authenticateToken } from "./auth.js";
import { registerWithCode, adjustPoints, reservePoints, refundPoints, generateInvitationCodes } from "./db.js";
import { localDir as dataDir, testMode, defaultModel, welcomePoints } from "./runtime.js";
import { optionalAuth } from "./auth.js";
import { rateLimit, requireAdmin, imageSignature, safeEqual } from "./security.js";
import { parseDocument, splitIntoModules } from "./documentParser.js";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = [".pdf", ".md", ".docx", ".txt"];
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
const localDir = dataDir;
const configPath = path.join(localDir, "config.json");
const runsDir = path.join(localDir, "runs");
const uploadsDir = path.join(localDir, "uploads");
const latestRunPath = path.join(runsDir, "latest-prompts.json");
const generatedIndexPath = path.join(localDir, "generated-index.json");
const defaultOutputDir = path.join(localDir, "output");

const app = express();
app.disable("x-powered-by");
if (process.env.TRUST_PROXY_HOPS) app.set("trust proxy", Number(process.env.TRUST_PROXY_HOPS));
app.use((_req, res, next) => { res.set({ "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY" }); next(); });
const authLimit = rateLimit({ max: 20, windowMs: 15 * 60 * 1000 });
const accountLimit = rateLimit({ max: 10, windowMs: 15 * 60 * 1000, key: req => String(req.body.username || "").trim().toLowerCase() });
const parseLimit = rateLimit({ max: 30, windowMs: 60 * 1000, key: req => req.user.id });
app.use("/api", (_req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
const port = Number(process.env.PORT || 5173);

app.use(express.json({ limit: "2mb" }));
// "/" = 展示页（landing.html），"/create" = 原生成页（index.html，逻辑不变）
const noStoreHtml = res => res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
app.get("/", (_req, res) => { noStoreHtml(res); res.sendFile(path.join(publicDir, "landing.html")); });
app.get(["/create", "/create/"], (_req, res) => { noStoreHtml(res); res.sendFile(path.join(publicDir, "index.html")); });
app.use(express.static(publicDir, {
  etag: true,
  setHeaders: (res, filePath) => {
    if (filePath.endsWith(".html")) {
      res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
    } else if (filePath.endsWith(".css") || filePath.endsWith(".js")) {
      res.setHeader("Cache-Control", "public, max-age=300, must-revalidate");
    }
  }
}));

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
  if (testMode) {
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
    model: defaultModel
  };
}

async function writeConfig(config) {
  if (testMode) {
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
  const plans = await readJson(plansPath);
  if (plans.some(plan => plan.pages?.length !== 1)) throw new Error('每条内容的方案必须且只能配置一张图片。');
  return plans;
}

async function readGeneratedIndex(userId) {
  try {
    return await readJson(path.join(localDir, `generated-index-${userId || "guest"}.json`));
  } catch {
    return {};
  }
}

async function writeGeneratedIndex(index, userId) {
  await ensureLocalDirs();
  await fs.writeFile(path.join(localDir, `generated-index-${userId}.json`), JSON.stringify(index, null, 2), "utf8");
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
  return [...new Set([...(poem.tags || []), poem.dynasty, poem.author].filter(Boolean))];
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
      name: `小学古诗词 ${items.length} 首`,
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
  return `/api/preview-image?path=${encodeURIComponent(outputPath)}&sig=${imageSignature(outputPath)}`;
}

function mapRatioToDalleSize(ratio) {
  if (ratio !== "1:1") throw new Error("云雾兼容接口目前仅支持1024×1024方图，请选择1:1。");
  return "1024x1024";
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

async function callEvolinkImageApi({ apiKey, prompt, ratio, model, imageSize }) {
  const url = "https://api.evolink.ai/v1/images/generations";
  console.log(`[EvoLink API] Sending task creation to ${url} using model: ${model || "z-image-turbo"}`);

  const headers = {
    "Authorization": `Bearer ${apiKey}`,
    "Content-Type": "application/json"
  };
  const body = buildEvolinkImageRequest({ prompt, ratio, model, imageSize });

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
  const models = imageSize === "1K" ? ["gemini-3.1-flash-image", "gemini-2.5-flash-image"] : ["gemini-3.1-flash-image"];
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
          imageConfig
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
    const result = await callEvolinkImageApi({ apiKey: config.apiKey, prompt, ratio, model: config.model, imageSize });
    const fileName = `${fileBaseName}.png`;
    const outputPath = path.join(outputDir, fileName);
    await fs.writeFile(outputPath, result.buffer);
    return { fileName, outputPath, model: result.model, mimeType: result.mimeType, mock: false };
  }

  if (config.provider !== "mock") throw new Error("生图平台配置无效，请联系管理员。");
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

app.get("/api/content-packs", optionalAuth, async (req, res) => {
  try {
    const [packs, plans, generatedIndex] = await Promise.all([
      getAllContentPacks(),
      readPlans(),
      readGeneratedIndex(req.user?.id)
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

app.get("/api/content-items", optionalAuth, async (req, res) => {
  try {
    const contentPackId = String(req.query.packId || "primary_poems_75");
    const [pack, generatedIndex] = await Promise.all([
      getContentPack(contentPackId),
      readGeneratedIndex(req.user?.id)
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
    welcomePoints,
    defaultOutputDir: defaultOutputDir 
  };
  if (testMode) {
    responseData.apiKey = config.apiKey;
  }
  res.json(responseData);
});

app.post("/api/config", async (req, res) => {
  if (testMode) {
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

app.post("/api/auth/register", authLimit, async (req, res) => {
  try {
    const username = String(req.body.username || "").trim();
    const password = String(req.body.password || "");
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
    if (!/^[a-zA-Z0-9_]{3,20}$/.test(username)) {
      return res.status(400).json({ error: "用户名须为3—20位字母、数字或下划线。" });
    }
    if (Array.from(password).length < 8 || Array.from(password).length > 128) {
      return res.status(400).json({ error: "密码需要8—128个字符。" });
    }

    const existingUser = await getUserByName(username);
    if (existingUser) {
      return res.status(400).json({ error: "用户名已存在，请换一个。" });
    }

    const passwordHash = await hashPassword(password);
    const initialQuota = welcomePoints;
    
    const result = await registerWithCode(username, passwordHash, registrationCode, initialQuota);
    
    const token = generateAccessToken(result.id, username);

    res.json({
      message: "注册成功并已自动登录",
      token,
      username,
      quota: initialQuota
    });
  } catch (error) {
    res.status(400).json({ error: "注册未完成，请检查用户名及邀请码是否可用。" });
  }
});

app.post("/api/auth/login", authLimit, accountLimit, async (req, res) => {
  try {
    const username = String(req.body.username || "").trim();
    const password = String(req.body.password || "");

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

app.get("/api/last-prompts", authenticateToken, async (req, res) => {
  try { res.json(await readJson(path.join(runsDir, `latest-prompts-${req.user.id}.json`))); }
  catch { res.json({ prompts: [] }); }
});

app.get("/api/preview-image", async (req, res) => {
  const filePath = String(req.query.path || "");
  if (!safeEqual(req.query.sig, imageSignature(filePath))) return res.status(403).send("图片链接无效");
  try {
    if (!/\.(png|jpe?g|webp)$/i.test(filePath)) return res.sendStatus(403);
    if (req.query.download === "1") {
      const requestedName = path.basename(String(req.query.name || path.basename(filePath)));
      const extension = path.extname(filePath).toLowerCase();
      const baseName = sanitizeSegment(path.basename(requestedName, path.extname(requestedName)));
      res.attachment(`${baseName}${extension}`);
    }
    res.type(mimeTypeForFile(filePath)).send(await fs.readFile(filePath));
  } catch { res.sendStatus(404); }
});

app.post("/api/enrich-content", authenticateToken, parseLimit, async (req, res) => {
  try {
    const result = await enrichCustomContent({ title: req.body.title || "", content: req.body.content || "",
      policy: req.body.policy || "auto", owner: req.user.id, config: await readConfig() });
    res.json(result);
  } catch (error) { res.status(400).json({ error: error.message }); }
});

app.post("/api/prepare-preset", authenticateToken, parseLimit, async (req, res) => {
  try {
    const pack = await getContentPack(String(req.body.contentPackId || ""));
    const plan = (await readPlans()).find(p => p.id === req.body.planId && p.contentPackIds.includes(pack.id));
    const item = pack.items.find(i => i.id === req.body.itemId);
    if (!plan || !item) return res.status(400).json({ error: "请选择有效内容与方案。" });
    const draft = await prepareEducationContent({ item, plan, owner: req.user.id, config: await readConfig(), override: req.body.draft });
    res.json({ draft, title: item.title, notice: draft.userEdited ? "已保存你编辑的文案，本方案生图时会使用这些内容。" : draft.aiDraft ? "AI 文案草稿，可编辑校对。题目与答案已按题号关联，尚未经人工事实审核。" : "使用原文和固定练习，不需要补写知识。" });
  } catch (error) { res.status(400).json({ error: error.message }); }
});

async function prepareImportedText(text, policy, config, owner) {
  if (!contentPolicies.includes(policy)) throw new Error("请选择有效的内容处理方式。");
  if (policy !== "strict" && contentLength(text) <= 500) {
    const enriched = await enrichCustomContent({ content: text, policy, config, owner });
    if (enriched.enriched) return { modules: [{ ...enriched, id: "custom_001", charCount: contentLength(enriched.content) }], warnings: [enriched.notice] };
  }
  return splitIntoModules(text);
}

app.post("/api/upload-document", authenticateToken, parseLimit, upload.single("file"), async (req, res) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: "请上传一个文件。" });
      return;
    }
    await ensureLocalDirs();
    const originalName = req.file.originalname || req.file.name || "upload.txt";
    const filePath = path.join(uploadsDir, `${crypto.randomUUID()}${path.extname(originalName)}`);
    await fs.writeFile(filePath, req.file.buffer);

    const parsed = await parseDocument(filePath, originalName, { preservePages: req.body.mode === "pages" });
    const text = parsed.text;
    if (req.body.mode === "pages") return res.json({ fileName: originalName, text, modules: [], warnings: [] });
    const config = await readConfig();
    const { modules, warnings } = await prepareImportedText(text, req.body.policy || "strict", config, req.user.id);

    res.json({ fileName: originalName, text, modules, warnings });
  } catch (error) {
    res.status(500).json({ error: `文件上传解析失败：${error.message}` });
  }
});

app.post("/api/parse-text", authenticateToken, parseLimit, async (req, res) => {
  try {
    const text = String(req.body.text || "");
    if (!text.trim()) {
      res.status(400).json({ error: "请提供要解析的文本内容。" });
      return;
    }
    const config = await readConfig();
    const { modules, warnings } = await prepareImportedText(text, req.body.policy || "strict", config, req.user.id);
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
    if (items.length > 50 || items.some(item => typeof item?.id !== "string" || typeof item?.title !== "string"
        || typeof item?.fields?.body !== "string" || item.fields.body.length > 15000 || item.title.length > 100
        || (item.fields.visualNotes !== undefined && (typeof item.fields.visualNotes !== "string" || item.fields.visualNotes.length > 2000))
        || (item.source?.mode === "pages" && (!Number.isInteger(item.source.pageNumber) || !Number.isInteger(item.source.pageCount)
          || item.source.pageCount !== items.length || item.source.pageNumber !== items.indexOf(item) + 1)))
        || new Set(items.map(item => item.id)).size !== items.length) {
      return res.status(400).json({ error: "内容格式无效或超出50条限制，请重新整理。" });
    }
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
    res.json({ history: rows.map(row => { const old = new URL(row.previewUrl || "/", "http://local"); const file = old.searchParams.get("path"); return { ...row, previewUrl: file ? makePreviewUrl(file) : "" }; }) });
  } catch (error) {
    res.status(500).json({ error: `拉取生成历史失败：${error.message}` });
  }
});

// Payment is not integrated. Never credit points via a client-supplied callback.
app.use("/api/payment", (_req, res) => res.status(410).json({ error: "在线支付尚未开放，请联系管理员加积分。" }));
app.get("/api/admin/invitation-codes", (req, res) => {
  const token = req.query.token ? `?token=${encodeURIComponent(req.query.token)}` : "";
  res.redirect(`/admin.html${token}`);
});
app.use("/api/admin", rateLimit({ max: 60, windowMs: 60 * 1000 }), requireAdmin);
app.get("/api/admin/overview", async (_req, res) => {
  const users = await dbAll("SELECT id, username, points, created_at FROM users ORDER BY id DESC");
  const codes = await dbAll("SELECT ic.code, ic.is_used, ic.used_at, u.username FROM invitation_codes ic LEFT JOIN users u ON ic.used_by=u.id ORDER BY ic.is_used, ic.id");
  const adjustments = await dbAll("SELECT a.*, u.username FROM point_adjustments a JOIN users u ON a.user_id=u.id ORDER BY a.id DESC LIMIT 100");
  res.json({ users, codes, adjustments });
});
app.post("/api/admin/invitation-codes", async (req, res) => {
  const count = Number(req.body?.count ?? 20);
  if (!Number.isSafeInteger(count) || count < 1 || count > 200) return res.status(400).json({ error: "每次可生成1—200个邀请码。" });
  try { res.json({ codes: await generateInvitationCodes(count) }); }
  catch (e) { res.status(500).json({ error: `生成邀请码失败：${e.message}` }); }
});
app.post("/api/admin/users/:id/points", async (req, res) => {
  const id = Number(req.params.id), amount = req.body.amount;
  const reason = String(req.body.reason || "").trim(), requestId = String(req.body.requestId || "");
  if (!Number.isSafeInteger(id) || id < 1 || !Number.isSafeInteger(amount) || amount < 1 || amount > 100000
      || reason.length < 2 || reason.length > 200 || !/^[a-zA-Z0-9-]{16,80}$/.test(requestId)) {
    return res.status(400).json({ error: "请输入1—100000的整数积分、2—200字备注及有效操作编号。" });
  }
  try { res.json(await adjustPoints(id, amount, reason, requestId)); }
  catch (e) { res.status(400).json({ error: e.message }); }
});

app.post("/api/generate", authenticateToken, async (req, res) => {
  let refundable = 0;
  try {
    const config = await readConfig();
    const contentPackId = String(req.body.contentPackId || "primary_poems_75");
    const itemIds = Array.isArray(req.body.itemIds)
      ? req.body.itemIds
      : Array.isArray(req.body.poemIds)
        ? req.body.poemIds
        : [];
    const planId = contentPackId === "custom" ? "custom_single_page" : String(req.body.planId || "poem_review_card");
    const ratio = String(req.body.ratio || "");
    const imageSize = String(req.body.imageSize || "1K");
    const outputDir = path.join(defaultOutputDir, String(req.user.id), crypto.randomUUID());
    const reqModel = String(req.body.model || defaultModel);
    if (!imageModels.some(entry => entry.value === reqModel)) return res.status(400).json({ error: "请选择有效生图模型。" });
    if (!generationSizes(config.provider, reqModel).includes(imageSize)) return res.status(400).json({ error: "当前平台与模型不支持此分辨率，请重新选择。" });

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
    const styleId = resolveStyleId(String(req.body.styleId || plan?.defaultStyleId || ""));

    if (!config.provider || (config.provider !== "mock" && !config.apiKey)) {
      const errorMsg = testMode ? "请先保存模型平台和 API Key。" : "服务器生图平台或密钥未配置，请联系管理员。";
      res.status(400).json({ error: errorMsg });
      return;
    }
    if (itemIds.length === 0) {
      res.status(400).json({ error: "请至少选择一条内容。" });
      return;
    }
    if (itemIds.length > 50 || new Set(itemIds).size !== itemIds.length) return res.status(400).json({ error: "每次最多选择50条不重复的内容。" });
    if (!plan) {
      res.status(400).json({ error: "请选择一个适用于当前内容包的生成方案。" });
      return;
    }
    const style = stylePacks.find((item) => item.id === styleId);
    if (!style) {
      res.status(400).json({ error: "请选择一个有效风格包。" });
      return;
    }
    if (!generationRatios(config.provider, ratios).includes(ratio)) {
      res.status(400).json({ error: "当前平台不支持此图片比例，请重新选择。" });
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
    if (contentPackId === "custom" && selectedItems.some(item => !item.title.trim() || !item.fields?.body?.trim())) return res.status(400).json({ error: "请补全已选图片的标题和正文后再生成。" });
    if (contentPackId === "custom" && selectedItems.some(item => item.source?.mode === "pages" && item.source?.textMode !== "summarize" && contentLength(item.fields.body) > 800)) return res.status(400).json({ error: "完整保留模式每页最多800字。请精简、分成多页，或选择允许概括。" });
    if (selectedItems.length !== itemIds.length) {
      res.status(400).json({ error: "选中的内容中包含无效条目。" });
      return;
    }

    const activeModel = reqModel;
    const pointsPerImage = imagePoints(activeModel, imageSize);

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

    if (!(await reservePoints(req.user.id, totalPointsToDeduct))) return res.status(403).json({ error: "积分不足或已有任务正在使用积分。" });
    refundable = totalPointsToDeduct;
    const outputs = [];
    const prompts = [];
    let generationError = "";
    generationLoop: for (const item of selectedItems) {
      let prepared;
      for (const page of plan.pages) {
        try {
          if (!prepared) prepared = contentPack.id === "custom" ? {} : await prepareEducationContent({
            item, plan, config, owner: req.user.id, override: req.body.contentDrafts?.[item.id]
          });
          const fileBaseName = makeFileBaseName({ item, plan, page, styleId: style.id, ratio, imageSize });
          const prompt = await buildEducationPrompt({ contentPack, item, plan, page, style, ratio, imageSize, prepared });
          const activeConfig = {
            ...config,
            model: reqModel || config.model
          };
          const imageResult = await generateImage({ config: activeConfig, outputDir, fileBaseName, item, page, styleId: style.id, ratio, imageSize, prompt });
          
          // Deduct points
          refundable -= pointsPerImage;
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
            promptVersion,
            preparedContent: prepared,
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
          generationError = `第 ${item.source?.pageNumber || selectedItems.indexOf(item) + 1} 张生成失败：${err.message}。已完成的图片保留，可单独重试失败页。`;
          break generationLoop;
        }
      }
    }

    if (generationError && outputs.length === 0) throw new Error(generationError);
    await refundPoints(req.user.id, refundable);
    refundable = 0;
    const generatedIndex = await readGeneratedIndex(req.user?.id);
    await writeGeneratedIndex(markItemsGenerated(generatedIndex, contentPack.id, outputs.map((item) => item.itemId), plan.id), req.user.id);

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
      error: generationError || undefined,
      prompts,
      remainingQuota: freshUser.quota
    };
    await fs.writeFile(path.join(runsDir, `latest-prompts-${req.user.id}.json`), JSON.stringify(run, null, 2), "utf8");
    res.json(run);
  } catch (error) {
    res.status(500).json({ error: `生成失败：${error.message}` });
  } finally {
    await refundPoints(req.user.id, refundable);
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
