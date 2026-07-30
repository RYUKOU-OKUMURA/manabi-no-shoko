"use client";

import { useEffect, useMemo, useRef, useState } from "react";

type ProgressState = "reading" | "done";
type LoadState = "loading" | "ready" | "error";

type ExternalResource = {
  id: string;
  kind: "external";
  title: string;
  url: string;
  sourceUrl: string;
  category: string;
  section: string;
  details: string;
  hostname: string;
  searchable: string;
};

type Essay = {
  id: string;
  kind: "essay";
  seriesId: string;
  seriesTitle: string;
  seriesShortTitle: string;
  accent: string;
  order: number;
  title: string;
  author: string;
  url: string;
  sourceUrl: string;
  license: string;
  licenseUrl: string;
  body: string;
  excerpt: string;
  searchable: string;
};

type LibraryData = {
  generatedAt: string;
  stats: { total: number; books: number; essays: number };
  books: ExternalResource[];
  essays: Essay[];
};

const filters = [
  { id: "all", label: "すべて", icon: "⌂" },
  { id: "external", label: "プログラミング教材", icon: "↗" },
  { id: "programmer", label: "プログラマ", icon: "P" },
  { id: "architect", label: "アーキテクト", icon: "A" },
  { id: "manager", label: "プロジェクト管理", icon: "M" },
  { id: "favorites", label: "お気に入り", icon: "★" },
  { id: "done", label: "読了済み", icon: "✓" },
];

const seriesCards = [
  {
    id: "programmer",
    title: "プログラマが知るべき",
    number: "107",
    suffix: "のこと",
    className: "series-blue",
    mark: "P",
  },
  {
    id: "architect",
    title: "アーキテクトが知るべき",
    number: "108",
    suffix: "のこと",
    className: "series-amber",
    mark: "A",
  },
  {
    id: "manager",
    title: "PMが知るべき",
    number: "108",
    suffix: "のこと",
    className: "series-green",
    mark: "M",
  },
];

function readStoredProgress(): Record<string, ProgressState> {
  try {
    const value = localStorage.getItem("learning-library-progress");
    if (!value) return {};
    const parsed: unknown = JSON.parse(value);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, ProgressState] =>
          entry[1] === "reading" || entry[1] === "done",
      ),
    );
  } catch {
    return {};
  }
}

function readStoredFavorites(): string[] {
  try {
    const value = localStorage.getItem("learning-library-favorites");
    if (!value) return [];
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed)
      ? [...new Set(parsed.filter((item): item is string => typeof item === "string"))]
      : [];
  } catch {
    return [];
  }
}

async function requestLibraryData(): Promise<LibraryData> {
  const response = await fetch("/library-data.json");
  if (!response.ok) throw new Error(`Library data returned ${response.status}`);
  const payload: unknown = await response.json();
  if (
    !payload ||
    typeof payload !== "object" ||
    !("books" in payload) ||
    !Array.isArray(payload.books) ||
    !("essays" in payload) ||
    !Array.isArray(payload.essays) ||
    !("stats" in payload) ||
    !payload.stats ||
    typeof payload.stats !== "object"
  ) {
    throw new Error("Library data is malformed");
  }
  return payload as LibraryData;
}

