# 知识卡片信息图批量生成平台 (SaaS 多用户版)

这是一个工业级、开箱即用的多用户 SaaS 版教育资料卡片信息图批量生成工具。本系统已从单用户 MVP 升级为**多用户隔离架构**，支持微信/支付宝虚拟积分消费模型、一次性邀请码注册核销机制、智能段落拆分，以及管理员专用的验证码管理后台看板。

---

## 🌟 核心技术栈与架构设计

本项目采用前后端分离的极简、轻量级、跨平台技术选型：
* **前端 (Client)**：Vanilla HTML5 + 原生 CSS (Glassmorphism 磨砂设计) + 原生 JavaScript，免去繁重打包构建，秒级加载。
* **服务端 (Server)**：Node.js + Express，轻量、响应迅速。
* **数据库 (Database)**：使用 Node.js 22+ 内置的 `node:sqlite` 免编译官方原生 SQLite 驱动，保障数据库极速存取与 100% 平台无关的高可用移植，无任何底层 C++ 依赖编译报错风险。
* **大模型服务 (AI Models)**：
  * **智能拆分**：接入 EvoLink 兼容接口的 `gemini-2.5-flash` 用于文本内容的智能段落分区与总结。
  * **大纲画图**：全面对接 EvoLink / Gemini 异步生图，支持极速 Z Image 极速版和旗舰 GPT Image 2 图像生成。

---

## 🔑 会员积分与差异化抵扣设计

平台采用**虚拟积分点数（Points）**进行计费与生图管控：
* **注册赠送**：新用户在注册时输入有效激活码，系统会自动赠送 **`30` 积分点数**（由 `.env` 的 `INIT_FREE_QUOTA` 字段配置）。
* **差异化消耗扣减**：
  * **Z Image (z-image-turbo)**：`512px` 分辨率扣除 **1 积分**；`1024px及以上` 分辨率扣除 **2 积分**。
  * **GPT Image (gpt-image-2 / dall-e-3)**：`512px` 分辨率扣除 **5 积分**；`1024px及以上` 扣除 **10 积分**。
* **扣费流向**：生图前校验积分，成功生成单张图片后，在 SQLite 事务中直接扣除对应点数，并实时返回剩余积分至前端显示。

---

## 🎫 邀请码/注册码一客一码管理流程

为了防范刷号薅羊毛行为，系统设计了**一客一码、一次性激活核销机制**：
1. **自动发卡初始化**：服务器首次启动时，若检测到激活码表为空，会自动在 SQLite 中 seeding 随机生成 **100 个** 格式为 `IF-XXXX-XXXX` 的唯一验证码。
2. **本地文件自动导出**：每次开机或核销变化时，系统自动将当前所有**未使用**的激活码清单写入：
   `./.local/unused_invitation_codes.txt`
3. **一次性安全核销**：用户注册时填入激活码，后端在单次事务中执行校验，注册成功后立即将该码状态更新为 `is_used = 1`，彻底拦截二次使用。

### 📊 管理员专属验证码看板 (Dashboard)
为方便管理员在线管理、提取和追踪这 100 个激活码，本系统提供了一个免鉴权账号的专属网页看板：
* **访问路径**：`http://localhost:5173/api/admin/invitation-codes?token=<REGISTRATION_CODE>`
  * *(注：参数 `token` 为您在 `.env` 中配置的 `REGISTRATION_CODE` 字符串)*
* **核心优势**：
  * **一键复制**：所有未用激活码在卡片网格中整齐排列，一键点击即可完成复制和状态提示，免去打开文本文件的繁琐步骤。
  * **动态核销追踪**：下方实时展示已核销激活码的关联用户（User）及精确核销时间（Time），全面追踪用户来源。

---

## 🛠️ 本地启动与部署步骤

### 1. 本地启动

1. **环境准备**：确认本地已安装 Node.js 22 或更高版本。
2. **复制配置文件**：
   在根目录下编辑 `.env`（默认已为您配置）：
   ```env
   DEFAULT_PROVIDER=evolink
   DEFAULT_API_KEY=您的EvoLink-ApiKey
   DEFAULT_MODEL=z-image-turbo
   JWT_SECRET=local_test_key_jwt_secret_123
   INIT_FREE_QUOTA=30
   PORT=5173
   REGISTRATION_CODE=InfographicFactory2026
   ```
3. **安装依赖与运行**：
   ```bash
   npm install
   npm run start:local
   ```
4. 打开浏览器访问 `http://localhost:5173`。

### 2. 部署至 Railway.app 云端

Railway 通过拉取您的 GitHub 分支自动部署。为了让数据库和注册码在重新部署时不丢失，必须配置**持久化云盘**：

1. **创建服务**：在 Railway 中从您的 GitHub 仓库导入，并选择 `saas-version` 分支。
2. **配置环境变量**：在 Railway 服务的 **Variables** 选项卡中配置上述 `.env` 里的各项环境变量。
3. **挂载持久盘 (Volume) — 核心防丢失机制**：
   * 在 Railway 项目画布中新建一个 `1 GB` 的 **Volume**。
   * 点击服务卡片，进入 **Settings**，滚动到 **Volumes** 区域。
   * 点击 **Mount Volume** 挂载该云盘，**挂载路径务必填写为 `/app/.local`**。
   * *效果：SQLite 数据库 `.local/saas.db` 和线上导出的验证码文件将写入此持久盘，在部署升级或服务器重启时数据不会丢失。*
4. **访问线上看板**：部署完成后，打开您的线上域名：
   `https://xxx.up.railway.app/api/admin/invitation-codes?token=您的REGISTRATION_CODE`
   直接提取和分发线上激活码！
