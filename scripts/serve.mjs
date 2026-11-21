import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, extname, join, normalize, relative } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = normalize(join(dirname(fileURLToPath(import.meta.url)), ".."));
const port = Number.parseInt(process.env.ORRERY_PORT ?? "4173", 10);
const host = process.env.ORRERY_HOST ?? "127.0.0.1";
const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

const server = createServer(async (request, response) => {
  let rawPath;
  let requestedPath;
  try {
    rawPath = new URL(request.url ?? "/", `http://${host}`).pathname;
    requestedPath = rawPath === "/" ? "/index.html" : decodeURIComponent(rawPath);
  } catch {
    response.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" }).end("Bad request");
    return;
  }
  const filePath = normalize(join(projectRoot, requestedPath));

  if (relative(projectRoot, filePath).startsWith("..")) {
    response.writeHead(403).end("Forbidden");
    return;
  }

  try {
    const fileStat = await stat(filePath);
    if (!fileStat.isFile()) throw new Error("Not a file");
    response.writeHead(200, {
      "Cache-Control": "no-store",
      "Content-Type": mimeTypes[extname(filePath)] ?? "application/octet-stream",
    });
    createReadStream(filePath).pipe(response);
  } catch {
    response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("Not found");
  }
});

server.listen(port, host, () => {
  console.log(`ORRERY listening at http://${host}:${port}`);
});
