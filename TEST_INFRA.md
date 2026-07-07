# TEST_INFRA.md - E2E Testing Orchestrator Plan

This document outlines the comprehensive 4-tier End-to-End (E2E) testing framework designed for the **Infographic Factory** local web service. It defines the feature inventory, test cases, boundary cases, pairwise cross-feature combinations, real-world application scenarios, and execution instructions.

---

## 1. Feature Inventory

The service is organized around five main functional areas:

### 1.1 Preset Pack Flow
*   **Endpoints**: `GET /api/poems`, `GET /api/content-packs`, `GET /api/content-items`
*   **Description**: Validates that pre-packaged catalog metadata (poems and math knowledge) loads correctly. It checks listing, filtering properties (subject, grade, unit, tags), and recommendations mapping between content packs and generation plans.

### 1.2 Custom Content Parsing
*   **Endpoints**: `POST /api/upload-document`, `POST /api/parse-text`, `GET /api/custom-items`, `POST /api/custom-items`
*   **Description**: Verifies parsing of user-supplied documents (.pdf, .docx, .md, .txt) and direct plain text, segmenting them into custom items using AI split (Gemini 2.5) or rule-based fallback splitting (`basicSplit`). Custom items are held in memory.

### 1.3 Settings Modal
*   **Endpoints**: `GET /api/config`, `POST /api/config`
*   **Description**: Manages configuration of image generation platforms (`mock`, `gpt`, `gemini`, `leonardo`) and API keys, persisting settings locally in `.local/config.json`.

### 1.4 Output Generation Configuration
*   **Endpoints**: Validated inside `POST /api/generate` and defined in `GET /api/styles`
*   **Description**: Manages the validation of options like styles (`xiaohongshu_cover`, `fresh_textbook`, `exercise_book`, `blackboard_class`), aspect ratios (`3:4`, `9:16`, `4:3`, `16:9`, `1:1`), image sizes (`512`, `1K`, `2K`, `4K`), and output directories.

### 1.5 Generation API
*   **Endpoints**: `POST /api/generate`, `GET /api/last-prompts`, `GET /api/preview-image`
*   **Description**: Orchestrates the core generation logic. Generates mock PNG images or calls Gemini API, names files systematically, compiles templates into final prompts, registers generation history to `latest-prompts.json` and updates `generated-index.json`, and serves images.

---

## 2. Tier 1: Feature Coverage

This tier ensures that every API endpoint and user-facing option is fully tested under standard, successful execution flows.

### 2.1 Preset Pack Flow (T1_PP_xx)
*   **T1_PP_01: Verify Content Catalog Retrieval**
    *   **Steps**: Send `GET /api/content-packs`.
    *   **Expectation**: Returns status 200. JSON lists two content packs: `primary_poems_75` and `primary_knowledge_1_6`. Each contains valid recommended plans, style options, and filters.
*   **T1_PP_02: Fetch Normalized Poem Items**
    *   **Steps**: Send `GET /api/content-items?packId=primary_poems_75`.
    *   **Expectation**: Returns status 200. Contains exactly 75 items normalized with `subject: "语文"`, `type: "poem"`, and auto-inferred tags (e.g. `思乡`, `写景`).
*   **T1_PP_03: Fetch Normalized Math Items**
    *   **Steps**: Send `GET /api/content-items?packId=primary_knowledge_1_6`.
    *   **Expectation**: Returns status 200. Contains >= 90 math items, all marked with `subject: "数学"` and their respective grade level.
*   **T1_PP_04: Default Content Pack Fetch**
    *   **Steps**: Send `GET /api/content-items` (without query params).
    *   **Expectation**: Defaults to `primary_poems_75`, returns status 200 and 75 normalized poems.
*   **T1_PP_05: Classic Poems API Compatibility**
    *   **Steps**: Send `GET /api/poems`.
    *   **Expectation**: Returns status 200. JSON contains exactly 75 poems matching the historical database schema.

### 2.2 Custom Content Parsing (T1_CP_xx)
*   **T1_CP_01: Plain Text Parsing & Splitting**
    *   **Steps**: Send `POST /api/parse-text` with `{ "text": "This is a long sample text that exceeds 50 characters to trigger module parsing. Segment 1.\n\nThis is the second segment of the text which is also long enough." }`.
    *   **Expectation**: Returns status 200. Custom modules are created and split based on paragraph breaks (when mock provider/no API key is active).
