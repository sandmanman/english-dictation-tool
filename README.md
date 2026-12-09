# 英文默写工具 (English Dictation)

本地优先的英文默写练习应用：录入或识别题目 → 用系统英文语音朗读 → 逐题书写 → 批改与错词本。
所有学习数据都以可读的 JSON 文件保存在你自己选择的文件夹里，不依赖账号与云服务。

- **浏览器版**：直接 `npm run dev`，使用最新的 Edge / Chrome。
- **桌面版**：Electron 封装，产出 Windows 安装包（NSIS），装好后像普通软件一样双击使用。

## 桌面版

### 直接安装

安装包位于 `release/`，双击安装即可：

```
release/EnglishDictation-1.0.0-x64-Setup.exe
```

安装程序会创建「英文默写工具」的桌面快捷方式与开始菜单项，数据目录、程序目录都可以自选。
卸载可在「设置 → 应用 → 英文默写工具」中完成；卸载默认**不会**删除你的学习数据文件夹。

### 本地运行与打包

```powershell
npm install

npm run desktop      # 编译前端 + 本地直接运行桌面版（不生成安装包）
npm run dist:win     # 生成 Windows 安装包到 release/
npm run build:web    # 只编译前端
```

首次运行 `dist:win` 时，electron-builder 会下载 Electron 与 NSIS 打包工具。网络较慢时可以临时改用镜像：

```powershell
$env:ELECTRON_MIRROR = 'https://npmmirror.com/mirrors/electron/'
$env:ELECTRON_BUILDER_BINARIES_MIRROR = 'https://npmmirror.com/mirrors/electron-builder-binaries/'
```

### 桌面版做了什么

| 能力 | 浏览器版 | 桌面版 |
| --- | --- | --- |
| 数据文件夹 | File System Access API + IndexedDB 记住句柄 | 原生「选择文件夹」对话框，主进程记住路径，下次启动自动恢复 |
| 前端页面 | Vite 开发服务器 | 主进程在 `127.0.0.1` 上启动一个仅本机可访问的静态服务 |
| 图片识别 `/api/ocr` | Vite 中间件代理 | 同一个静态服务上挂载同一份代理实现（`server/ocrProxy.ts`） |
| 英文朗读 | 浏览器/系统语音 | 同左，使用 Windows 系统语音 |

前端存储层（`src/services/fsStorage.ts`）没有为桌面版重写：桌面版在渲染进程里补齐了
File System Access API 中用到的少数句柄方法（`src/desktop/folderHandles.ts`），
把读写请求转成 IPC 交给主进程，并限制在所选文件夹之内。

### DeepSeek 密钥

图片识别需要 DeepSeek API Key，读取优先级：

1. 环境变量 `DEEPSEEK_API_KEY`
2. `%APPDATA%\EnglishDictation\config.json` → `{ "apiKey": "sk-..." }`
3. 安装包内置的 `desktop/config.json`（构建时由本机 `.env` 生成，不进入版本库）

私钥不会出现在任何界面或日志里；未配置时应用其余功能仍然可用，只是图片识别会提示未配置。

> 注意：构建时若存在 `.env`，密钥会被写入安装包内的 `desktop/config.json`。分享安装包给别人之前，
> 请删除该文件后重新打包，或让对方通过环境变量 / 自己的 `config.json` 配置密钥。

### 数据位置

- 学习数据：你自己选择的文件夹（`library.json`、`sessions.json`、`settings.json`、`images/`、`backups/`）
- 应用状态：`%APPDATA%\EnglishDictation\desktop-state.json`（上次的数据文件夹、窗口大小）

## 开发

```powershell
npm run dev       # Vite 开发服务器 http://127.0.0.1:5173
npm test          # Vitest 单元测试
npm run build     # 类型检查 + 构建前端
```

## 目录结构

```
src/                 Vue 3 前端
  components/        页面与组件
  domain/            纯逻辑：题目解析、会话、备份文件格式
  services/          存储、OCR 客户端、TTS、文件夹句柄持久化
  stores/            应用状态（组合式 store）
  desktop/           桌面版桥接：IPC 接口定义与 File System Access 兼容层
server/ocrProxy.ts   本机 OCR 代理（开发服务器与桌面版共用）
desktop/             Electron 主进程、预加载脚本、图标生成与打包辅助脚本
tests/               Vitest 测试
```

## 隐私

学习数据只写本机文件夹。只有在你确认上传图片时，图片才会经本机代理发送到 DeepSeek 完成文字识别。
