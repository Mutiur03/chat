import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";

// Files are only handed out here, never as a Convex storage link: those work for anyone, for ever.
const http = httpRouter();
// Any site may ask, because the answer depends on the login token and not on a cookie.
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Authorization" };

http.route({
  pathPrefix: "/file/",
  method: "OPTIONS",
  handler: httpAction(async () => new Response(null, { status: 204, headers: { ...cors, "Access-Control-Max-Age": "86400" } })),
});

http.route({
  pathPrefix: "/file/",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const key = new URL(request.url).pathname.slice("/file/".length);
    // The same answer for "no such file" and "not for you".
    const id = await ctx.runQuery(internal.messages.readableFile, { key }).catch(() => null);
    const file = id && (await ctx.storage.get(id));
    if (!file) return new Response("Not found", { status: 404, headers: cors });
    return new Response(file, {
      headers: {
        ...cors,
        "Content-Type": file.type || "application/octet-stream",
        "Content-Disposition": "attachment",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }),
});

export default http;
