/**
 * A challan series started where the paper process stopped.
 *
 * `domain/series-start.ts` decides what a start clashes with and where the
 * counter goes; this writes it, in one transaction under the series lock, and
 * answers the screen's question first with the same plan — so the clashes a
 * person reads before pressing are the clashes the press voids.
 *
 * Voiding a number is IT's alone, and it meets three walls on the way, each of
 * which is there for a reason and is kept:
 *
 * - The register holds a value once. The voided row stays, with who and when,
 *   and lets go of its movement so the movement can hold its new number.
 * - `MovementLeg.challanNumber` never changes; a trigger says so. It lets the
 *   one act through that says so for its own transaction and records, in the
 *   same row, the number it replaces.
 * - A stored paper is written once. The reissued challan is a new version of
 *   the document under the new number, which nothing has ever been filed
 *   under, and the old version stays as it was issued.
 */

import { Injectable } from '@nestjs/common'
import { DomainError, NotFoundError } from '../common/domain-error'
import type { CurrentUser } from '../common/identity'
import { formatNumber, periodKeyFor, suffixFor, type ResetPolicy } from '../domain/numbering-format'
import {
  CHALLAN_SERIES,
  isChallanSeries,
  planSeriesStart,
  type ChallanSeriesCode,
  type IssuedNumber,
  type StartAsk,
  type StartPlan,
} from '../domain/series-start'
import { AuditService } from '../infrastructure/audit.service'
import { PrismaService, type Tx } from '../infrastructure/prisma.service'
import { StorageService } from '../infrastructure/storage.service'
import { NumberingService } from './numbering.service'

type Db = Tx | PrismaService

const LABELS: Record<ChallanSeriesCode, string> = { DEMO_FWD: 'Forward', DEMO_RET: 'Return' }

export const VOIDING_IS_IT = 'Voiding numbers DIMS has issued is for IT to do.'

export interface StartOptions {
  readonly voidClashes: boolean
  readonly reason: string
}

