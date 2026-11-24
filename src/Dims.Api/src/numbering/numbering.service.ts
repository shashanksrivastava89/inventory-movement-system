/**
 * Critical Design 1 — the numbering service. Blueprint section 6.
 *
 * This is the highest-risk component in the system and the one with the least
 * slack: Finance mandated the new sequencing from 1 August 2026.
 *
 * Do not replace the counter row with a database SEQUENCE. Sequences cache
 * values in memory and do not return a value to the pool on rollback. That is
 * correct for surrogate keys and wrong for a statutory document series. The
 * only safe pattern is a counter row updated inside the same transaction as
 * the business record, so a rollback releases the number.
 *
 * Keep the lock short: allocate, register, stamp, queue, commit. Never render
 * a PDF or send mail inside it — that work goes to the outbox and runs after
 * commit (C-4).
 */

import { Injectable, Logger } from '@nestjs/common'
import type { NumberAllocationStatus } from '@prisma/client'
import { DomainError } from '../common/domain-error'
import { formatNumber, periodKeyFor, type ResetPolicy } from '../domain/numbering-format'
import type { Tx } from '../infrastructure/prisma.service'

export interface AllocationRequest {
  readonly seriesCode: string
  readonly at: Date
  readonly allocatedByUserId?: string | null
  readonly movementLegId?: string | null
}

export interface Allocation {
  readonly id: string
  readonly formattedNumber: string
  readonly sequenceValue: number
  readonly periodKey: string
  readonly seriesCode: string
}

@Injectable()
export class NumberingService {
  private readonly logger = new Logger(NumberingService.name)

  /**
   * Allocates the next number in a series.
   *
   * MUST be called inside the same transaction as the business record it
   * stamps. The row-level exclusive lock is held from here to commit, so two
   * concurrent challan generations serialise on the series row and neither can
   * read the same nextValue.
   */
  async allocate(tx: Tx, request: AllocationRequest): Promise<Allocation> {
    const series = await this.lockSeries(tx, request.seriesCode)
    const periodKey = periodKeyFor(series.resetPolicy as ResetPolicy, request.at)

    // A period boundary resets the counter. The lock is already held, so this
    // read-modify-write is safe.
    const sequenceValue = series.periodKey === periodKey ? series.nextValue : 1

    const formattedNumber = formatNumber(
      {
        prefix: series.prefix,
        sequenceWidth: series.sequenceWidth,
        suffixPattern: series.suffixPattern,
        resetPolicy: series.resetPolicy as ResetPolicy,
      },
      sequenceValue,
      request.at,
    )

    await tx.numberingSeries.update({
      where: { seriesCode: request.seriesCode },
      data: { nextValue: sequenceValue + 1, periodKey },
    })

    // The register row. Every value ever issued gets one, including cancelled
    // ones, so Finance can be shown a continuous list per series and can ask
    // "what happened to DEMO/091/26?" about any number.
    //
    // The unique index on formattedNumber means a duplicate insert fails
    // loudly rather than silently producing two challans with the same number.
    const allocation = await tx.numberAllocation.create({
      data: {
        seriesCode: request.seriesCode,
        periodKey,
        sequenceValue,
        formattedNumber,
        allocatedByUserId: request.allocatedByUserId ?? null,
        movementLegId: request.movementLegId ?? null,
        status: 'USED',
      },
    })

    this.logger.log(`Allocated ${formattedNumber} from ${request.seriesCode}`)

    return {
      id: allocation.id,
      formattedNumber,
      sequenceValue,
      periodKey,
      seriesCode: request.seriesCode,
    }
  }

