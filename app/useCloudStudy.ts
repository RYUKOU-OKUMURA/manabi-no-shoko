"use client";

import { useCallback, useEffect, useRef, useState } from "react";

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

type PendingStatePatch = {
  progress?: ProgressState | null;
  favorite?: boolean;
};

type PendingStateMap = Record<string, PendingStatePatch>;

const MIGRATED_KEY = "learning-library-cloud-migrated-v1";
const PROGRESS_KEY = "learning-library-progress";
const FAVORITES_KEY = "learning-library-favorites";
const PENDING_STATES_KEY = "learning-library-pending-states-v1";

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

function readPendingStates(): PendingStateMap {
  try {
    const raw = localStorage.getItem(PENDING_STATES_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};

    const pending: PendingStateMap = {};
    for (const [resourceId, value] of Object.entries(parsed)) {
      if (!value || typeof value !== "object" || Array.isArray(value)) continue;
      const candidate = value as Record<string, unknown>;
      const patch: PendingStatePatch = {};
      if (
        candidate.progress === null ||
        candidate.progress === "reading" ||
        candidate.progress === "done"
      ) {
        patch.progress = candidate.progress;
      }
      if (typeof candidate.favorite === "boolean") {
        patch.favorite = candidate.favorite;
      }
      if (Object.keys(patch).length > 0) pending[resourceId] = patch;
    }
    return pending;
  } catch {
    return {};
  }
}

function writePendingStates(pending: PendingStateMap) {
  if (Object.keys(pending).length === 0) {
    localStorage.removeItem(PENDING_STATES_KEY);
  } else {
    localStorage.setItem(PENDING_STATES_KEY, JSON.stringify(pending));
  }
}

function storePendingPatch(resourceId: string, patch: PendingStatePatch) {
  const pending = readPendingStates();
  pending[resourceId] = { ...pending[resourceId], ...patch };
  writePendingStates(pending);
}