*   **T1_CP_02: Custom Inventory Management CRUD**
    *   **Steps**: Send `POST /api/custom-items` with an array of two custom modules. Then send `GET /api/custom-items`.
    *   **Expectation**: `POST` returns `{ "ok": true, "count": 2 }`. `GET` returns the two uploaded modules.
*   **T1_CP_03: TXT File Upload Parsing**
    *   **Steps**: Send `POST /api/upload-document` with a text file (`sample.txt`, >50 chars) in multipart/form-data.
    *   **Expectation**: Returns status 200. Returns extracted text, generated modules, and standard warnings.
*   **T1_CP_04: MD File Upload & Strip Markdown**
    *   **Steps**: Send `POST /api/upload-document` with a markdown file (`sample.md`, >50 chars) containing `# Headers`, `**bold**`, and `[links](url)`.
    *   **Expectation**: Returns status 200. Text is extracted with markdown formatting symbols completely stripped.
*   **T1_CP_05: Word File Upload Parsing**
    *   **Steps**: Send `POST /api/upload-document` with a Word file (`sample.docx`, >50 chars).
    *   **Expectation**: Returns status 200. Mammoth parses the binary file, returns raw text and split modules.

### 2.3 Settings Modal (T1_SM_xx)
*   **T1_SM_01: Fetch Initial Configuration**
    *   **Steps**: Send `GET /api/config`.
    *   **Expectation**: Returns status 200. JSON contains provider, `hasApiKey` boolean, and `defaultOutputDir` pointing to local project folder.
*   **T1_SM_02: Set Mock Provider Configuration**
    *   **Steps**: Send `POST /api/config` with `{ "provider": "mock", "apiKey": "" }`.
    *   **Expectation**: Returns status 200, `{ "provider": "mock", "hasApiKey": false }`.
*   **T1_SM_03: Set Gemini Provider Configuration**
    *   **Steps**: Send `POST /api/config` with `{ "provider": "gemini", "apiKey": "mock_key_value" }`.
    *   **Expectation**: Returns status 200, `{ "provider": "gemini", "hasApiKey": true }`.
*   **T1_SM_04: Set GPT Provider Configuration**
    *   **Steps**: Send `POST /api/config` with `{ "provider": "gpt", "apiKey": "mock_key_value" }`.
    *   **Expectation**: Returns status 200, `{ "provider": "gpt", "hasApiKey": true }`.
*   **T1_SM_05: Persistence verification**
    *   **Steps**: Save config via `POST /api/config`, terminate server, start server, call `GET /api/config`.
    *   **Expectation**: Configuration persists and matches values saved before the restart.

### 2.4 Output Generation Configuration (T1_OC_xx)
*   **T1_OC_01: Retrieve Styles Configuration**
    *   **Steps**: Send `GET /api/styles`.
    *   **Expectation**: Returns status 200. Lists 4 styles (`xiaohongshu_cover`, `fresh_textbook`, `exercise_book`, `blackboard_class`), 5 aspect ratios, and 4 resolution choices.
*   **T1_OC_02: Ratio and Size Validation - 3:4 / 1K**
    *   **Steps**: Call `/api/generate` with ratio `"3:4"` and imageSize `"1K"`.
    *   **Expectation**: Passes validation, generates mock files with suffix `_3x4_1K.png`.
*   **T1_OC_03: Ratio and Size Validation - 9:16 / 512**
    *   **Steps**: Call `/api/generate` with ratio `"9:16"` and imageSize `"512"`.
    *   **Expectation**: Passes validation, generates mock files with suffix `_9x16_512.png`.
*   **T1_OC_04: Ratio and Size Validation - 1:1 / 4K**
    *   **Steps**: Call `/api/generate` with ratio `"1:1"` and imageSize `"4K"`.
    *   **Expectation**: Passes validation, generates mock files with suffix `_1x1_4K.png`.
*   **T1_OC_05: Style Package Resolution**
    *   **Steps**: Call `/api/generate` with styleId `"blackboard_class"`.
    *   **Expectation**: Generator processes correct layouts, colors, and instructions corresponding to blackboard theme in compiled prompts.

### 2.5 Generation API (T1_GA_xx)
*   **T1_GA_01: Generate Mock Custom Content Infographic**
    *   **Steps**: Call `/api/generate` with `contentPackId: "custom"`, planId `knowledge_flash_card`, provider `"mock"`, and target output directory.
    *   **Expectation**: Returns status 200. PNG files are generated in the output directory.
