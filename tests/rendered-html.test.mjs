import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";
import { sanitizeEssayHtml } from "../scripts/sanitize-essay.mjs";

const root = new URL("../", import.meta.url);

async function requestSite(pathname = "/") {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request(`http://localhost${pathname}`, {
      headers: {
        accept: "text/html",
        host: "localhost",
      },
    }),
    {
      ASSETS: {
        fetch: async (request) => {
          const assetPath = new URL(request.url).pathname;
          if (assetPath === "/library-data.json") {
            const body = await readFile(
              new URL("../public/library-data.json", import.meta.url),
            );
            return new Response(body, {
              headers: { "content-type": "application/json" },
            });
          }
          return new Response("Not found", { status: 404 });
        },
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );
}

test("server-renders the finished learning library", async () => {
  const response = await requestSite();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  assert.match(html, /<html lang="ja">/i);
  assert.match(html, /学びの書庫/);
  assert.match(html, /学びたいものが/);
  assert.match(html, /noindex/);
  assert.match(html, /og\.jpg/);
  assert.doesNotMatch(html, /codex-preview|Your site is taking shape/);
});

test("ships a complete and attributed content snapshot", async () => {
  const raw = await readFile(new URL("../public/library-data.json", import.meta.url));
  const data = JSON.parse(raw);

  assert.equal(data.stats.books, 291);
  assert.equal(data.stats.essays, 323);
  assert.equal(data.stats.total, 614);
  assert.equal(data.books.length, 291);
  assert.equal(data.essays.length, 323);
  assert.ok(data.essays.every((essay) => essay.body.length > 0));
  assert.ok(data.essays.every((essay) => essay.license === "CC BY 3.0 US"));
  assert.ok(data.books.every((book) => book.url.startsWith("http")));
  assert.equal(new Set(data.books.map((book) => book.url)).size, 291);
  assert.equal(new Set(data.essays.map((essay) => essay.url)).size, 323);
  assert.ok(
    data.essays.every(
      (essay) =>
        !/<(?:script|iframe|object|embed)\b/i.test(essay.body) &&
        !/\son\w+\s*=/i.test(essay.body) &&
        !/(?:href|src)\s*=\s*["']?\s*(?:javascript|data):/i.test(essay.body),
    ),
  );
});

test("serves the complete data asset through the production worker", async () => {
  const response = await requestSite("/library-data.json");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /application\/json/);
  const data = await response.json();
  assert.equal(data.stats.total, 614);
});

test("protects cloud study data behind ChatGPT identity", async () => {
  const response = await requestSite("/api/study");
  assert.equal(response.status, 401);
  const payload = await response.json();
  assert.match(payload.error, /ログイン/);
  assert.equal(payload.signInPath, "/signin-with-chatgpt?return_to=%2F");
});

test("ships D1 migrations for synchronized study data", async () => {
  const [hosting, migration, client, api, syncClient] = await Promise.all([
    readFile(new URL("../.openai/hosting.json", import.meta.url), "utf8"),
    readFile(
      new URL("../drizzle/0000_colossal_nomad.sql", import.meta.url),
      "utf8",
    ),
    readFile(new URL("../app/LibraryApp.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/api/study/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/useCloudStudy.ts", import.meta.url), "utf8"),
  ]);
  assert.equal(JSON.parse(hosting).d1, "DB");
  assert.match(migration, /CREATE TABLE `study_states`/);
  assert.match(migration, /CREATE TABLE `study_notes`/);
  assert.match(migration, /CREATE TABLE `ai_questions`/);
  assert.match(client, /メモを残す/);
  assert.match(client, /AIに聞くリストへ追加/);
  assert.match(api, /WHERE owner_email = \?/);
  assert.match(api, /else if \(hasProgress\)/);
  assert.match(api, /favorite = excluded\.favorite/);
  assert.match(api, /progress = excluded\.progress/);
  assert.match(syncClient, /PENDING_STATES_KEY/);
  assert.match(syncClient, /queueStatePatch\(resourceId, \{ progress: state \}\)/);
  assert.match(syncClient, /queueStatePatch\(resourceId, \{ favorite \}\)/);
  assert.match(syncClient, /Promise\.allSettled/);
});

test("sanitizer blocks executable markup and unsafe URL schemes", () => {
  const clean = sanitizeEssayHtml(
    `
      <p onclick='alert(1)'>safe text</p>
      <img src=x onerror=alert(2)>
      <a href="javascript:alert(3)">bad link</a>
      <a href="/chapter-two">relative link</a>
      <iframe src="https://evil.example"></iframe>
      <script>alert(4)</script>
      <svg onload="alert(5)"><circle /></svg>
    `,
    "https://example.com/book/chapter-one",
  );

  assert.doesNotMatch(clean, /\son\w+\s*=/i);
  assert.doesNotMatch(clean, /javascript:|<script|<iframe|<svg/i);
  assert.doesNotMatch(clean, /src="x"/i);
  assert.match(clean, /href="https:\/\/example\.com\/chapter-two"/i);
  assert.match(clean, /rel="noopener noreferrer"/i);
});

test("removes all starter-only assets and dependencies", async () => {
  const [page, layout, packageJson] = await Promise.all([
    readFile(new URL("../app/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/layout.tsx", import.meta.url), "utf8"),
    readFile(new URL("../package.json", import.meta.url), "utf8"),
  ]);

  assert.match(page, /LibraryApp/);
  assert.match(layout, /generateMetadata/);
  assert.doesNotMatch(packageJson, /react-loading-skeleton/);
  await assert.rejects(access(new URL("../app/_sites-preview", import.meta.url)));
  await access(new URL("../public/og.jpg", import.meta.url));
  await access(new URL("../scripts/fetch-content.mjs", import.meta.url));
  await access(root);
});
