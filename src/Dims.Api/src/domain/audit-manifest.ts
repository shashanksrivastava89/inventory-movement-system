/**
 * The manifest an audit reads, and there are two audits.
 *
 * They want different things from the same movements, which is why this builds
 * three tables rather than one wide one:
 *
 *  - **Logistics** is the external question. How long was it out of the
 *    warehouse, when did it go, when did it come back, where did it get taken,
 *    who carried it, under which challan and which e-way bill. Nobody outside
 *    Acme is asking why the demo happened; they are asking whether the goods
 *    that left under a challan came back, and when.
 *
 *  - **Instruments** is the internal question. Which unit, to which customer,
 *    for what purpose, asked for by whom, installed when, de-installed when,
 *    against which service call — the usage story, one row per journey.
 *
 *  - **Documents** is the evidence for both. Every file in the bundle with its
 *    hash, so what was handed over can be checked against what the system holds.
 *
 * Pure and total: a leg with nothing recorded produces a row full of blanks
 * rather than being dropped, because "we have no delivery date for this one" is
 * itself an audit finding and silently omitting the row hides it.
 */

import { unitNumberWord } from './unit-label'

const DAY_MS = 24 * 60 * 60 * 1000

export interface ManifestLeg {
  readonly legId: string
  readonly challanNumber: string | null
  readonly challanDate: Date | null
  readonly direction: 'FORWARD' | 'RETURN'
  readonly legSequence: number
  readonly status: string
  readonly from: string
  readonly to: string
  readonly toCity: string | null
  readonly carrierCode: string | null
  readonly awbNumber: string | null
  readonly ewayBillNumber: string | null
  readonly movementValue: string | null
  readonly dispatchedAt: Date | null
  readonly deliveredAt: Date | null
  readonly installedAt: Date | null
  readonly deInstalledAt: Date | null
  readonly releasedAt: Date | null
  readonly grnRecordedAt: Date | null
  readonly cancelledAt: Date | null
  readonly serviceCaseNumber: string | null
  readonly papers: readonly ManifestPaper[]
}

export interface ManifestPaper {
  readonly label: string
  readonly fileName: string
  readonly sizeBytes: number
  readonly sha256: string
  readonly uploadedAt: Date | null
  /** True for the challan, which is generated rather than uploaded. */
  readonly generated: boolean
}

export interface ManifestCase {
  readonly caseRef: string
  readonly caseStatus: string
  readonly instrument: string
  readonly serialNumber: string | null
  readonly assetNumber: string | null
  /** DIMS's own number: the one name a unit added in DIMS without a serial has. */
  readonly unitNumber?: number | null | undefined
  readonly customer: string | null
  readonly requestor: string
  readonly division: string
  readonly purpose: string
  readonly firstDispatchedAt: Date | null
  readonly grnAt: Date | null
  readonly statutoryLimitDays: number
  readonly legs: readonly ManifestLeg[]
}

/** An ISO timestamp, or blank. Never a guess. */
function stamp(at: Date | null | undefined): string {
  return at ? at.toISOString() : ''
}

function days(from: Date | null, to: Date | null): number | '' {
  if (!from || !to) return ''
  return Math.max(0, Math.round((to.getTime() - from.getTime()) / DAY_MS))
}

/**
 * Every place the instrument was taken, in the order it went.
 *
 * The forward legs are the journey; a return leg goes home and adds nothing to
 * the itinerary. Deduplicated consecutively, because two legs from the same site
 * is one place visited twice in a row, not two places.
 */
export function itinerary(legs: readonly ManifestLeg[]): string {
  const stops: string[] = []
  for (const leg of [...legs].sort((a, b) => a.legSequence - b.legSequence)) {
    if (leg.direction !== 'FORWARD') continue
    const where = leg.toCity ? `${leg.to}, ${leg.toCity}` : leg.to
    if (stops[stops.length - 1] !== where) stops.push(where)
  }
  return stops.join(' → ')
}

export interface ManifestTables {
  readonly logistics: readonly (string | number)[][]
  readonly instruments: readonly (string | number)[][]
  readonly documents: readonly (string | number)[][]
}

export const LOGISTICS_HEADERS = [
  'Challan',
  'Case',
  'Direction',
  'Leg',
  'Status',
  'From',
  'To',
  'City',
  'Carrier',
  'Waybill',
  'E-way bill',
  'Taxable value',
  'Challan issued',
  'Dispatched',
  'Delivered',
  'Days in transit',
  'Received back at Chennai',
  'Days out of the warehouse',
  'Cancelled',
] as const

