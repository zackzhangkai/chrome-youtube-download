// ==UserScript==
// @name         YouTube Downloader Panel
// @namespace    https://local.youtube.downloader
// @version      0.1.0
// @description  Add a download panel to YouTube watch pages via a local downloader service.
// @author       Codex
// @match        https://www.youtube.com/*
// @grant        GM_xmlhttpRequest
// @grant        GM_notification
// @connect      127.0.0.1
// @connect      localhost
// @run-at       document-idle
// ==/UserScript==

(function () {
  "use strict";

  const SERVICE_BASE_URL = "http://127.0.0.1:4123";
  const PANEL_ID = "tm-yt-downloader-panel";
  const STYLE_ID = "tm-yt-downloader-style";
  const FAB_ID = "tm-yt-downloader-fab";

  let currentVideoId = null;
  let isRendering = false;
  let activeJobPoller = null;

  function getVideoUrl() {
    const url = new URL(window.location.href);
    const videoId = url.searchParams.get("v");
    return videoId ? `https://www.youtube.com/watch?v=${videoId}` : null;
  }

  function request(method, path, data) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method,
        url: `${SERVICE_BASE_URL}${path}`,
        headers: {
          "Content-Type": "application/json",
        },
        data: data ? JSON.stringify(data) : undefined,
        timeout: 20000,
        onload(response) {
          try {
            const payload = JSON.parse(response.responseText || "{}");
            if (response.status < 200 || response.status >= 300) {
              reject(new Error(payload.error || `HTTP ${response.status}`));
              return;
            }
            resolve(payload);
          } catch (error) {
            if (response.status < 200 || response.status >= 300) {
              reject(new Error(`HTTP ${response.status}`));
              return;
            }
            reject(error);
          }
        },
        onerror() {
          reject(new Error("Network error"));
        },
        ontimeout() {
          reject(new Error("Request timeout"));
        },
      });
    });
  }

  function ensureStyles() {
    if (document.getElementById(STYLE_ID)) {
      return;
    }

    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
      #${PANEL_ID} {
        position: fixed;
        right: 20px;
        bottom: 84px;
        width: min(360px, calc(100vw - 24px));
        max-height: min(70vh, 640px);
        padding: 14px;
        display: block;
        border-radius: 16px;
        background: linear-gradient(135deg, #101820 0%, #1d2d44 100%);
        color: #f8fafc;
        font-family: Arial, sans-serif;
        box-shadow: 0 10px 28px rgba(15, 23, 42, 0.25);
        z-index: 2147483646;
        overflow: hidden;
        pointer-events: auto;
      }

      #${PANEL_ID}[data-open="false"] {
        display: none;
      }

      #${FAB_ID} {
        position: fixed;
        right: 20px;
        bottom: 20px;
        z-index: 2147483647;
        border: 0;
        border-radius: 999px;
        padding: 12px 18px;
        background: linear-gradient(135deg, #f97316 0%, #ea580c 100%);
        color: white;
        font-size: 14px;
        font-weight: 700;
        cursor: pointer;
        box-shadow: 0 12px 32px rgba(249, 115, 22, 0.35);
        pointer-events: auto;
      }

      #${PANEL_ID} * {
        box-sizing: border-box;
      }

      #${PANEL_ID} .tm-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        flex-wrap: wrap;
        margin-bottom: 12px;
      }

      #${PANEL_ID} .tm-title {
        font-size: 16px;
        font-weight: 700;
      }

      #${PANEL_ID} .tm-subtitle {
        font-size: 12px;
        color: rgba(248, 250, 252, 0.76);
      }

      #${PANEL_ID} .tm-actions {
        display: flex;
        gap: 8px;
        flex-wrap: wrap;
      }

      #${PANEL_ID} button {
        border: 0;
        border-radius: 999px;
        padding: 10px 14px;
        font-size: 13px;
        font-weight: 700;
        cursor: pointer;
      }

      #${PANEL_ID} .tm-primary {
        background: #f97316;
        color: white;
      }

      #${PANEL_ID} .tm-secondary {
        background: rgba(255, 255, 255, 0.12);
        color: white;
      }

      #${PANEL_ID} .tm-status {
        padding: 10px 12px;
        border-radius: 12px;
        background: rgba(255, 255, 255, 0.08);
        font-size: 13px;
        margin-bottom: 12px;
      }

      #${PANEL_ID} .tm-list {
        display: grid;
        gap: 10px;
        max-height: 320px;
        overflow: auto;
      }

      #${PANEL_ID} .tm-item {
        display: grid;
        grid-template-columns: 1fr auto;
        gap: 10px;
        align-items: center;
        padding: 10px 12px;
        border-radius: 12px;
        background: rgba(255, 255, 255, 0.08);
      }

      #${PANEL_ID} .tm-item-title {
        font-size: 13px;
        font-weight: 700;
      }

      #${PANEL_ID} .tm-item-meta {
        margin-top: 4px;
        font-size: 12px;
        color: rgba(248, 250, 252, 0.72);
      }

      @media (max-width: 768px) {
        #${FAB_ID} {
          right: 12px;
          bottom: 12px;
          padding: 11px 16px;
        }

        #${PANEL_ID} {
          right: 12px;
          bottom: 64px;
          width: calc(100vw - 24px);
        }
      }
    `;

    document.head.appendChild(style);
  }

  function createPanel() {
    const panel = document.createElement("section");
    panel.id = PANEL_ID;
    panel.setAttribute("data-open", "false");
    const header = document.createElement("div");
    header.className = "tm-header";

    const titleWrap = document.createElement("div");
    const title = document.createElement("div");
    title.className = "tm-title";
    title.textContent = "YouTube 下载面板";
    const subtitle = document.createElement("div");
    subtitle.className = "tm-subtitle";
    subtitle.textContent = "Tampermonkey + 本地 yt-dlp 服务";
    titleWrap.appendChild(title);
    titleWrap.appendChild(subtitle);

    const actions = document.createElement("div");
    actions.className = "tm-actions";

    const closeButton = document.createElement("button");
    closeButton.className = "tm-secondary";
    closeButton.dataset.action = "toggle";
    closeButton.textContent = "收起";

    const refreshButton = document.createElement("button");
    refreshButton.className = "tm-secondary";
    refreshButton.dataset.action = "refresh";
    refreshButton.textContent = "刷新格式";

    const audioButton = document.createElement("button");
    audioButton.className = "tm-primary";
    audioButton.dataset.action = "audio";
    audioButton.textContent = "下载音频";

    actions.appendChild(closeButton);
    actions.appendChild(refreshButton);
    actions.appendChild(audioButton);

    header.appendChild(titleWrap);
    header.appendChild(actions);

    const status = document.createElement("div");
    status.className = "tm-status";
    status.textContent = "正在准备下载面板...";

    const list = document.createElement("div");
    list.className = "tm-list";

    panel.appendChild(header);
    panel.appendChild(status);
    panel.appendChild(list);

    panel.addEventListener("click", async (event) => {
      const target = event.target.closest("button");
      if (!target) {
        return;
      }

      const action = target.dataset.action;
      const formatId = target.dataset.formatId;
      const url = getVideoUrl();

      if (action === "refresh") {
        if (!url) {
          setStatus("当前页面不是标准视频播放页。");
          return;
        }
        await loadFormats(url);
        return;
      }

      if (action === "audio") {
        if (!url) {
          setStatus("当前页面不是标准视频播放页。");
          return;
        }
        await triggerDownload({ url, audioOnly: true });
        return;
      }

      if (action === "toggle") {
        setPanelOpen(false);
        return;
      }

      if (action === "download" && formatId) {
        if (!url) {
          setStatus("当前页面不是标准视频播放页。");
          return;
        }
        await triggerDownload({ url, formatId });
      }
    });

    return panel;
  }

  function createFab() {
    const fab = document.createElement("button");
    fab.id = FAB_ID;
    fab.type = "button";
    fab.textContent = "下载";
    fab.addEventListener("click", async () => {
      ensurePanel();
      setPanelOpen(true);

      const url = getVideoUrl();
      if (!url) {
        setStatus("请先打开一个 YouTube 视频播放页。");
        return;
      }

      await loadFormats(url);
    });
    return fab;
  }

  function setPanelOpen(open) {
    const panel = document.getElementById(PANEL_ID);
    if (panel) {
      panel.setAttribute("data-open", open ? "true" : "false");
    }
  }

  function setFabVisible(visible) {
    const fab = document.getElementById(FAB_ID);
    if (fab) {
      fab.style.display = visible ? "block" : "none";
    }
  }

  function ensurePanel() {
    ensureStyles();

    let fab = document.getElementById(FAB_ID);
    if (!fab && document.body) {
      fab = createFab();
      document.body.appendChild(fab);
    }

    let panel = document.getElementById(PANEL_ID);
    if (panel) {
      return panel;
    }

    if (!document.body) {
      return null;
    }

    panel = createPanel();
    document.body.appendChild(panel);
    return panel;
  }

  function setStatus(message) {
    const panel = document.getElementById(PANEL_ID);
    const status = panel?.querySelector(".tm-status");
    if (status) {
      status.textContent = message;
    }
  }

  function renderFormats(formats) {
    const panel = document.getElementById(PANEL_ID);
    const list = panel?.querySelector(".tm-list");
    if (!list) {
      return;
    }

    if (!formats.length) {
      list.replaceChildren();
      setStatus("没有读取到可下载格式，请检查本地服务日志。");
      return;
    }

    const fragment = document.createDocumentFragment();
    formats.forEach((format) => {
      const quality = [
        format.resolution || "未知清晰度",
        format.ext || "未知格式",
        format.filesizeLabel || "大小未知",
      ].join(" / ");

      const item = document.createElement("div");
      item.className = "tm-item";

      const info = document.createElement("div");
      const itemTitle = document.createElement("div");
      itemTitle.className = "tm-item-title";
      itemTitle.textContent = format.label || format.formatId;

      const itemMeta = document.createElement("div");
      itemMeta.className = "tm-item-meta";
      itemMeta.textContent = quality;

      info.appendChild(itemTitle);
      info.appendChild(itemMeta);

      const button = document.createElement("button");
      button.className = "tm-primary";
      button.dataset.action = "download";
      button.dataset.formatId = format.formatId;
      button.textContent = "下载";

      item.appendChild(info);
      item.appendChild(button);
      fragment.appendChild(item);
    });

    list.replaceChildren(fragment);

    setStatus(`已加载 ${formats.length} 个可用格式。`);
  }

  async function loadFormats(url) {
    ensurePanel();
    setStatus("正在读取视频格式...");

    try {
      const response = await request("POST", "/api/info", { url });
      renderFormats(response.formats || []);
    } catch (error) {
      setStatus(`读取失败：${error.message}。请先启动本地服务。`);
    }
  }

  async function triggerDownload(payload) {
    setStatus("已发送下载任务到本地服务...");

    try {
      const response = await request("POST", "/api/download", payload);
      setStatus(response.message || "下载任务已开始。");
      if (response.jobId) {
        startJobPolling(response.jobId);
      }
      if (typeof GM_notification === "function") {
        GM_notification({
          title: "YouTube Downloader",
          text: response.message || "下载任务已开始",
          timeout: 3000,
        });
      }
    } catch (error) {
      setStatus(`下载失败：${error.message}`);
    }
  }

  function stopJobPolling() {
    if (activeJobPoller) {
      window.clearInterval(activeJobPoller);
      activeJobPoller = null;
    }
  }

  function startJobPolling(jobId) {
    stopJobPolling();

    const poll = async () => {
      try {
        const job = await request("GET", `/api/jobs/${jobId}`);
        const latestLog = Array.isArray(job.logs) && job.logs.length
          ? job.logs[job.logs.length - 1]
          : "";

        if (job.status === "completed") {
          setStatus("下载完成，文件已保存到本地目录。");
          stopJobPolling();
          return;
        }

        if (job.status === "failed") {
          setStatus(`下载失败：${job.error || latestLog || "未知错误"}`);
          stopJobPolling();
          return;
        }

        setStatus(latestLog || "下载进行中...");
      } catch (error) {
        setStatus(`任务状态读取失败：${error.message}`);
        stopJobPolling();
      }
    };

    void poll();
    activeJobPoller = window.setInterval(() => {
      void poll();
    }, 1500);
  }

  async function renderForCurrentPage() {
    if (isRendering) {
      return;
    }

    ensurePanel();

    const url = new URL(window.location.href);
    const videoId = url.searchParams.get("v");

    setFabVisible(Boolean(videoId));

    if (!videoId) {
      currentVideoId = null;
      setPanelOpen(false);
      setStatus("请先打开一个 YouTube 视频播放页。");
      return;
    }

    if (currentVideoId === videoId) {
      return;
    }

    isRendering = true;
    currentVideoId = videoId;

    const videoUrl = getVideoUrl();
    if (videoUrl) {
      setStatus("面板已就绪，点击右下角“下载”按钮展开。");
    }

    isRendering = false;
  }

  const observer = new MutationObserver(() => {
    void renderForCurrentPage();
  });

  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
  });

  window.addEventListener("yt-navigate-finish", () => {
    currentVideoId = null;
    void renderForCurrentPage();
  });

  void renderForCurrentPage();
})();