export function LibraryApp() {
  const [data, setData] = useState<LibraryData | null>(null);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [query, setQuery] = useState("");
  const [activeFilter, setActiveFilter] = useState("all");
  const [selectedEssay, setSelectedEssay] = useState<Essay | null>(null);
  const [progress, setProgress] = useState<Record<string, ProgressState>>({});
  const [favorites, setFavorites] = useState<string[]>([]);
  const [visibleCount, setVisibleCount] = useState(48);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const readerRef = useRef<HTMLDivElement>(null);
  const readerCloseRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setProgress(readStoredProgress());
      setFavorites(readStoredFavorites());
    });
    void requestLibraryData()
      .then((payload) => {
        if (cancelled) return;
        setData(payload);
        setLoadState("ready");
      })
      .catch(() => {
        if (cancelled) return;
        setLoadState("error");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const handleGlobalKeys = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSelectedEssay(null);
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", handleGlobalKeys);
    return () => window.removeEventListener("keydown", handleGlobalKeys);
  }, []);

  useEffect(() => {
    if (!selectedEssay) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    const readerNode = readerRef.current;
    document.body.style.overflow = "hidden";
    const focusFrame = requestAnimationFrame(() => readerCloseRef.current?.focus());

    const trapFocus = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || !readerNode) return;
      const focusable = [
        ...readerNode.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ];
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    readerNode?.addEventListener("keydown", trapFocus);

    return () => {
      cancelAnimationFrame(focusFrame);
      readerNode?.removeEventListener("keydown", trapFocus);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus();
    };
  }, [selectedEssay]);

  const allItems = useMemo(
    () => (data ? [...data.essays, ...data.books] : []),
    [data],
  );

  const filteredItems = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return allItems.filter((item) => {
      const matchesQuery =
        !normalizedQuery || item.searchable.includes(normalizedQuery);
      if (!matchesQuery) return false;
      if (activeFilter === "all") return true;
      if (activeFilter === "external") return item.kind === "external";
      if (activeFilter === "favorites") return favorites.includes(item.id);
      if (activeFilter === "done") return progress[item.id] === "done";
      return item.kind === "essay" && item.seriesId === activeFilter;
    });
  }, [activeFilter, allItems, favorites, progress, query]);

  const persistProgress = (id: string, state: ProgressState) => {
    const next = { ...progress, [id]: state };
    setProgress(next);
    localStorage.setItem("learning-library-progress", JSON.stringify(next));
  };

  const toggleFavorite = (id: string) => {
    const next = favorites.includes(id)
      ? favorites.filter((favoriteId) => favoriteId !== id)
      : [...favorites, id];
    setFavorites(next);
    localStorage.setItem("learning-library-favorites", JSON.stringify(next));
  };

  const openEssay = (essay: Essay) => {
    setSelectedEssay(essay);
    if (!progress[essay.id]) persistProgress(essay.id, "reading");
  };

  const moveEssay = (direction: -1 | 1) => {
    if (!selectedEssay || !data) return;
    const series = data.essays.filter(
      (essay) => essay.seriesId === selectedEssay.seriesId,
    );
    const currentIndex = series.findIndex(
      (essay) => essay.id === selectedEssay.id,
    );
    const next = series[currentIndex + direction];
    if (next) openEssay(next);
  };

  const chooseFilter = (id: string) => {
    setActiveFilter(id);
    setVisibleCount(48);
    document.querySelector("#library-results")?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  };

  const retryLoad = async () => {
    setLoadState("loading");
    try {
      const payload = await requestLibraryData();
      setData(payload);
      setLoadState("ready");
    } catch {
      setLoadState("error");
    }
  };

  const selectedSeries = selectedEssay
    ? data?.essays.filter((essay) => essay.seriesId === selectedEssay.seriesId) ?? []
    : [];
  const selectedIndex = selectedEssay
    ? selectedSeries.findIndex((essay) => essay.id === selectedEssay.id)
    : -1;

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#top" aria-label="学びの書庫 ホーム">
          <span className="brand-mark">本</span>
          <span>
            <strong>学びの書庫</strong>
            <small>PERSONAL LIBRARY</small>
          </span>
        </a>

        <nav className="sidebar-nav" aria-label="教材の絞り込み">
          <p className="nav-label">LIBRARY</p>
          {filters.map((filter) => (
            <button
              className={activeFilter === filter.id ? "active" : ""}
              key={filter.id}
              onClick={() => chooseFilter(filter.id)}
              type="button"
            >
              <span>{filter.icon}</span>
              {filter.label}
              {filter.id === "favorites" && favorites.length > 0 && (
                <b>{favorites.length}</b>
              )}
            </button>
          ))}
        </nav>

        <div className="sidebar-note">
          <span>i</span>
          <p>
            全文収録のエッセイは、このサイトの中でそのまま読めます。
          </p>
        </div>
        <p className="sidebar-credit">
          PRIVATE STUDY ARCHIVE
          <br />
          UPDATED 2026
        </p>
      </aside>

      <main id="top" className="main-content">
        <header className="topbar">
          <label className="search-box">
            <span>⌕</span>
            <input
              aria-label="教材を検索"
              onChange={(event) => {
                setQuery(event.target.value);
                setVisibleCount(48);
              }}
              placeholder="タイトル・著者・本文から検索..."
              ref={searchInputRef}
              value={query}
            />
            <kbd>⌘ K</kbd>
          </label>
          <div className="topbar-status">
            <span className="status-dot" />
            個人用ライブラリ
          </div>
        </header>

        <section className="hero">
          <div className="hero-copy">
            <p className="eyebrow">YOUR KNOWLEDGE, ONE PLACE</p>
            <h1>
              学びたいものが、
              <br />
              <em>全部ここに。</em>
            </h1>
            <p className="hero-description">
              日本語のプログラミング教材と、3つの名著をひとつの書庫へ。
              探す、読む、残すをこの場所だけで。
            </p>
            <button
              className="primary-button"
              onClick={() => chooseFilter("all")}
              type="button"
            >
              書庫をひらく <span>↓</span>
            </button>
          </div>
          <div className="hero-stats" aria-label="収録数">
            <div className="stamp">私設<br />学習室</div>
            <div className="stat-block">
              <strong>{data?.stats.total ?? "—"}</strong>
              <span>総コンテンツ</span>
            </div>
            <div className="stat-block">
              <strong>{data?.stats.essays ?? "—"}</strong>
              <span>全文収録</span>
            </div>
            <div className="stat-block">
              <strong>{data?.stats.books ?? "—"}</strong>
              <span>教材リンク</span>
            </div>
          </div>
        </section>

        <section className="series-section" aria-labelledby="series-heading">
          <div className="section-heading">
            <div>
              <p className="eyebrow">CURATED SERIES</p>
              <h2 id="series-heading">3つの「知るべきこと」</h2>
            </div>
            <p>全323編をサイト内に全文収録</p>
          </div>
          <div className="series-grid">
            {seriesCards.map((series) => (
              <button
                className={`series-card ${series.className}`}
                key={series.id}
                onClick={() => chooseFilter(series.id)}
                type="button"
              >
                <span className="series-mark">{series.mark}</span>
                <span className="series-card-copy">
                  <small>97 THINGS + JAPANESE EDITIONS</small>
                  <strong>{series.title}</strong>
                  <span>
                    <b>{series.number}</b> {series.suffix}
                  </span>
                </span>
                <span className="series-arrow">→</span>
              </button>
            ))}
          </div>
        </section>

        <section
          className="library-section"
          id="library-results"
          aria-labelledby="library-heading"
        >
          <div className="section-heading">
            <div>
              <p className="eyebrow">EXPLORE THE ARCHIVE</p>
              <h2 id="library-heading">
                {filters.find((filter) => filter.id === activeFilter)?.label ??
                  "すべて"}
              </h2>
            </div>
            <p>
              {data ? `${filteredItems.length}件` : "読み込み中…"}
              {query && ` — 「${query}」の検索結果`}
            </p>
          </div>

          <div className="license-banner">
            <span>全文収録</span>
            <p>
              「知るべき97のこと」シリーズは CC BY 3.0
              USに基づき、出典と著者を明記して収録しています。
            </p>
            <a
              href="https://creativecommons.org/licenses/by/3.0/us/"
              rel="noreferrer"
              target="_blank"
            >
              ライセンス ↗
            </a>
          </div>

          {loadState === "error" ? (
            <div className="load-error" role="alert">
              <strong>教材データを読み込めませんでした</strong>
              <p>通信状態を確認して、もう一度お試しください。</p>
              <button onClick={() => void retryLoad()} type="button">
                再読み込み
              </button>
            </div>
          ) : loadState === "loading" || !data ? (
            <div className="loading-grid" role="status">
              <span />
              <span />
              <span />
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="empty-state">
              <strong>見つかりませんでした</strong>
              <p>検索語や絞り込みを変えてみてください。</p>
            </div>
          ) : (
            <>
              <div className="resource-grid">
                {filteredItems.slice(0, visibleCount).map((item) => (
                  <article
                    className={`resource-card ${
                      item.kind === "essay" ? `accent-${item.accent}` : ""
                    }`}
                    key={item.id}
                  >
                    <div className="card-topline">
                      <span
                        className={
                          item.kind === "essay"
                            ? "content-label fulltext"
                            : "content-label external"
                        }
                      >
                        {item.kind === "essay" ? "全文収録" : "外部教材"}
                      </span>
                      <button
                        aria-label={
                          favorites.includes(item.id)
                            ? "お気に入りから外す"
                            : "お気に入りに追加"
                        }
                        className={
                          favorites.includes(item.id)
                            ? "favorite active"
                            : "favorite"
                        }
                        onClick={() => toggleFavorite(item.id)}
                        type="button"
                      >
                        ☆
                      </button>
                    </div>

                    {item.kind === "essay" ? (
                      <>
                        <p className="card-meta">
                          {item.seriesShortTitle} · {String(item.order).padStart(3, "0")}
                        </p>
                        <h3>{item.title}</h3>
                        <p className="card-author">{item.author}</p>
                        <p className="card-excerpt">{item.excerpt}</p>
                        <button
                          className="card-action"
                          onClick={() => openEssay(item)}
                          type="button"
                        >
                          本文を読む <span>→</span>
                        </button>
                      </>
                    ) : (
                      <>
                        <p className="card-meta">{item.category || item.section}</p>
                        <h3>{item.title}</h3>
                        <p className="card-author">{item.details || item.hostname}</p>
                        <p className="card-excerpt external-note">
                          元の配布サイトで閲覧する教材です。
                          内容の権利は各著者・配布元に帰属します。
                        </p>
                        <a
                          className="card-action"
                          href={item.url}
                          onClick={() => persistProgress(item.id, "reading")}
                          rel="noreferrer"
                          target="_blank"
                        >
                          元サイトで読む <span>↗</span>
                        </a>
                      </>
                    )}

                    {progress[item.id] && (
                      <button
                        className={`progress-chip ${progress[item.id]}`}
                        onClick={() =>
                          persistProgress(
                            item.id,
                            progress[item.id] === "done" ? "reading" : "done",
                          )
                        }
                        type="button"
                      >
                        {progress[item.id] === "done" ? "✓ 読了" : "● 学習中"}
                      </button>
                    )}
                  </article>
                ))}
              </div>
              {visibleCount < filteredItems.length && (
                <button
                  className="load-more"
                  onClick={() => setVisibleCount((count) => count + 48)}
                  type="button"
                >
                  さらに48件を見る
                </button>
              )}
            </>
          )}
        </section>

        <footer className="site-footer">
          <span>学びの書庫</span>
          <p>
            教材目録：EbookFoundation / free-programming-books。カテゴリ表示を
            本サイト向けに再構成しています。
          </p>
          <div>
            <a
              href="https://github.com/EbookFoundation/free-programming-books/blob/main/books/free-programming-books-ja.md"
              rel="noreferrer"
              target="_blank"
            >
              出典 ↗
            </a>
            <a
              href="https://creativecommons.org/licenses/by/4.0/"
              rel="noreferrer"
              target="_blank"
            >
              CC BY 4.0 ↗
            </a>
          </div>
        </footer>
      </main>

      {selectedEssay && (
        <div
          aria-label={`${selectedEssay.title} の本文`}
          aria-modal="true"
          className="reader-backdrop"
          role="dialog"
        >
          <div className="reader" ref={readerRef}>
            <header className="reader-header">
              <button
                aria-label="リーダーを閉じる"
                className="reader-close"
                onClick={() => setSelectedEssay(null)}
                ref={readerCloseRef}
                type="button"
              >
                ×
              </button>
              <div>
                <small>{selectedEssay.seriesTitle}</small>
                <span>
                  {String(selectedEssay.order).padStart(3, "0")} /{" "}
                  {selectedEssay.seriesId === "programmer" ? "107" : "108"}
                </span>
              </div>
              <button
                className={
                  progress[selectedEssay.id] === "done"
                    ? "reader-done complete"
                    : "reader-done"
                }
                onClick={() => persistProgress(selectedEssay.id, "done")}
                type="button"
              >
                {progress[selectedEssay.id] === "done" ? "✓ 読了済み" : "読了にする"}
              </button>
            </header>
            <div className="reader-scroll">
              <article className="reader-article">
                <p className="reader-kicker">
                  ESSAY {String(selectedEssay.order).padStart(3, "0")}
                </p>
                <h1>{selectedEssay.title}</h1>
                <p className="reader-author">{selectedEssay.author}</p>
                <div
                  className="essay-body"
                  dangerouslySetInnerHTML={{ __html: selectedEssay.body }}
                />
                <aside className="attribution">
                  <strong>出典・ライセンス</strong>
                  <p>
                    本文は原ページを読みやすいレイアウトへ変換して掲載しています。
                    内容の改変はしていません。
                  </p>
                  <a href={selectedEssay.sourceUrl} rel="noreferrer" target="_blank">
                    原文ページ ↗
                  </a>
                  <a href={selectedEssay.licenseUrl} rel="noreferrer" target="_blank">
                    {selectedEssay.license} ↗
                  </a>
                </aside>
              </article>
            </div>
            <nav className="reader-nav" aria-label="前後のエッセイ">
              <button
                disabled={selectedIndex <= 0}
                onClick={() => moveEssay(-1)}
                type="button"
              >
                ← 前のエッセイ
              </button>
              <button
                disabled={
                  selectedIndex < 0 || selectedIndex >= selectedSeries.length - 1
                }
                onClick={() => moveEssay(1)}
                type="button"
              >
                次のエッセイ →
              </button>
            </nav>
          </div>
        </div>
      )}
    </div>
  );
}