*   **T1_GA_02: Serves Image Preview**
    *   **Steps**: Generate a mock image, copy its `outputPath`, call `GET /api/preview-image?path=<encoded_path>`.
    *   **Expectation**: Returns status 200. Headers include `content-type: image/png` and binary stream contains valid image buffer.
*   **T1_GA_03: Retrieve Last Prompts History**
    *   **Steps**: Run generation, then send `GET /api/last-prompts`.
    *   **Expectation**: Returns status 200. Lists prompt text, style settings, ratio, and item IDs matching the last execution.
*   **T1_GA_04: State Tracking Update**
    *   **Steps**: Generate files for a poem. Retrieve item list via `/api/content-items?packId=primary_poems_75`.
    *   **Expectation**: The generated item now has `"generated": true` and a populated `"lastGeneratedAt"`.
*   **T1_GA_05: Clean Multi-Page Generation**
    *   **Steps**: Call `/api/generate` using a plan with multiple pages (e.g., `poem_recite_checkin` which has `practice` and `answer` pages) and 2 selected items.
    *   **Expectation**: Generates exactly 4 output files (2 items * 2 pages) and registers them correctly in response outputs.

---

## 3. Tier 2: Boundary & Corner Cases

This tier tests how the service behaves under unexpected inputs, extreme payloads, failure modes, and hardware/environmental limits.

### 3.1 Preset Pack Flow (T2_PP_xx)
*   **T2_PP_01: Non-Existent Pack ID**
    *   **Steps**: Send `GET /api/content-items?packId=non_existent_pack`.
    *   **Expectation**: Returns HTTP 500. JSON contains error message: `无法读取内容条目：未知内容包：non_existent_pack`.
*   **T2_PP_02: Corrupted Catalog Data**
    *   **Steps**: Back up `primary-school-poems-75.json` and replace it with invalid JSON (e.g. `{ "malformed": `). Send `GET /api/poems`.
    *   **Expectation**: Returns HTTP 500 with a parser error message; server remains alive.
*   **T2_PP_03: Missing Generated Index Fallback**
    *   **Steps**: Delete `.local/generated-index.json`. Send `GET /api/content-items`.
    *   **Expectation**: Returns HTTP 200. Items show `"generated": false`, showing server handles missing state file gracefully.
*   **T2_PP_04: Query Filtering Parameters Tolerance**
    *   **Steps**: Send `GET /api/content-items?packId=primary_poems_75&filterSubject=math&extraParam=xyz`.
    *   **Expectation**: Returns HTTP 200. Extra query parameters are ignored or handled safely without crashing.
*   **T2_PP_05: Recommended Plans Matching Validation**
    *   **Steps**: Verify that recommended plans list returned in `/api/content-packs` handles scenarios where a plan has no content pack mapping or matches multiple.
    *   **Expectation**: Returns plans list safely without duplicates or exceptions.

### 3.2 Custom Content Parsing (T2_CP_xx)
*   **T2_CP_01: Empty Plain Text Parse Request**
    *   **Steps**: Send `POST /api/parse-text` with `{ "text": "" }` or `{ "text": "   " }`.
    *   **Expectation**: Returns HTTP 400. Response JSON: `{ "error": "请提供要解析的文本内容。" }`.
*   **T2_CP_02: Insufficient Characters Threshold**
    *   **Steps**: Send `POST /api/parse-text` with `{ "text": "Short." }` (under 50 characters).
    *   **Expectation**: Returns HTTP 200. Response contains `"modules": []` and a warning: `"文档内容过少（不足50字），无法进行处理，请补充更多内容。"`.
*   **T2_CP_03: Unsupported File Extension Upload**
    *   **Steps**: Send `POST /api/upload-document` uploading a `.png` file.
    *   **Expectation**: Returns HTTP 500. JSON payload indicates: `不支持的文件格式，仅支持 PDF、Markdown、Word (.docx) 和 TXT 文件。` (Multer filter intercept).
*   **T2_CP_04: Over-Sized File Upload Block**
    *   **Steps**: Upload a file exceeding 5MB (e.g. 6MB text or PDF).
    *   **Expectation**: Returns HTTP 500. Intercepted by Multer file size limit check.
