import { dispatch } from "../src/server/serve.ts";

const PATHS = new Set(["/hedera", "/api/hedera/verdict", "/api/hedera/catalog", "/api/hedera/demo/run"]);

export function targetUrl(request: Request): string {
  const url = new URL(request.url);
  if (PATHS.has(url.pathname)) return url.toString();

  const path = url.searchParams.get("path");
  if (path !== null && PATHS.has(path)) {
    const forwarded = new URL(path, url.origin);
    url.searchParams.delete("path");
    forwarded.search = url.searchParams.toString();
    return forwarded.toString();
  }
  return url.toString();
}

export async function handle(request: Request): Promise<Response> {
  const result = await dispatch(request.method, targetUrl(request));
  return new Response(result.body, {
    status: result.status,
    headers: { "content-type": result.contentType },
  });
}

type NodeRequest = {
  method?: string;
  url?: string;
  headers: { host?: string | string[] };
};

type NodeResponse = {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(body?: string): void;
};

export default async function handler(req: NodeRequest, res: NodeResponse): Promise<void> {
  const hostHeader = req.headers.host;
  const host = (Array.isArray(hostHeader) ? hostHeader[0] : hostHeader) ?? "127.0.0.1";
  const response = await handle(new Request(`http://${host}${req.url ?? "/"}`, { method: req.method ?? "GET" }));
  res.statusCode = response.status;
  const contentType = response.headers.get("content-type");
  if (contentType !== null) res.setHeader("content-type", contentType);
  res.end(await response.text());
}
