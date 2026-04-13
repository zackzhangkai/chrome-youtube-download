"use strict";

const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");

const HOST = "127.0.0.1";
const PORT = Number(process.env.PORT || 4123);
const DOWNLOAD_DIR = process.env.DOWNLOAD_DIR || path.join(os.homedir(), "Downloads", "youtube");
const YT_DLP_BIN = process.env.YT_DLP_BIN || "yt-dlp";
const YT_DLP_COOKIES_FROM_BROWSER = process.env.YT_DLP_COOKIES_FROM_BROWSER || "";
const YT_DLP_COOKIES_FILE = process.env.YT_DLP_COOKIES_FILE || "";
const jobs = new Map();

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
    });
    req.on("end", () => {
      if (!raw) {
        resolve({});
        return;
      }

      try {
        resolve(JSON.parse(raw));
      } catch (error) {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function runYtDlp(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(YT_DLP_BIN, args, {
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });

    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });

    child.on("error", (error) => {
      reject(error);
    });

    child.on("close", (code) => {
      if (code === 0) {
        resolve({ stdout, stderr });
        return;
      }

      reject(new Error(stderr.trim() || `yt-dlp exited with code ${code}`));
    });
  });
}

function parseJsonFromOutput(stdout) {
  const trimmed = String(stdout || "").trim();
  if (!trimmed) {
    throw new Error("yt-dlp returned empty output");
  }

  try {
    return JSON.parse(trimmed);
  } catch (error) {
    const lines = trimmed.split(/\r?\n/);
    for (let index = lines.length - 1; index >= 0; index -= 1) {
      const candidate = lines.slice(index).join("\n").trim();
      if (!candidate.startsWith("{") && !candidate.startsWith("[")) {
        continue;
      }
      try {
        return JSON.parse(candidate);
      } catch (innerError) {
        // Keep scanning upward in case stdout contains logs before the JSON payload.
      }
    }
    throw new Error("Failed to parse yt-dlp JSON output");
  }
}

function buildCookieArgs() {
  if (YT_DLP_COOKIES_FROM_BROWSER) {
    return ["--cookies-from-browser", YT_DLP_COOKIES_FROM_BROWSER];
  }

  if (YT_DLP_COOKIES_FILE) {
    return ["--cookies", YT_DLP_COOKIES_FILE];
  }

  return [];
}

function createJob(commandArgs) {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const job = {
    id,
    status: "queued",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    args: commandArgs,
    logs: [],
    error: null,
  };
  jobs.set(id, job);
  return job;
}

function appendJobLog(job, chunk) {
  const text = String(chunk || "").trim();
  if (!text) {
    return;
  }
  job.logs.push(text);
  if (job.logs.length > 50) {
    job.logs = job.logs.slice(-50);
  }
  job.updatedAt = new Date().toISOString();
}

function serializeJob(job) {
  return {
    id: job.id,
    status: job.status,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    error: job.error,
    logs: job.logs,
  };
}

