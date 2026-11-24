/**
 * Two instances, one of everything.
 *
 * Every scheduled job runs on a timer inside the API process, and the outbox
 * drains the same way. On one instance that is fine. On two it is two of
 * everything — two statutory alerts for the same case on the same day, two
 * chases to the same person, the same notice emailed twice — and the first
 * anybody hears of it is a customer, because nothing in the application
 * notices at all.
 *
 * So these tests are the only place that failure mode is visible: two
 * simulated instances, contending for real rows in a real database.
 */

import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { AppModule } from '../src/app.module'
import { AgeingJobs } from '../src/jobs/jobs.module'
import { JobRunnerService } from '../src/infrastructure/job-runner.service'
import { OutboxService } from '../src/infrastructure/outbox.service'
import { PrismaService } from '../src/infrastructure/prisma.service'
import { prisma } from './fixtures'

let app: INestApplication
let prismaService: PrismaService
let outbox: OutboxService

/** A second process, sharing the database and nothing else. */
const otherInstance = (of: PrismaService): JobRunnerService => {
  const runner = new JobRunnerService(of)
  Object.defineProperty(runner, 'holder', { value: 'another-instance', writable: false })
  return runner
}

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile()
  app = moduleRef.createNestApplication()
  await app.init()
  prismaService = app.get(PrismaService)
  outbox = app.get(OutboxService)
}, 60_000)

afterAll(async () => {
  await app?.close()
})

afterEach(async () => {
  await prisma.jobLease.deleteMany({ where: { name: { startsWith: 'test:' } } })
  await prisma.outboxMessage.deleteMany({ where: { messageType: 'TEST_ONCE' } })
})

describe('the lease', () => {
  it('is given to exactly one of two instances asking at the same time', async () => {
    const mine = app.get(JobRunnerService)
    const theirs = otherInstance(prismaService)

    const [a, b] = await Promise.all([mine.acquire('test:contended'), theirs.acquire('test:contended')])
    expect([a, b].filter(Boolean)).toHaveLength(1)
  })

  it('does not hand it out again while the holder still has it', async () => {
    const mine = app.get(JobRunnerService)
    const theirs = otherInstance(prismaService)

    expect(await mine.acquire('test:held')).toBe(true)
    expect(await theirs.acquire('test:held')).toBe(false)
  })

  /** The same instance asking twice is not contention; it is a re-entry. */
  it('lets the holder take its own lease again', async () => {
    const mine = app.get(JobRunnerService)
    expect(await mine.acquire('test:reentry')).toBe(true)
    expect(await mine.acquire('test:reentry')).toBe(true)
  })

  /**
   * An instance that crashes mid-run must not hold the lease for ever. It
   * lapses, and the next one takes it without anybody intervening.
   */
  it('passes to the next instance once a dead holder lapses', async () => {
    const theirs = otherInstance(prismaService)
    await theirs.acquire('test:lapsed', 50)
    await new Promise((resolve) => setTimeout(resolve, 120))

    expect(await app.get(JobRunnerService).acquire('test:lapsed')).toBe(true)
  })

  it('runs the work once and lets go, so the next tick can have it', async () => {
    const mine = app.get(JobRunnerService)
    let ran = 0
    const done = await mine.runExclusive('test:work', async () => {
      ran += 1
      return 'finished'
    })

    expect(done).toBe('finished')
    expect(ran).toBe(1)
    // Released on the way out: the next tick on any instance takes it.
    expect(await otherInstance(prismaService).acquire('test:work')).toBe(true)
  })

  it('tells the other instance it did not run, rather than pretending it did', async () => {
    const theirs = otherInstance(prismaService)
    await theirs.acquire('test:busy')

    let ran = 0
    const answer = await app.get(JobRunnerService).runExclusive('test:busy', async () => {
      ran += 1
    })

    expect(answer).toBeNull()
    expect(ran).toBe(0)
  })

  /** A failure releases the lease too, or one bad run wedges the job for good. */
  it('lets go after a failure, and says what happened', async () => {
    const mine = app.get(JobRunnerService)
    await expect(
      mine.runExclusive('test:failing', async () => {
        throw new Error('the database was asleep')
      }),
    ).rejects.toThrow('the database was asleep')

    const lease = await prisma.jobLease.findUnique({ where: { name: 'test:failing' } })
    expect(lease?.lastOutcome).toContain('the database was asleep')
    expect(await otherInstance(prismaService).acquire('test:failing')).toBe(true)
  })
})