@Injectable()
export class SeriesStartService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly numbering: NumberingService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
  ) {}

  /** Both challan series as Master data shows them: the format, the year, and what comes next. */
  async challanSeries(at = new Date()) {
    const rows = await this.prisma.numberingSeries.findMany({ where: { seriesCode: { in: [...CHALLAN_SERIES] } } })
    const shown = await Promise.all(
      CHALLAN_SERIES.map(async (code) => {
        const row = rows.find((one) => one.seriesCode === code)
        return row ? this.describe(row, at) : null
      }),
    )
    return shown.filter((one) => one !== null)
  }

  /** What a start would do, before anybody presses anything. */
  async preview(code: string, ask: StartAsk, actor: CurrentUser) {
    const at = new Date()
    const { series, issued } = await this.load(this.prisma, code, at)
    return this.shown(planSeriesStart(series, issued, ask, at), actor)
  }

  /** The start, applied. Every number written through here is compensated if the transaction fails. */
  async start(code: string, ask: StartAsk, options: StartOptions, actor: CurrentUser) {
    const written: string[] = []
    try {
      return await this.prisma.runInTransaction((tx) => this.startInTx(tx, code, ask, options, actor, new Date(), written), {
        timeoutMs: 60_000,
      })
    } catch (error) {
      for (const key of written) await this.storage.discard(key)
      throw error
    }
  }

  /**
   * The start inside a transaction somebody else holds. `written` collects
   * every paper stored on the way, for the caller to sweep if it rolls back.
   */
  async startInTx(
    tx: Tx,
    code: string,
    ask: StartAsk,
    options: StartOptions,
    actor: CurrentUser,
    at: Date,
    written: string[] = [],
  ) {
    if (!isChallanSeries(code)) throw new NotFoundError(`A challan series called ${code}`)
    await this.numbering.lockSeries(tx, code)
    const { row, series, issued } = await this.load(tx, code, at)
    const plan = planSeriesStart(series, issued, ask, at)

    if (plan.problems.length) {
      throw new DomainError('SERIES_START_INVALID', plan.problems.join(' '), { problems: plan.problems })
    }
    if (plan.clashes.length && !options.voidClashes) {
      const count = plan.clashes.length === 1 ? 'One number' : `${plan.clashes.length} numbers`
      throw new DomainError(
        'SERIES_START_CLASHES',
        `${count} DIMS issued this year ${plan.clashes.length === 1 ? 'is' : 'are'} below ${ask.startValue}. ` +
          'Starting there voids them and reissues their movements.',
        { clashes: plan.clashes },
      )
    }
    if (plan.clashes.length && !actor.roles.includes('SYS_ADMIN')) throw new DomainError('VOIDING_IS_IT', VOIDING_IS_IT)

    await tx.numberingSeries.update({
      where: { seriesCode: code },
      data: {
        prefix: ask.prefix,
        sequenceWidth: ask.sequenceWidth,
        periodKey: plan.periodKey,
        nextValue: plan.continuesAt,
      },
    })

    const reissued: { from: string; to: string; legId: string; caseRef: string | null; paper: boolean }[] = []
    for (const clash of plan.clashes) {
      /*
       * Voided first, which lets go of the movement: a movement holds one
       * number at a time, and its new one is drawn next.
       */
      await tx.numberAllocation.update({
        where: { id: clash.allocationId },
        data: {
          status: 'VOIDED',
          voidedAt: at,
          voidedByUserId: actor.id,
          voidReason: options.reason,
          voidedLegId: clash.legId,
          movementLegId: null,
        },
      })
      if (!clash.reissuedAs || !clash.legId) continue

      const next = await this.numbering.allocate(tx, {
        seriesCode: code,
        at,
        allocatedByUserId: actor.id,
        movementLegId: clash.legId,
      })
      if (next.formattedNumber !== clash.reissuedAs) {
        throw new Error(`The plan reissued ${clash.formattedNumber} as ${clash.reissuedAs}; the counter gave ${next.formattedNumber}.`)
      }

      const paper = await this.reissuePaper(tx, clash.legId, clash.formattedNumber, next.formattedNumber, at, actor, options.reason, written)

      // The one act the trigger lets through, for this transaction and this row alone.
      await tx.$queryRaw`SELECT set_config('dims.reissuing', 'on', true)`
      const leg = await tx.movementLeg.update({
        where: { id: clash.legId },
        data: { challanNumber: next.formattedNumber, voidedChallanNumber: clash.formattedNumber, challanReissuedAt: at },
        select: { status: true },
      })
      await tx.$queryRaw`SELECT set_config('dims.reissuing', 'off', true)`

      const payload = {
        from: clash.formattedNumber,
        to: next.formattedNumber,
        seriesCode: code,
        reason: options.reason,
        documentSha256: paper?.sha256 ?? null,
      }
      await tx.legEvent.create({
        data: {
          movementLegId: clash.legId,
          eventType: 'CHALLAN_REISSUED',
          fromStatus: leg.status,
          toStatus: leg.status,
          actorUserId: actor.id,
          payload,
        },
      })
      await this.audit.record(tx, {
        entityType: 'MovementLeg',
        entityId: clash.legId,
        action: 'CHALLAN_REISSUED',
        actor,
        detail: { ...payload, paper: paper ? 'redrawn' : 'not held in this environment' },
      })
      reissued.push({ from: clash.formattedNumber, to: next.formattedNumber, legId: clash.legId, caseRef: clash.caseRef, paper: !!paper })
    }

    const counter = await tx.numberingSeries.findUniqueOrThrow({ where: { seriesCode: code }, select: { nextValue: true } })
    if (counter.nextValue !== plan.nextValue) {
      throw new Error(`The plan left ${code} at ${plan.nextValue}; the counter stands at ${counter.nextValue}.`)
    }

    const voided = plan.clashes.map((one) => one.formattedNumber)
    await tx.numberingSeriesStart.create({
      data: {
        seriesCode: code,
        periodKey: plan.periodKey,
        startValue: ask.startValue,
        prefix: ask.prefix,
        sequenceWidth: ask.sequenceWidth,
        setAt: at,
        setByUserId: actor.id,
        reason: options.reason,
        voidedNumbers: voided,
      },
    })
    await this.audit.record(tx, {
      entityType: 'NumberingSeries',
      entityId: code,
      action: 'SERIES_STARTED',
      actor,
      detail: {
        periodKey: plan.periodKey,
        before: { prefix: row.prefix, sequenceWidth: row.sequenceWidth, nextValue: row.periodKey === plan.periodKey ? row.nextValue : 1 },
        after: { prefix: ask.prefix, sequenceWidth: ask.sequenceWidth, startValue: ask.startValue, nextValue: plan.nextValue },
        voided,
        reissued: reissued.map(({ from, to }) => ({ from, to })),
        reason: options.reason,
      },
    })

    return {
      seriesCode: code,
      periodKey: plan.periodKey,
      nextNumber: plan.nextNumber,
      voided,
      reissued,
      papers: [...written],
    }
  }

  /**
   * The reissued challan: the document as it was issued, under its new number,
   * saying which number it was first issued as. A new version under a key
   * nothing has been filed under; the old version stays exactly as it was.
   *
   * Null where this environment does not hold the old paper — a database
   * restored beside an empty store — in which case the movement still takes
   * its new number and the trail says the paper could not be redrawn.
   */
  private async reissuePaper(
    tx: Tx,
    legId: string,
    from: string,
    to: string,
    at: Date,
    actor: CurrentUser,
    reason: string,
    written: string[],
  ) {
    const document = await tx.generatedDocument.findFirst({
      where: { movementLegId: legId, documentTypeCode: 'DELIVERY_CHALLAN' },
      orderBy: { version: 'desc' },
    })
    if (!document || !(await this.storage.has(document.blobPath))) return null

    const snapshot = JSON.parse((await this.storage.get(document.blobPath)).toString('utf8')) as Record<string, unknown>
    const version = document.version + 1
    const stored = await this.storage.put(
      this.storage.pathForChallan(to, version),
      Buffer.from(
        JSON.stringify(
          { ...snapshot, challanNumber: to, reissuedFrom: { number: from, at: at.toISOString(), by: actor.displayName } },
          null,
          2,
        ),
        'utf8',
      ),
    )
    written.push(stored.blobPath)

    await tx.generatedDocument.create({
      data: {
        entityType: 'MovementLeg',
        entityId: legId,
        movementLegId: legId,
        documentTypeCode: 'DELIVERY_CHALLAN',
        copyLabel: document.copyLabel,
        blobPath: stored.blobPath,
        contentType: document.contentType,
        sha256: stored.sha256,
        sizeBytes: stored.sizeBytes,
        generatedByUserId: actor.id,
        version,
        supersedesId: document.id,
        regenerationReason: `Renumbered from ${from} when the series was started at the paper's number: ${reason}`,
      },
    })
    return stored
  }

  /** The series and every number it issued this period, as the plan reads them. */
  private async load(db: Db, code: string, at: Date) {
    if (!isChallanSeries(code)) throw new NotFoundError(`A challan series called ${code}`)
    const row = await db.numberingSeries.findUnique({ where: { seriesCode: code } })
    if (!row) throw new DomainError('NUMBERING_SERIES_MISSING', `Numbering series ${code} is not configured.`)
    const resetPolicy = row.resetPolicy as ResetPolicy
    const periodKey = periodKeyFor(resetPolicy, at)
    const nextValue = row.periodKey === periodKey ? row.nextValue : 1

    const allocations = await db.numberAllocation.findMany({
      where: { seriesCode: code, periodKey },
      orderBy: { sequenceValue: 'asc' },
      select: {
        id: true,
        sequenceValue: true,
        formattedNumber: true,
        status: true,
        movementLeg: {
          select: { id: true, status: true, dispatchedAt: true, ewayBillNumber: true, demoCase: { select: { caseRef: true } } },
        },
      },
    })
    const issued: IssuedNumber[] = allocations.map((one) => ({
      id: one.id,
      sequenceValue: one.sequenceValue,
      formattedNumber: one.formattedNumber,
      status: one.status,
      leg: one.movementLeg
        ? {
            id: one.movementLeg.id,
            status: one.movementLeg.status,
            caseRef: one.movementLeg.demoCase.caseRef,
            dispatched: !!one.movementLeg.dispatchedAt,
            ewayBillRecorded: !!one.movementLeg.ewayBillNumber,
          }
        : null,
    }))

    return {
      row,
      periodKey,
      issued,
      series: {
        seriesCode: code,
        prefix: row.prefix,
        sequenceWidth: row.sequenceWidth,
        suffixPattern: row.suffixPattern,
        resetPolicy,
        nextValue,
      },
    }
  }

  private shown(plan: StartPlan, actor: CurrentUser) {
    const may = plan.clashes.length === 0 || actor.roles.includes('SYS_ADMIN')
    return { ...plan, voiding: may ? { may } : { may, why: VOIDING_IS_IT } }
  }

  private async describe(
    row: { seriesCode: string; prefix: string; sequenceWidth: number; suffixPattern: string | null; resetPolicy: string; periodKey: string; nextValue: number },
    at: Date,
  ) {
    const code = row.seriesCode as ChallanSeriesCode
    const resetPolicy = row.resetPolicy as ResetPolicy
    const periodKey = periodKeyFor(resetPolicy, at)
    const nextValue = row.periodKey === periodKey ? row.nextValue : 1
    const format = { prefix: row.prefix, sequenceWidth: row.sequenceWidth, suffixPattern: row.suffixPattern, resetPolicy }
    const live = { seriesCode: code, periodKey, status: { not: 'VOIDED' as const } }

    const [last, issued, voided, start] = await Promise.all([
      this.prisma.numberAllocation.findFirst({
        where: live,
        orderBy: { sequenceValue: 'desc' },
        select: { formattedNumber: true, allocatedAt: true },
      }),
      this.prisma.numberAllocation.count({ where: live }),
      this.prisma.numberAllocation.count({ where: { seriesCode: code, periodKey, status: 'VOIDED' } }),
      this.prisma.numberingSeriesStart.findFirst({ where: { seriesCode: code, periodKey }, orderBy: { setAt: 'desc' } }),
    ])
    const setBy = start
      ? await this.prisma.appUser.findUnique({ where: { id: start.setByUserId }, select: { displayName: true } })
      : null

    return {
      seriesCode: code,
      label: LABELS[code],
      prefix: row.prefix,
      sequenceWidth: row.sequenceWidth,
      suffixPattern: row.suffixPattern,
      /** What the number ends with this year, so a screen can show a number as it is typed. */
      yearSuffix: suffixFor(format, at),
      periodKey,
      nextValue,
      nextNumber: formatNumber(format, nextValue, at),
      lastIssued: last ? { number: last.formattedNumber, at: last.allocatedAt } : null,
      issued,
      voided,
      lastStart: start
        ? {
            startValue: start.startValue,
            prefix: start.prefix,
            sequenceWidth: start.sequenceWidth,
            setAt: start.setAt,
            setBy: setBy?.displayName ?? null,
            reason: start.reason,
            voidedNumbers: start.voidedNumbers,
          }
        : null,
    }
  }
}
