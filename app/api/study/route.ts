import { getChatGPTUser } from "../../chatgpt-auth";
import { getD1 } from "../../../db";

const RESOURCE_ID = /^[a-z0-9-]{1,100}$/;
const PROGRESS_STATES = new Set(["reading", "done"]);
const QUESTION_STATES = new Set(["queued", "explained", "understood"]);

type JsonRecord = Record<string, unknown>;

function text(value: unknown, maxLength: number) {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function resourceId(value: unknown) {
  const normalized = text(value, 100);
  return RESOURCE_ID.test(normalized) ? normalized : "";
}

function unauthorized() {
  return Response.json(
    {
      error: "ChatGPTへのログインが必要です。",
      signInPath: "/signin-with-chatgpt?return_to=%2F",
    },
    { status: 401 },
  );
}

function badRequest(message: string) {
  return Response.json({ error: message }, { status: 400 });
}

async function currentOwner() {
  const user = await getChatGPTUser();
  return user?.email.trim().toLowerCase() ?? null;
}

export async function GET() {
  const owner = await currentOwner();
  if (!owner) return unauthorized();

  try {
    const db = await getD1();
    const [statesResult, notesResult, questionsResult] = await db.batch([
      db
        .prepare(
          `SELECT
             resource_id AS resourceId,
             progress,
             favorite,
             updated_at AS updatedAt
           FROM study_states
           WHERE owner_email = ?
           ORDER BY updated_at DESC`,
        )
        .bind(owner),
      db
        .prepare(
          `SELECT
             id,
             resource_id AS resourceId,
             resource_title AS resourceTitle,
             quote,
             body,
             created_at AS createdAt,
             updated_at AS updatedAt
           FROM study_notes
           WHERE owner_email = ?
           ORDER BY updated_at DESC`,
        )
        .bind(owner),
      db
        .prepare(
          `SELECT
             id,
             resource_id AS resourceId,
             resource_title AS resourceTitle,
             quote,
             question,
             answer,
             status,
             created_at AS createdAt,
             updated_at AS updatedAt
           FROM ai_questions
           WHERE owner_email = ?
           ORDER BY updated_at DESC`,
        )
        .bind(owner),
    ]);

    return Response.json({
      states: statesResult.results,
      notes: notesResult.results,
      questions: questionsResult.results,
    });
  } catch (error) {
    const message =
      error instanceof Error && error.message.includes("no such table")
        ? "同期データベースを準備中です。少し待ってから再度お試しください。"
        : "同期データを読み込めませんでした。";
    return Response.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const owner = await currentOwner();
  if (!owner) return unauthorized();

  let payload: JsonRecord;
  try {
    payload = (await request.json()) as JsonRecord;
  } catch {
    return badRequest("JSON形式のリクエストが必要です。");
  }

  const action = text(payload.action, 40);

  try {
    const db = await getD1();

    if (action === "upsert-state") {
      const id = resourceId(payload.resourceId);
      if (!id) return badRequest("resourceIdが不正です。");
      const hasProgress = Object.hasOwn(payload, "progress");
      const hasFavorite = Object.hasOwn(payload, "favorite");
      if (!hasProgress && !hasFavorite) {
        return badRequest("更新する学習状態が必要です。");
      }
      const progress =
        payload.progress === null
          ? null
          : typeof payload.progress === "string" &&
              PROGRESS_STATES.has(payload.progress)
          ? payload.progress
          : undefined;
      if (hasProgress && progress === undefined) {
        return badRequest("進捗の状態が不正です。");
      }
      if (hasFavorite && typeof payload.favorite !== "boolean") {
        return badRequest("お気に入りの状態が不正です。");
      }
      const favorite = payload.favorite === true ? 1 : 0;

      if (hasProgress && hasFavorite) {
        await db
          .prepare(
            `INSERT INTO study_states
               (owner_email, resource_id, progress, favorite, updated_at)
             VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
             ON CONFLICT(owner_email, resource_id) DO UPDATE SET
               progress = excluded.progress,
               favorite = excluded.favorite,
               updated_at = CURRENT_TIMESTAMP`,
          )
          .bind(owner, id, progress, favorite)
          .run();
      } else if (hasProgress) {
        await db
          .prepare(
            `INSERT INTO study_states
               (owner_email, resource_id, progress, favorite, updated_at)
             VALUES (?, ?, ?, 0, CURRENT_TIMESTAMP)
             ON CONFLICT(owner_email, resource_id) DO UPDATE SET
               progress = excluded.progress,
               updated_at = CURRENT_TIMESTAMP`,
          )
          .bind(owner, id, progress)
          .run();
      } else {
        await db
          .prepare(
            `INSERT INTO study_states
               (owner_email, resource_id, progress, favorite, updated_at)
             VALUES (?, ?, NULL, ?, CURRENT_TIMESTAMP)
             ON CONFLICT(owner_email, resource_id) DO UPDATE SET
               favorite = excluded.favorite,
               updated_at = CURRENT_TIMESTAMP`,
          )
          .bind(owner, id, favorite)
          .run();
      }

      await db
        .prepare(
          `DELETE FROM study_states
           WHERE owner_email = ? AND resource_id = ?
             AND progress IS NULL AND favorite = 0`,
        )
        .bind(owner, id)
        .run();
      return Response.json({ ok: true });
    }

    if (action === "migrate-states") {
      const records = Array.isArray(payload.records)
        ? payload.records.slice(0, 700)
        : [];
      const statements = records.flatMap((record) => {
        if (!record || typeof record !== "object") return [];
        const item = record as JsonRecord;
        const id = resourceId(item.resourceId);
        if (!id) return [];
        const progress =
          typeof item.progress === "string" &&
          PROGRESS_STATES.has(item.progress)
            ? item.progress
            : null;
        const favorite = item.favorite === true ? 1 : 0;
        if (!progress && favorite === 0) return [];
        return [
          db
            .prepare(
              `INSERT INTO study_states
                 (owner_email, resource_id, progress, favorite, updated_at)
               VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
               ON CONFLICT(owner_email, resource_id) DO UPDATE SET
                 progress = CASE
                   WHEN study_states.progress = 'done' THEN 'done'
                   ELSE excluded.progress
                 END,
                 favorite = MAX(study_states.favorite, excluded.favorite),
                 updated_at = CURRENT_TIMESTAMP`,
            )
            .bind(owner, id, progress, favorite),
        ];
      });
      for (let index = 0; index < statements.length; index += 50) {
        await db.batch(statements.slice(index, index + 50));
      }
      return Response.json({ ok: true, migrated: statements.length });
    }

    if (action === "create-note") {
      const id = crypto.randomUUID();
      const itemId = resourceId(payload.resourceId);
      const itemTitle = text(payload.resourceTitle, 300);
      const quote = text(payload.quote, 5_000);
      const body = text(payload.body, 10_000);
      if (!itemId || !itemTitle || !body) {
        return badRequest("教材とメモ本文が必要です。");
      }
      await db
        .prepare(
          `INSERT INTO study_notes
             (id, owner_email, resource_id, resource_title, quote, body)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .bind(id, owner, itemId, itemTitle, quote, body)
        .run();
      return Response.json({ ok: true, id }, { status: 201 });
    }

    if (action === "update-note") {
      const id = text(payload.id, 80);
      const body = text(payload.body, 10_000);
      if (!id || !body) return badRequest("メモ本文が必要です。");
      const result = await db
        .prepare(
          `UPDATE study_notes
           SET body = ?, updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND owner_email = ?`,
        )
        .bind(body, id, owner)
        .run();
      return Response.json({ ok: result.meta.changes > 0 });
    }

    if (action === "delete-note") {
      const id = text(payload.id, 80);
      if (!id) return badRequest("idが必要です。");
      await db
        .prepare("DELETE FROM study_notes WHERE id = ? AND owner_email = ?")
        .bind(id, owner)
        .run();
      return Response.json({ ok: true });
    }

    if (action === "create-question") {
      const id = crypto.randomUUID();
      const itemId = resourceId(payload.resourceId);
      const itemTitle = text(payload.resourceTitle, 300);
      const quote = text(payload.quote, 5_000);
      const question = text(payload.question, 5_000);
      if (!itemId || !itemTitle || !question) {
        return badRequest("教材と質問内容が必要です。");
      }
      await db
        .prepare(
          `INSERT INTO ai_questions
             (id, owner_email, resource_id, resource_title, quote, question)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .bind(id, owner, itemId, itemTitle, quote, question)
        .run();
      return Response.json({ ok: true, id }, { status: 201 });
    }

    if (action === "update-question-status") {
      const id = text(payload.id, 80);
      const status = text(payload.status, 20);
      if (!id || !QUESTION_STATES.has(status)) {
        return badRequest("質問の状態が不正です。");
      }
      const result = await db
        .prepare(
          `UPDATE ai_questions
           SET status = ?, updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND owner_email = ?`,
        )
        .bind(status, id, owner)
        .run();
      return Response.json({ ok: result.meta.changes > 0 });
    }

    if (action === "delete-question") {
      const id = text(payload.id, 80);
      if (!id) return badRequest("idが必要です。");
      await db
        .prepare("DELETE FROM ai_questions WHERE id = ? AND owner_email = ?")
        .bind(id, owner)
        .run();
      return Response.json({ ok: true });
    }

    return badRequest("未対応の操作です。");
  } catch {
    return Response.json(
      { error: "同期処理に失敗しました。もう一度お試しください。" },
      { status: 500 },
    );
  }
}
