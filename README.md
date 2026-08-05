# Figma Export Local

一个在本机运行的 Figma 文件批量下载工具，提供可视化操作界面，可按团队、项目、个人草稿和“与我共享”浏览文件，并将 Figma Design、FigJam、Figma Slides 文件以原始格式下载到本地。

本项目只提供**下载到本机**的功能。账号凭据、文件清单和下载结果均保存在使用者自己的电脑中，不由本工具上传、收集或转发。

## 给 AI 的一句话提示词

> 请阅读本仓库的 README、`package.json`、`.nvmrc` 和 `.env.example`，自行检查并安装项目要求的 Node.js、npm、Google Chrome 与 npm 依赖，创建必要的本地配置后运行检查并启动 `npm run gui`；遇到环境或依赖错误请自主诊断修复，但不要替我填写、读取、输出或上传任何 Figma Token、Cookie、密码等敏感信息。

## 功能

- 使用本机 Google Chrome 登录 Figma，支持用户自行完成邮箱、SSO 或双重验证。
- 使用 Figma Personal Access Token 读取有权访问的团队、项目和文件清单。
- 浏览团队文件、个人草稿以及与我共享的文件。
- 批量加入下载队列，并支持暂停、继续、移除和失败重试。
- 保持团队和项目目录层级，将 `.fig`、`.jam`、`.deck` 文件保存到指定的本机目录。
- 下载记录、配置和浏览器登录状态仅保存在本地，并被 Git 忽略。

## 运行要求

- Node.js 20.18.1 或更高版本；仓库的 `.nvmrc` 推荐 Node.js 24.16.0。
- npm 10.8.2 或更高版本。
- **本机必须安装 Google Chrome。**
- 一个能够访问目标文件的 Figma 账号。
- 一个具有文件内容访问权限的 [Figma Personal Access Token](https://www.figma.com/developers/api#authentication)。

> [!IMPORTANT]
> 本工具的网页登录与可视化本地下载流程只在 **Google Chrome** 上测试过。其他浏览器（包括 Chromium、Microsoft Edge、Arc 等）均未测试，不保证可以正常工作。

还需要在 Figma 中关闭“使用桌面应用打开链接”，否则下载可能无法开始。设置方法请参考 [Figma 官方说明](https://help.figma.com/hc/articles/360039824334-Open-links-in-the-desktop-app#h_01HW8HDP9DN3HTMQ65XQMXR88A)。

## 安装

```sh
git clone https://github.com/aigc17/figma-export-local-share.git
cd figma-export-local-share

# 如果使用 nvm，切换到项目推荐的 Node.js 版本
nvm install
nvm use

# 安装项目依赖
npm install
```

`npm install` 会安装项目依赖以及 Playwright 使用的 Chromium；但项目的网页登录和可视化本地下载仍需要系统中已经安装 Google Chrome。

## 启动可视化工具

```sh
npm run gui
```

启动后打开：

```text
http://127.0.0.1:4310
```

然后按页面提示操作：

1. 点击“选择账号并登录”，在项目打开的专用 Google Chrome 窗口中登录 Figma。
2. 填写 Figma Personal Access Token 并点击“校验”。
3. 网页登录身份和 Token 身份一致后进入工作台。
4. 选择团队、项目或个人空间中的文件，并加入本地下载队列。
5. 下载过程中保持专用 Google Chrome 窗口开启。

首次使用建议先下载一个较小的文件，确认登录、权限和保存目录均正常后，再开始批量下载。

## 开发模式

```sh
npm run dev
```

开发模式地址：

- 前端：`http://127.0.0.1:4311`
- 本地 API：`http://127.0.0.1:4310`

## 本地配置与数据

可复制环境变量模板：

```sh
cp .env.example .env
```

也可以直接在可视化页面中填写所需配置。以下内容均已加入 `.gitignore`，不会被正常的 Git 提交收录：

- `.env`：本机环境变量。
- `.auth/`：工具专用的 Google Chrome 登录档案。
- `.local/`：本地配置、文件清单缓存与下载历史。
- `downloads/`：默认下载目录。

请勿把真实的 Token、Cookie、密码、浏览器档案或下载文件提交到仓库。

## 常用命令

| 命令 | 用途 |
| --- | --- |
| `npm run gui` | 构建并启动可视化工具 |
| `npm run dev` | 启动前端和本地 API 开发服务 |
| `npm run verify` | 执行类型检查、Lint、测试和生产构建 |
| `npm test` | 运行服务端测试 |
| `npm run build` | 构建前端生产文件 |
| `npm run get-team-files -- <团队 ID>` | 通过团队 ID 生成 CLI 文件清单 |
| `npm run get-project-files -- <项目 ID>` | 通过项目 ID 生成 CLI 文件清单 |
| `npm run start` | 使用 CLI 文件清单开始下载 |

## 注意事项

- 只能下载当前 Figma 账号有权访问且允许保存本地副本的文件。
- 大型文件的准备和下载时间可能较长，请勿提前关闭专用 Google Chrome 窗口。
- 登录状态、Token 和文件访问权限发生变化时，需要重新连接或校验账号。
- 本项目仅用于备份或下载你有权访问的内容；使用时请遵守 Figma 的服务条款及所在组织的数据管理要求。

## 许可证

本项目采用 [MIT License](LICENSE)。
