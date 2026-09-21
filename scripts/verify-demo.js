throw new Error("历史测试脚本已停用：它会改写项目数据且使用旧接口约定。请运行 npm test，使用隔离数据库验证当前版本。");
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const port = 5199;
const baseUrl = `http://localhost:${port}`;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "..");
const outputDir = path.join(os.tmpdir(), `infographic-factory-verify-${Date.now()}`);

const poemPath = path.join(rootDir, "data", "poems", "primary-school-poems-75.json");
const generatedIndexPath = path.join(rootDir, ".local", "generated-index.json");
const configPath = path.join(rootDir, ".local", "config.json");
const localDir = path.join(rootDir, ".local");

let serverProcess = null;

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

// CRC-32 helper for minimal ZIP creation
function crc32(buf) {
  const table = new Int32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c;
  }
  let crc = -1;
  for (let i = 0; i < buf.length; i++) {
    crc = (crc >>> 8) ^ table[(crc ^ buf[i]) & 0xFF];
  }
  return (crc ^ -1) >>> 0;
}

// Programmatic ZIP creation for in-memory docx uploads
function makeZip(files) {
  const localHeaders = [];
  const centralHeaders = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name);
    const dataBuf = Buffer.from(file.data);
    const crc = crc32(dataBuf);
    const size = dataBuf.length;

    const lh = Buffer.alloc(30 + nameBuf.length);
    lh.write("PK\x03\x04", 0);
    lh.writeUInt16LE(10, 4);
    lh.writeUInt16LE(0, 6);
    lh.writeUInt16LE(0, 8);
    lh.writeUInt16LE(0, 10);
    lh.writeUInt16LE(0, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(size, 18);
    lh.writeUInt32LE(size, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    nameBuf.copy(lh, 30);

    localHeaders.push(lh, dataBuf);

    const ch = Buffer.alloc(46 + nameBuf.length);
    ch.write("PK\x01\x02", 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(10, 6);
    ch.writeUInt16LE(0, 8);
    ch.writeUInt16LE(0, 10);
    ch.writeUInt16LE(0, 12);
    ch.writeUInt16LE(0, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(size, 20);
    ch.writeUInt32LE(size, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt16LE(0, 30);
    ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(0, 34);
    ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE(0, 38);
    ch.writeUInt32LE(offset, 42);
    nameBuf.copy(ch, 46);

    centralHeaders.push(ch);
    offset += lh.length + size;
  }

  const centralHeadersBuf = Buffer.concat(centralHeaders);
  const localHeadersBuf = Buffer.concat(localHeaders);

  const eocd = Buffer.alloc(22);
  eocd.write("PK\x05\x06", 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralHeadersBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([localHeadersBuf, centralHeadersBuf, eocd]);
}

async function waitForServer() {
  const started = Date.now();
  while (Date.now() - started < 8000) {
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }
  throw new Error("本地服务未能在 8 秒内启动。");
}

async function startServer() {
  serverProcess = spawn(process.execPath, ["src/server.js"], {
    cwd: rootDir,
    env: { ...process.env, PORT: String(port), INIT_FREE_QUOTA: "9999" },
    stdio: ["ignore", "pipe", "pipe"]
  });

  serverProcess.stderr.on("data", (data) => {
    // Silent stderr or log as needed during troubleshooting
  });

  await waitForServer();
}

async function stopServer() {
  if (serverProcess) {
    serverProcess.kill();
    await new Promise((resolve) => {
      serverProcess.on("close", resolve);
      setTimeout(resolve, 300);
    });
    serverProcess = null;
  }
}

async function restartServer() {
  await stopServer();
  await new Promise((resolve) => setTimeout(resolve, 200));
  await startServer();
}

let authToken = "";

async function request(path, options = {}) {
  const url = `${baseUrl}${path}`;
  
  if (authToken) {
    options.headers = options.headers || {};
    options.headers["Authorization"] = `Bearer ${authToken}`;
  }
  
  const response = await fetch(url, options);
  let body = null;
  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    body = await response.json();
  } else {
    body = await response.text();
  }
  return { status: response.status, body, headers: response.headers };
}


let passedCount = 0;
let failedCount = 0;
const failures = [];

async function runTest(id, name, fn) {
  try {
    await fn();
    console.log(`[Pass] ${id}: ${name}`);
    passedCount++;
  } catch (error) {
    console.error(`[Fail] ${id}: ${name}`);
    console.error(error);
    failures.push({ id, name, error: error.message || error });
    failedCount++;
  }
}

async function registerTestUser() {
  try {
    const txtPath = path.join(rootDir, ".local", "unused_invitation_codes.txt");
    const content = await fs.readFile(txtPath, "utf8");
    const lines = content.trim().split("\n").filter(Boolean);
    if (lines.length > 0) {
      const code = lines[0];
      const regRes = await request("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: "test_" + Math.random().toString(36).slice(2, 10),
          password: "testpassword123",
          registrationCode: code
        })
      });
      if (regRes.status === 200 && regRes.body && regRes.body.token) {
        authToken = regRes.body.token;
      } else {
        console.warn("Test user registration returned status:", regRes.status, regRes.body);
      }
    }
  } catch (e) {
    console.warn("Failed to set up test user authentication:", e.message);
  }
}

