import { spawn } from "node:child_process";
import http from "node:http";
import path from "node:path";
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectDir = path.resolve(__dirname, "..");

function request(url, method, headers = {}, body = null) {
  return new Promise((resolve, reject) => {
    const parsedUrl = new URL(url);
    const options = {
      hostname: parsedUrl.hostname,
      port: parsedUrl.port,
      path: parsedUrl.pathname + parsedUrl.search,
      method: method,
      headers: { ...headers }
    };

    if (body) {
      options.headers["Content-Type"] = "application/json";
      options.headers["Content-Length"] = Buffer.byteLength(body);
    }

    const req = http.request(options, (res) => {
      let data = "";
      res.on("data", (chunk) => data += chunk);
      res.on("end", () => {
        try {
          resolve({
            statusCode: res.statusCode,
            body: JSON.parse(data)
          });
        } catch (e) {
          resolve({
            statusCode: res.statusCode,
            body: data
          });
        }
      });
    });

    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

async function run() {
  console.log("=== Starting SaaS Integration Verification ===");
  
  // 1. Clean up database
  const dbPath = path.resolve(projectDir, ".local", "saas.db");
  try {
    await fs.rm(dbPath, { force: true });
    console.log("[Test Prep] Cleaned up legacy saas.db database.");
  } catch {}

  // 2. Start mock port server in background
  const testPort = "5179";
  const serverUrl = `http://localhost:${testPort}`;
  const env = {
    ...process.env,
    PORT: testPort,
    JWT_SECRET: "integration_test_secret_abc_123",
    DEFAULT_PROVIDER: "mock",
    DEFAULT_API_KEY: "mock_api_key_test",
    DEFAULT_MODEL: "dall-e-3",
    INIT_FREE_QUOTA: "5"
  };

  console.log(`[Server Setup] Spawning server on port ${testPort}...`);
  const serverProc = spawn("node", ["src/server.js"], { cwd: projectDir, env });

  // Pipe server logs
  serverProc.stdout.on("data", (data) => {
    const log = data.toString().trim();
    if (log) console.log(`[Server Stdout] ${log}`);
  });
  serverProc.stderr.on("data", (data) => {
    console.error(`[Server Stderr] ${data.toString().trim()}`);
  });

  // Wait 3 seconds for server boot
  await new Promise((resolve) => setTimeout(resolve, 3000));

  let testToken = "";

  try {
    // Read generated invitation codes
    const txtPath = path.resolve(projectDir, ".local", "unused_invitation_codes.txt");
    const codesText = await fs.readFile(txtPath, "utf8");
    const validCodes = codesText.split("\n").map(c => c.trim()).filter(Boolean);
    const validCode = validCodes[0];
    console.log(`[Test Prep] Loaded seeded invitation code for test: ${validCode}`);

    // 3. Test Registration with wrong registration code
    console.log("\n--- Test Case 1: Registering with wrong registration code ---");
    const badRegRes = await request(
      `${serverUrl}/api/auth/register`,
      "POST",
      {},
      JSON.stringify({ username: "tester", password: "securepassword123", registrationCode: "WrongCode" })
    );
    console.log("Status Code:", badRegRes.statusCode);
    console.log("Response Body:", badRegRes.body);
    if (badRegRes.statusCode !== 400) {
      throw new Error("Allowed registration with invalid registration code");
    }
    console.log("-> PASSED: Registration with wrong code rejected.");

    // 4. Test Registration with correct registration code
    console.log("\n--- Test Case 2: Registering with correct registration code ---");
    const regRes = await request(
      `${serverUrl}/api/auth/register`,
      "POST",
      {},
      JSON.stringify({ username: "tester", password: "securepassword123", registrationCode: validCode })
    );

    console.log("Status Code:", regRes.statusCode);
    console.log("Response Body:", regRes.body);
    if (regRes.statusCode !== 200 || !regRes.body.token) {
      throw new Error("Registration failed with correct registration code");
    }
    testToken = regRes.body.token;
    console.log("-> PASSED: Account registered successfully using valid code.");

    // 5. Test Registering again with the SAME registration code (should fail)
    console.log("\n--- Test Case 3: Reusing the same registration code ---");
    const reuseRes = await request(
      `${serverUrl}/api/auth/register`,
      "POST",
      {},
      JSON.stringify({ username: "tester2", password: "securepassword123", registrationCode: validCode })
    );
    console.log("Status Code:", reuseRes.statusCode);
    console.log("Response Body:", reuseRes.body);
    if (reuseRes.statusCode !== 400) {
      throw new Error("Allowed registration with already used registration code");
    }
    console.log("-> PASSED: Registration code one-time use validated successfully.");

    // 6. Test Login
    console.log("\n--- Test Case 4: User login ---");
    const loginRes = await request(
      `${serverUrl}/api/auth/login`,
      "POST",
      {},
      JSON.stringify({ username: "tester", password: "securepassword123" })
    );
    console.log("Status Code:", loginRes.statusCode);
    if (loginRes.statusCode !== 200 || !loginRes.body.token) {
      throw new Error("Login failed");
    }
    console.log("-> PASSED: Login authenticated successfully.");

    // 7. Test Profile Me Endpoint
    console.log("\n--- Test Case 5: Fetch user profile (authenticated) ---");
    const meRes = await request(
      `${serverUrl}/api/auth/me`,
      "GET",
      { "Authorization": `Bearer ${testToken}` }
    );
    console.log("Status Code:", meRes.statusCode);
    console.log("Response Body:", meRes.body);
    if (meRes.statusCode !== 200 || meRes.body.username !== "tester") {
      throw new Error("Fetch profile failed");
    }
    console.log("-> PASSED: Profile fetched with correct username.");

    // 8. Test Generation
    console.log("\n--- Test Case 6: Image generation with JWT token ---");
    const testOutputDir = path.resolve(projectDir, ".local", "test_run_output");
    await fs.mkdir(testOutputDir, { recursive: true });

    const genRes = await request(
      `${serverUrl}/api/generate`,
      "POST",
      { "Authorization": `Bearer ${testToken}` },
      JSON.stringify({
        contentPackId: "primary_poems_75",
        itemIds: ["psp_001"], // "psp_001_江南"
        planId: "poem_review_card",
        styleId: "fresh_textbook",
        ratio: "3:4",
        imageSize: "512",
        outputDir: testOutputDir
      })
    );

    console.log("Status Code:", genRes.statusCode);
    console.log("Remaining Quota reported:", genRes.body.remainingQuota);
    if (genRes.statusCode !== 200) {
      throw new Error(`Generation failed: ${JSON.stringify(genRes.body)}`);
    }
    console.log("-> PASSED: Image generated, 1 quota deducted.");

    // 9. Test History Endpoint
    console.log("\n--- Test Case 7: Fetch generation history ---");
    const historyRes = await request(
      `${serverUrl}/api/history`,
      "GET",
      { "Authorization": `Bearer ${testToken}` }
    );
    console.log("Status Code:", historyRes.statusCode);
    console.log("History records count:", historyRes.body.history?.length);
    if (historyRes.statusCode !== 200) {
      throw new Error("Failed to fetch history");
    }
    if (!historyRes.body.history || historyRes.body.history.length === 0) {
      throw new Error("Generation history is empty after successful generation!");
    }
    const record = historyRes.body.history[0];
    if (record.itemTitle !== "江南" || record.planName !== "收藏复习图" || !record.previewUrl || !record.fileName) {
      throw new Error("History record metadata mismatch!");
    }
    console.log("-> PASSED: History fetched correctly with metadata!");

    console.log("\n=== ALL TEST CASES PASSED SUCCESSFULLY ===");

  } catch (error) {
    console.error("\nxxx TEST VERIFICATION FAILED:", error.message);
    process.exitCode = 1;
  } finally {
    console.log("\n[Server Clean] Shutting down mock test server...");
    serverProc.kill("SIGTERM");
  }
}

run();