  /**
   * Takes the row-level exclusive lock on the series.
   *
   * SELECT ... FOR UPDATE is what serialises concurrent allocations. Prisma
   * has no first-class API for it, so this is raw SQL by design — blueprint
   * C-3: number allocation is hand-written SQL or explicitly-controlled calls,
   * never ORM convenience, because that is how gapless numbering quietly
   * becomes gapped.
   */
  async lockSeries(tx: Tx, seriesCode: string) {
    const rows = await tx.$queryRaw<
      {
        seriesCode: string
        prefix: string
        sequenceWidth: number
        suffixPattern: string | null
        resetPolicy: string
        periodKey: string
        nextValue: number
        isActive: boolean
      }[]
    >`SELECT "seriesCode", "prefix", "sequenceWidth", "suffixPattern",
             "resetPolicy", "periodKey", "nextValue", "isActive"
        FROM "NumberingSeries"
       WHERE "seriesCode" = ${seriesCode}
         FOR UPDATE`

    const series = rows[0]
    if (!series) throw new DomainError('NUMBERING_SERIES_MISSING', `Numbering series ${seriesCode} is not configured.`)
    if (!series.isActive) throw new DomainError('NUMBERING_SERIES_INACTIVE', `Numbering series ${seriesCode} is not active.`)
    return series
  }

  /**
   * Marks an allocated number cancelled. The number stays with the challan it
   * was issued for and is never reused, so the series Finance audits stays
   * continuous.
   */
  async cancel(
    tx: Tx,
    formattedNumber: string,
    reasonCode: string,
    options: { ewayBillCancelled?: boolean; ewayBillCancellationRef?: string | null } = {},
  ): Promise<void> {
    const allocation = await tx.numberAllocation.findUnique({ where: { formattedNumber } })
    if (!allocation) {
      throw new DomainError('NUMBER_NOT_ALLOCATED', `${formattedNumber} was never allocated.`)
    }
    if (allocation.status === ('CANCELLED' satisfies NumberAllocationStatus)) {
      throw new DomainError('NUMBER_ALREADY_CANCELLED', `${formattedNumber} is already cancelled.`)
    }

    await tx.numberAllocation.update({
      where: { id: allocation.id },
      data: {
        status: 'CANCELLED',
        cancelledReasonCode: reasonCode,
        cancelledAt: new Date(),
        ewayBillCancelled: options.ewayBillCancelled ?? false,
        ewayBillCancellationRef: options.ewayBillCancellationRef ?? null,
      },
    })
  }

  /**
   * The continuity report. A gap here is a finding, so it has to be answerable
   * by a single query rather than by reading a spreadsheet.
   *
   * A series started where the paper stopped begins its run at the number it
   * was started at: the numbers below it are the paper's, and reporting them
   * as a gap would make a finding of the very thing the business asked for. A
   * number voided at that start is kept in the register and counted apart —
   * it is neither issued nor missing.
   */
  async continuityReport(
    tx: Tx,
    seriesCode: string,
    periodKey: string,
  ): Promise<{
    seriesCode: string
    periodKey: string
    issued: number
    cancelled: number
    voided: number
    startedAt: number | null
    firstSequence: number | null
    lastSequence: number | null
    gaps: number[]
  }> {
    const allocations = await tx.numberAllocation.findMany({
      where: { seriesCode, periodKey },
      orderBy: { sequenceValue: 'asc' },
      select: { sequenceValue: true, status: true },
    })
    const start = await tx.numberingSeriesStart.findFirst({
      where: { seriesCode, periodKey },
      orderBy: { setAt: 'desc' },
      select: { startValue: true },
    })

    const live = allocations.filter((a) => a.status !== 'VOIDED')
    const values = live.map((a) => a.sequenceValue)
    const present = new Set(values)
    const gaps: number[] = []
    const from = start?.startValue ?? values[0]
    if (values.length && from !== undefined) {
      for (let v = from; v <= values[values.length - 1]!; v++) if (!present.has(v)) gaps.push(v)
    }

    return {
      seriesCode,
      periodKey,
      issued: live.length,
      cancelled: live.filter((a) => a.status === 'CANCELLED').length,
      voided: allocations.length - live.length,
      startedAt: start?.startValue ?? null,
      firstSequence: values[0] ?? null,
      lastSequence: values[values.length - 1] ?? null,
      gaps,
    }
  }
}
