# YouTube Downloader for Tampermonkey

这是一个基于 Tampermonkey 的 YouTube 下载面板示例工程。

方案分成两部分：

- `tampermonkey/youtube-downloader.user.js`
  在 YouTube 播放页注入一个下载面板，展示可选格式并触发下载。
- `backend/server.js`
  在本机启动一个轻量服务，调用你本机安装的 `yt-dlp` 获取格式和执行下载。

## 为什么不用纯前端直接下载

YouTube 的视频流格式、签名和鉴权经常变化，纯 Tampermonkey 脚本长期维护成本很高，而且很多格式本身就是分离音视频流。

所以这个实现把复杂逻辑交给你本机的 `yt-dlp`，用户脚本只负责：

- 在页面中显示下载入口
- 查询当前视频的可用格式
- 触发本地下载任务

## 目录结构

```text
.
├── README.md
├── backend
│   ├── package.json
│   └── server.js
└── tampermonkey
    └── youtube-downloader.user.js
```

## 使用方式

### 1. 安装 `yt-dlp`

先确保本机命令行可直接运行：

```bash
yt-dlp --version
```

如果没有安装，可以按你的系统方式安装，比如：

```bash
brew install yt-dlp
```

### 2. 启动本地服务

进入后端目录并启动：

```bash
cd /Users/zack/Documents/chrome-youtube-download/backend
npm start
```

默认监听：

```text
http://127.0.0.1:4123
```

默认下载目录：

```text
~/Downloads/youtube
```

你也可以自定义：

```bash
PORT=4123 DOWNLOAD_DIR="$HOME/Downloads/youtube" YT_DLP_BIN="yt-dlp" npm start
```

如果 YouTube 提示需要登录态，建议直接把本机浏览器 cookies 交给 `yt-dlp`：

```bash
cd /Users/zack/Documents/chrome-youtube-download/backend
YT_DLP_COOKIES_FROM_BROWSER="chrome" npm start
```

如果你平时登录 YouTube 用的是 Edge、Brave、Chromium 或 Firefox，也可以改成：

```bash
YT_DLP_COOKIES_FROM_BROWSER="edge" npm start
YT_DLP_COOKIES_FROM_BROWSER="brave" npm start
YT_DLP_COOKIES_FROM_BROWSER="chromium" npm start
YT_DLP_COOKIES_FROM_BROWSER="firefox" npm start
```

如果你已经手动导出了 cookies 文件，也可以这样启动：

```bash
YT_DLP_COOKIES_FILE="/absolute/path/to/cookies.txt" npm start
```

### 3. 安装 Tampermonkey 脚本

把下面这个文件导入 Tampermonkey：

```text
/Users/zack/Documents/chrome-youtube-download/tampermonkey/youtube-downloader.user.js
```

安装后打开任意 YouTube 视频页，页面中会出现一个“下载面板”。

## 当前能力

- 自动识别 YouTube 视频播放页
- 查询当前视频的可下载格式
- 一键下载音频
- 选择指定格式触发下载

## 后续可以扩展

- 增加下载进度显示
- 支持字幕下载
- 支持播放列表批量任务
- 增加下载完成通知
- 记录最近下载历史

## 注意

这个工程默认依赖你本机已安装并可使用的 `yt-dlp`。

如果你在 2026 年 4 月 9 日之后使用时遇到：

```text
Sign in to confirm you’re not a bot
```

这通常不是脚本故障，而是 YouTube 对匿名请求做了限制。优先使用 `YT_DLP_COOKIES_FROM_BROWSER` 方案。

如果你希望，我下一步可以继续直接帮你补：

1. 下载进度轮询接口
2. 面板美化
3. 字幕/封面下载
4. 打包成更完整的浏览器扩展版本
