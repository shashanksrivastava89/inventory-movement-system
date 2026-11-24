/**
 * Naming a stage instead of hunting for one.
 *
 * Three specs used to open "the first SUBMITTED request" and one of them
 * skipped when that request happened to have nothing worth typing. Both are
 * the same fault: the spec was describing the database it found rather than
 * the situation it meant to test, so what it proved changed from run to run
 * and a green suite meant nothing in particular.
 *
 * `npm run seed:scenarios:test` makes one case resting at every stage of a
 * booking and writes what it made to `scenarios.json`. A spec asks for a
 * stage - "the one waiting for a review" - and gets a reference that means the
 * same thing on every machine.
 *
 * When the answer is missing the spec **fails**, with the command to run. A
 * suite that skips its best assertions is worse than one that fails, because
 * nobody reads a green run.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, type Page } from '@playwright/test'
import { PEOPLE, type Persona, visit } from './personas'

export interface ScenarioRow {
  readonly id: string
  readonly shows: string
  readonly persona: Persona
  readonly stop: string
  readonly requestId: string
  readonly requestRef: string
  readonly caseId: string | null
  readonly caseRef: string | null
  readonly legId: string | null
  readonly returnLegId: string | null
  readonly taskId: string | null
  /** More time asked for on it — S26 and S27. */
  readonly extensionId: string | null
  readonly challanNumber: string | null
  readonly returnChallanNumber: string | null
  readonly instrument: string
  readonly serialNumber: string
  readonly owner: string
  readonly openAs: string
}

const SEED_COMMAND = [
  '  docker compose up -d db-test',
  '  npm run db:test:reset',
  '  npm --prefix src/Dims.Api run seed:scenarios:test -- --stable',
].join('\n')

const CATALOGUE: readonly ScenarioRow[] = (() => {
  const file = join(__dirname, '..', 'scenarios.json')
  try {
    return (JSON.parse(readFileSync(file, 'utf8')) as { rows: ScenarioRow[] }).rows
  } catch {
    throw new Error(`No ${file}. Seed the scenarios first:\n\n${SEED_COMMAND}\n`)
  }
})()

/** The case resting at a named stage. Throws rather than returning nothing. */
export function at(stop: string): ScenarioRow {
  const row = CATALOGUE.find((one) => one.stop === stop)
  if (!row) {
    throw new Error(
      `No scenario rests at "${stop}". ${CATALOGUE.length} were seeded: ` +
        `${CATALOGUE.map((one) => one.stop).join(', ')}.\n\n${SEED_COMMAND}\n`,
    )
  }
  return row
}

export function scenario(id: string): ScenarioRow {
  const row = CATALOGUE.find((one) => one.id === id)
  if (!row) throw new Error(`No scenario called ${id}. Seeded: ${CATALOGUE.map((one) => one.id).join(', ')}.`)
  return row
}

/** Everything seeded, for a spec that walks the lot. */
export function every(): readonly ScenarioRow[] {
  return CATALOGUE
}

/** Which of our people this row belongs to, as a persona the visit helper knows. */
export function whose(row: ScenarioRow): Persona {
  const found = (Object.keys(PEOPLE) as Persona[]).find((who) => PEOPLE[who] === row.openAs)
  if (!found) throw new Error(`${row.id} is owned by ${row.openAs}, who is not one of the test personas.`)
  return found
}

/**
 * The database still holds what the file says it does.
 *
 * `scenarios.json` is committed and the test database lives in tmpfs, so the
 * two drift apart the moment somebody restarts Docker. Left alone that shows
 * up as a screen full of "not found" and half an hour working out why. This
 * says the one thing worth saying instead.
 */
export async function seeded(page: Page, row: ScenarioRow): Promise<void> {
  const response = await page.request.get(`/api/requests/${row.requestId}`, {
    headers: { 'x-dims-dev-user': row.openAs },
    failOnStatusCode: false,
  })
  expect(
    response.status(),
    `${row.id} (${row.requestRef}) is not in this database. Seed it:\n\n${SEED_COMMAND}\n`,
  ).toBeLessThan(400)
}

/**
 * Open a seeded case on a screen, as somebody.
 *
 * The persona is named rather than taken from the case, because whose screen
 * this is belongs to the screen and not to the booking: a movement is the
 * desk's page whoever raised the request. Taking it from the owner sent three
 * specs to the requestor's sidebar looking for the desk's buttons.
 */
export async function open(
  page: Page,
  who: Persona,
  row: ScenarioRow,
  path: (row: ScenarioRow) => string,
): Promise<void> {
  await seeded(page, row)
  await visit(page, who, path(row))
}
