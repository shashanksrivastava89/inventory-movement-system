/**
 * What a request says, as one snapshot and one fingerprint.
 *
 * Taken when each round begins. The fingerprint is what the desk's
 * conditional skip compares against when a review passes; the snapshot is
 * what "discard my corrections" puts back, and what the people who see a
 * resend are shown the differences from.
 *
 * The fields are the ones a person can change after the request exists — by
 * the requester on a draft or a returned request, by a reviewer while the
 * review is theirs. Everything else about a request is either derived from
 * these or written by somebody deciding it.
 */

import type { Prisma } from '@prisma/client'
import type { Tx } from '../infrastructure/prisma.service'
import { contentHash } from '../domain/approval-chain'

/** The fields a request can be edited in, and so the fields a round remembers. */
export const EDITABLE_REQUEST_FIELDS = [
  'categoryCode',
  'division',
  'requestingFunction',
  'customerId',
  'shipToAddressId',
  'shipToPartyType',
  'endUserLocation',
  'requiredByDate',
  'demoDate',
  'expectedReturnDate',
  'boxCount',
  'approxWeightKg',
  'dispatchMode',
  'pickupContactName',
  'pickupContactPhone',
  'pickupContactEmail',
  'remarks',
  'tenderNumber',
  'demonstrationAt',
  'venue',
  'noticePeriodAcknowledged',
] as const

export type EditableRequestField = (typeof EDITABLE_REQUEST_FIELDS)[number]

export type FieldValue = string | number | boolean | null

/** A stored value as the snapshot holds it: dates as ISO strings, decimals as numbers. */
export function asFieldValue(value: unknown): FieldValue {
  if (value === null || value === undefined) return null
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'object' && 'toNumber' in (value as object)) return (value as { toNumber(): number }).toNumber()
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value
  return String(value)
}

export interface RequestSnapshot {
  readonly fields: Readonly<Record<EditableRequestField, FieldValue>>
  readonly lines: readonly { productId: string; quantity: number; preferredAssetId: string | null }[]
  readonly papers: readonly { documentTypeCode: string; fileName: string; sha256: string }[]
}

export async function requestContent(
  tx: Tx,
  demoRequestId: string,
): Promise<{ readonly snapshot: RequestSnapshot; readonly hash: string }> {
  const request = await tx.demoRequest.findUniqueOrThrow({
    where: { id: demoRequestId },
    include: {
      lines: { where: { struckAt: null }, orderBy: { id: 'asc' } },
      attachments: { where: { isDeleted: false }, orderBy: { uploadedAt: 'asc' } },
    },
  })
  const fields = Object.fromEntries(
    EDITABLE_REQUEST_FIELDS.map((field) => [field, asFieldValue(request[field])]),
  ) as Record<EditableRequestField, FieldValue>
  const lines = request.lines.map((line) => ({
    productId: line.productId,
    quantity: line.quantityRequested,
    preferredAssetId: line.preferredAssetId,
  }))
  const papers = request.attachments.map((paper) => ({
    documentTypeCode: paper.documentTypeCode,
    fileName: paper.fileName,
    sha256: paper.sha256,
  }))
  const hash = contentHash({ fields, lines, paperHashes: papers.map((paper) => paper.sha256) })
  return { snapshot: { fields, lines, papers }, hash }
}

/** A snapshot as the JSON column stores it. */
export function asJson(snapshot: RequestSnapshot): Prisma.InputJsonValue {
  return snapshot as unknown as Prisma.InputJsonValue
}