*   **T2_CP_05: Rule-based Splitting on Long Paragraphs Without Sentences**
    *   **Steps**: Send `POST /api/parse-text` with a 900-character paragraph containing no punctuation (`。！？.!?`).
    *   **Expectation**: Returns HTTP 200. Code falls back to split on commas/pauses (`，,；;、`) to keep chunk size <= 800 chars.

### 3.3 Settings Modal (T2_SM_xx)
*   **T2_SM_01: Unsupported Model Provider Submission**
    *   **Steps**: Send `POST /api/config` with `{ "provider": "unsupported_ai", "apiKey": "xyz" }`.
    *   **Expectation**: Returns HTTP 400. Response JSON: `{ "error": "不支持的生图平台。" }`.
*   **T2_SM_02: Missing Local Directory Auto-Recovery**
    *   **Steps**: Delete the entire `.local/` folder during runtime. Send `POST /api/config` with `{ "provider": "mock", "apiKey": "" }`.
    *   **Expectation**: Returns HTTP 200. Server creates the directory automatically and writes config safely.
*   **T2_SM_03: Null/Empty Config Body Post**
    *   **Steps**: Send `POST /api/config` with an empty JSON body `{}`.
    *   **Expectation**: Returns HTTP 200. Provider defaults to `"mock"`, `apiKey` becomes `""`.
*   **T2_SM_04: Giant API Key Payload Test**
    *   **Steps**: Send `POST /api/config` with a 10KB string as `apiKey`.
    *   **Expectation**: Returns HTTP 200 or is blocked by Express body size limit (2mb limit). Handles it gracefully without memory overflow.
*   **T2_SM_05: Config File Locked/Read-Only Scenario**
    *   **Steps**: Make `.local/config.json` read-only. Send `POST /api/config` with a new configuration.
    *   **Expectation**: Returns HTTP 500 indicating write error; server does not crash.

### 3.4 Output Generation Configuration (T2_OC_xx)
*   **T2_OC_01: Invalid Aspect Ratio Payload**
    *   **Steps**: Send `POST /api/generate` with `"ratio": "2:3"`.
    *   **Expectation**: Returns HTTP 400. Response JSON: `{ "error": "请选择一个有效图片比例。" }`.
*   **T2_OC_02: Invalid Resolution Payload**
    *   **Steps**: Send `POST /api/generate` with `"imageSize": "8K"`.
    *   **Expectation**: Returns HTTP 400. Response JSON: `{ "error": "请选择一个有效图片分辨率。" }`.
*   **T2_OC_03: Invalid Style ID Payload**
    *   **Steps**: Send `POST /api/generate` with `"styleId": "retro_cartoon"`.
    *   **Expectation**: Returns HTTP 400. Response JSON: `{ "error": "请选择一个有效风格包。" }`.
*   **T2_OC_04: Missing Local Output Directory**
    *   **Steps**: Send `POST /api/generate` with `"outputDir": ""`.
    *   **Expectation**: Returns HTTP 400. Response JSON: `{ "error": "请填写本地输出目录。" }`.
*   **T2_OC_05: Illegal Characters in Output Directory**
    *   **Steps**: Send `POST /api/generate` with `"outputDir": "/invalid:|<>*?path"`.
    *   **Expectation**: Returns HTTP 500 or 400. Reports clean path resolution failure or file system creation error.

### 3.5 Generation API (T2_GA_xx)
*   **T2_GA_01: Generation with Missing API Key for Non-Mock Provider**
    *   **Steps**: Set config to `{"provider": "gemini", "apiKey": ""}`. Call `/api/generate`.
    *   **Expectation**: Returns HTTP 400. Response JSON: `{ "error": "请先保存模型平台和 API Key。" }`.
*   **T2_GA_02: Generation with Empty Item Selection**
    *   **Steps**: Call `/api/generate` with `"itemIds": []` (or `"poemIds": []`).
    *   **Expectation**: Returns HTTP 400. Response JSON: `{ "error": "请至少选择一条内容。" }`.
*   **T2_GA_03: Generation with Invalid/Mixed Item IDs**
    *   **Steps**: Call `/api/generate` with `"itemIds": ["math_001", "non_existent_id"]`.
    *   **Expectation**: Returns HTTP 400. Response JSON: `{ "error": "选中的内容中包含无效条目。" }`.
