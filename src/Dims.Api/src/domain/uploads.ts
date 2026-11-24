/**
 * Which files a person may attach.
 *
 * Judged on the type the browser sends *and* on the file's name, because
 * Windows routinely labels an Office file `application/octet-stream` when the
 * Office MIME registration is missing or the file came out of a zip or a
 * network share. The same spreadsheet was accepted at Master data — which
 * already fell back to the name — and refused at the request, by a message that
 * said "attach an Office document" while refusing one.
 */

const ACCEPTED_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/msword',
  'message/rfc822',
  'application/vnd.ms-outlook',
])

const ACCEPTED_EXTENSIONS = /\.(pdf|jpe?g|png|xlsx|xls|docx|doc|eml|msg)$/i

/** The `accept` list a file picker should offer — the same set, spelled for the browser. */
export const ACCEPTED_UPLOADS = '.pdf,.jpg,.jpeg,.png,.xlsx,.xls,.docx,.doc,.eml,.msg'

export function isAcceptedUpload(mimetype: string, fileName: string): boolean {
  if (ACCEPTED_TYPES.has(mimetype)) return true
  // A generic or missing type is not a verdict; the name decides.
  if (mimetype === 'application/octet-stream' || mimetype === '') return ACCEPTED_EXTENSIONS.test(fileName)
  return false
}

export const UPLOAD_REFUSED_MESSAGE = 'Attach a PDF, an image, an email, or a Word or Excel file.'

/**
 * The name a file actually had, recovered from the one multer hands over.
 *
 * Busboy decodes the filename in a multipart body as latin1, because that is
 * what RFC 7578 said before everyone settled on UTF-8. A browser sends UTF-8.
 * So every byte above 0x7F arrives as the wrong character, and a real
 * attachment in this system is filed as
 *
 *   Signed Sales Evaluation Agreement ç»å (4).png
 *
 * which is "签名" read one byte at a time. The bytes are all still there —
 * nothing was lost, it was just spelled wrong — so re-encoding as latin1 and
 * decoding as UTF-8 puts them back.
 *
 * The repair is attempted, never assumed. A name that was genuinely latin1 —
 * a French customer's `Dépôt.pdf` typed on a system that sent it that way —
 * would be mangled by an unconditional round trip, so the result is kept only
 * when it decodes cleanly *and* has fewer non-ASCII characters than it started
 * with. Mojibake is always longer than what it stands for: one character
 * becomes two or three. That asymmetry is what makes the guess safe.
 */
export function repairFileNameEncoding(raw: string): string {
  if (!/[\u0080-\u00FF]/.test(raw)) return raw

  const reread = Buffer.from(raw, 'latin1').toString('utf8')
  // U+FFFD is the replacement character: the bytes were not UTF-8 after all.
  if (reread.includes('\uFFFD')) return raw

  const nonAscii = (text: string) => [...text].filter((ch) => ch.charCodeAt(0) > 127).length
  return nonAscii(reread) < nonAscii(raw) ? reread : raw
}

/**
 * A filename safe to store, to put in a zip, and to send back in a header.
 *
 * Path segments go because a name is not a location: `../../etc/passwd` is a
 * filename as far as multipart is concerned, and `DEMO/016/26 challan.pdf` is
 * an ordinary thing for somebody to type. Control characters go because they
 * break every header they touch. The length is capped with the extension kept,
 * since a name is for a person and the extension is for their computer.
 */
export function normaliseFileName(raw: string): string {
  const repaired = repairFileNameEncoding(raw)
    .normalize('NFC')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/[\/]+/g, '-')
    .trim()

  const name = repaired || 'attachment'
  if (name.length <= MAX_FILE_NAME) return name

  const dot = name.lastIndexOf('.')
  const extension = dot > 0 && name.length - dot <= 12 ? name.slice(dot) : ''
  return name.slice(0, MAX_FILE_NAME - extension.length) + extension
}

/** Long enough for anything a person types, short enough for every filesystem. */
const MAX_FILE_NAME = 180

/**
 * A Content-Disposition that survives a name with an accent in it.
 *
 * Two spellings, which is not belt and braces but the actual specification:
 * `filename` is ASCII for old clients, `filename*` is RFC 5987 percent-encoded
 * UTF-8 for everything since about 2011. Sending only the first turns 签名.png
 * into ??.png on the way out — undoing the repair above at the last step.
 */
export function contentDisposition(kind: 'inline' | 'attachment', fileName: string): string {
  const name = normaliseFileName(fileName)
  const ascii = name.replace(/[^\x20-\x7E]/g, '_').replace(/["]/g, "'")
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`
}
