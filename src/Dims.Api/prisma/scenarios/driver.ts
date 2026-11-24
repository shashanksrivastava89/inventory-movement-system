/**
 * Booting the real application, and refusing to point it anywhere dangerous.
 *
 * The scenario seed does not write rows. It drives the API the way a person
 * does — post a request, attach a paper, pass the review, approve, book the
 * pickup — so that every case it creates has the events, audit rows, generated
 * documents and notifications a real one has. A seed that reaches past the
 * services produces data the application could never have produced, and then
 * a screen breaks in UAT against data nobody can reproduce locally.
 *
 * The cost of driving the real thing is that it is the real thing, so the
 * first job here is making sure it is pointed at a database somebody is
 * allowed to fill with invented cases.
 */

import { ValidationPipe, type INestApplication } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import request from 'supertest'
import { AppModule } from '../../src/app.module'

/** Databases this may write to. Anything else is refused, whatever it is called. */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', 'db', 'db-test', 'host.docker.internal'])

export type Http = ReturnType<typeof request>

export interface Session {
  readonly app: INestApplication
  readonly http: Http
  close(): Promise<void>
}

/**
 * Refuses to run against anything but a local database.
 *
 * Not a warning and not a prompt. This file compiles into the same `dist/` the
 * API is deployed from, so it can in principle be started on a server with
 * production credentials in its environment; the only safe design is one where
 * that cannot do anything. A remote host is refused outright — there is no
 * flag to override it, because the legitimate version of "seed a remote
 * database with invented cases" does not exist.
 */
export function refuseUnlessLocal(): string {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('The scenario seed needs DATABASE_URL set.')

  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new Error('DATABASE_URL is not a valid connection string.')
  }

  if (!LOCAL_HOSTS.has(parsed.hostname)) {
    throw new Error(
      `Refused: the scenario seed only ever runs against a local database, and this one is at ` +
        `"${parsed.hostname}". It invents cases, draws challan numbers and sends notices; none of ` +
        `that belongs anywhere real.`,
    )
  }

  return decodeURIComponent(parsed.pathname.replace(/^\//, ''))
}

/**
 * Starts the application exactly as `main.ts` does, minus the listening socket.
 *
 * The global prefix and the validation pipe are part of the contract — a body
 * the pipe would reject is a body the seed should not be sending — so they are
 * mirrored here rather than skipped for convenience.
 */
export async function open(): Promise<Session> {
  // Nothing that runs on a clock should fire while a case is being built: an
  // ageing job moving a leg to OVERDUE halfway through would make the seed
  // produce something different on every run.
  process.env.DIMS_DISABLE_SCHEDULE = '1'

  const app = await NestFactory.create(AppModule, { logger: ['warn', 'error'] })
  app.setGlobalPrefix('api', { exclude: ['health', 'approve'] })
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
  await app.init()

  return {
    app,
    http: request(app.getHttpServer()),
    close: () => app.close(),
  }
}

/** Acts as a named person, the way Easy Auth does in production. */
export const as = (email: string) => ({ 'x-dims-dev-user': email })

/**
 * A POST that explains itself when it fails.
 *
 * Supertest's own failure is a status code and a body, which during a
 * forty-step seed tells you nothing about which step. This says what it was
 * doing, as a sentence, and includes the server's refusal — which is usually
 * the whole answer, since the API writes its refusals for the person who
 * pressed the button.
 */
export async function post<T = unknown>(
  http: Http,
  what: string,
  path: string,
  actor: string,
  body: Record<string, unknown> = {},
): Promise<T> {
  const response = await http.post(path).set(as(actor)).send(body)
  if (response.status >= 400) {
    const detail = (response.body as { message?: string; code?: string })
    throw new Error(
      `${what} failed (${response.status}${detail.code ? ` ${detail.code}` : ''}): ` +
        `${detail.message ?? JSON.stringify(response.body)}\n  POST ${path} as ${actor}`,
    )
  }
  return response.body as T
}

/** The same, for the one change the walk makes by PATCH: a reviewer's correction. */
export async function patch<T = unknown>(
  http: Http,
  what: string,
  path: string,
  actor: string,
  body: Record<string, unknown> = {},
): Promise<T> {
  const response = await http.patch(path).set(as(actor)).send(body)
  if (response.status >= 400) {
    const detail = response.body as { message?: string; code?: string }
    throw new Error(
      `${what} failed (${response.status}${detail.code ? ` ${detail.code}` : ''}): ` +
        `${detail.message ?? JSON.stringify(response.body)}
  PATCH ${path} as ${actor}`,
    )
  }
  return response.body as T
}

export async function get<T = unknown>(http: Http, what: string, path: string, actor: string): Promise<T> {
  const response = await http.get(path).set(as(actor))
  if (response.status >= 400) {
    throw new Error(`${what} failed (${response.status}): GET ${path} as ${actor}`)
  }
  return response.body as T
}

/**
 * Attaches a paper.
 *
 * The bytes are a plausible minimal PDF rather than an empty buffer: the
 * upload validator checks the content, and a viewer opening a zero-byte file
 * shows a blank pane, which is how six 14-byte probe files ended up looking
 * like a rendering bug during the last walk.
 */
export async function attach(
  http: Http,
  path: string,
  actor: string,
  documentTypeCode: string,
  fileName: string,
): Promise<{ id: string }> {
  const body = pdf(`${documentTypeCode} — scenario seed`)
  const response = await http
    .post(path)
    .set(as(actor))
    .field('documentTypeCode', documentTypeCode)
    .attach('file', body, { filename: fileName, contentType: 'application/pdf' })

  if (response.status >= 400) {
    const detail = response.body as { message?: string }
    throw new Error(`Attaching ${documentTypeCode} failed (${response.status}): ${detail.message ?? ''}`)
  }
  return response.body as { id: string }
}

/**
 * The e-way bill as the desk records it: the number and the portal's paper in
 * one act. Returns the paper, so the walk can put it in the envelope.
 */
export async function recordEwayBill(
  http: Http,
  legId: string,
  actor: string,
  ewayBillNumber: string,
): Promise<{ id: string }> {
  const response = await http
    .post(`/api/legs/${legId}/eway-bill`)
    .set(as(actor))
    .field('ewayBillNumber', ewayBillNumber)
    .attach('file', pdf(`E-way bill ${ewayBillNumber} — scenario seed`), {
      filename: `eway-${ewayBillNumber}.pdf`,
      contentType: 'application/pdf',
    })
  if (response.status >= 400) {
    const detail = response.body as { message?: string }
    throw new Error(`Recording the e-way bill failed (${response.status}): ${detail.message ?? ''}`)
  }
  return (response.body as { attachment: { id: string } }).attachment
}

/** A one-page PDF a viewer will actually render, built by hand to avoid a dependency. */
function pdf(title: string): Buffer {
  const text = title.replace(/[()\\]/g, ' ')
  const content = `BT /F1 14 Tf 60 760 Td (${text}) Tj ET`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]

  let out = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((body, i) => {
    offsets.push(out.length)
    out += `${i + 1} 0 obj\n${body}\nendobj\n`
  })

  const xref = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) out += `${String(offset).padStart(10, '0')} 00000 n \n`
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`

  return Buffer.from(out, 'latin1')
}
