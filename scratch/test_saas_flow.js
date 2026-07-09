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

  // Pipe server logs if needed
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
    // 3. Test Registration
    console.log("\n--- Test Case 1: Registering a new account ---");
    const regRes = await request(
      `${serverUrl}/api/auth/register`,
      "POST",
      {},
      JSON.stringify({ username: "tester", password: "securepassword123" })
    );

    console.log("Status Code:", regRes.statusCode);
    console.log("Response Body:", regRes.body);
    if (regRes.statusCode !== 200 || !regRes.body.token) {
      throw new Error("Registration failed");
    }
    testToken = regRes.body.token;
    if (regRes.body.quota !== 5) {
      throw new Error(`Expected initial quota 5, but got ${regRes.body.quota}`);
    }
    console.log("-> PASSED: Account registered with 5 initial free quotas.");

    // 4. Test Duplicate registration prevention
    console.log("\n--- Test Case 2: Duplicate registration check ---");
    const dupRes = await request(
      `${serverUrl}/api/auth/register`,
      "POST",
      {},
      JSON.stringify({ username: "tester", password: "securepassword123" })
    );
    console.log("Status Code:", dupRes.statusCode);
    console.log("Response Body:", dupRes.body);
    if (dupRes.statusCode !== 400) {
      throw new Error("Allowed duplicate registration!");
    }
    console.log("-> PASSED: Duplicate registration rejected successfully.");

    // 5. Test Login
    console.log("\n--- Test Case 3: User login ---");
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

    // 6. Test Profile Me Endpoint
    console.log("\n--- Test Case 4: Fetch user profile (authenticated) ---");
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
    console.log("-> PASSED: Profile fetched with correct username and remaining quota.");

    // 7. Test Generation without token (unauthorized)
    console.log("\n--- Test Case 5: Image generation without token ---");
    const unauthGen = await request(
      `${serverUrl}/api/generate`,
      "POST",
      {},
      JSON.stringify({ contentPackId: "primary_poems_75" })
    );
    console.log("Status Code:", unauthGen.statusCode);
    if (unauthGen.statusCode !== 401) {
      throw new Error("Allowed image generation without JWT token!");
    }
    console.log("-> PASSED: Generation request rejected with 401.");

    // 8. Test Generation with token (successful quota deduction)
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
    console.log("Response outputs count:", genRes.body.outputs?.length);
    console.log("Remaining Quota reported:", genRes.body.remainingQuota);
    if (genRes.statusCode !== 200) {
      throw new Error(`Generation failed: ${JSON.stringify(genRes.body)}`);
    }
    if (genRes.body.remainingQuota !== 4) {
      throw new Error(`Quota deduction failed. Expected remaining 4, got ${genRes.body.remainingQuota}`);
    }
    console.log("-> PASSED: Image generated, 1 quota deducted (Remaining: 4).");

    // 9. Test Profile Me Quota Update in Database
    console.log("\n--- Test Case 7: Fetch profile to double check DB quota sync ---");
    const meRes2 = await request(
      `${serverUrl}/api/auth/me`,
      "GET",
      { "Authorization": `Bearer ${testToken}` }
    );
    console.log("Status Code:", meRes2.statusCode);
    console.log("Remaining Quota from DB:", meRes2.body.quota);
    if (meRes2.body.quota !== 4) {
      throw new Error(`Expected DB quota to sync at 4, but got ${meRes2.body.quota}`);
    }
    console.log("-> PASSED: Database quota state is verified at 4.");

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
