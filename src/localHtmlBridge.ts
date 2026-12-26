/*!
 * Adapted from Custom About Blank, src/localHtmlBridge.ts
 * MIT License
 *
 * Copyright (c) 2025 Ai-Jani
 * Copyright (c) 2026 Albus
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
import {
  createReadStream,
  promises as fs,
} from "fs";
import {
  createServer,
  type Server,
  type ServerResponse,
} from "http";
import {
  type AddressInfo,
} from "net";
import * as path from "path";
import {
  fileURLToPath,
} from "url";

type LocalHtmlRegistration = {
  entryPath: string;
  rootPath: string;
};

const HTML_EXTENSIONS = new Set([".htm", ".html"]);

const MIME_TYPES: Record<string, string> = {
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".css": "text/css; charset=utf-8",
  ".gif": "image/gif",
  ".htm": "text/html; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".mp3": "audio/mpeg",
  ".mp4": "video/mp4",
  ".ogg": "audio/ogg",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".svg": "image/svg+xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
  ".wav": "audio/wav",
  ".webm": "video/webm",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".xml": "application/xml; charset=utf-8",
};

// Validate before any filesystem access, including paths imported from older link actions.
export const toLocalPath = (value: string): string => {
  let candidate = value.trim();
  if (/^file:/i.test(candidate)) {
    const fileUrl = new URL(candidate);
    if (!/^file:\//i.test(candidate) || fileUrl.hostname) {
      throw new Error("仅支持本地文件地址");
    }
    candidate = fileURLToPath(fileUrl);
  }
  if (!path.isAbsolute(candidate) || /^[\\/]{2}/.test(candidate) || /[\r\n\0]/.test(candidate)) {
    throw new Error("请使用本机绝对路径");
  }
  const local = path.normalize(candidate);
  if (path.sep === "\\" && (!/^[A-Za-z]:\\/.test(local) || local.slice(2).includes(":"))) {
    throw new Error("请使用本机盘符路径");
  }
  return local;
};

const isInsideRoot = (rootPath: string, candidatePath: string): boolean => {
  const relativePath = path.relative(rootPath, candidatePath);
  return relativePath === ""
    || (
      relativePath !== ".."
      && !relativePath.startsWith(`..${path.sep}`)
      && !path.isAbsolute(relativePath)
    );
};

const sendStatus = (response: ServerResponse, statusCode: number, message: string): void => {
  response.statusCode = statusCode;
  response.setHeader("Content-Type", "text/plain; charset=utf-8");
  response.end(message);
};

export class LocalHtmlBridge {
  private server: Server | null = null;
  private starting: Promise<void> | null = null;
  private closed = false;
  private port: number | null = null;
  private readonly registrations = new Map<string, LocalHtmlRegistration>();
  private readonly tokensByEntryPath = new Map<string, string>();

  createUrl = async (value: string): Promise<string> => {
    const requestedPath = toLocalPath(value);
    if (!HTML_EXTENSIONS.has(path.extname(requestedPath).toLowerCase())) {
      throw new Error("仅支持 .html 和 .htm 文件");
    }

    const entryPath = toLocalPath(await fs.realpath(requestedPath));
    if (!HTML_EXTENSIONS.has(path.extname(entryPath).toLowerCase()) || !(await fs.stat(entryPath)).isFile()) {
      throw new Error("本地 HTML 路径无效");
    }

    const rootPath = path.dirname(entryPath);
    if (this.closed) throw new Error("本地 HTML 服务已关闭");
    if (!this.server) {
      this.starting ??= this.startServer().finally(() => { this.starting = null; });
      await this.starting;
    }
    if (this.closed) throw new Error("本地 HTML 服务已关闭");
    let token = this.tokensByEntryPath.get(entryPath);
    if (!token) {
      token = crypto.randomUUID().replace(/-/g, "");
      this.tokensByEntryPath.set(entryPath, token);
      this.registrations.set(token, { entryPath, rootPath });
    }

    const encodedName = encodeURIComponent(path.basename(entryPath));
    return `http://127.0.0.1:${this.port}/${token}/${encodedName}`;
  };

  close = (): void => {
    this.closed = true;
    const server = this.server;
    this.server = null;
    this.port = null;
    this.registrations.clear();
    this.tokensByEntryPath.clear();
    server?.close();
  };

  private startServer = async (): Promise<void> => {
    const server = createServer((request, response) => {
      if (this.closed || request.headers.host !== `127.0.0.1:${this.port}`) {
        sendStatus(response, 403, "Forbidden");
        return;
      }
      void this.handleRequest(request.url ?? "/", request.method ?? "GET", response);
    });
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error): void => {
        server.off("listening", onListening);
        reject(error);
      };
      const onListening = (): void => {
        server.off("error", onError);
        resolve();
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(0, "127.0.0.1");
    });

    const address = server.address() as AddressInfo | null;
    if (!address || this.closed) {
      server.close();
      throw new Error("本地 HTML 服务启动失败");
    }
    server.unref();
    this.server = server;
    this.port = address.port;
  };

  private handleRequest = async (
    requestUrl: string,
    method: string,
    response: ServerResponse,
  ): Promise<void> => {
    try {
      if (method !== "GET" && method !== "HEAD") {
        response.setHeader("Allow", "GET, HEAD");
        sendStatus(response, 405, "Method not allowed");
        return;
      }

      const parsedUrl = new URL(requestUrl, "http://127.0.0.1");
      const pathSegments = parsedUrl.pathname.split("/").filter(Boolean);
      const token = pathSegments.shift();
      const registration = token ? this.registrations.get(token) : undefined;
      if (!registration) {
        sendStatus(response, 404, "Not found");
        return;
      }

      const relativePath = pathSegments.length === 0
        ? path.basename(registration.entryPath)
        : pathSegments.map((segment) => decodeURIComponent(segment)).join(path.sep);
      let candidatePath = path.resolve(registration.rootPath, relativePath);
      if (!isInsideRoot(registration.rootPath, candidatePath)) {
        sendStatus(response, 403, "Forbidden");
        return;
      }

      let candidateStat = await fs.stat(candidatePath);
      if (candidateStat.isDirectory()) {
        candidatePath = path.join(candidatePath, "index.html");
        candidateStat = await fs.stat(candidatePath);
      }
      if (!candidateStat.isFile()) {
        sendStatus(response, 404, "Not found");
        return;
      }

      const realCandidatePath = await fs.realpath(candidatePath);
      if (this.closed || !isInsideRoot(registration.rootPath, realCandidatePath)) {
        sendStatus(response, 403, "Forbidden");
        return;
      }

      const contentType = MIME_TYPES[path.extname(realCandidatePath).toLowerCase()]
        ?? "application/octet-stream";
      response.statusCode = 200;
      response.setHeader("Cache-Control", "no-store");
      response.setHeader("Content-Type", contentType);
      response.setHeader("X-Content-Type-Options", "nosniff");
      if (method === "HEAD") {
        response.end();
        return;
      }

      const fileStream = createReadStream(realCandidatePath);
      response.on("close", () => { fileStream.destroy(); });
      fileStream.on("error", () => {
        if (!response.headersSent) {
          sendStatus(response, 500, "Unable to read file");
        } else {
          response.destroy();
        }
      });
      fileStream.pipe(response);
    } catch (error) {
      const errorCode = error instanceof Error && "code" in error
        ? String((error as NodeJS.ErrnoException).code)
        : "";
      if (errorCode === "ENOENT" || errorCode === "ENOTDIR") {
        sendStatus(response, 404, "Not found");
        return;
      }
      sendStatus(response, 500, "Unable to serve local HTML");
    }
  };
}
