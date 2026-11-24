/**
 * Configuration read from the database, not from appsettings (blueprint C-7).
 *
 * "Configuration is read from the database for anything a business user could
 * plausibly want to change." The reservation hold, the e-way bill threshold,
 * the nil-value substitutes and the request freeze all live here, so Kirstin
 * can pause new requests with one click and Finance can change a threshold
 * without a release.
 */

import { Injectable } from '@nestjs/common'
import { Decimal } from 'decimal.js'
import { PrismaService, type Tx } from './prisma.service'
import type { CurrentUser } from '../common/identity'
import { AuditService } from './audit.service'

const CACHE_TTL_MS = 15_000

@Injectable()
export class SettingsService {
  private cache = new Map<string, string>()
  private loadedAt = 0

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async load(): Promise<Map<string, string>> {
    if (Date.now() - this.loadedAt < CACHE_TTL_MS && this.cache.size) return this.cache
    const rows = await this.prisma.systemSetting.findMany()
    this.cache = new Map(rows.map((r) => [r.key, r.value]))
    this.loadedAt = Date.now()
    return this.cache
  }

  async get(key: string, fallback = ''): Promise<string> {
    return (await this.load()).get(key) ?? fallback
  }

  async getNumber(key: string, fallback: number): Promise<number> {
    const raw = await this.get(key)
    // Number('') is 0, which is finite — so a missing row would silently
    // read as zero instead of the fallback. Absent means absent.
    if (raw.trim() === '') return fallback
    const parsed = Number(raw)
    return Number.isFinite(parsed) ? parsed : fallback
  }

  async getDecimal(key: string, fallback: Decimal.Value): Promise<Decimal> {
    const raw = await this.get(key)
    try {
      return new Decimal(raw)
    } catch {
      return new Decimal(fallback)
    }
  }

  async getBoolean(key: string, fallback = false): Promise<boolean> {
    const raw = await this.get(key)
    if (raw === '') return fallback
    return raw === 'true' || raw === '1'
  }

  async set(tx: Tx, key: string, value: string, actor: CurrentUser): Promise<void> {
    const existing = await tx.systemSetting.findUnique({ where: { key } })
    await tx.systemSetting.upsert({
      where: { key },
      update: { value, updatedByUserId: actor.id },
      create: { key, value, updatedByUserId: actor.id },
    })
    await this.audit.recordChanges(tx, {
      entityType: 'SystemSetting',
      entityId: key,
      action: 'SETTING_CHANGED',
      actor,
      changes: [{ field: key, from: existing?.value ?? null, to: value }],
    })
    this.loadedAt = 0
  }

  /**
   * Whether new requests go through the business's approval matrix — the FAS
   * review, the desk, the manager — rather than the category table.
   *
   * IT's switch, off until they turn it on. Read once per send, at the chain's
   * one entry, and written on the request: turning it over never reroutes a
   * request already on its way.
   */
  async approvalChain(): Promise<boolean> {
    return this.getBoolean('APPROVAL_CHAIN', false)
  }

  /** Kirstin's freeze: new requests paused while master data is updated. */
  async requestsFrozen(): Promise<{ frozen: boolean; until: string }> {
    return {
      frozen: await this.getBoolean('REQUESTS_FROZEN'),
      until: await this.get('REQUESTS_FROZEN_UNTIL'),
    }
  }

  async reservationHoldHours(): Promise<number> {
    return this.getNumber('RESERVATION_HOLD_HOURS', 48)
  }

  async ewayBillThreshold(): Promise<Decimal> {
    return this.getDecimal('EWAY_BILL_THRESHOLD', 50000)
  }

  async defaultGstRate(): Promise<Decimal> {
    return this.getDecimal('DEFAULT_GST_RATE', 18)
  }

  /**
   * Gone on purpose.
   *
   * A movement value used to be picked by whether the thing was an accessory
   * or an instrument, out of a setting nobody could see. The business states
   * it per unit on the demo inventory list now, so the list is the only
   * answer -- and where the list is silent, so is DIMS, loudly, rather than
   * printing a number it made up on a tax document.
   */

  /** Days a booking's return-by stops short of the case's statutory wall. */
  async returnBufferDays(): Promise<number> {
    return this.getNumber('RETURN_BUFFER_DAYS', 5)
  }

  /** How close to the statutory due date the system raises the return itself. */
  async autoReturnLeadDays(): Promise<number> {
    return this.getNumber('AUTO_RETURN_LEAD_DAYS', 10)
  }

  /** Whether a unit past its statutory limit in the field can still be booked. */
  async blockBookingPastStatutory(): Promise<boolean> {
    return this.getBoolean('BLOCK_BOOKING_PAST_STATUTORY', true)
  }

  /**
   * Screens kept out of the sidebar.
   *
   * The job is a handful of screens; the rest are reports and consoles that sat
   * beside them at the same weight and made the handful hard to find. Only the
   * optional ones can be hidden — the screens the work runs on, and Settings
   * itself, are never on this list whatever the row says.
   */
  async hiddenScreens(): Promise<string[]> {
    const raw = await this.get('HIDDEN_SCREENS', DEFAULT_HIDDEN_SCREENS.join(','))
    return raw
      .split(',')
      .map((k) => k.trim())
      .filter((k) => (HIDEABLE_SCREENS as readonly string[]).includes(k))
  }
}

/**
 * The screens a business can choose to do without. Everything else always shows.
 * `x1` was Ageing, which the Chase board took in (24-Sep-2026); a stored `x1`
 * is ignored rather than refused.
 */
export const HIDEABLE_SCREENS = ['x2', 'x3', 'x4', 's2', 's3', 's4'] as const
/*
 * Only the Audit log starts hidden.
 *
 * The look-up screens were all put away once, so the job's handful stood out.
 * Jorja asked for them back at the desk (24-Sep-2026: "show Where things are,
 * the Chase board, Bottlenecks and Docket history as well to Sales Admin"):
 * they are where the desk answers "where is it" and "who do I ring", and a
 * tool nobody can find is a tool nobody uses. The mailbox stays shown until
 * mail is wired -- it is the only place the words exist to be read. Settings
 * can still put any of them away.
 */
const ALWAYS_SHOWN: readonly string[] = ['x2', 'x3', 'x4', 's3', 's4']
export const DEFAULT_HIDDEN_SCREENS: readonly string[] = HIDEABLE_SCREENS.filter(
  (key) => !ALWAYS_SHOWN.includes(key),
)