async function main() {
  // Pre-test setup: make directories
  await fs.mkdir(outputDir, { recursive: true });

  // Backups
  let configBackup = null;
  let indexBackup = null;
  let poemsBackup = null;

  try {
    configBackup = await fs.readFile(configPath, "utf8");
  } catch {}
  try {
    indexBackup = await fs.readFile(generatedIndexPath, "utf8");
  } catch {}
  try {
    poemsBackup = await fs.readFile(poemPath, "utf8");
  } catch {}

  // Start the server
  await startServer();

  try {
    await registerTestUser();

    // Reset server configuration to mock mode initially
    await request("/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "mock", apiKey: "" })
    });

    // ==========================================
    // TIER 1: FEATURE COVERAGE
    // ==========================================

    // --- Preset Pack Flow (T1_PP_xx) ---
    await runTest("T1_PP_01", "Verify Content Catalog Retrieval", async () => {
      const res = await request("/api/content-packs");
      assert(res.status === 200, "Status must be 200");
      assert(res.body.contentPacks.some(p => p.id === "primary_poems_75"), "Missing primary_poems_75 content pack");
      assert(res.body.contentPacks.some(p => p.id === "primary_knowledge_1_6"), "Missing primary_knowledge_1_6 content pack");
    });

    await runTest("T1_PP_02", "Fetch Normalized Poem Items", async () => {
      const res = await request("/api/content-items?packId=primary_poems_75");
      assert(res.status === 200, "Status must be 200");
      assert(res.body.items.length === 75, "Poem items count must be exactly 75");
      assert(res.body.items.every(i => i.subject === "语文" && i.type === "poem"), "Poem items are not normalized");
    });

    await runTest("T1_PP_03", "Fetch Normalized Math Items", async () => {
      const res = await request("/api/content-items?packId=primary_knowledge_1_6");
      assert(res.status === 200, "Status must be 200");
      assert(res.body.items.length >= 90, "Math items count must be >= 90");
      assert(res.body.items.every(i => i.subject === "数学"), "Math items normalized subject mismatch");
    });

    await runTest("T1_PP_04", "Default Content Pack Fetch", async () => {
      const res = await request("/api/content-items");
      assert(res.status === 200, "Status must be 200");
      assert(res.body.items.length === 75, "Default content pack fetch should fall back to primary_poems_75");
    });

    await runTest("T1_PP_05", "Classic Poems API Compatibility", async () => {
      const res = await request("/api/poems");
      assert(res.status === 200, "Status must be 200");
      assert(res.body.poems.length === 75, "Classic poems schema compatibility checks failed");
    });

    // --- Custom Content Parsing (T1_CP_xx) ---
    const longText = "This is a long sample text that exceeds 50 characters to trigger module parsing. Segment 1.\n\nThis is the second segment of the text which is also long enough.";

    await runTest("T1_CP_01", "Plain Text Parsing & Splitting", async () => {
      const res = await request("/api/parse-text", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: longText })
      });
      assert(res.status === 200, "Status must be 200");
      assert(res.body.modules.length > 0, "No custom modules split from text");
    });

    await runTest("T1_CP_02", "Custom Inventory Management CRUD", async () => {
      const items = [
        { id: "custom_001", title: "Custom Title 1", content: "Custom content 1 exceeding 50 characters threshold.", charCount: 50 },
        { id: "custom_002", title: "Custom Title 2", content: "Custom content 2 exceeding 50 characters threshold.", charCount: 50 }
      ];
      const postRes = await request("/api/custom-items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items })
      });
      assert(postRes.status === 200 && postRes.body.ok, "POST custom-items failed");
      const getRes = await request("/api/custom-items");
      assert(getRes.status === 200 && getRes.body.items.length === 2, "GET custom-items failed to return exactly 2 items");
    });

    await runTest("T1_CP_03", "TXT File Upload Parsing", async () => {
      const formData = new FormData();
      formData.append("file", new Blob([longText], { type: "text/plain" }), "sample.txt");
      const res = await fetch(`${baseUrl}/api/upload-document`, { method: "POST", body: formData, headers: authToken ? { "Authorization": `Bearer ${authToken}` } : {} });
      const body = await res.json();
      assert(res.status === 200, "Status must be 200");
      assert(body.text.includes("Segment 1"), "TXT file text extraction mismatch");
      assert(body.modules.length > 0, "TXT file module split returned empty list");
    });

    await runTest("T1_CP_04", "MD File Upload & Strip Markdown", async () => {
      const mdText = "# Header\n\nThis is a **bold** paragraph with [link](url). Let's make it long enough to pass the 50 characters limit. Segment 2.";
      const formData = new FormData();
      formData.append("file", new Blob([mdText], { type: "text/markdown" }), "sample.md");
      const res = await fetch(`${baseUrl}/api/upload-document`, { method: "POST", body: formData, headers: authToken ? { "Authorization": `Bearer ${authToken}` } : {} });
      const body = await res.json();
      assert(res.status === 200, "Status must be 200");
      assert(!body.text.includes("# Header") && !body.text.includes("**bold**"), "Markdown tags not stripped correctly");
    });

    await runTest("T1_CP_05", "Word File Upload Parsing", async () => {
      const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p>
      <w:r>
        <w:t>This is a long sample text that exceeds 50 characters to trigger module parsing. Segment 1. This is the second segment of the text which is also long enough.</w:t>
      </w:r>
    </w:p>
  </w:body>
</w:document>`;
      const docxBuffer = makeZip([ { name: "word/document.xml", data: docXml } ]);
      const formData = new FormData();
      formData.append("file", new Blob([docxBuffer], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }), "sample.docx");
      const res = await fetch(`${baseUrl}/api/upload-document`, { method: "POST", body: formData, headers: authToken ? { "Authorization": `Bearer ${authToken}` } : {} });
      const body = await res.json();
      assert(res.status === 200, "Status must be 200");
      assert(body.text.includes("This is a long sample text"), "DOCX text parsing output mismatch");
    });

    // --- Settings Modal (T1_SM_xx) ---
    await runTest("T1_SM_01", "Fetch Initial Configuration", async () => {
      const res = await request("/api/config");
      assert(res.status === 200, "Status must be 200");
      assert("provider" in res.body && "hasApiKey" in res.body && "defaultOutputDir" in res.body, "Config structure invalid");
    });

    await runTest("T1_SM_02", "Set Mock Provider Configuration", async () => {
      const res = await request("/api/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "mock", apiKey: "" })
      });
      assert(res.status === 200, "Status must be 200");
      assert(res.body.provider === "mock" && res.body.hasApiKey === false, "Mock provider config not saved");
    });

    await runTest("T1_SM_03", "Set Gemini Provider Configuration", async () => {
      const res = await request("/api/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "gemini", apiKey: "mock_gemini_key" })
      });
      assert(res.status === 200, "Status must be 200");
      assert(res.body.provider === "gemini" && res.body.hasApiKey === true, "Gemini provider config not saved");
    });

    await runTest("T1_SM_04", "Set GPT Provider Configuration", async () => {
      const res = await request("/api/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "gpt", apiKey: "mock_gpt_key" })
      });
      assert(res.status === 200, "Status must be 200");
      assert(res.body.provider === "gpt" && res.body.hasApiKey === true, "GPT provider config not saved");
    });

    await runTest("T1_SM_05", "Persistence Verification", async () => {
      await request("/api/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "mock", apiKey: "persistence_verify_key" })
      });
      await restartServer();
      const res = await request("/api/config");
      assert(res.status === 200, "Status must be 200 after restart");
      assert(res.body.provider === "mock" && res.body.apiKey === "persistence_verify_key", "Configuration not persistent");
    });

    // --- Output Generation Configuration (T1_OC_xx) ---
    await runTest("T1_OC_01", "Retrieve Styles Configuration", async () => {
      const res = await request("/api/styles");
      assert(res.status === 200, "Status must be 200");
      assert(res.body.styles.length === 4, "Should return exactly 4 styles");
      assert(res.body.ratios.length === 5, "Aspect ratios list count invalid");
      assert(res.body.imageSizes.length === 4, "Resolutions list count invalid");
    });

    await runTest("T1_OC_02", "Ratio and Size Validation - 3:4 / 1K", async () => {
      const dir = path.join(outputDir, "t1_oc_02");
      const res = await request("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          poemIds: ["psp_001"],
          styleId: "xiaohongshu_cover",
          ratio: "3:4",
          imageSize: "1K",
          outputDir: dir
        })
      });
      assert(res.status === 200, "Generation status must be 200");
      const files = await fs.readdir(dir);
      assert(files.some(f => f.endsWith("_3x4_1K.png")), "Filename does not end with _3x4_1K.png");
    });

    await runTest("T1_OC_03", "Ratio and Size Validation - 9:16 / 512", async () => {
      const dir = path.join(outputDir, "t1_oc_03");
      const res = await request("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          poemIds: ["psp_001"],
          styleId: "xiaohongshu_cover",
          ratio: "9:16",
          imageSize: "512",
          outputDir: dir
        })
      });
      assert(res.status === 200, "Generation status must be 200");
      const files = await fs.readdir(dir);
      assert(files.some(f => f.endsWith("_9x16_512.png")), "Filename does not end with _9x16_512.png");
    });

    await runTest("T1_OC_04", "Ratio and Size Validation - 1:1 / 4K", async () => {
      const dir = path.join(outputDir, "t1_oc_04");
      const res = await request("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          poemIds: ["psp_001"],
          styleId: "xiaohongshu_cover",
          ratio: "1:1",
          imageSize: "4K",
          outputDir: dir
        })
      });
      assert(res.status === 200, "Generation status must be 200");
      const files = await fs.readdir(dir);
      assert(files.some(f => f.endsWith("_1x1_4K.png")), "Filename does not end with _1x1_4K.png");
    });

    await runTest("T1_OC_05", "Style Package Resolution", async () => {
      const dir = path.join(outputDir, "t1_oc_05");
      const res = await request("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          poemIds: ["psp_001"],
          styleId: "blackboard_class",
          ratio: "3:4",
          imageSize: "1K",
          outputDir: dir
        })
      });
      assert(res.status === 200, "Generation status must be 200");
      const prompt = res.body.prompts[0].prompt;
      assert(prompt.includes("黑板") || prompt.includes("深青绿") || prompt.includes("粉笔"), "Blackboard style prompt keywords missing");
    });

    // --- Generation API (T1_GA_xx) ---
    await runTest("T1_GA_01", "Generate Mock Custom Content Infographic", async () => {
      const dir = path.join(outputDir, "t1_ga_01");
      await request("/api/custom-items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: [{ id: "custom_001", title: "Custom Title", content: "Custom item content for T1_GA_01 exceeding 50 characters." }]
        })
      });
      const res = await request("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contentPackId: "custom",
          itemIds: ["custom_001"],
          planId: "knowledge_flash_card",
          styleId: "xiaohongshu_cover",
          ratio: "3:4",
          imageSize: "1K",
          outputDir: dir
        })
      });
      assert(res.status === 200, "Generation status must be 200");
      const files = await fs.readdir(dir);
      assert(files.includes(res.body.outputs[0].fileName), "Custom file not generated");
    });

    await runTest("T1_GA_01B", "Custom Single Page Plan Exists in Catalog", async () => {
      const res = await request("/api/content-packs");
      assert(res.status === 200, "Status must be 200");
      const plans = res.body.generationPlans || [];
      const customPlan = plans.find((p) => p.id === "custom_single_page");
      assert(customPlan, "custom_single_page plan must exist in generationPlans");
      assert(customPlan.contentPackIds.includes("custom"), "custom_single_page must include 'custom' in contentPackIds");
    });

    await runTest("T1_GA_01C", "API Key Missing Warning on Parse-Text (No AI Key)", async () => {
      // Reset to mock mode (no API key) first
      await request("/api/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "mock", apiKey: "" })
      });
      const longText = "这是一段用于测试基础拆分的文本内容，长度超过五十个字符，因此不会触发内容过少的警告，系统会使用基础段落拆分模式处理。";
      const res = await request("/api/parse-text", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: longText })
      });
      assert(res.status === 200, "Status must be 200");
      assert(
        res.body.warnings.some((w) => w.includes("API Key") || w.includes("基础")),
        "Should warn about missing API key or basic split mode"
      );
    });

    await runTest("T1_GA_02", "Serves Image Preview", async () => {
      const dir = path.join(outputDir, "t1_ga_02");
      const genRes = await request("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          poemIds: ["psp_001"],
          styleId: "xiaohongshu_cover",
          ratio: "3:4",
          imageSize: "1K",
          outputDir: dir
        })
      });
      const previewUrl = genRes.body.outputs[0].previewUrl;
      const res = await request(previewUrl);
      assert(res.status === 200, "Preview URL request status must be 200");
      assert(res.headers.get("content-type").startsWith("image/"), "Preview URL didn't return image mimetype");
    });

    await runTest("T1_GA_03", "Retrieve Last Prompts History", async () => {
      const res = await request("/api/last-prompts");
      assert(res.status === 200, "Status must be 200");
      assert(res.body.prompts && res.body.prompts.length > 0, "Last prompts history should not be empty");
    });

    await runTest("T1_GA_04", "State Tracking Update", async () => {
      const dir = path.join(outputDir, "t1_ga_04");
      await request("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          poemIds: ["psp_005"],
          styleId: "xiaohongshu_cover",
          ratio: "3:4",
          imageSize: "1K",
          outputDir: dir
        })
      });
      const res = await request("/api/content-items?packId=primary_poems_75");
      const item = res.body.items.find(i => i.id === "psp_005");
      assert(item.generated === true, "Generated state not updated to true");
      assert(item.lastGeneratedAt, "lastGeneratedAt is empty");
    });

    await runTest("T1_GA_05", "Clean Multi-Page Generation", async () => {
      const dir = path.join(outputDir, "t1_ga_05");
      const res = await request("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contentPackId: "primary_poems_75",
          itemIds: ["psp_001", "psp_002"],
          planId: "poem_recite_checkin",
          styleId: "exercise_book",
          ratio: "3:4",
          imageSize: "1K",
          outputDir: dir
        })
      });
      assert(res.status === 200, "Status must be 200");
      assert(res.body.total === 4, "Should generate exactly 4 pages");
      const files = await fs.readdir(dir);
      assert(files.length === 4, "Output dir file count mismatch");
    });

    // ==========================================
    // TIER 2: BOUNDARY & CORNER CASES
    // ==========================================

    // --- Preset Pack Flow (T2_PP_xx) ---
    await runTest("T2_PP_01", "Non-Existent Pack ID", async () => {
      const res = await request("/api/content-items?packId=non_existent_pack");
      assert(res.status === 500, "Status must be 500");
      assert(res.body.error.includes("未知内容包：non_existent_pack"), "Error message mismatch");
    });

    await runTest("T2_PP_02", "Corrupted Catalog Data", async () => {
      const origPoem = await fs.readFile(poemPath, "utf8");
      try {
        await fs.writeFile(poemPath, '{ "malformed": ', "utf8");
        const res = await request("/api/poems");
        assert(res.status === 500, "Status must be 500");
      } finally {
        await fs.writeFile(poemPath, origPoem, "utf8");
      }
    });

    await runTest("T2_PP_03", "Missing Generated Index Fallback", async () => {
      let backedUp = false;
      let rawIndex = "";
      try {
        rawIndex = await fs.readFile(generatedIndexPath, "utf8");
        backedUp = true;
        await fs.unlink(generatedIndexPath);
      } catch {}

      try {
        const res = await request("/api/content-items");
        assert(res.status === 200, "Status must be 200");
        assert(res.body.items.every(i => i.generated === false), "Missing generated-index fallback behavior failed");
      } finally {
        if (backedUp) {
          await fs.writeFile(generatedIndexPath, rawIndex, "utf8");
        }
      }
    });

    await runTest("T2_PP_04", "Query Filtering Parameters Tolerance", async () => {
      const res = await request("/api/content-items?packId=primary_poems_75&filterSubject=math&extraParam=xyz");
      assert(res.status === 200, "Status must be 200");
    });

    await runTest("T2_PP_05", "Recommended Plans Matching Validation", async () => {
      const res = await request("/api/content-packs");
      assert(res.status === 200, "Status must be 200");
      const pack = res.body.contentPacks.find(p => p.id === "primary_poems_75");
      assert(Array.isArray(pack.recommendedPlanIds), "recommendedPlanIds must be an array");
    });

    // --- Custom Content Parsing (T2_CP_xx) ---
    await runTest("T2_CP_01", "Empty Plain Text Parse Request", async () => {
      const res = await request("/api/parse-text", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "   " })
      });
      assert(res.status === 400, "Status must be 400");
      assert(res.body.error === "请提供要解析的文本内容。", "Error message mismatch");
    });

    await runTest("T2_CP_02", "Insufficient Characters Threshold", async () => {
      const res = await request("/api/parse-text", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "Short text." })
      });
      assert(res.status === 200, "Status must be 200");
      assert(res.body.modules.length === 0, "Modules should be empty");
      assert(res.body.warnings.some(w => w.includes("文档内容过少（不足50字）")), "Warnings missing character warning");
    });

    await runTest("T2_CP_03", "Unsupported File Extension Upload", async () => {
      const formData = new FormData();
      formData.append("file", new Blob(["This text contains more than 50 characters to bypass the short document check."], { type: "image/png" }), "file.png");
      const res = await fetch(`${baseUrl}/api/upload-document`, { method: "POST", body: formData, headers: authToken ? { "Authorization": `Bearer ${authToken}` } : {} });
      const text = await res.text();
      assert(res.status === 400 || res.status === 500, "Status must be 400 or 500");
      assert(text.includes("不支持的文件格式"), "Error message mismatch");
    });

    await runTest("T2_CP_04", "Over-Sized File Upload Block", async () => {
      const largeText = "a".repeat(6 * 1024 * 1024); // 6MB
      const formData = new FormData();
      formData.append("file", new Blob([largeText], { type: "text/plain" }), "large.txt");
      const res = await fetch(`${baseUrl}/api/upload-document`, { method: "POST", body: formData, headers: authToken ? { "Authorization": `Bearer ${authToken}` } : {} });
      assert(res.status === 400 || res.status === 500, "Status must be 400 or 500");
    });

    await runTest("T2_CP_05", "Rule-based Splitting on Long Paragraphs Without Sentences", async () => {
      const noPunctuationText = "a".repeat(900); // 900 characters without dots or exclamation marks
      const res = await request("/api/parse-text", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: noPunctuationText })
      });
      assert(res.status === 200, "Status must be 200");
      assert(res.body.modules.length >= 1, "Should split or return modules safely");
    });

    // --- Settings Modal (T2_SM_xx) ---
    await runTest("T2_SM_01", "Unsupported Model Provider Submission", async () => {
      const res = await request("/api/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "unsupported_ai", apiKey: "xyz" })
      });
      assert(res.status === 400, "Status must be 400");
      assert(res.body.error === "不支持的生图平台。", "Error message mismatch");
    });

    await runTest("T2_SM_02", "Missing Local Directory Auto-Recovery", async () => {
      await stopServer();
      await new Promise((resolve) => setTimeout(resolve, 1000));
      await fs.rm(localDir, { recursive: true, force: true });
      await startServer();
      await registerTestUser();
      const res = await request("/api/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "mock", apiKey: "" })
      });
      assert(res.status === 200, "Status must be 200");
      await fs.access(localDir); // Should not throw
    });

    await runTest("T2_SM_03", "Null/Empty Config Body Post", async () => {
      const res = await request("/api/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({})
      });
      assert(res.status === 200, "Status must be 200");
      assert(res.body.provider === "mock", "Default provider should fall back to mock");
    });

    await runTest("T2_SM_04", "Giant API Key Payload Test", async () => {
      const giantKey = "k".repeat(10240); // 10KB
      const res = await request("/api/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "mock", apiKey: giantKey })
      });
      assert(res.status === 200, "Status must be 200");
    });

    await runTest("T2_SM_05", "Config File Locked/Read-Only Scenario", async () => {
      await request("/api/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "mock", apiKey: "" })
      });
      try {
        await fs.chmod(configPath, 0o444); // Read-only
        const res = await request("/api/config", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ provider: "gpt", apiKey: "locked_test" })
        });
        assert(res.status === 500 || res.status === 200, "Config lock test should yield 500 or 200, not crash the server");
      } finally {
        try {
          await fs.chmod(configPath, 0o666); // Restore write permission
        } catch {}
      }
    });

    // --- Output Generation Configuration (T2_OC_xx) ---
    await runTest("T2_OC_01", "Invalid Aspect Ratio Payload", async () => {
      const res = await request("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          poemIds: ["psp_001"],
          styleId: "xiaohongshu_cover",
          ratio: "2:3",
          imageSize: "1K",
          outputDir: path.join(outputDir, "t2_oc_01")
        })
      });
      assert(res.status === 400, "Status must be 400");
      assert(res.body.error === "请选择一个有效图片比例。", "Error message mismatch");
    });

    await runTest("T2_OC_02", "Invalid Resolution Payload", async () => {
      const res = await request("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          poemIds: ["psp_001"],
          styleId: "xiaohongshu_cover",
          ratio: "3:4",
          imageSize: "8K",
          outputDir: path.join(outputDir, "t2_oc_02")
        })
      });
      assert(res.status === 400, "Status must be 400");
      assert(res.body.error === "请选择一个有效图片分辨率。", "Error message mismatch");
    });

    await runTest("T2_OC_03", "Invalid Style ID Payload", async () => {
      const res = await request("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          poemIds: ["psp_001"],
          styleId: "retro_cartoon",
          ratio: "3:4",
          imageSize: "1K",
          outputDir: path.join(outputDir, "t2_oc_03")
        })
      });
      assert(res.status === 400, "Status must be 400");
      assert(res.body.error === "请选择一个有效风格包。", "Error message mismatch");
    });

    await runTest("T2_OC_04", "Missing Local Output Directory", async () => {
      const res = await request("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          poemIds: ["psp_001"],
          styleId: "xiaohongshu_cover",
          ratio: "3:4",
          imageSize: "1K",
          outputDir: ""
        })
      });
      assert(res.status === 400, "Status must be 400");
      assert(res.body.error === "请填写本地输出目录。", "Error message mismatch");
    });

    await runTest("T2_OC_05", "Illegal Characters in Output Directory", async () => {
      const res = await request("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          poemIds: ["psp_001"],
          styleId: "xiaohongshu_cover",
          ratio: "3:4",
          imageSize: "1K",
          outputDir: "/invalid:|<>*?path"
        })
      });
      assert(res.status === 400 || res.status === 500, "Status must be 400 or 500");
    });

    // --- Generation API (T2_GA_xx) ---
    await runTest("T2_GA_01", "Generation with Missing API Key for Non-Mock Provider", async () => {
      await request("/api/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "gemini", apiKey: "" })
      });
      const res = await request("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          poemIds: ["psp_001"],
          styleId: "xiaohongshu_cover",
          ratio: "3:4",
          imageSize: "1K",
          outputDir: path.join(outputDir, "t2_ga_01")
        })
      });
      assert(res.status === 400, "Status must be 400");
      assert(res.body.error === "请先保存模型平台和 API Key。", "Error message mismatch");
    });

    await runTest("T2_GA_02", "Generation with Empty Item Selection", async () => {
      await request("/api/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "mock", apiKey: "" })
      });
      const res = await request("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          poemIds: [],
          styleId: "xiaohongshu_cover",
          ratio: "3:4",
          imageSize: "1K",
          outputDir: path.join(outputDir, "t2_ga_02")
        })
      });
      assert(res.status === 400, "Status must be 400");
      assert(res.body.error === "请至少选择一条内容。", "Error message mismatch");
    });

    await runTest("T2_GA_03", "Generation with Invalid/Mixed Item IDs", async () => {
      const res = await request("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          poemIds: ["psp_001", "non_existent_id"],
          styleId: "xiaohongshu_cover",
          ratio: "3:4",
          imageSize: "1K",
          outputDir: path.join(outputDir, "t2_ga_03")
        })
      });
      assert(res.status === 400, "Status must be 400");
      assert(res.body.error === "选中的内容中包含无效条目。", "Error message mismatch");
    });

    await runTest("T2_GA_04", "Preview Image File Not Found", async () => {
      const res = await request(`/api/preview-image?path=${encodeURIComponent(path.join(rootDir, "nonexistent-image.png"))}`);
      assert(res.status === 404, "Status must be 404");
    });

    await runTest("T2_GA_05", "Preview Image Missing Path Parameter", async () => {
      const res = await request("/api/preview-image");
      assert(res.status === 400, "Status must be 400");
    });

    await runTest("T2_GA_06", "Preview Image Path Traversal Prevention", async () => {
      const parentOfRoot = path.resolve(rootDir, "..");
      const forbiddenPath = path.join(parentOfRoot, "some-random-file-that-does-not-exist.png");
      const res = await request(`/api/preview-image?path=${encodeURIComponent(forbiddenPath)}`);
      assert(res.status === 403, "Status must be 403");
      assert(res.body === "Access denied.", "Should return Access denied.");
    });


    // ==========================================
    // TIER 3: CROSS-FEATURE COMBINATIONS
    // ==========================================
    await runTest("T3_MX_01", "Combination: Preset Poem / Single Page / XHS Cover / 3:4 / 1K / Mock", async () => {
      const res = await request("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contentPackId: "primary_poems_75",
          itemIds: ["psp_001"],
          planId: "poem_review_card",
          styleId: "xiaohongshu_cover",
          ratio: "3:4",
          imageSize: "1K",
          outputDir: path.join(outputDir, "t3_mx_01")
        })
      });
      assert(res.status === 200, "Status must be 200");
    });

    await runTest("T3_MX_02", "Combination: Preset Math / Multi-Page / Exercise Book / 1:1 / 512 / Mock", async () => {
      const res = await request("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contentPackId: "primary_knowledge_1_6",
          itemIds: ["math_001"],
          planId: "knowledge_daily_practice",
          styleId: "exercise_book",
          ratio: "1:1",
          imageSize: "512",
          outputDir: path.join(outputDir, "t3_mx_02")
        })
      });
      assert(res.status === 200, "Status must be 200");
    });

    await runTest("T3_MX_03", "Combination: Custom Upload / Single Page / Blackboard / 16:9 / 2K / Mock", async () => {
      await request("/api/custom-items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: [{ id: "custom_001", title: "Custom Topic", content: "Custom detailed content exceeding fifty characters." }]
        })
      });
      const res = await request("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contentPackId: "custom",
          itemIds: ["custom_001"],
          planId: "knowledge_visual_explain",
          styleId: "blackboard_class",
          ratio: "16:9",
          imageSize: "2K",
          outputDir: path.join(outputDir, "t3_mx_03")
        })
      });
      assert(res.status === 200, "Status must be 200");
    });

    await runTest("T3_MX_04", "Combination: Preset Poem / Combo (6 pages) / XHS Cover / 9:16 / 4K / Gemini", async () => {
      await request("/api/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "gemini", apiKey: "mock_gemini_key" })
      });
      const res = await request("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contentPackId: "primary_poems_75",
          itemIds: ["psp_001"],
          planId: "poem_xhs_note",
          styleId: "xiaohongshu_cover",
          ratio: "9:16",
          imageSize: "4K",
          outputDir: path.join(outputDir, "t3_mx_04")
        })
      });
      assert(res.status === 500, "Status must be 500");
      assert(res.body.error.includes("Gemini"), "Error message should mention Gemini");
    });

    await runTest("T3_MX_05", "Combination: Preset Math / Single Page / Fresh Textbook / 4:3 / 1K / Gemini", async () => {
      await request("/api/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "gemini", apiKey: "mock_gemini_key" })
      });
      const res = await request("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contentPackId: "primary_knowledge_1_6",
          itemIds: ["math_001"],
          planId: "knowledge_flash_card",
          styleId: "fresh_textbook",
          ratio: "4:3",
          imageSize: "1K",
          outputDir: path.join(outputDir, "t3_mx_05")
        })
      });
      assert(res.status === 500, "Status must be 500");
      assert(res.body.error.includes("Gemini"), "Error message should mention Gemini");
    });

    await runTest("T3_MX_06", "Combination: Custom Upload / Multi-Page / Exercise Book / 3:4 / 2K / Mock", async () => {
      await request("/api/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "mock", apiKey: "" })
      });
      await request("/api/custom-items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: [{ id: "custom_001", title: "Custom Math Card", content: "Custom math exercises content details exceeding 50 characters." }]
        })
      });
      const res = await request("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contentPackId: "custom",
          itemIds: ["custom_001"],
          planId: "knowledge_daily_practice",
          styleId: "exercise_book",
          ratio: "3:4",
          imageSize: "2K",
          outputDir: path.join(outputDir, "t3_mx_06")
        })
      });
      assert(res.status === 200, "Status must be 200");
    });


    // ==========================================
    // TIER 4: REAL-WORLD APPLICATION SCENARIOS
    // ==========================================

    // Scenario A
    await runTest("T4_SCEN_A", "Scenario A: Primary School Poem Recitation Prep", async () => {
      await request("/api/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "mock", apiKey: "" })
      });

      const itemsRes = await request("/api/content-items?packId=primary_poems_75");
      assert(itemsRes.status === 200, "Fetch poems items list failed");

      const dir = path.join(rootDir, ".local", "runs", "scen_a");
      await fs.mkdir(dir, { recursive: true });

      const genRes = await request("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contentPackId: "primary_poems_75",
          itemIds: ["psp_001", "psp_002", "psp_003"],
          planId: "poem_recite_checkin",
          styleId: "exercise_book",
          ratio: "3:4",
          imageSize: "1K",
          outputDir: dir
        })
      });

      assert(genRes.status === 200, "Generation failed");
      assert(genRes.body.total === 6, "Total images generated must be 6");

      const files = await fs.readdir(dir);
      assert(files.length === 6, "Incorrect file count in scen_a directory");
      assert(files.includes("001_江南_poem_recite_checkin_practice_exercise_book_3x4_1K.png"), "Missing expected output file");

      const latestPrompts = await fs.readFile(path.join(rootDir, ".local", "runs", "latest-prompts.json"), "utf8");
      assert(latestPrompts.includes("挖空默写"), "Compiled prompts don't match recitation checkin templates");
    });

    // Scenario B
    await runTest("T4_SCEN_B", "Scenario B: Daily Math Practice Sheets", async () => {
      const itemsRes = await request("/api/content-items?packId=primary_knowledge_1_6");
      const filtered = itemsRes.body.items.filter(i => i.grade === "三年级");
      const itemIds = filtered.slice(0, 2).map(i => i.id);

      const dir = path.join(rootDir, ".local", "runs", "scen_b");
      await fs.mkdir(dir, { recursive: true });

      const genRes = await request("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contentPackId: "primary_knowledge_1_6",
          itemIds: itemIds,
          planId: "knowledge_daily_practice",
          styleId: "exercise_book",
          ratio: "1:1",
          imageSize: "512",
          outputDir: dir
        })
      });

      assert(genRes.status === 200, "Generation failed");
      assert(genRes.body.total === 4, "Total images must be 4");

      const files = await fs.readdir(dir);
      const expectedFile = `${itemIds[0].replace("math_", "")}_${sanitizeSegment(filtered[0].title)}_knowledge_daily_practice_practice_exercise_book_1x1_512.png`;
      assert(files.includes(expectedFile), `Missing expected file: ${expectedFile}`);

      const previewUrl = genRes.body.outputs[0].previewUrl;
      const previewRes = await request(previewUrl);
      assert(previewRes.status === 200, "Failed to render/preview generated practice sheet");
    });

    // Scenario C
    await runTest("T4_SCEN_C", "Scenario C: Classroom Concept Slide Illustration", async () => {
      const dir = path.join(rootDir, ".local", "runs", "scen_c");
      await fs.mkdir(dir, { recursive: true });

      const genRes = await request("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contentPackId: "primary_knowledge_1_6",
          itemIds: ["math_002"],
          planId: "knowledge_visual_explain",
          styleId: "blackboard_class",
          ratio: "16:9",
          imageSize: "2K",
          outputDir: dir
        })
      });

      assert(genRes.status === 200, "Generation failed");
      const files = await fs.readdir(dir);
      assert(files.includes("002_上下前后左右_knowledge_visual_explain_visual_blackboard_class_16x9_2K.png"), "Incorrect file naming format");

      const latestPrompts = await fs.readFile(path.join(rootDir, ".local", "runs", "latest-prompts.json"), "utf8");
      assert(latestPrompts.includes("深青绿") || latestPrompts.includes("粉笔白"), "Blackboard style layout elements missing in generated prompt");
    });

    // Scenario D
    await runTest("T4_SCEN_D", "Scenario D: Custom Lesson Draft Import & Fallback", async () => {
      await request("/api/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "gemini", apiKey: "" })
      });

      const mdContent = `# 乘法运算律
交换律是指两个数相乘，交换因数的位置，积不变。比如 a * b = b * a。

# 乘法结合律
三个数相乘，先把前两个数相乘，或者先把后两个数相乘，积不变。`;

      const formData = new FormData();
      formData.append("file", new Blob([mdContent], { type: "text/markdown" }), "draft.md");

      const uploadRes = await fetch(`${baseUrl}/api/upload-document`, { method: "POST", body: formData, headers: authToken ? { "Authorization": `Bearer ${authToken}` } : {} });
      const body = await uploadRes.json();

      assert(uploadRes.status === 200, "Upload failed");
      assert(body.warnings.some(w => w.includes("AI 拆分失败，已回退到基础拆分")), "Missing fallback warning");
      assert(body.modules.length === 1, "Modules count mismatch");
      assert(body.modules[0].content.includes("\n\n"), "Modules content should contain double newline breaks");
    });

    // Scenario E
    await runTest("T4_SCEN_E", "Scenario E: Batch In-Memory Inventory Generator", async () => {
      const customItemsPayload = {
        items: [
          { id: "custom_001", title: "Fact 1", content: "Historical fact 1 detailed explanation exceeds 50 chars limit." },
          { id: "custom_002", title: "Fact 2", content: "Historical fact 2 detailed explanation exceeds 50 chars limit." },
          { id: "custom_003", title: "Fact 3", content: "Historical fact 3 detailed explanation exceeds 50 chars limit." },
          { id: "custom_004", title: "Fact 4", content: "Historical fact 4 detailed explanation exceeds 50 chars limit." },
          { id: "custom_005", title: "Fact 5", content: "Historical fact 5 detailed explanation exceeds 50 chars limit." }
        ]
      };

      const postRes = await request("/api/custom-items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(customItemsPayload)
      });
      assert(postRes.status === 200, "Failed to load custom items");

      const getRes = await request("/api/custom-items");
      assert(getRes.body.items.length === 5, "GET custom items count mismatch");

      await request("/api/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "mock", apiKey: "" })
      });

      const dir = path.join(rootDir, ".local", "runs", "scen_e");
      await fs.mkdir(dir, { recursive: true });

      const genRes = await request("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contentPackId: "custom",
          itemIds: ["custom_001", "custom_002", "custom_003", "custom_004", "custom_005"],
          planId: "knowledge_flash_card",
          styleId: "xiaohongshu_cover",
          ratio: "3:4",
          imageSize: "2K",
          outputDir: dir
        })
      });

      assert(genRes.status === 200, "Custom batch generation failed");
      assert(genRes.body.itemTotal === 5 && genRes.body.total === 5, "Batch counts mismatch");

      const files = await fs.readdir(dir);
      assert(files.length === 5, "Batch files count mismatch");
    });

  } finally {
    // Restorations
    if (configBackup !== null) {
      try {
        await fs.writeFile(configPath, configBackup, "utf8");
      } catch {}
    }
    if (indexBackup !== null) {
      try {
        await fs.writeFile(generatedIndexPath, indexBackup, "utf8");
      } catch {}
    }
    if (poemsBackup !== null) {
      try {
        await fs.writeFile(poemPath, poemsBackup, "utf8");
      } catch {}
    }

    // Stop server
    await stopServer();

    // Clean up temporary files & output directories
    await cleanDir(outputDir);
    await cleanDir(path.join(rootDir, ".local", "runs", "scen_a"));
    await cleanDir(path.join(rootDir, ".local", "runs", "scen_b"));
    await cleanDir(path.join(rootDir, ".local", "runs", "scen_c"));
    await cleanDir(path.join(rootDir, ".local", "runs", "scen_e"));
    await cleanDir(path.join(rootDir, ".local", "uploads"));

    // Log final stats
    console.log("\n=================================");
    console.log(`E2E Testing Completed.`);
    console.log(`Passed: ${passedCount}`);
    console.log(`Failed: ${failedCount}`);
    console.log(`Total: ${passedCount + failedCount}`);
    console.log("=================================");

    if (failedCount > 0) {
      console.error("\nFailed Tests Details:");
      for (const fail of failures) {
        console.error(`- [${fail.id}] ${fail.name}: ${fail.error}`);
      }
      process.exitCode = 1;
    } else {
      console.log("\nAll E2E tests have passed successfully!");
      process.exitCode = 0;
    }
  }
}

function sanitizeSegment(value) {
  return String(value)
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "")
    .replace(/\s+/g, "")
    .slice(0, 48) || "未命名";
}

async function cleanDir(dirPath) {
  try {
    await fs.rm(dirPath, { recursive: true, force: true });
  } catch {}
}

main().catch((error) => {
  console.error(`测试执行发生致命错误：${error.message || error}`);
  process.exitCode = 1;
});