describe('the outbox, drained by two instances', () => {
  /**
   * The seeded database has a long queue of real notices waiting, and a drain
   * takes the twenty-five oldest — so without this the test's own messages are
   * never reached and every assertion passes vacuously, which is how the first
   * version of this file "worked".
   *
   * Everything already queued is put out of reach for the duration and put
   * back afterwards. Nothing is deleted: those rows are somebody's evidence
   * that a notice was composed.
   */
  const parked: string[] = []
  const faraway = new Date(Date.now() + 24 * 60 * 60_000)

  beforeAll(async () => {
    const waiting = await prisma.outboxMessage.findMany({
      where: { status: { in: ['PENDING', 'PROCESSING'] } },
      select: { id: true },
    })
    parked.push(...waiting.map((row) => row.id))
    await prisma.outboxMessage.updateMany({
      where: { id: { in: parked } },
      data: { status: 'PENDING', availableAt: faraway, lockedAt: null, lockedBy: null },
    })
  }, 60_000)

  afterAll(async () => {
    await prisma.outboxMessage.updateMany({
      where: { id: { in: parked } },
      data: { availableAt: new Date() },
    })
  })

  /**
   * The failure this prevents: both instances read the same PENDING rows five
   * seconds apart, both call the handler, and somebody gets the same notice
   * twice. A claim inside one statement — `FOR UPDATE SKIP LOCKED` — is what
   * makes the second drainer walk past.
   */
  it('hands each message to exactly one drainer', async () => {
    const seen: string[] = []
    outbox.register('TEST_ONCE' as never, async (payload) => {
      seen.push(String((payload as { id: string }).id))
    })

    /*
     * Forty, which is more than one drainer takes in a batch of twenty-five —
     * so both of them have work and the claim is actually contended. Eight
     * would be claimed whole by whichever asked first, and the test would pass
     * without ever exercising the thing it is about.
     */
    const ids = Array.from({ length: 40 }, (_, at) => `m${String(at).padStart(2, '0')}`)
    await prisma.outboxMessage.createMany({
      data: ids.map((id) => ({ messageType: 'TEST_ONCE', payload: { id } })),
    })

    // Two drainers on one service is the same contention as two processes:
    // the claim is made by the database, not by the in-process flag.
    const second = new OutboxService(prismaService)
    second.register('TEST_ONCE' as never, async (payload) => {
      seen.push(String((payload as { id: string }).id))
    })

    await Promise.all([outbox.drain(), second.drain()])
    await Promise.all([outbox.drain(), second.drain()])

    expect([...seen].sort()).toEqual(ids)
    // Said plainly, because "no duplicates" is the whole claim.
    expect(new Set(seen).size).toBe(seen.length)
    const left = await prisma.outboxMessage.count({
      where: { messageType: 'TEST_ONCE', status: { not: 'SENT' } },
    })
    expect(left).toBe(0)
  })

  /**
   * A row left PROCESSING by an instance that stopped is not a failure
   * anybody can see — it simply never arrives — so it is the one state that
   * has to be swept rather than retried.
   */
  it('takes back a message abandoned by an instance that stopped', async () => {
    const orphan = await prisma.outboxMessage.create({
      data: {
        messageType: 'TEST_ONCE',
        payload: { id: 'abandoned' },
        status: 'PROCESSING',
        lockedAt: new Date(Date.now() - 5 * 60_000),
        lockedBy: 'an-instance-that-died',
      },
    })

    const seen: string[] = []
    outbox.register('TEST_ONCE' as never, async (payload) => {
      seen.push(String((payload as { id: string }).id))
    })
    await outbox.drain()

    expect(seen).toEqual(['abandoned'])
    const after = await prisma.outboxMessage.findUnique({ where: { id: orphan.id } })
    expect(after?.status).toBe('SENT')
    expect(after?.lockedBy).toBeNull()
  })

  it('leaves a freshly claimed message alone', async () => {
    await prisma.outboxMessage.create({
      data: {
        messageType: 'TEST_ONCE',
        payload: { id: 'in-hand' },
        status: 'PROCESSING',
        lockedAt: new Date(),
        lockedBy: 'the-other-instance',
      },
    })

    const seen: string[] = []
    outbox.register('TEST_ONCE' as never, async () => {
      seen.push('handled')
    })
    await outbox.drain()

    expect(seen).toEqual([])
  })
})

