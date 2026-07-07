# 知识卡片信息图批量生成工具 MVP

这是一个本地网页版 MVP，用于把教育资料批量生成统一风格的信息图图片。当前版本已从“只选择古诗生成单张图”升级为“内容包 + 生成方案 + 视觉风格”的工作流，面向小红书教育博主、老师、教培运营和家长资料号。

当前默认提供 Mock 生图逻辑，会生成真实 PNG 文件，便于验证完整流程。后续可以在 `src/server.js` 的生成逻辑中接入 Gemini、OpenAI 或 Leonardo 的真实生图接口。

## 启动

```bash
npm install
npm start
```

启动后打开：

```text
http://localhost:5173
```

## 当前内容包

1. `小学必背古诗词 75 首`
   - 复用内置古诗数据：`data/poems/primary-school-poems-75.json`
   - 支持收藏复习图、注释译文讲解图、背诵打卡图、诗意插画图、小红书多页笔记

2. `小学 1-6 年级数学知识点`
   - 示例数据：`data/content-packs/primary-knowledge-1-6.json`
   - 当前收录 96 条数学知识点，覆盖 1-6 年级上下册主要单元
   - 支持数学知识点速记卡、数学例题讲解图、每日一练图、图解理解卡、小红书数学知识点合集

## 使用流程

1. 在“模型配置”中选择平台。演示时可选择 `Mock 本地演示`，不需要 API Key。
2. 在“内容选择”中选择内容包。
3. 选择一个生成方案。
4. 在“内容清单”中使用搜索、学科、年级、标签和生成状态筛选内容。
5. 选择前 7 条、前 10 条、当前列表或全部未生成内容。
6. 在右侧选择视觉风格、图片比例、图片分辨率和本地输出目录。
7. 点击“开始生成”。
8. 页面会显示生成结果预览，图片会保存到输出目录。

## 配置化结构

生成能力由三类配置共同决定：

```text
内容包 + 生成方案 + 视觉风格
```

生成方案配置：

```text
data/generation-plans/education-plans.json
```

视觉风格配置：

```text
src/styles.js
```

当前仅保留 4 个固定风格包：

- 小红书资料风
- 清爽课本风
- 练习册风
- 课堂图解风

通用 Prompt 模板：

```text
prompts/education-card.md
```

产品说明文档：

```text
docs/content-selection-product-spec.md
```

## 本地配置

API Key 会保存到本机：

```text
.local/config.json
```

最新一次生成的 Prompt 会保存到：

```text
.local/runs/latest-prompts.json
```

生成状态索引会保存到：

```text
.local/generated-index.json
```

## Gemini 图片参数

Gemini 3.1 Flash Image 支持通过 `generationConfig.responseFormat.image` 传入：

- `aspectRatio`：图片比例，例如 `3:4`、`9:16`、`4:3`、`16:9`、`1:1`
- `imageSize`：图片分辨率，可选 `512`、`1K`、`2K`、`4K`

当前项目会把页面选择的图片比例和分辨率传入 Gemini API。若 fallback 到 `gemini-2.5-flash-image`，后端只传入 `aspectRatio`，因为该模型不支持同样的 `imageSize` 配置。

## 验证

运行自动验证：

```bash
npm test
```

验证内容包括：

- 古诗词内容包和小学知识点内容包可读取
- 生成方案配置可读取
- 风格包、图片比例和分辨率存在
- 模型配置能保存
- 旧版古诗生成接口保持兼容
- 新版内容包生成接口能批量生成多页图片
- 输出文件、预览 URL 和 Prompt 记录正常
