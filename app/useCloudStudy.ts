"use client";

import { useCallback, useEffect, useState } from "react";

export type ProgressState = "reading" | "done";
export type SyncStatus =
  | "loading"
  | "synced"
  | "saving"
  | "error"
  | "signed-out";

export type StudyNote = {
  id: string;
  resourceId: string;
  resourceTitle: string;
  quote: string;
  body: string;
  createdAt: string;
  updatedAt: string;
};

export type AiQuestion = {
  id: string;
  resourceId: string;
  resourceTitle: string;
  quote: string;
  question: string;
  answer: string;
  status: "queued" | "explained" | "understood";
  createdAt: string;
  updatedAt: string;
};

type StudyStateRow = {
  resourceId: string;
  progress: ProgressState | null;
  favorite: number | boolean;
};

type StudyPayload = {
  states: StudyStateRow[];
  notes: StudyNote[];
  questions: AiQuestion[];
};

const MIGRATED_KEY = "learning-library-cloud-migrated-v1";
const PROGRESS_KEY = "learning-library-progress";
const FAVORITES_KEY = "learning-library-favorites";

function readLocalProgress(): Record<string, ProgressState> {
  try {
    const raw = localStorage.getItem(PROGRESS_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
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

function readLocalFavorites(): string[] {
  try {
    const raw = localStorage.getItem(FAVORITES_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? [...new Set(parsed.filter((item): item is string => typeof item === "string"))]
      : [];
  } catch {
    return [];
  }
}

function parseCloudStates(states: StudyStateRow[]) {
  const progress: Record<string, ProgressState> = {};
  const favorites: string[] = [];
  for (const state of states) {
    if (state.progress === "reading" || state.progress === "done") {
      progress[state.resourceId] = state.progress;
    }
    if (state.favorite === true || state.favorite === 1) {
      favorites.push(state.resourceId);
    }
  }
  return { progress, favorites };
}

async function fetchStudyData(): Promise<StudyPayload> {
  const response = await fetch("/api/study", {
    headers: { accept: "application/json" },
  });
  if (response.status === 401) throw new Error("signed-out");
  if (!response.ok) throw new Error("sync-failed");
  return response.json() as Promise<StudyPayload>;
}

export function useCloudStudy() {
  const [progress, setProgress] = useState<Record<string, ProgressState>>({});
  const [favorites, setFavorites] = useState<string[]>([]);
  const [notes, setNotes] = useState<StudyNote[]>([]);
  const [questions, setQuestions] = useState<AiQuestion[]>([]);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>("loading");
  const [syncMessage, setSyncMessage] = useState("");

  const postAction = useCallback(async (payload: Record<string, unknown>) => {
    setSyncStatus("saving");
    const response = await fetch("/api/study", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (response.status === 401) {
      setSyncStatus("signed-out");
      throw new Error("signed-out");
    }
    const result = (await response.json()) as {
      error?: string;
      id?: string;
    };
    if (!response.ok) {
      setSyncStatus("error");
      setSyncMessage(result.error ?? "同期に失敗しました。");
      throw new Error(result.error ?? "sync-failed");
    }
    setSyncStatus("synced");
    setSyncMessage("");
    return result;
  }, []);

  const loadCloudData = useCallback(async () => {
    setSyncStatus("loading");
    setSyncMessage("");
    const localProgress = readLocalProgress();
    const localFavorites = readLocalFavorites();

    try {
      const payload = await fetchStudyData();
      const cloud = parseCloudStates(payload.states);
      const needsMigration =
        localStorage.getItem(MIGRATED_KEY) !== "true" &&
        (Object.keys(localProgress).length > 0 || localFavorites.length > 0);

      let nextProgress = cloud.progress;
      let nextFavorites = cloud.favorites;

      if (needsMigration) {
        const ids = new Set([
          ...Object.keys(localProgress),
          ...localFavorites,
          ...Object.keys(cloud.progress),
          ...cloud.favorites,
        ]);
        nextProgress = { ...cloud.progress };
        const nextFavoriteSet = new Set(cloud.favorites);
        const records = [...ids].map((resourceId) => {
          const localState = localProgress[resourceId];
          const cloudState = cloud.progress[resourceId];
          const mergedProgress =
            localState === "done" || cloudState === "done"
              ? "done"
              : localState ?? cloudState ?? null;
          if (mergedProgress) nextProgress[resourceId] = mergedProgress;
          if (localFavorites.includes(resourceId)) nextFavoriteSet.add(resourceId);
          return {
            resourceId,
            progress: mergedProgress,
            favorite: nextFavoriteSet.has(resourceId),
          };
        });
        nextFavorites = [...nextFavoriteSet];
        await postAction({ action: "migrate-states", records });
        localStorage.setItem(MIGRATED_KEY, "true");
      }

      setProgress(nextProgress);
      setFavorites(nextFavorites);
      setNotes(payload.notes);
      setQuestions(payload.questions);
      localStorage.setItem(PROGRESS_KEY, JSON.stringify(nextProgress));
      localStorage.setItem(FAVORITES_KEY, JSON.stringify(nextFavorites));
      setSyncStatus("synced");
    } catch (error) {
      if (error instanceof Error && error.message === "signed-out") {
        setSyncStatus("signed-out");
        setProgress(localProgress);
        setFavorites(localFavorites);
      } else {
        setSyncStatus("error");
        setSyncMessage("クラウド同期に接続できませんでした。");
        setProgress(localProgress);
        setFavorites(localFavorites);
      }
    }
  }, [postAction]);

  useEffect(() => {
    queueMicrotask(() => void loadCloudData());
  }, [loadCloudData]);

  const saveState = async (
    resourceId: string,
    nextProgress: ProgressState | null,
    favorite: boolean,
  ) => {
    await postAction({
      action: "upsert-state",
      resourceId,
      progress: nextProgress,
      favorite,
    });
  };

  const setProgressState = (
    resourceId: string,
    state: ProgressState,
  ) => {
    const next = { ...progress, [resourceId]: state };
    setProgress(next);
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(next));
    void saveState(resourceId, state, favorites.includes(resourceId)).catch(
      () => undefined,
    );
  };

  const toggleFavorite = (resourceId: string) => {
    const favorite = !favorites.includes(resourceId);
    const next = favorite
      ? [...favorites, resourceId]
      : favorites.filter((id) => id !== resourceId);
    setFavorites(next);
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(next));
    void saveState(resourceId, progress[resourceId] ?? null, favorite).catch(
      () => undefined,
    );
  };

  const createNote = async (input: {
    resourceId: string;
    resourceTitle: string;
    quote: string;
    body: string;
  }) => {
    const result = await postAction({ action: "create-note", ...input });
    const now = new Date().toISOString();
    const note: StudyNote = {
      id: result.id ?? crypto.randomUUID(),
      ...input,
      createdAt: now,
      updatedAt: now,
    };
    setNotes((current) => [note, ...current]);
    return note;
  };

  const updateNote = async (id: string, body: string) => {
    await postAction({ action: "update-note", id, body });
    const updatedAt = new Date().toISOString();
    setNotes((current) =>
      current.map((note) =>
        note.id === id ? { ...note, body, updatedAt } : note,
      ),
    );
  };

  const deleteNote = async (id: string) => {
    await postAction({ action: "delete-note", id });
    setNotes((current) => current.filter((note) => note.id !== id));
  };

  const createQuestion = async (input: {
    resourceId: string;
    resourceTitle: string;
    quote: string;
    question: string;
  }) => {
    const result = await postAction({ action: "create-question", ...input });
    const now = new Date().toISOString();
    const question: AiQuestion = {
      id: result.id ?? crypto.randomUUID(),
      ...input,
      answer: "",
      status: "queued",
      createdAt: now,
      updatedAt: now,
    };
    setQuestions((current) => [question, ...current]);
    return question;
  };

  const updateQuestionStatus = async (
    id: string,
    status: AiQuestion["status"],
  ) => {
    await postAction({ action: "update-question-status", id, status });
    const updatedAt = new Date().toISOString();
    setQuestions((current) =>
      current.map((question) =>
        question.id === id ? { ...question, status, updatedAt } : question,
      ),
    );
  };

  const deleteQuestion = async (id: string) => {
    await postAction({ action: "delete-question", id });
    setQuestions((current) =>
      current.filter((question) => question.id !== id),
    );
  };

  return {
    progress,
    favorites,
    notes,
    questions,
    syncStatus,
    syncMessage,
    retrySync: loadCloudData,
    setProgressState,
    toggleFavorite,
    createNote,
    updateNote,
    deleteNote,
    createQuestion,
    updateQuestionStatus,
    deleteQuestion,
  };
}
