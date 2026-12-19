/**
 * /api/translate — Real-time translation endpoint for implementation plans / thinking output.
 *
 * Translates English text already emitted into the conversation into Chinese
 * without altering model prompts or AI thinking language.
 *
 * Features:
 * - Preserves fenced code blocks and inline backtick code spans
 * - Paragraph-level LRU cache so streaming plans only translate changed paragraphs
 * - Dynamic proxy detection (env vars → Windows registry system proxy → direct)
 * - Primary provider: Google clients5 dict-chrome-ex; fallback: MyMemory
 */

import { execFile } from "node:child_process";
import http from "node:http";
import https from "node:https";
import tls from "node:tls";
import { promisify } from "node:util";
import type { Hono } from "hono";

const execFileAsync = promisify(execFile);

const MAX_TEXT_LENGTH = 16_000;
const MAX_CACHE_ENTRIES = 500;
const UPSTREAM_TIMEOUT_MS = 6_000;
const PROXY_CACHE_TTL_MS = 30_000;

interface ProxyEndpoint {
  host: string;
  port: number;
}

export interface TranslateResult {
  translated: string;
  cached: boolean;
  skipped: boolean;
  provider?: "google" | "mymemory";
}

// ── Simple bounded LRU cache (paragraph-level) ──

const paragraphCache = new Map<string, string>();

function cacheGet(key: string): string | undefined {
  const val = paragraphCache.get(key);
  if (val === undefined) return undefined;
  paragraphCache.delete(key);
  paragraphCache.set(key, val);
  return val;
}

function cacheSet(key: string, value: string): void {
  if (paragraphCache.has(key)) {
    paragraphCache.delete(key);
  } else if (paragraphCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = paragraphCache.keys().next().value;
    if (oldest !== undefined) paragraphCache.delete(oldest);
  }
  paragraphCache.set(key, value);
}

export function clearTranslateCache(): void {
  paragraphCache.clear();
}

// ── Language detection & code masking ──

export function isMostlyChinese(text: string): boolean {
  const stripped = text
    .replace(/```[\s\S]*?```/g, "")
    .replace(/`[^`]*`/g, "")
    .replace(/[^A-Za-z\u4e00-\u9fff]/g, "");
  if (stripped.length === 0) return true;
  const cjkCount = (stripped.match(/[\u4e00-\u9fff]/g) ?? []).length;
  return cjkCount / stripped.length >= 0.35;
}

export function maskInlineCode(input: string): {
  masked: string;
  spans: string[];
} {
  const spans: string[] = [];
  const masked = input.replace(/`[^`\n]+`/g, (match) => {
    const idx = spans.length;
    spans.push(match);
    return `__CODE${idx}__`;
  });
  return { masked, spans };
}

export function unmaskInlineCode(input: string, spans: string[]): string {
  return input.replace(
    /__\s*CODE\s*(\d+)\s*__/gi,
    (full, idxStr: string) => {
      const idx = Number.parseInt(idxStr, 10);
      return Number.isInteger(idx) && idx >= 0 && idx < spans.length
        ? spans[idx]
        : full;
    },
  );
}

/**
 * Split markdown text into segments of fenced code blocks (untouched) and
 * prose paragraphs (translatable). Preserves original delimiters exactly.
 */
export function splitTranslatableSegments(
  text: string,
): Array<{ kind: "code" | "sep" | "prose"; value: string }> {
  const segments: Array<{ kind: "code" | "sep" | "prose"; value: string }> = [];
  const fenceRegex = /```[\s\S]*?(?:```|$)/g;
  let lastIndex = 0;

  const pushProse = (chunk: string) => {
    if (!chunk) return;
    const parts = chunk.split(/(\n{2,})/);
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (!part) continue;
      if (i % 2 === 1) {
        segments.push({ kind: "sep", value: part });
      } else {
        segments.push({ kind: "prose", value: part });
      }
    }
  };

  for (const match of text.matchAll(fenceRegex)) {
    const start = match.index ?? 0;
    if (start > lastIndex) {
      pushProse(text.slice(lastIndex, start));
    }
    segments.push({ kind: "code", value: match[0] });
    lastIndex = start + match[0].length;
  }
  if (lastIndex < text.length) {
    pushProse(text.slice(lastIndex));
  }
  return segments;
}

// ── Dynamic HTTP proxy discovery ──

let cachedProxy: { endpoint: ProxyEndpoint | null; expiresAt: number } | null =
  null;

function parseProxyUrl(raw: string): ProxyEndpoint | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const candidate = trimmed.includes("://") ? trimmed : `http://${trimmed}`;
  try {
    const url = new URL(candidate);
    if (!url.hostname) return null;
    const port = url.port
      ? Number.parseInt(url.port, 10)
      : url.protocol === "https:"
        ? 443
        : 80;
    if (!Number.isInteger(port) || port <= 0 || port > 65535) return null;
    return { host: url.hostname, port };
  } catch {
    return null;
  }
}