export const INSTRUMENT_HEADERS = [
  'Case',
  'Case status',
  'Instrument',
  'Serial',
  'Asset number',
  'DIMS unit',
  'Customer',
  'Requested by',
  'Division',
  'Purpose',
  'Places visited',
  'First left Chennai',
  'Installed',
  'De-installed',
  'Released by the holder',
  'Back at Chennai',
  'Days on the statutory clock',
  'Statutory limit (days)',
  'Days installed and in use',
  'Service call',
  'Movements',
  'Papers',
] as const

export const DOCUMENT_HEADERS = [
  'Challan',
  'Case',
  'Direction',
  'Document',
  'File',
  'Bytes',
  'SHA-256',
  'Recorded',
  'Origin',
] as const

/**
 * The three tables, from the cases in the window.
 *
 * `now` is passed rather than read so the same input always produces the same
 * workbook — an export that changes because it was run twice is not evidence.
 */
export function auditManifest(cases: readonly ManifestCase[], now: Date): ManifestTables {
  const logistics: (string | number)[][] = []
  const instruments: (string | number)[][] = []
  const documents: (string | number)[][] = []

  for (const demoCase of [...cases].sort((a, b) => a.caseRef.localeCompare(b.caseRef))) {
    for (const leg of [...demoCase.legs].sort((a, b) => a.legSequence - b.legSequence)) {
      logistics.push([
        leg.challanNumber ?? '',
        demoCase.caseRef,
        leg.direction,
        leg.legSequence,
        leg.status,
        leg.from,
        leg.to,
        leg.toCity ?? '',
        leg.carrierCode ?? '',
        leg.awbNumber ?? '',
        leg.ewayBillNumber ?? '',
        leg.movementValue ?? '',
        stamp(leg.challanDate),
        stamp(leg.dispatchedAt),
        stamp(leg.deliveredAt),
        days(leg.dispatchedAt, leg.deliveredAt),
        stamp(leg.grnRecordedAt),
        /**
         * The whole time out of Acme's hands, on every row of the journey.
         *
         * Repeated per leg on purpose: an external auditor filtering this sheet
         * to one challan should still see how long that consignment's journey
         * kept the goods away, without having to join to another sheet.
         */
        days(demoCase.firstDispatchedAt, demoCase.grnAt ?? now),
        stamp(leg.cancelledAt),
      ])

      for (const paper of leg.papers) {
        documents.push([
          leg.challanNumber ?? '',
          demoCase.caseRef,
          leg.direction,
          paper.label,
          paper.fileName,
          paper.sizeBytes,
          paper.sha256,
          stamp(paper.uploadedAt),
          paper.generated ? 'Generated by DIMS' : 'Uploaded',
        ])
      }
    }

    const forward = demoCase.legs.filter((l) => l.direction === 'FORWARD')
    const installed = forward.map((l) => l.installedAt).filter((d): d is Date => !!d)[0] ?? null
    const finished =
      forward.map((l) => l.deInstalledAt ?? l.releasedAt).filter((d): d is Date => !!d).slice(-1)[0] ?? null

    instruments.push([
      demoCase.caseRef,
      demoCase.caseStatus,
      demoCase.instrument,
      demoCase.serialNumber ?? '',
      demoCase.assetNumber ?? '',
      demoCase.unitNumber ? unitNumberWord(demoCase.unitNumber) : '',
      demoCase.customer ?? '',
      demoCase.requestor,
      demoCase.division,
      demoCase.purpose,
      itinerary(demoCase.legs),
      stamp(demoCase.firstDispatchedAt),
      stamp(installed),
      stamp(forward.map((l) => l.deInstalledAt).filter((d): d is Date => !!d)[0] ?? null),
      stamp(forward.map((l) => l.releasedAt).filter((d): d is Date => !!d).slice(-1)[0] ?? null),
      stamp(demoCase.grnAt),
      days(demoCase.firstDispatchedAt, demoCase.grnAt ?? now),
      demoCase.statutoryLimitDays,
      days(installed, finished ?? (demoCase.grnAt ? demoCase.grnAt : now)),
      forward.map((l) => l.serviceCaseNumber).filter(Boolean).join(', '),
      demoCase.legs.length,
      demoCase.legs.reduce((n, l) => n + l.papers.length, 0),
    ])
  }

  return { logistics, instruments, documents }
}
