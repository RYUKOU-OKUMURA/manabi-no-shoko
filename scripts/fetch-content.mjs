import { mkdir, writeFile } from "node:fs/promises";

const ROOT = new URL("../", import.meta.url);
const OUTPUT = new URL("public/library-data.json", ROOT);
const BOOKS_URL =
  "https://raw.githubusercontent.com/EbookFoundation/free-programming-books/main/books/free-programming-books-ja.md";

const SERIES = [
  {
    id: "programmer",
    shortTitle: "プログラマ",
    title: "プログラマが知るべき 97 のこと",
    baseUrl: "https://yoshi389111.github.io/kinokobooks/prog_ja/",
    accent: "blue",
  },
  {
    id: "architect",
    shortTitle: "アーキテクト",
    title: "ソフトウェアアーキテクトが知るべき 97 のこと",
    baseUrl: "https://yoshi389111.github.io/kinokobooks/soft_ja/",
    accent: "amber",
  },
  {
    id: "manager",
    shortTitle: "プロジェクト管理",
    title: "プロジェクト・マネジャーが知るべき 97 のこと",
    baseUrl: "https://yoshi389111.github.io/kinokobooks/mngr_ja/",
    accent: "green",
  },
];

const decodeEntities = (value) =>
  value
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)));

const stripTags = (value) =>
  decodeEntities(
    value
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/\s+/g, " ")
    .trim();

const cleanMarkdown = (value) =>
  value
    .replace(/^\s*-\s*/, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[`*_]/g, "")
    .replace(/\s+/g, " ")
    .trim();

async function fetchText(url) {
  const response = await fetch(url, {
    headers: { "user-agent": "PersonalLearningLibrary/1.0" },
  });
  if (!response.ok) {
    throw new Error(`${response.status} ${url}`);
  }
  return response.text();
}

function parseBooks(markdown) {
  const books = [];
  let section = "";
  let subsection = "";
  let passedIndex = false;

  for (const line of markdown.split("\n")) {
    const heading = line.match(/^(#{3,4})\s+(.+?)\s*$/);
    if (heading) {
      const level = heading[1].length;
      const title = cleanMarkdown(heading[2]);
      if (level === 3 && title === "Index") {
        continue;
      }
      if (level === 3) {
        passedIndex = true;
        section = title;
        subsection = "";
      } else if (passedIndex) {
        subsection = title;
      }
      continue;
    }

    if (!passedIndex) continue;
    const item = line.match(
      /^\s*\*\s+\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)(.*)$/,
    );
    if (!item) continue;

    const title = cleanMarkdown(item[1]);
    const url = item[2];
    const details = cleanMarkdown(item[3]);
    let hostname = "";
    try {
      hostname = new URL(url).hostname.replace(/^www\./, "");
    } catch {
      hostname = "";
    }

    books.push({
      id: `book-${books.length + 1}`,
      kind: "external",
      title,
      url,
      sourceUrl: BOOKS_URL,
      category: subsection || section,
      section,
      details,
      hostname,
      searchable: `${title} ${details} ${section} ${subsection} ${hostname}`.toLowerCase(),
    });
  }

  return books;
}

function absolutizeArticleHtml(html, pageUrl) {
  return html
    .replace(/<(script|style|iframe|form)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/\son\w+="[^"]*"/gi, "")
    .replace(/\shref="([^"]+)"/gi, (_, href) => {
      const absolute = new URL(href, pageUrl).href;
      return ` href="${absolute}" target="_blank" rel="noreferrer"`;
    })
    .replace(/\ssrc="([^"]+)"/gi, (_, src) => {
      const absolute = new URL(src, pageUrl).href;
      return ` src="${absolute}"`;
    });
}

function parseEssay(html, pageUrl, series, order) {
  const article = html.match(/<article[^>]*>([\s\S]*?)<\/article>/i)?.[1] ?? "";
  const titleHtml = article.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? "";
  const authorHtml =
    article.match(/<div class="author"[^>]*>([\s\S]*?)<\/div>/i)?.[1] ?? "";
  const title = stripTags(titleHtml).replace(/^【\d+】\s*/, "");
  const author = stripTags(authorHtml);
  const body = absolutizeArticleHtml(
    article
      .replace(/<h1[^>]*>[\s\S]*?<\/h1>/i, "")
      .replace(/<div class="author"[^>]*>[\s\S]*?<\/div>/i, ""),
    pageUrl,
  ).trim();
  const plainText = stripTags(body);

  return {
    id: `${series.id}-${order}`,
    kind: "essay",
    seriesId: series.id,
    seriesTitle: series.title,
    seriesShortTitle: series.shortTitle,
    accent: series.accent,
    order,
    title,
    author,
    url: pageUrl,
    sourceUrl: pageUrl,
    license: "CC BY 3.0 US",
    licenseUrl: "https://creativecommons.org/licenses/by/3.0/us/",
    body,
    excerpt: `${plainText.slice(0, 140)}${plainText.length > 140 ? "…" : ""}`,
    searchable:
      `${title} ${author} ${series.title} ${plainText}`.toLowerCase(),
  };
}

async function mapConcurrent(items, concurrency, mapper) {
  const results = new Array(items.length);
  let cursor = 0;

  async function worker() {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await mapper(items[index], index);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, worker),
  );
  return results;
}

async function fetchSeries(series) {
  const indexUrl = new URL("index.html", series.baseUrl).href;
  const indexHtml = await fetchText(indexUrl);
  const links = [
    ...indexHtml.matchAll(/href="([^"]+\.htm)"/gi),
  ]
    .map((match) => new URL(match[1], indexUrl))
    .filter(
      (url) =>
        url.origin === new URL(series.baseUrl).origin &&
        url.pathname.startsWith(new URL(series.baseUrl).pathname) &&
        /\/(?:prog|soft|mngr)\d{3}\.htm$/i.test(url.pathname),
    )
    .map((url) => url.href);
  const uniqueLinks = [...new Set(links)];

  return mapConcurrent(uniqueLinks, 12, async (url, index) => {
    const html = await fetchText(url);
    return parseEssay(html, url, series, index + 1);
  });
}

async function main() {
  const [markdown, ...seriesResults] = await Promise.all([
    fetchText(BOOKS_URL),
    ...SERIES.map(fetchSeries),
  ]);
  const books = parseBooks(markdown);
  const essays = seriesResults.flat();
  const generatedAt = new Date().toISOString();

  const payload = {
    generatedAt,
    sources: {
      books: {
        title: "free-programming-books 日本語版",
        url: BOOKS_URL,
        license: "CC BY 4.0",
        licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
        count: books.length,
      },
      essays: SERIES.map((series, index) => ({
        ...series,
        url: new URL("index.html", series.baseUrl).href,
        license: "CC BY 3.0 US",
        licenseUrl: "https://creativecommons.org/licenses/by/3.0/us/",
        count: seriesResults[index].length,
      })),
    },
    stats: {
      total: books.length + essays.length,
      books: books.length,
      essays: essays.length,
    },
    books,
    essays,
  };

  await mkdir(new URL("public/", ROOT), { recursive: true });
  await writeFile(OUTPUT, `${JSON.stringify(payload)}\n`, "utf8");
  console.log(
    `Generated ${books.length} external resources and ${essays.length} full essays.`,
  );
}

await main();