async function resolveSystemProxy(): Promise<ProxyEndpoint | null> {
  const now = Date.now();
  if (cachedProxy && now < cachedProxy.expiresAt) {
    return cachedProxy.endpoint;
  }

  let endpoint: ProxyEndpoint | null = null;
  const envProxy =
    process.env.PORTA_TRANSLATE_PROXY ||
    process.env.HTTPS_PROXY ||
    process.env.https_proxy ||
    process.env.HTTP_PROXY ||
    process.env.http_proxy ||
    process.env.ALL_PROXY ||
    process.env.all_proxy;

  if (envProxy) {
    endpoint = parseProxyUrl(envProxy);
  } else if (process.platform === "win32") {
    try {
      const { stdout } = await execFileAsync(
        "reg",
        [
          "query",
          "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings",
        ],
        { timeout: 2000, windowsHide: true },
      );
      const enableMatch = stdout.match(/ProxyEnable\s+REG_DWORD\s+0x([0-9a-fA-F]+)/);
      const enabled = enableMatch ? parseInt(enableMatch[1], 16) === 1 : false;
      if (enabled) {
        const serverMatch = stdout.match(/ProxyServer\s+REG_SZ\s+(.+)/);
        if (serverMatch) {
          const rawServer = serverMatch[1].trim();
          // Handle "http=...;https=host:port" format or plain "host:port"
          const httpsEntry = rawServer
            .split(";")
            .find((part) => part.toLowerCase().startsWith("https="));
          const selected = httpsEntry
            ? httpsEntry.slice("https=".length)
            : rawServer.split(";")[0];
          endpoint = parseProxyUrl(selected);
        }
      }
    } catch {
      endpoint = null;
    }
  }

  cachedProxy = { endpoint, expiresAt: now + PROXY_CACHE_TTL_MS };
  return endpoint;
}

// ── Minimal HTTPS request helper supporting HTTP CONNECT proxy ──

function httpsRequest(
  urlStr: string,
  options: {
    method?: "GET" | "POST";
    headers?: Record<string, string>;
    body?: string;
    proxy: ProxyEndpoint | null;
    timeoutMs?: number;
  },
): Promise<{ status: number; body: string }> {
  const {
    method = "GET",
    headers = {},
    body,
    proxy,
    timeoutMs = UPSTREAM_TIMEOUT_MS,
  } = options;
  const target = new URL(urlStr);
  const targetPort = target.port ? Number.parseInt(target.port, 10) : 443;

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (err: Error | null, res?: { status: number; body: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(res!);
    };

    const timer = setTimeout(() => {
      finish(new Error("Translation upstream timeout"));
    }, timeoutMs);

    const doHttps = (socket?: tls.TLSSocket) => {
      const req = https.request(
        {
          hostname: target.hostname,
          port: targetPort,
          path: `${target.pathname}${target.search}`,
          method,
          headers: {
            "User-Agent": "Mozilla/5.0",
            ...headers,
            ...(body !== undefined
              ? { "Content-Length": String(Buffer.byteLength(body)) }
              : {}),
          },
          ...(socket
            ? { createConnection: () => socket }
            : {}),
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk: Buffer) => chunks.push(chunk));
          res.on("end", () => {
            finish(null, {
              status: res.statusCode ?? 0,
              body: Buffer.concat(chunks).toString("utf8"),
            });
          });
          res.on("error", (err) => finish(err));
        },
      );
      req.on("error", (err) => finish(err));
      if (body !== undefined) req.write(body);
      req.end();
    };

    if (!proxy) {
      doHttps();
      return;
    }

    const connectReq = http.request({
      host: proxy.host,
      port: proxy.port,
      method: "CONNECT",
      path: `${target.hostname}:${targetPort}`,
    });

    connectReq.on("connect", (res, rawSocket) => {
      if (res.statusCode !== 200) {
        rawSocket.destroy();
        finish(new Error(`Proxy CONNECT failed with status ${res.statusCode}`));
        return;
      }
      const tlsSocket = tls.connect({
        socket: rawSocket,
        servername: target.hostname,
      });
      tlsSocket.once("error", (err) => finish(err));
      doHttps(tlsSocket);
    });

    connectReq.on("error", (err) => finish(err));
    connectReq.end();
  });
}

// ── Providers ──

