import { sql } from "drizzle-orm";
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";

export const studyStates = sqliteTable(
  "study_states",
  {
    ownerEmail: text("owner_email").notNull(),
    resourceId: text("resource_id").notNull(),
    progress: text("progress"),
    favorite: integer("favorite", { mode: "boolean" }).notNull().default(false),
    updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    primaryKey({ columns: [table.ownerEmail, table.resourceId] }),
    index("study_states_owner_idx").on(table.ownerEmail),
  ],
);

export const studyNotes = sqliteTable(
  "study_notes",
  {
    id: text("id").primaryKey(),
    ownerEmail: text("owner_email").notNull(),
    resourceId: text("resource_id").notNull(),
    resourceTitle: text("resource_title").notNull(),
    quote: text("quote").notNull().default(""),
    body: text("body").notNull(),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("study_notes_owner_updated_idx").on(
      table.ownerEmail,
      table.updatedAt,
    ),
    index("study_notes_owner_resource_idx").on(
      table.ownerEmail,
      table.resourceId,
    ),
  ],
);

export const aiQuestions = sqliteTable(
  "ai_questions",
  {
    id: text("id").primaryKey(),
    ownerEmail: text("owner_email").notNull(),
    resourceId: text("resource_id").notNull(),
    resourceTitle: text("resource_title").notNull(),
    quote: text("quote").notNull().default(""),
    question: text("question").notNull(),
    answer: text("answer").notNull().default(""),
    status: text("status").notNull().default("queued"),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("ai_questions_owner_updated_idx").on(
      table.ownerEmail,
      table.updatedAt,
    ),
    index("ai_questions_owner_resource_idx").on(
      table.ownerEmail,
      table.resourceId,
    ),
  ],
);
