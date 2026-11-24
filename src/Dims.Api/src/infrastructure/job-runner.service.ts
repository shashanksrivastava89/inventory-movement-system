/**
 * One instance runs the job. The other one does not.
 *
 * Every scheduled job runs on a timer inside the API process. On one instance
 * that is fine; on two it is two of everything — two statutory alerts for the
 * same case on the same day, two chases to the same person, two auto-returns
 * racing to raise one leg. Invisible until the day somebody scales out, which
 * is precisely why it would first be noticed by a customer getting the same
 * email twice.
 *
 * ## Why a row and not an advisory lock
 *
 * A PostgreSQL session advisory lock is held by a *connection*, and Prisma
 * pools connections: the lock is released when the connection goes back to the
 * pool, which is not the lifetime of a job. A row with an expiry is held by
 * whoever last wrote it, for exactly as long as they keep saying so.
 *
 * ## Why an expiry and not a flag
 *
 * A holder that crashes mid-run must not hold the lease for ever. It is
 * heartbeated while the work runs and lapses shortly after the process stops,
 * so the next instance takes it without anybody intervening.
 */

import { Injectable, Logger } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import { PrismaService } from './prisma.service'

/** How long a lease lives before it lapses, and how often it is renewed. */
export const LEASE_MS = 60_000
const HEARTBEAT_MS = Math.floor(LEASE_MS / 3)

@Injectable()
export class JobRunnerService {
  private readonly logger = new Logger(JobRunnerService.name)

  /**
   * Who this process is.
   *
   * App Service gives every instance a `WEBSITE_INSTANCE_ID`, which makes a
   * log line say something useful. Elsewhere a random id per process, which is
   * all the lease actually needs.
   */
  readonly holder = process.env['WEBSITE_INSTANCE_ID'] ?? randomUUID()

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Take the lease for `name`, or return false because somebody else has it.
   *
   * One statement, so there is no window between checking and taking: the
   * insert is attempted, and on conflict it is only updated when the existing
   * lease has lapsed or is already ours. `RETURNING` tells us which happened.
   */
  async acquire(name: string, ttlMs: number = LEASE_MS): Promise<boolean> {
    const until = new Date(Date.now() + ttlMs)
    const taken = await this.prisma.$queryRaw<{ name: string }[]>`
      INSERT INTO "JobLease" ("name", "holder", "acquiredAt", "expiresAt")
      VALUES (${name}, ${this.holder}, now(), ${until})
      ON CONFLICT ("name") DO UPDATE
        SET "holder" = EXCLUDED."holder",
            "acquiredAt" = now(),
            "expiresAt" = EXCLUDED."expiresAt"
      WHERE "JobLease"."expiresAt" < now() OR "JobLease"."holder" = EXCLUDED."holder"
      RETURNING "name"
    `
    return taken.length > 0
  }

  /** Say we are still here. Silent when the lease has been taken from us. */
  async renew(name: string, ttlMs: number = LEASE_MS): Promise<void> {
    await this.prisma.jobLease.updateMany({
      where: { name, holder: this.holder },
      data: { expiresAt: new Date(Date.now() + ttlMs) },
    })
  }

  /** Let it go, so the next tick on any instance can pick it up immediately. */
  async release(name: string, outcome: string): Promise<void> {
    await this.prisma.jobLease.updateMany({
      where: { name, holder: this.holder },
      data: { expiresAt: new Date(0), lastRunAt: new Date(), lastOutcome: outcome.slice(0, 200) },
    })
  }

  /**
   * Run `work` if this instance can have the lease, and not at all otherwise.
   *
   * Returns null when somebody else is running it, which is a normal answer
   * and not a failure — the caller is a timer, and the next tick will try
   * again.
   */
  async runExclusive<T>(name: string, work: () => Promise<T>, ttlMs: number = LEASE_MS): Promise<T | null> {
    if (!(await this.acquire(name, ttlMs))) return null

    const beat = setInterval(() => {
      void this.renew(name, ttlMs).catch(() => undefined)
    }, HEARTBEAT_MS)
    // A heartbeat must never be the thing that keeps the process alive.
    beat.unref?.()

    const started = Date.now()
    try {
      const result = await work()
      await this.release(name, `ok in ${Date.now() - started}ms`)
      return result
    } catch (error) {
      const said = (error as Error).message
      await this.release(name, `failed: ${said}`)
      this.logger.error(`${name} failed after ${Date.now() - started}ms: ${said}`)
      throw error
    } finally {
      clearInterval(beat)
    }
  }

  /** What each job last did, for the Settings screen and for a support call. */
  async leases(): Promise<{ name: string; holder: string; lastRunAt: Date | null; lastOutcome: string | null }[]> {
    return this.prisma.jobLease.findMany({
      orderBy: { name: 'asc' },
      select: { name: true, holder: true, lastRunAt: true, lastOutcome: true },
    })
  }
}
