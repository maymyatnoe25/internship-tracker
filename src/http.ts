import type { IncomingMessage, ServerResponse } from 'node:http';
import { InvalidTransitionError, NotFoundError, ValidationError } from './errors.js';

/** An error for HTTP-level problems (bad JSON, unknown route). Safe to show to the client. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Everything a route handler needs to know about the request. */
export interface Ctx {
  params: Record<string, string>; // from the path, e.g. /applications/:id gives { id: "3" }
  query: URLSearchParams; // from the URL, e.g. ?status=applied
  body: unknown; // parsed JSON body, or undefined if there was none
}

/** What a handler returns: a status code, plus either a JSON body or a file to download. */
export interface Reply {
  status: number;
  body?: unknown; // sent as JSON
  file?: { contentType: string; filename: string; content: string }; // sent as a download
}

export type Handler = (ctx: Ctx) => Reply | Promise<Reply>;

interface Route {
  method: string;
  segments: string[]; // "/applications/:id" becomes ["applications", ":id"]
  handler: Handler;
}

const MAX_BODY_BYTES = 1_000_000; // refuse bodies over 1 MB
const split = (path: string) => path.split('/').filter(Boolean);

export class Router {
  private routes: Route[] = [];

  add(method: string, pattern: string, handler: Handler): void {
    this.routes.push({ method, segments: split(pattern), handler });
  }

  /** Find the route for this method and path, and pull out any :params. */
  private match(method: string, path: string) {
    const parts = split(path);
    let pathMatched = false; // true if the path exists but not for this method (so we can answer 405)
    for (const route of this.routes) {
      if (route.segments.length !== parts.length) continue;
      const params: Record<string, string> = {};
      const ok = route.segments.every((seg, i) => {
        const part = parts[i] as string;
        if (seg.startsWith(':')) {
          params[seg.slice(1)] = decodeURIComponent(part);
          return true;
        }
        return seg === part;
      });
      if (!ok) continue;
      pathMatched = true;
      if (route.method === method) return { route, params, pathMatched };
    }
    return { route: undefined, params: {}, pathMatched };
  }

  async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const method = req.method ?? 'GET';
      const found = this.match(method, url.pathname);
      if (!found.route) {
        if (found.pathMatched) {
          throw new HttpError(405, 'method_not_allowed', `${method} is not allowed on ${url.pathname}`);
        }
        throw new HttpError(404, 'not_found', `No route for ${method} ${url.pathname}`);
      }
      const body = await readJsonBody(req);
      const reply = await found.route.handler({ params: found.params, query: url.searchParams, body });
      send(res, reply);
    } catch (err) {
      send(res, toErrorResponse(err));
    }
  }
}

/** One place that turns any error into a clean HTTP response. */
function toErrorResponse(err: unknown): Reply {
  if (err instanceof HttpError) {
    return { status: err.status, body: { error: { code: err.code, message: err.message } } };
  }
  if (err instanceof ValidationError) {
    return { status: 400, body: { error: { code: 'validation_error', message: err.message, issues: err.issues } } };
  }
  if (err instanceof NotFoundError) {
    return { status: 404, body: { error: { code: 'not_found', message: err.message } } };
  }
  if (err instanceof InvalidTransitionError) {
    return { status: 409, body: { error: { code: 'invalid_transition', message: err.message } } };
  }
  console.error('Unhandled error:', err); // full details stay in the server log only
  return { status: 500, body: { error: { code: 'internal_error', message: 'Something went wrong' } } };
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = chunk as Buffer;
    size += buf.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, 'payload_too_large', 'Request body is too large');
    chunks.push(buf);
  }
  if (size === 0) return undefined;
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'invalid_json', 'Request body is not valid JSON');
  }
}

function send(res: ServerResponse, reply: Reply): void {
  if (reply.file) {
    const { contentType, filename, content } = reply.file;
    res.writeHead(reply.status, {
      'content-type': contentType,
      'content-disposition': `attachment; filename="${filename}"`, // makes the browser download it
      'content-length': Buffer.byteLength(content),
      'cache-control': 'no-store', // personal data: do not let browsers or proxies keep a copy
      'x-content-type-options': 'nosniff', // browser must treat it as CSV, never guess "HTML"
    });
    res.end(content);
    return;
  }
  const payload = reply.body === undefined ? '' : JSON.stringify(reply.body);
  res.writeHead(reply.status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
  });
  res.end(payload);
}