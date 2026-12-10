import type { DatabaseExecutor, Json } from "@veolms/database";

export interface GamificationAuditEvent {
  actorUserId: string | null;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  details?: Json;
  ipAddress?: string | null;
  userAgent?: string | null;
}

/** Every admin mutation leaves a row here. */
export async function recordGamificationAudit(
  database: DatabaseExecutor,
  event: GamificationAuditEvent,
): Promise<void> {
  await database
    .insertInto("gamification_audit_events")
    .values({
      actor_user_id: event.actorUserId,
      action: event.action.slice(0, 120),
      target_type: event.targetType?.slice(0, 60) ?? null,
      target_id: event.targetId?.slice(0, 120) ?? null,
      details: event.details ?? {},
      ip_address: event.ipAddress?.slice(0, 64) ?? null,
      user_agent: event.userAgent?.slice(0, 400) ?? null,
    })
    .execute();
}
