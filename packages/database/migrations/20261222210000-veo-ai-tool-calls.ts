import { sql, type Kysely } from "kysely";

/**
 * VeoAI, phase 1B: the tool layer (design "VeoAI teacher agents", 8.2).
 *
 * `veo_ai_tool_calls`: one row per tool call, refused and failed ones too:
 * who, which tool and kind (read or change), which course, from the app or a
 * teacher's own assistant (MCP), and how it ended. The per-teacher limit is
 * counted from it. No input or output text is kept. No foreign keys, as in
 * `veo_agent_audit`: the record outlives what it names.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create table if not exists veo_ai_tool_calls (
      id uuid primary key default gen_random_uuid(),
      user_id uuid not null,
      tool text not null,
      kind text not null check (kind in ('read', 'change')),
      course_id uuid,
      via text not null check (via in ('app', 'mcp')),
      outcome text not null check (outcome in ('ok', 'refused', 'failed')),
      created_at timestamptz not null default current_timestamp
    )
  `.execute(database);
  await sql`
    create index if not exists veo_ai_tool_calls_user_at_idx
      on veo_ai_tool_calls (user_id, created_at)
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists veo_ai_tool_calls`.execute(database);
}
