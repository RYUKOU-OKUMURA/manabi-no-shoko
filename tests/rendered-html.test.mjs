import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);

async function render() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request("http://localhost/", {
      headers: {
        accept: "text/html",
        host: "localhost",
      },
    }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );
}

test("server-renders the finished learning library", async () => {
  const response = await render();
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