*   **T2_GA_04: Preview Image File Not Found**
    *   **Steps**: Send `GET /api/preview-image?path=e:/nonexistent/image.png`.
    *   **Expectation**: Returns HTTP 404. Response text: `Image not found: ...`.
*   **T2_GA_05: Preview Image Missing Path Parameter**
    *   **Steps**: Send `GET /api/preview-image` (without query params).
    *   **Expectation**: Returns HTTP 400. Response text: `Missing image path.`.
*   **T2_GA_06: Preview Image Path Traversal Prevention**
    *   **Steps**: Send `GET /api/preview-image?path=...` requesting a file outside allowed boundaries.
    *   **Expectation**: Returns HTTP 403. Response text: `Access denied.`.

---

## 4. Tier 3: Cross-Feature Combinations (Pairwise)

Pairwise testing ensures that different configuration combinations function correctly when intersecting. Below is the Orthogonal Coverage Matrix:

| Test Case | Content Source | Plan Type | Style | Ratio | Resolution | Provider | Scenario Target |
|---|---|---|---|---|---|---|---|
| **T3_MX_01** | Preset: Poem | Single Page | `xiaohongshu_cover` | `3:4` | `1K` | `mock` | Cover card for ancient poems review |
| **T3_MX_02** | Preset: Math | Multi-Page | `exercise_book` | `1:1` | `512` | `mock` | Math practice daily sheets |
| **T3_MX_03** | Custom: Upload | Single Page | `blackboard_class` | `16:9` | `2K` | `mock` | Class concept slide visualizer |
| **T3_MX_04** | Preset: Poem | Combo (6 pages)| `xiaohongshu_cover` | `9:16` | `4K` | `gemini` | High-quality XHS multi-page post |
| **T3_MX_05** | Preset: Math | Single Page | `fresh_textbook` | `4:3` | `1K` | `gemini` | Textbook card for math review |
| **T3_MX_06** | Custom: Upload | Multi-Page | `exercise_book` | `3:4` | `2K` | `mock` | Custom exercises & key sheet |

### Combinations Validation Plan
1.  **Style vs Plan**: Ensure layouts don't bleed or output text formatting issues.
2.  **Ratio vs Resolution**: Ensure dimensions calculated by `dimensionsForRatio` (e.g. `[width, height]`) map correctly during generation, preventing resizing distortions.
3.  **Provider vs Custom Source**: Validate that custom items bypass default content catalog parsing checks during generation.

---

## 5. Tier 4: Real-World Application Scenarios

These integration tests simulate end-to-end user workflows.

### 5.1 Scenario A: Primary School Poem Recitation Prep
*   **Use Case**: A primary school teacher generates study guides and self-assessment sheets for classical poems.
*   **Workflow**:
    1.  Call `GET /api/content-items?packId=primary_poems_75` to discover item IDs.
    2.  Select `psp_001` ("江南"), `psp_002` ("敕勒歌"), `psp_003` ("咏鹅").
    3.  Call `POST /api/config` to verify provider is `"mock"`.
    4.  Call `POST /api/generate` with:
        *   `contentPackId`: `"primary_poems_75"`
        *   `itemIds`: `["psp_001", "psp_002", "psp_003"]`
        *   `planId`: `"poem_recite_checkin"` (Generates 2 pages: `practice` and `answer`)
        *   `styleId`: `"exercise_book"`
        *   `ratio`: `"3:4"`
        *   `imageSize`: `"1K"`
        *   `outputDir`: `.local/runs/scen_a`
*   **Verification**:
    *   Verify generated task returns total 6 images.
    *   Confirm filenames follow: `001_江南_poem_recite_checkin_practice_exercise_book_3x4_1K.png` and `001_江南_poem_recite_checkin_answer_exercise_book_3x4_1K.png`.
    *   Assert that `latest-prompts.json` contains compiled prompt elements (e.g. "挖空默写").

### 5.2 Scenario B: Daily Math Practice Sheets
*   **Use Case**: An educational publisher creates daily math exercises for Grade 3 multiplication and area calculations.
*   **Workflow**:
    1.  Call `GET /api/content-items?packId=primary_knowledge_1_6`.
    2.  Filter items by grade `"三年级"` (e.g. `math_037` "两位数乘两位数", `math_040` "长方形与正方形的面积").
    3.  Call `POST /api/generate` with:
        *   `contentPackId`: `"primary_knowledge_1_6"`
        *   `itemIds`: `["math_037", "math_040"]`
        *   `planId`: `"knowledge_daily_practice"` (Generates 2 pages: `practice` and `answer`)
        *   `styleId`: `"exercise_book"`
        *   `ratio`: `"1:1"`
        *   `imageSize`: `"512"`
        *   `outputDir`: `.local/runs/scen_b`