async function translateWithGoogle(
  text: string,
  targetLang: string,
  proxy: ProxyEndpoint | null,
): Promise<string> {
  const url = `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=${encodeURIComponent(targetLang)}`;
  const body = new URLSearchParams({ q: text }).toString();
  const res = await httpsRequest(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    proxy,
  });
  if (res.status !== 200) {
    throw new Error(`Google translate HTTP ${res.status}`);
  }
  const parsed = JSON.parse(res.body) as unknown;
  // Format: [[translatedText, detectedLang]] or [translatedText]
  if (Array.isArray(parsed) && parsed.length > 0) {
    const first = parsed[0];
    if (Array.isArray(first) && typeof first[0] === "string") {
      return first[0];
    }
    if (typeof first === "string") {
      return parsed.filter((x): x is string => typeof x === "string").join("");
    }
  }
  throw new Error("Unexpected Google translate response format");
}

async function translateWithMyMemory(
  text: string,
  targetLang: string,
  proxy: ProxyEndpoint | null,
): Promise<string> {
  const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${encodeURIComponent(`en|${targetLang}`)}`;
  const res = await httpsRequest(url, { method: "GET", proxy });
  if (res.status !== 200) {
    throw new Error(`MyMemory HTTP ${res.status}`);
  }
  const parsed = JSON.parse(res.body) as {
    responseStatus?: number;
    responseData?: { translatedText?: string };
  };
  if (
    parsed.responseStatus === 200 &&
    typeof parsed.responseData?.translatedText === "string"
  ) {
    return parsed.responseData.translatedText;
  }
  throw new Error("Unexpected MyMemory response format");
}

export async function translateParagraph(
  paragraph: string,
  targetLang: string,
  deps?: {
    proxy?: ProxyEndpoint | null;
    google?: typeof translateWithGoogle;
    mymemory?: typeof translateWithMyMemory;
  },
): Promise<{ text: string; cached: boolean; skipped: boolean; provider?: "google" | "mymemory" }> {
  const trimmed = paragraph.trim();
  if (!trimmed || (targetLang.toLowerCase().startsWith("zh") && isMostlyChinese(trimmed))) {
    return { text: paragraph, cached: false, skipped: true };
  }

  const cacheKey = `${targetLang}:${paragraph}`;
  const cached = cacheGet(cacheKey);
  if (cached !== undefined) {
    return { text: cached, cached: true, skipped: false };
  }

  const proxy = deps && "proxy" in deps ? (deps.proxy ?? null) : await resolveSystemProxy();
  const google = deps?.google ?? translateWithGoogle;
  const mymemory = deps?.mymemory ?? translateWithMyMemory;

  const { masked, spans } = maskInlineCode(paragraph);
  let translatedRaw: string;
  let provider: "google" | "mymemory";

  try {
    translatedRaw = await google(masked, targetLang, proxy);
    provider = "google";
  } catch {
    translatedRaw = await mymemory(masked, targetLang, proxy);
    provider = "mymemory";
  }

  const restored = unmaskInlineCode(translatedRaw, spans);
  cacheSet(cacheKey, restored);
  return { text: restored, cached: false, skipped: false, provider };
}

export async function translateMarkdown(
  text: string,
  targetLang = "zh-CN",
): Promise<TranslateResult> {
  if (!text.trim()) {
    return { translated: text, cached: false, skipped: true };
  }
  if (targetLang.toLowerCase().startsWith("zh") && isMostlyChinese(text)) {
    return { translated: text, cached: false, skipped: true };
  }

  const segments = splitTranslatableSegments(text);
  let allCached = true;
  let anyTranslated = false;
  let lastProvider: "google" | "mymemory" | undefined;

  const output = await Promise.all(
    segments.map(async (seg) => {
      if (seg.kind !== "prose") return seg.value;
      const result = await translateParagraph(seg.value, targetLang);
      if (!result.skipped) {
        anyTranslated = true;
        if (!result.cached) allCached = false;
        if (result.provider) lastProvider = result.provider;
      }
      return result.text;
    }),
  );

  return {
    translated: output.join(""),
    cached: anyTranslated && allCached,
    skipped: !anyTranslated,
    ...(lastProvider ? { provider: lastProvider } : {}),
  };
}

export function registerTranslateRoutes(app: Hono): void {
  app.post("/api/translate", async (c) => {
    try {
      const body = ((await c.req.json().catch(() => ({}))) ?? {}) as {
        text?: unknown;
        targetLang?: unknown;
      };
      const text = typeof body.text === "string" ? body.text : "";
      if (!text.trim()) {
        return c.json({ error: "text is required" }, 400);
      }
      if (text.length > MAX_TEXT_LENGTH) {
        return c.json(
          { error: `text exceeds max length (${MAX_TEXT_LENGTH})` },
          400,
        );
      }
      const targetLang =
        typeof body.targetLang === "string" && body.targetLang.trim()
          ? body.targetLang.trim()
          : "zh-CN";

      const result = await translateMarkdown(text, targetLang);
      return c.json(result);
    } catch (err) {
      return c.json(
        {
          error: `Translation failed: ${(err as Error).message}`,
        },
        502,
      );
    }
  });
}