function clearDeliveredPatch(resourceId: string, delivered: PendingStatePatch) {
  const pending = readPendingStates();
  const current = pending[resourceId];
  if (!current) return;

  if (
    Object.hasOwn(delivered, "progress") &&
    current.progress === delivered.progress
  ) {
    delete current.progress;
  }
  if (
    Object.hasOwn(delivered, "favorite") &&
    current.favorite === delivered.favorite
  ) {
    delete current.favorite;
  }
  if (Object.keys(current).length === 0) delete pending[resourceId];
  writePendingStates(pending);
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

function applyPendingStates(
  progress: Record<string, ProgressState>,
  favorites: string[],
  pending: PendingStateMap,
) {
  const nextProgress = { ...progress };
  const nextFavorites = new Set(favorites);
  for (const [resourceId, patch] of Object.entries(pending)) {
    if (Object.hasOwn(patch, "progress")) {
      if (patch.progress) nextProgress[resourceId] = patch.progress;
      else delete nextProgress[resourceId];
    }
    if (patch.favorite === true) nextFavorites.add(resourceId);
    if (patch.favorite === false) nextFavorites.delete(resourceId);
  }
  return { progress: nextProgress, favorites: [...nextFavorites] };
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
  const activeRequestsRef = useRef(0);
  const requestFailedRef = useRef(false);
  const stateMutationChainsRef = useRef(new Map<string, Promise<void>>());

  const postAction = useCallback(async (payload: Record<string, unknown>) => {
    if (activeRequestsRef.current === 0) requestFailedRef.current = false;
    activeRequestsRef.current += 1;
    setSyncStatus("saving");
    try {
      const response = await fetch("/api/study", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const raw = await response.text();
      let result: { error?: string; id?: string } = {};
      try {
        result = raw ? (JSON.parse(raw) as typeof result) : {};
      } catch {
        result = {};
      }
      if (response.status === 401) {
        requestFailedRef.current = true;
        setSyncStatus("signed-out");
        throw new Error("signed-out");
      }
      if (!response.ok) {
        requestFailedRef.current = true;
        setSyncStatus("error");
        setSyncMessage(result.error ?? "同期に失敗しました。");
        throw new Error(result.error ?? "sync-failed");
      }
      return result;
    } catch (error) {
      requestFailedRef.current = true;
      if (error instanceof Error && error.message === "signed-out") throw error;
      setSyncStatus("error");
      setSyncMessage(
        error instanceof Error && error.message !== "sync-failed"
          ? error.message
          : "同期に失敗しました。もう一度お試しください。",
      );
      throw error;
    } finally {
      activeRequestsRef.current = Math.max(0, activeRequestsRef.current - 1);
      if (
        activeRequestsRef.current === 0 &&
        !requestFailedRef.current &&
        payload.action !== "upsert-state"
      ) {
        if (Object.keys(readPendingStates()).length === 0) {
          setSyncStatus("synced");
          setSyncMessage("");
        } else {
          setSyncStatus("error");
          setSyncMessage("まだ同期できていない学習状態があります。");
        }
      }
    }
  }, []);

  const queueStatePatch = useCallback(
    (resourceId: string, patch: PendingStatePatch) => {
      storePendingPatch(resourceId, patch);
      const previous =
        stateMutationChainsRef.current.get(resourceId) ?? Promise.resolve();
      const next = previous
        .catch(() => undefined)
        .then(async () => {
          await postAction({
            action: "upsert-state",
            resourceId,
            ...patch,
          });
          clearDeliveredPatch(resourceId, patch);
          if (
            activeRequestsRef.current === 0 &&
            !requestFailedRef.current
          ) {
            if (Object.keys(readPendingStates()).length === 0) {
              setSyncStatus("synced");
              setSyncMessage("");
            } else {
              setSyncStatus("error");
              setSyncMessage("まだ同期できていない学習状態があります。");
            }
          }
        })
        .finally(() => {
          if (stateMutationChainsRef.current.get(resourceId) === next) {
            stateMutationChainsRef.current.delete(resourceId);
          }
        });
      stateMutationChainsRef.current.set(resourceId, next);
      return next;
    },
    [postAction],
  );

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

      const pendingStates = readPendingStates();
      const withPending = applyPendingStates(
        nextProgress,
        nextFavorites,
        pendingStates,
      );
      setProgress(withPending.progress);
      setFavorites(withPending.favorites);
      setNotes(payload.notes);
      setQuestions(payload.questions);
      localStorage.setItem(PROGRESS_KEY, JSON.stringify(withPending.progress));
      localStorage.setItem(
        FAVORITES_KEY,
        JSON.stringify(withPending.favorites),
      );

      const pendingEntries = Object.entries(pendingStates);
      if (pendingEntries.length === 0) {
        setSyncStatus(
          activeRequestsRef.current > 0 ? "saving" : "synced",
        );
      } else {
        await Promise.allSettled(
          pendingEntries.map(([resourceId, patch]) =>
            queueStatePatch(resourceId, patch),
          ),
        );
      }
    } catch (error) {
      const latestLocal = applyPendingStates(
        readLocalProgress(),
        readLocalFavorites(),
        readPendingStates(),
      );
      if (error instanceof Error && error.message === "signed-out") {
        setSyncStatus("signed-out");
        setProgress(latestLocal.progress);
        setFavorites(latestLocal.favorites);
      } else {
        setSyncStatus("error");
        setSyncMessage("クラウド同期に接続できませんでした。");
        setProgress(latestLocal.progress);
        setFavorites(latestLocal.favorites);
      }
    }
  }, [postAction, queueStatePatch]);

  useEffect(() => {
    queueMicrotask(() => void loadCloudData());
  }, [loadCloudData]);

  const setProgressState = (
    resourceId: string,
    state: ProgressState,
  ) => {
    const next = { ...progress, [resourceId]: state };
    setProgress(next);
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(next));
    void queueStatePatch(resourceId, { progress: state }).catch(() => undefined);
  };

  const toggleFavorite = (resourceId: string) => {
    const favorite = !favorites.includes(resourceId);
    const next = favorite
      ? [...favorites, resourceId]
      : favorites.filter((id) => id !== resourceId);
    setFavorites(next);
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(next));
    void queueStatePatch(resourceId, { favorite }).catch(() => undefined);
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
