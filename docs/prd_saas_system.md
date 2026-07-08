# 产品需求文档 (PRD)：多用户 SaaS 版教育信息图批量工作台

## 1. 产品概述与商业目标
本产品由单机版“教育信息图批量工作台”升级为云端部署的**多用户 SaaS 生图平台**。
* **部署目标平台**：Railway.app (基于 Docker 容器持续运行，保证 Express 后端无连接超时断连)。
* **集成模式**：**模式 B（平台集成模式）**。系统内置管理员统一充值的生图 API 密钥（通过环境变量锁定在云端服务器中），用户无需关心或配置任何 API 密钥，直接通过消耗账户额度使用服务。
* **商业防刷控制**：提供简易的**注册/登录系统**与**额度限制（Quota）系统**，可控地赠送免费次数，并支持后续额度消耗及扣减逻辑，以防 API 被黑产或脚本防刷导致高昂账单。

---

## 2. 核心功能需求

### 2.1 用户注册与登录系统
* **简易认证**：支持用户名/密码进行注册与登录。
* **会话管理**：采用轻量级的 JWT (JSON Web Token) 进行身份验证。登录成功后，Token 存储在前端浏览器的 LocalStorage 中，后续接口请求需携带此 Token。
* **界面变动**：
  * 工作台右上角原先的“齿轮 (配置模型)”按钮移除（普通用户不再可见核心配置）。
  * 替换为“登录/注册”按钮。登录成功后，显示当前用户名与“剩余生成额度”。

### 2.2 额度控制与扣减系统 (Quota System)
* **新用户赠送**：新用户注册成功后，系统自动初始化赠送免费额度（默认值：`10 次`，可在环境变量中配置 `INIT_FREE_QUOTA`）。
* **额度扣减规则**：
  * 用户勾选内容并选择方案，点击“开始生成”。
  * 每次扣减是**按成功生成的图片张数**计算。若单次批量勾选了 3 张图，生图成功后扣减 3 个额度。
  * **生图前校验**：接口在调用生图大模型之前，先检查用户余额。若 `余额 < 请求生图张数`，直接驳回并提示“额度不足，请充值”。
  * **失败退回保护**：大模型调用失败或网络故障导致图片未成功生成时，不扣减用户的额度。

### 2.3 API 密钥云端托管与隔离
* **服务端托管**：生图平台 API Key（如云雾 API Key）由管理员配置在云端服务器的环境变量 `YUNWU_API_KEY` 中。
* **数据安全**：前端网页绝不包含任何 API Key 的明文，所有大模型调用逻辑完全封装在 Express 后端路由中，阻断用户通过浏览器 F12 抓包获取管理员 API Key 的可能性。

---

## 3. 技术架构设计

### 3.1 技术栈选择
* **前端**：Vanilla HTML5, CSS3, Vanilla JavaScript (保持当前高保真界面与 CSS 架构)。
* **后端**：Node.js + Express (保持已有路由逻辑，新增 Auth 与 Quota 拦截器)。
* **数据库**：轻量级 **SQLite**（初始单文件部署，极易备份）或 **PostgreSQL**（Railway 平台提供的一键式云数据库 Addon，可无缝对接）。
* **ORM (对象关系映射)**：使用 `Prisma` 或直接使用极其简单的 `better-sqlite3` / `pg` 驱动执行 SQL。

### 3.2 数据库表结构 (Database Schema)

#### 1. 用户表 (`users`)
| 字段名 | 类型 | 说明 |
| :--- | :--- | :--- |
| `id` | INTEGER (PK) | 唯一自增 ID |
| `username` | VARCHAR(50) | 用户名（唯一索引，不区分大小写） |
| `password_hash` | VARCHAR(255)| 加密存储的密码哈希 (bcrypt) |
| `quota` | INTEGER | 账户剩余生图额度（非负） |
| `created_at` | TIMESTAMP | 账号创建时间 |

#### 2. 生图历史记录表 (`generation_logs`)
| 字段名 | 类型 | 说明 |
| :--- | :--- | :--- |
| `id` | INTEGER (PK) | 记录 ID |
| `user_id` | INTEGER (FK) | 对应 `users.id` |
| `content_pack` | VARCHAR(100)| 选中的内容包名 |
| `item_title` | VARCHAR(100)  | 生成的具体条目标题（如“江南”） |
| `plan_name` | VARCHAR(50)   | 生成方案 |
| `status` | VARCHAR(20)   | 生成状态：`success` 或 `failed` |
| `error_message`| TEXT | 失败原因说明 |
| `created_at` | TIMESTAMP | 生成时间 |

---

## 4. 关键业务流程

### 4.1 接口访问拦截流程 (API Guards)
```mermaid
graph TD
    A[用户点击开始生成] --> B{前端判断Token是否存在}
    B -- 否 --> C[提示请先登录并弹出登录窗]
    B -- 是 --> D[请求发送至后端 /api/generate]
    D --> E{JWT Token 验证有效性}
    E -- 无效/过期 --> F[返回 401 提示重新登录]
    E -- 有效 --> G{查询数据库该用户的 quota 余额}
    G -- 余额 < 生成张数 --> H[返回 403 提示额度不足]
    G -- 余额充足 --> I[锁定相应额度并调用云雾 AI 接口]
    I --> J{判断生图是否成功}
    J -- 成功 --> K[写入本地文件并扣减数据库对应 quota]
    J -- 失败 --> L[不扣减额度, 写入错误日志并返回错误信息]
    K --> M[向前端返回成功数据及新余额]
```

### 4.2 文件存留与定时清理机制
* 在云端部署时，生成的图片保存在服务器本地的临时目录 `public/output/`。
* 后端配置一个定时服务（使用 `node-cron` 或间隔执行的定时器），**每隔 24 小时自动清理一次超过 2 小时未被访问的临时图片文件**，以确保服务器磁盘不会被历史生图数据占满。

---

## 5. 前后端接口设计变动

### 5.1 认证类接口
* **`POST /api/auth/register`**：
  * 请求参数：`{ "username": "xxx", "password": "xxx" }`
  * 返回数据：`{ "message": "注册成功", "token": "JWT_TOKEN", "quota": 10 }`
* **`POST /api/auth/login`**：
  * 请求参数：`{ "username": "xxx", "password": "xxx" }`
  * 返回数据：`{ "token": "JWT_TOKEN", "username": "xxx", "quota": 8 }`

### 5.2 业务类接口修改
* 所有原先的接口如 `/api/generate` 必须在 `Headers` 中携带 `Authorization: Bearer <Token>`。
* `/api/generate` 请求参数**不再包含 `apiKey` 或 `provider`**，改为完全由后端读取环境变量。

---

## 6. Railway 部署环境变量配置指南
在 Railway 平台部署时，管理员需在控制面板配置以下环境变量（Environment Variables）：
1. `PORT`：系统端口（Railway 自动注入）。
2. `JWT_SECRET`：JWT 加密私钥（如随机长字符串）。
3. `YUNWU_API_KEY`：云雾 API 平台密钥（格式如 `sk-xxxx`）。
4. `YUNWU_MODEL`：默认模型名称（如 `gpt-image-2`）。
5. `INIT_FREE_QUOTA`：新用户初始注册免费赠送的额度（默认 `10`）。
