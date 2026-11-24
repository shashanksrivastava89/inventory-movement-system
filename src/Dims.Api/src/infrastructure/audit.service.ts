/**
 * The single audit writer (blueprint AP-5, C-6).
 *
 * "Every mutation writes an AuditEvent through the single audit writer. There
 * is no second path." Nothing else in the codebase inserts into AuditEvent,
 * and the table refuses UPDATE and DELETE at the database level, so the trail
 * is append-only whether or not application code behaves.
 *
 * Writes take the transaction client, so the audit row commits or rolls back
 * with the change it describes. An audited change that did not happen, or a
 * change that happened unaudited, are both defects.
 */

import { Injectable } from '@nestjs/common'
import type { Tx } from './prisma.service'
import type { CurrentUser } from '../common/identity'

export interface FieldChange {
  readonly field: string
  readonly from: unknown
  readonly to: unknown
}

function render(value: unknown): string | null {
  if (value === null || value === undefined) return null
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

@Injectable()
export class AuditService {
  /** One row for a whole action — a state transition, a generation, a decision. */
  async record(
    tx: Tx,
    entry: {
      entityType: string
      entityId: string
      action: string
      actor?: CurrentUser | null
      correlationId?: string | null
      detail?: Record<string, unknown>
    },
  ): Promise<void> {
    await tx.auditEvent.create({
      data: {
        entityType: entry.entityType,
        entityId: entry.entityId,
        action: entry.action,
        newValue: entry.detail ? JSON.stringify(entry.detail) : null,
        actorUserId: entry.actor?.id ?? null,
        actorName: entry.actor?.displayName ?? 'System',
        correlationId: entry.correlationId ?? null,
      },
    })
  }

  /**
   * One row per changed field, with before and after values. This is the shape
   * the audit-log screen reads, and the shape Finance asks for when they want
   * to know what happened to a net book value.
   */
  async recordChanges(
    tx: Tx,
    entry: {
      entityType: string
      entityId: string
      action: string
      changes: readonly FieldChange[]
      actor?: CurrentUser | null
      correlationId?: string | null
    },
  ): Promise<void> {
    const material = entry.changes.filter((c) => render(c.from) !== render(c.to))
    if (!material.length) return

    await tx.auditEvent.createMany({
      data: material.map((change) => ({
        entityType: entry.entityType,
        entityId: entry.entityId,
        action: entry.action,
        fieldName: change.field,
        oldValue: render(change.from),
        newValue: render(change.to),
        actorUserId: entry.actor?.id ?? null,
        actorName: entry.actor?.displayName ?? 'System',
        correlationId: entry.correlationId ?? null,
      })),
    })
  }
}
