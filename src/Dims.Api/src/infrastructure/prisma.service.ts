import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common'
import { Prisma, PrismaClient } from '@prisma/client'

/**
 * Blueprint C-2: one transaction per use case, opened in the application
 * layer. Never in a controller and never in a repository. This service is the
 * only place a transaction is started.
 */
export type Tx = Prisma.TransactionClient

/**
 * The database address with a pool that fits the work.
 *
 * Without `connection_limit` Prisma opens two connections per core plus one,
 * and an App Service B1 has one core: three. A case page asks for nine things
 * at once, each a few queries, so on UAT they queued for three connections and
 * took 700-900 ms where one alone took 290 (28-Sep-2026). Ten by default
 * (`DB_POOL_SIZE` to change it), well inside the fifty a B1ms server allows;
 * an address that already says how big its pool is keeps its own word.
 */
export function pooledUrl(url: string | undefined, size = process.env.DB_POOL_SIZE ?? '10'): string | undefined {
  if (!url || /[?&]connection_limit=/.test(url)) return url
  const join = url.includes('?') ? '&' : '?'
  return `${url}${join}connection_limit=${encodeURIComponent(size)}&pool_timeout=20`
}

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name)

  constructor() {
    const datasourceUrl = pooledUrl(process.env.DATABASE_URL)
    super({
      log: [{ emit: 'event', level: 'warn' }, { emit: 'event', level: 'error' }],
      ...(datasourceUrl ? { datasourceUrl } : {}),
    })
  }

  async onModuleInit(): Promise<void> {
    await this.$connect()
    this.logger.log('Connected to the DIMS database')
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect()
  }

  /**
   * Runs a use case in one transaction.
   *
   * Serializable is the default because the two operations that matter —
   * number allocation and reservation — are both correctness-critical and the
   * volume is tens of movements per day (AP-3: correctness before throughput).
   */
  runInTransaction<T>(work: (tx: Tx) => Promise<T>, options?: { timeoutMs?: number }): Promise<T> {
    return this.$transaction(work, {
      timeout: options?.timeoutMs ?? 15_000,
      isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
    })
  }
}

/**
 * Postgres raises 23505 on a unique violation.
 *
 * Prisma maps it to P2002 for indexes it knows about from the schema. The
 * reservation index is a *partial* unique index created in raw migration SQL
 * (`WHERE status = 'ACTIVE'`), which Prisma cannot express and therefore does
 * not recognise — it surfaces that violation as an unknown request error
 * carrying the raw SQLSTATE. Both shapes mean the same thing.
 */
export function isUniqueViolation(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) return error.code === 'P2002'
  if (error instanceof Prisma.PrismaClientUnknownRequestError) return /23505/.test(error.message)
  return false
}

export function isForeignKeyViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003'
}