describe('an approval nobody has decided', () => {
  /**
   * REQ-2026-00110 waited thirty days. `escalateAfterHours: 48` only ever
   * added the delegate to the list of people *allowed* to act — nobody was
   * told, on day two or on day thirty.
   */
  const backdate = async (taskId: string, dueDaysAgo: number) => {
    await prisma.approvalTask.update({
      where: { id: taskId },
      data: { dueAt: new Date(Date.now() - dueDaysAgo * 24 * 60 * 60_000) },
    })
  }

  /**
   * A real pending task out of the seeded database, and a failure if there is
   * none — three of these tests used to `return` quietly when they found
   * nothing, which is a suite that reports green for doing nothing at all.
   */
  const overdueTask = async () => {
    const task = await prisma.approvalTask.findFirst({
      where: { status: 'PENDING' },
      select: { id: true, demoRequestId: true },
    })
    expect(task, 'the seeded database has no pending approval to chase').toBeTruthy()
    return task as { id: string; demoRequestId: string }
  }

  afterEach(async () => {
    await prisma.notificationLog.deleteMany({ where: { ruleCode: 'APPROVAL_OVERDUE' } })
  })

  it('is asked about again, and only once that day', async () => {
    const task = await overdueTask()
    await backdate(task.id, 6)

    const jobs = app.get(AgeingJobs)
    await jobs.chaseApprovals()
    const first = await prisma.notificationLog.count({
      where: { ruleCode: 'APPROVAL_OVERDUE', entityId: task.id },
    })
    expect(first).toBe(1)

    // An hourly job noticing the same overdue task twenty-four times a day is
    // a job that gets filtered to a folder.
    await jobs.chaseApprovals()
    const second = await prisma.notificationLog.count({
      where: { ruleCode: 'APPROVAL_OVERDUE', entityId: task.id },
    })
    expect(second).toBe(1)
  }, 30_000)

  it('widens who is told as the days pass', async () => {
    const task = await overdueTask()
    await backdate(task.id, 6)

    await app.get(AgeingJobs).chaseApprovals()
    const logged = await prisma.notificationLog.findFirst({
      where: { ruleCode: 'APPROVAL_OVERDUE', entityId: task.id },
      select: { recipients: true },
    })
    expect(logged?.recipients).toBe('APPROVER, DELEGATE, SALES_ADMIN')
  }, 30_000)

  it('leaves a task that is not yet due alone', async () => {
    const task = await overdueTask()
    await prisma.approvalTask.update({
      where: { id: task.id },
      data: { dueAt: new Date(Date.now() + 24 * 60 * 60_000) },
    })

    await app.get(AgeingJobs).chaseApprovals()
    const logged = await prisma.notificationLog.count({
      where: { ruleCode: 'APPROVAL_OVERDUE', entityId: task.id },
    })
    expect(logged).toBe(0)
  }, 30_000)
})
