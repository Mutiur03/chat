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

// Tells the app which update to load (https://docs.expo.dev/technical-specs/expo-updates-1/). The files are in this
// project's GitHub releases, put there by scripts/publish-update.mjs. GitHub cannot send the headers Expo asks for.
const RELEASES = "https://github.com/Mutiur03/chat/releases/download";

http.route({
  path: "/updates/manifest",
  method: "GET",
  handler: httpAction(async (_ctx, request) => {
    const headers = { "expo-protocol-version": "1", "expo-sfv-version": "0", "Cache-Control": "private, max-age=0" };
    const runtime = request.headers.get("expo-runtime-version") ?? "";
    if (!/^\w{1,64}$/.test(runtime)) return new Response("Bad runtime version", { status: 400 });
    const none = new Response(null, { status: 204, headers });
    if (request.headers.get("expo-platform") !== "android") return none;
    const manifest = await fetch(`${RELEASES}/ota-${runtime}/manifest.json`);
    if (manifest.status === 404) return none;
    if (!manifest.ok) return new Response("Updates are unavailable", { status: 502 });
    return new Response(await manifest.text(), { headers: { ...headers, "Content-Type": "application/json" } });
  }),
});

export default http;
