import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { buildServer } from "@/lib/mcp-tools";
import { withPlugin } from "@/lib/with-user";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** One server per request and no session, so nothing about one person can still be there for the next. */
async function post(req: Request) {
  if (Number(req.headers.get("content-length") ?? 0) > 3_000_000) return Response.json({ error: "Request too large" }, { status: 413 });
  const server = buildServer();
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(req);
}
export const POST = withPlugin(post);
export const GET = () => new Response(null, { status: 405, headers: { Allow: "POST" } });
