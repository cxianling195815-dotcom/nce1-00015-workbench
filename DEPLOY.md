# 移动端部署与使用指南（Cloudflare Pages / GitHub Pages）

本工作台为**零依赖纯静态 PWA**，无需构建工具（无需 `npm install`），直接托管 `study-workbench/` 目录即可在手机浏览器打开并「添加到主屏幕」离线使用。

---

## 一、如何接入网页端高阶 Gemini 生成的完整数据

1. 打开 `prompts/prompt-stage1-data.md`，复制提示词并粘贴到网页端高阶 Gemini（建议同时上传本地的 `2自考英语二单词词频.pdf` 与 `自考《00015英语二》通关宝典.pdf`）。
2. 将网页端生成的完整 JSON 替换保存到 `study-workbench/data/stage1-l1-30.json`（或者直接粘贴给 Antigravity 帮你校验并写入）。
3. 本地运行校验脚本确认 0 报错：
   ```bash
   python3 study-workbench/scripts/validate_data.py
   ```
   > **提示**：你也可以不重新部署，直接在手机端工作台的「我的进度 → 导入阶段 JSON」中粘贴或选择 JSON 文件，立即在本地生效！

---

## 二、方案 A：Cloudflare Pages 拖拽部署（最简单，约 1 分钟）

1. 登录 [Cloudflare Dashboard](https://dash.cloudflare.com/) → 左侧菜单 **Workers & Pages** → **Create** → **Pages** → **Upload assets**（直接上传）。
2. 给项目起个名字（例如 `nce1-00015-study`）。
3. 将本地整个 `study-workbench` 文件夹直接拖入上传区，点击 **Deploy site**。
4. 部署完成后会得到一个 `https://nce1-00015-study.pages.dev` 链接，用手机浏览器打开即可。
5. 后续每次更新 `stage1-l1-30.json` 或新增 Stage 2 时，在项目页点击 **Create new deployment** 重新拖入文件夹即可更新。

---

## 三、方案 B：GitHub Pages 部署（适合长期增量同步）

1. 在 GitHub 新建一个公开仓库（如 `nce1-00015-workbench`）。
2. 把 `study-workbench/` 里的全部文件（`index.html`、`assets/`、`data/`、`manifest.webmanifest`、`sw.js`）推送到仓库的 `main` 分支根目录。
3. 进入仓库 **Settings → Pages** → **Source** 选择 `Deploy from a branch`，分支选 `main`，目录选 `/ (root)`，保存。
4. 等待 1–2 分钟，访问 `https://<你的用户名>.github.io/nce1-00015-workbench/`。

---

## 四、手机端「添加到主屏幕」（离线 PWA 体验）

- **iPhone (Safari)**：打开部署链接 → 点击底部中间的「分享」图标 → 向下滑动选择 **添加到主屏幕** → 以后就像原生 App 一样全屏打开，断网也能刷题看词。
- **Android (Chrome / Edge)**：打开部署链接 → 点击右上角菜单 → 选择 **安装应用** 或 **添加到主屏幕**。

---

## 五、学习数据与错题本同步回电脑

- 学习进度、计时记录、错题本全部保存在手机浏览器本地 `localStorage` 中，不依赖任何后端服务器。
- 在「错题本」页点击 **导出 Markdown**，可直接复制或下载为符合你本地 `错题本/YYYY-MM-DD-错题记录.md` 规范的文件。
- 在「我的进度」页可随时导出/导入完整学习进度 JSON 备份，换设备或清缓存前备份一次即可。
