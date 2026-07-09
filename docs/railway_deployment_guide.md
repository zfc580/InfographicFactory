# 从零部署 SaaS 服务至 Railway.app 实操指南

本指南将带您把 [InfographicFactory-SaaS](file:///E:/AISpace2/InfographicFactory-SaaS) 目录下的 SaaS 版本项目部署上线，让全球用户都能通过公共域名直接使用。

---

## 步骤 1：将代码推送至您的 GitHub 仓库

Railway.app 是通过直接拉取您的 GitHub 仓库来进行持续集成与自动部署的。因此，需要先将本地 `saas-version` 分支的代码托管至 GitHub：

1. **登录 GitHub** 并创建一个新的**私有仓库 (Private Repository)**（例如命名为 `infographic-factory`）。
2. 在您的 [InfographicFactory-SaaS](file:///E:/AISpace2/InfographicFactory-SaaS) 目录中打开终端，执行以下命令与远程仓库关联并推送：
   ```bash
   # 初始化远程关联（将 <YOUR_GITHUB_URL> 替换为您刚建的仓库地址）
   git remote add origin <YOUR_GITHUB_URL>

   # 推送当前 saas-version 分支
   git push -u origin saas-version
   ```

---

## 步骤 2：注册并登录 Railway.app

1. 浏览器打开 [Railway.app](https://railway.app/)。
2. 点击右上角的 **Login / Sign Up**。
3. **重要**：选择使用 **GitHub 账号登录** 进行授权注册。这样 Railway 就能直接读取您刚才推送的私有仓库。

---

## 步骤 3：创建项目并导入 GitHub 仓库

1. 登录成功后进入 Railway 控制台，点击 **New Project**（新建项目）按钮。
2. 在弹出菜单中选择 **Deploy from GitHub repo**（从 GitHub 仓库部署）。
3. 首次使用时，根据提示点击 **Configure GitHub App** 授权 Railway 访问您的 `infographic-factory` 仓库。
4. 授权后，在列表中选中您的仓库 `infographic-factory`。
5. 在分支配置中，**务必选择 `saas-version`**。
6. 点击 **Deploy Now** 开始首次自动构建。

---

## 步骤 4：挂载 Persistent Volume（核心：防止数据丢失）

> [!WARNING]
> **为什么要挂载云盘？**
> Railway 云服务器的容器文件系统是“临时易逝（Ephemeral）”的。每当您修改代码触发重新部署，或者服务器重启时，容器内的文件都会被初始化。
> 如果不挂载持久化云盘，每次部署后 SQLite 数据库文件（`.local/saas.db`）都会被抹除，导致**用户注册数据和额度记录瞬间清零**。

1. 在 Railway 的项目画布上，点击 **+ New** 按钮，选择 **Volume**（持久化卷）。
2. 在设置中：
   * **Volume Name**：如 `local-storage`。
   * **Size**：选择 `1 GB`（对 SQLite 存储数据和临时文件绰绰有余，且在免费/低配置额度内）。
3. 创建 Volume 后，点击刚才部署的 Infographic Factory 服务卡片。
4. 进入 **Settings**（设置）选项卡，向下滚动找到 **Volumes** 区域。
5. 点击 **Mount Volume**，选择您刚才创建的持久化卷。
6. **Mount Path（挂载路径）填写：`/app/.local`**
   * *注：项目运行时生成的 SQLite 数据库将落在该持久云盘上，实现重启/重部署数据永久保留！*

---

## 步骤 5：配置环境变量 (Variables)

1. 点击画布上的 Infographic Factory 服务卡片。
2. 切换到 **Variables** 标签页。
3. 点击 **Add Raw Editor**（或使用界面添加），输入以下键值对：

```env
JWT_SECRET=你随便敲的一长串复杂字符（如 4f9d8a3b7c2e1f0e）
INIT_FREE_QUOTA=10
DEFAULT_PROVIDER=gpt
DEFAULT_API_KEY=你的海外大模型生图密钥（sk-xxxxxx）
DEFAULT_MODEL=dall-e-3
```

> [!TIP]
> * `DEFAULT_PROVIDER` 可以根据需要设置为 `gpt`（OpenAI）、`gemini` 或 `yunwu`（云雾）。
> * 填写好后保存，Railway 会自动侦测到配置变更并启动重新部署。

---

## 步骤 6：生成外网公共域名 (Domain)

1. 依然在服务卡片的 **Settings**（设置）选项卡中。
2. 向上滚动找到 **Networking** -> **Public Networking** 部分。
3. 点击 **Generate Domain** 按钮。
4. Railway 会为您自动生成一个类似于 `xxxxx.up.railway.app` 的安全外网 HTTPS 域名。

---

🎉 **大功告成！** 现在您可以直接在手机或电脑浏览器中输入这个域名，进入工作台。此时任何人点击“开始生成”，都会提示并引导注册/登录，登录后即可消耗您配置在服务器的 `DEFAULT_API_KEY` 所提供的额度开始生图！
