/**
 * A zip file, written by hand, because the audit needs one and a dependency is
 * a bigger thing to carry than sixty lines of format.
 *
 * "The most important piece of audits are all shipment documents per shipment."
 * That means somebody has to be able to take the papers for a movement — or for
 * forty movements — away in one file. Offering forty links and asking them to
 * click each one is not an answer; nor is a manifest that lists documents it
 * cannot hand over.
 *
 * Stored, not deflated. The papers are already PDFs and JPEGs, which compress
 * by a few per cent at best, so the only thing compression would buy here is a
 * dependency and a stream of edge cases. Every entry is written with method 0,
 * which every unzip implementation on earth reads.
 *
 * The format, for the next person: each entry gets a local header followed by
 * its bytes; the file ends with a central directory repeating those headers and
 * a record saying where the directory starts. Sizes and CRCs go in the headers
 * up front, which is why this takes buffers rather than streams — an audit
 * bundle is tens of megabytes, not gigabytes.
 */

export interface ZipEntry {
  /** The path inside the archive. Forward slashes, no leading slash. */
  readonly name: string
  readonly bytes: Buffer
  /** Modification time. Zip stores DOS time, which has two-second resolution. */
  readonly at?: Date
}

const CRC_TABLE = (() => {
  const table = new Int32Array(256)
  for (let i = 0; i < 256; i += 1) {
    let c = i
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[i] = c
  }
  return table
})()

function crc32(bytes: Buffer): number {
  let c = -1
  for (let i = 0; i < bytes.length; i += 1) c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8)
  return (c ^ -1) >>> 0
}

/** DOS date and time, which is what the format stores. */
function dosStamp(at: Date): { time: number; date: number } {
  const time = ((at.getHours() & 0x1f) << 11) | ((at.getMinutes() & 0x3f) << 5) | ((at.getSeconds() / 2) & 0x1f)
  const date = (((at.getFullYear() - 1980) & 0x7f) << 9) | (((at.getMonth() + 1) & 0x0f) << 5) | (at.getDate() & 0x1f)
  return { time, date }
}

/**
 * Names that survive being extracted.
 *
 * A challan number is `DEMO/016/26`, which is a path — three directories deep
 * on extraction, or a refusal on Windows. Separators and the characters Windows
 * refuses become dashes, and the rest is left alone so the name still reads.
 */
export function safeEntryName(name: string): string {
  return (
    name
      // Separators and the characters Windows refuses.
      .replace(/[/\\:*?"<>|]+/g, '-')
      // No traversal, and no run of dots left behind to make one.
      .replace(/\.{2,}/g, '')
      // Nothing leading: a name starting with a dash or a dot is a nuisance in
      // every shell and hidden in every file browser.
      .replace(/^[-.\s]+/, '')
      .replace(/\s+/g, ' ')
      .trim() || 'document'
  )
}

/**
 * A path inside the archive, sanitised segment by segment.
 *
 * Folders are worth keeping: an audit bundle with a directory per case is one
 * somebody can read at a glance, and one flat list of ninety files is not.
 * So the separator survives and everything either side of it is cleaned — which
 * is not the same as cleaning the whole string, because that turns a folder into
 * a dash and the structure is gone.
 */
export function safeEntryPath(path: string): string {
  const segments = path
    .split('/')
    .map((segment) => safeEntryName(segment))
    .filter((segment) => segment && segment !== 'document')
  return segments.length ? segments.join('/') : 'document'
}

/** Every entry, with duplicates numbered rather than silently overwriting. */
export function uniqueNames(entries: readonly ZipEntry[]): ZipEntry[] {
  const seen = new Map<string, number>()
  return entries.map((entry) => {
    const base = safeEntryPath(entry.name)
    const count = seen.get(base.toLowerCase()) ?? 0
    seen.set(base.toLowerCase(), count + 1)
    if (count === 0) return { ...entry, name: base }
    const dot = base.lastIndexOf('.')
    const stem = dot > 0 ? base.slice(0, dot) : base
    const ext = dot > 0 ? base.slice(dot) : ''
    return { ...entry, name: `${stem} (${count + 1})${ext}` }
  })
}

export function buildZip(input: readonly ZipEntry[]): Buffer {
  const entries = uniqueNames(input)
  const locals: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0

  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8')
    const crc = crc32(entry.bytes)
    const { time, date } = dosStamp(entry.at ?? new Date(1980, 0, 1))

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4) // version needed
    local.writeUInt16LE(0x0800, 6) // UTF-8 names
    local.writeUInt16LE(0, 8) // stored
    local.writeUInt16LE(time, 10)
    local.writeUInt16LE(date, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(entry.bytes.length, 18)
    local.writeUInt32LE(entry.bytes.length, 22)
    local.writeUInt16LE(name.length, 26)
    local.writeUInt16LE(0, 28) // no extra field
    locals.push(local, name, entry.bytes)

    const dir = Buffer.alloc(46)
    dir.writeUInt32LE(0x02014b50, 0)
    dir.writeUInt16LE(20, 4) // version made by
    dir.writeUInt16LE(20, 6) // version needed
    dir.writeUInt16LE(0x0800, 8)
    dir.writeUInt16LE(0, 10)
    dir.writeUInt16LE(time, 12)
    dir.writeUInt16LE(date, 14)
    dir.writeUInt32LE(crc, 16)
    dir.writeUInt32LE(entry.bytes.length, 20)
    dir.writeUInt32LE(entry.bytes.length, 24)
    dir.writeUInt16LE(name.length, 28)
    dir.writeUInt16LE(0, 30) // extra
    dir.writeUInt16LE(0, 32) // comment
    dir.writeUInt16LE(0, 34) // disk
    dir.writeUInt16LE(0, 36) // internal attrs
    dir.writeUInt32LE(0, 38) // external attrs
    dir.writeUInt32LE(offset, 42)
    central.push(dir, name)

    offset += local.length + name.length + entry.bytes.length
  }

  const directory = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(0, 4) // this disk
  end.writeUInt16LE(0, 6) // disk with the directory
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  end.writeUInt16LE(0, 20) // no comment

  return Buffer.concat([...locals, directory, end])
}