*   **Verification**:
    *   Verify 4 output images are written.
    *   Confirm generated files: `037_两位数乘两位数_knowledge_daily_practice_practice_exercise_book_1x1_512.png` and `037_两位数乘两位数_knowledge_daily_practice_answer_exercise_book_1x1_512.png`.
    *   Read preview URLs via `/api/preview-image` to check image streams render.

### 5.3 Scenario C: Classroom Concept Slide Illustration
*   **Use Case**: An online teacher generates concept boards to embed in lecture presentation slides.
*   **Workflow**:
    1.  Select Grade 1 position item `math_002` ("上下前后左右").
    2.  Call `POST /api/generate` with:
        *   `contentPackId`: `"primary_knowledge_1_6"`
        *   `itemIds`: `["math_002"]`
        *   `planId`: `"knowledge_visual_explain"` (Generates 1 page: `visual`)
        *   `styleId`: `"blackboard_class"`
        *   `ratio`: `"16:9"`
        *   `imageSize`: `"2K"`
        *   `outputDir`: `.local/runs/scen_c`
*   **Verification**:
    *   Verify 1 file is generated with suffix `_16x9_2K.png`.
    *   Check output filename has sanitized title component: `002_上下前后左右_knowledge_visual_explain_visual_blackboard_class_16x9_2K.png`.
    *   Assert that `latest-prompts.json` contains compiled prompt with "深青绿", "粉笔白".

### 5.4 Scenario D: Custom Lesson Draft Import & Fallback
*   **Use Case**: A user uploads a custom lesson draft containing too few characters or without a set API key, causing parsing fallback.
*   **Workflow**:
    1.  Ensure configuration is set to `provider: "gemini"` but `apiKey: ""` (simulates missing key).
    2.  Prepare a markdown document `draft.md` with:
        ```markdown
        # 乘法运算律
        交换律是指两个数相乘，交换因数的位置，积不变。比如 a * b = b * a。

        # 乘法结合律
        三个数相乘，先把前两个数相乘，或者先把后两个数相乘，积不变。
        ```
    3.  Call `POST /api/upload-document` to upload the file.
*   **Verification**:
    *   Assert that parsing succeeds but returns `warnings` indicating: `AI 拆分失败，已回退到基础拆分` (due to missing API key).
    *   Verify that `modules` has 2 split segments separated by double newline breaks.

### 5.5 Scenario E: Batch In-Memory Inventory Generator
*   **Use Case**: A content creator posts high-volume, custom structural items directly to the database memory, then runs batch generation.
*   **Workflow**:
    1.  Post custom items payload (e.g. 5 custom historical facts) to `POST /api/custom-items`.
    2.  Send `GET /api/custom-items` to verify database contains exactly 5 elements.
    3.  Call `POST /api/generate` with:
        *   `contentPackId`: `"custom"`
        *   `itemIds`: `["custom_001", "custom_002", "custom_003", "custom_004", "custom_005"]`
        *   `planId`: `"knowledge_flash_card"`
        *   `styleId`: `"xiaohongshu_cover"`
        *   `ratio`: `"3:4"`
        *   `imageSize`: `"2K"`
        *   `outputDir`: `.local/runs/scen_e`
*   **Verification**:
    *   Verify response reports `itemTotal: 5`, `total: 5`.
    *   Verify that 5 files are successfully written to `.local/runs/scen_e`.

---

## 6. Test Runner and Execution Instructions

### 6.1 Runner Strategy
Tests are written in Node.js, utilizing native `fetch` and assertion libraries, eliminating the need for bulky external test runners. The test suite is organized inside `scripts/verify-demo.js` and run from the root.

### 6.2 Pre-requisites
*   Node.js version >= 18.0.0 (Node 24.14.0 is active).
*   Dependencies installed (`npm install`).

### 6.3 Execution Command
To run the automated verification suite:
```bash
npm test
```
This executes:
```bash
node scripts/verify-demo.js
```
The script will spin up a local server on an isolated port (e.g. `5199`), execute the test suites, confirm directories and assertion outcomes, restore the original configuration, and terminate the server cleanly.