function formatBytes(bytes) {
  if (!bytes || Number.isNaN(bytes)) {
    return null;
  }

  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(value >= 100 ? 0 : value >= 10 ? 1 : 2)} ${units[unitIndex]}`;
}

function pickFormats(info) {
  const formats = Array.isArray(info.formats) ? info.formats : [];
  return formats
    .filter((item) => item.format_id && (item.vcodec !== "none" || item.acodec !== "none"))
    .map((item) => ({
      formatId: item.format_id,
      label: item.format_note || item.format || item.resolution || item.format_id,
      resolution: item.resolution || (item.height ? `${item.height}p` : null),
      ext: item.ext || null,
      filesizeLabel: formatBytes(item.filesize || item.filesize_approx || 0),
      height: item.height || 0,
      hasAudio: item.acodec && item.acodec !== "none",
      hasVideo: item.vcodec && item.vcodec !== "none",
    }))
    .sort((a, b) => {
      if (Boolean(b.hasAudio && b.hasVideo) !== Boolean(a.hasAudio && a.hasVideo)) {
        return Number(b.hasAudio && b.hasVideo) - Number(a.hasAudio && a.hasVideo);
      }
      if (b.height !== a.height) {
        return b.height - a.height;
      }
      return a.formatId.localeCompare(b.formatId);
    })
    .slice(0, 12);
}

async function handleInfo(req, res) {
  const body = await readJsonBody(req);
  if (!body.url) {
    sendJson(res, 400, { error: "Missing url" });
    return;
  }

  const { stdout } = await runYtDlp([
    ...buildCookieArgs(),
    "--dump-single-json",
    "--no-playlist",
    "--no-warnings",
    "--skip-download",
    body.url,
  ]);
  const info = parseJsonFromOutput(stdout);

  sendJson(res, 200, {
    title: info.title,
    formats: pickFormats(info),
  });
}

async function handleDownload(req, res) {
  const body = await readJsonBody(req);
  if (!body.url) {
    sendJson(res, 400, { error: "Missing url" });
    return;
  }

  const args = [
    ...buildCookieArgs(),
    "--no-playlist",
    "--newline",
    "-o",
    path.join(DOWNLOAD_DIR, "%(title)s [%(id)s].%(ext)s"),
  ];

  if (body.audioOnly) {
    args.push("-x", "--audio-format", "mp3");
  } else if (body.formatId) {
    args.push("-f", body.formatId);
  } else {
    args.push("-f", "bv*+ba/b");
  }

  args.push(body.url);

  const job = createJob(args);
  const child = spawn(YT_DLP_BIN, args, {
    stdio: ["ignore", "pipe", "pipe"],
  });

  job.status = "running";
  job.updatedAt = new Date().toISOString();

  child.stdout.on("data", (chunk) => {
    appendJobLog(job, chunk);
  });

  child.stderr.on("data", (chunk) => {
    appendJobLog(job, chunk);
  });

  child.on("error", (error) => {
    job.status = "failed";
    job.error = error.message;
    appendJobLog(job, error.message);
  });

  child.on("close", (code) => {
    job.updatedAt = new Date().toISOString();
    if (code === 0) {
      job.status = "completed";
      return;
    }
    job.status = "failed";
    job.error = `yt-dlp exited with code ${code}`;
  });

  sendJson(res, 202, {
    jobId: job.id,
    message: body.audioOnly
      ? `音频下载任务已提交，输出目录：${DOWNLOAD_DIR}`
      : `下载任务已提交，输出目录：${DOWNLOAD_DIR}`,
  });
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    sendJson(res, 204, {});
    return;
  }

  try {
    if (req.method === "GET" && req.url === "/api/health") {
      sendJson(res, 200, {
        ok: true,
        ytDlpBin: YT_DLP_BIN,
        downloadDir: DOWNLOAD_DIR,
        cookiesFromBrowser: YT_DLP_COOKIES_FROM_BROWSER || null,
        cookiesFile: YT_DLP_COOKIES_FILE || null,
      });
      return;
    }

    if (req.method === "POST" && req.url === "/api/info") {
      await handleInfo(req, res);
      return;
    }

    if (req.method === "POST" && req.url === "/api/download") {
      await handleDownload(req, res);
      return;
    }

    if (req.method === "GET" && req.url.startsWith("/api/jobs/")) {
      const jobId = req.url.slice("/api/jobs/".length);
      const job = jobs.get(jobId);
      if (!job) {
        sendJson(res, 404, { error: "Job not found" });
        return;
      }
      sendJson(res, 200, serializeJob(job));
      return;
    }

    sendJson(res, 404, { error: "Not found" });
  } catch (error) {
    console.error(`[${new Date().toISOString()}] ${req.method} ${req.url}: ${error.stack || error.message}`);
    sendJson(res, 500, {
      error: error.message || "Internal server error",
    });
  }
});

server.listen(PORT, HOST, () => {
  fs.mkdirSync(DOWNLOAD_DIR, { recursive: true });
  console.log(`YouTube downloader service listening on http://${HOST}:${PORT}`);
  console.log(`Download directory: ${DOWNLOAD_DIR}`);
  console.log(`yt-dlp binary: ${YT_DLP_BIN}`);
});
