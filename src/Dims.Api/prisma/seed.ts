/**
 * Reference and master data.
 *
 * Everything here comes from a source file the business supplied, not from
 * invention:
 *
 *   Categories, durations, approvers  Demo Workflow Chart + SOP QP-MKT-001
 *   Document types                    Demo Request Form (MKT-QR-01 Rev 1.0)
 *   Assets                            Demo Inventory list - Assets Fin.xlsx
 *   Customers                         SAP customer general data extract
 *   Origin warehouse, carrier code    Pickup request form (Blue Dart)
 *   Challan template                  Updated Delivery Challan Format.xls
 *
 * Business rules are data, not code (AP-2), so all of this is seeded rather
 * than hardcoded in services. Re-running is safe: every write is an upsert.
 */

import { cleanText, splitCityLocality } from '../src/domain/text-clean'
import { categoryFromWord, normaliseSerial, splitDuplicateUnits } from '../src/domain/demo-inventory-sheet'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { matrixRowKey, readMatrixRow, type MatrixRow } from '../src/domain/approval-matrix-sheet'
import { applyMatrixRows, currentMatrix } from '../src/imports/approval-matrix.dataset'
import { readSheetRows } from '../src/imports/workbook'
import { PrismaClient, type Prisma } from '@prisma/client'

const prisma = new PrismaClient()
const SEED_DIR = join(__dirname, '..', '..', '..', 'seed')

interface AssetRow {
  /** Finance's, not the register's: the stable key a re-seed matches on. */
  asset: string
  cat: string
  desc: string
  serial: string
  /** Finance's spelling of the serial, kept so the two can be tied together. */
  serialRaw: string
  plant: string
  acq: number
  nbv: number
  div: 'LSG' | 'CDG'
  /** Accessories, Instrument or Software, from the business's own list. */
  category?: string
  hsn?: string | null
  /** The IGST rate. Intra-state splits it in half at challan time. */
  gst?: number | null
  /** What this unit moves at. The list decides; nothing else does. */
  move?: number
}

/** One line of the approval matrix's requester column. */
interface PersonRow {
  email: string
  name: string
  division: 'LSG' | 'CDG' | null
  team: string | null
  region: string | null
}

interface CustomerRow {
  code: string
  name: string
  city: string
  /** SAP two-letter state, e.g. MH. Never a GST code. */
  state: string
  /** GST numeric state code, already translated by the converter. */
  stateCode: string
  gst: string
  gstStatus: string
  email: string
  street: string
  pin: string
  pan: string
  accountGroup: string
}

function readSeed<T>(file: string): T[] {
  return JSON.parse(readFileSync(join(SEED_DIR, file), 'utf8')) as T[]
}

function chunked<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

/**
 * The register appends the catalogue number to some descriptions, and the
 * extract brings its own damage: `THERMAL CYCLER Z902` is CSV
 * escaping that nobody unescaped, and `CELLSEQÂ¿¢` was `CELLSEQ™`. Both reached
 * the catalogue and both were read by people.
 */
function cleanDescription(description: string): string {
  return cleanText(description.replace(/\(\d+\)$/, ''))
}

/** Finance sends serials with leading zeros; the business uses them stripped. */
async function seedLocations() {
  // The anchor for the whole forward/return rule. The source pickup form
  // carries two conflicting PIN codes for this address, 600067 and 600017;
  // 600067 is the one on the address line and is used here.
  const chennai = await prisma.location.upsert({
    where: { code: 'CHN-DEMO' },
    update: {},
    create: {
      code: 'CHN-DEMO',
      name: 'Acme Life Sciences India Pvt Ltd — Chennai demo room',
      type: 'WAREHOUSE',
      addressLines: 'Door No. 116, Devaneri Village Road, Sholavaram Village',
      city: 'Chennai',
      state: 'Tamil Nadu',
      stateCode: '33',
      pincode: '600067',
      gstin: '33ZZPCZ3594F1ZQ',
      contactName: 'Murugan',
      contactPhone: '+91 9000000003',
      isOriginWarehouse: true,
      carrierClientCode: 'GGN835413',
    },
  })

  /*
   * What the Chennai office letterhead says
   * (`master-data/letterhead/Chennai_Office_Letterhead_v1_2026-09-24.docx`,
   * read off its header picture), so a delivery challan prints it. Bootstrap
   * only: a field Master data has changed is left as it is.
   */
  const LETTERHEAD: Record<string, string> = {
    legalName: 'Acme Life Sciences (India) Private Limited',
    legalNote: 'A wholly owned subsidiary',
    phone: '+91-44-30011242',
    salesEmail: 'sales.india@example.com',
    supportPhones: '1800-103-1224, 09873177477',
    website: 'www.example.com',
    cin: 'U00000XX2000PTC000001',
    drugLicence: '1755/TVR/20B, 1740/TVR/21B DT: 05/12/2014',
    certification: 'ISO 9001:2015 · TÜV Rheinland · ID 9000000004',
    // Printed under "Issuer of Delivery Challan": the letterhead's company, until Master data says otherwise.
    challanIssuerName: 'Acme Life Sciences (India) Private Limited',
  }
  for (const [field, value] of Object.entries(LETTERHEAD)) {
    await prisma.location.updateMany({ where: { code: 'CHN-DEMO', [field]: null }, data: { [field]: value } })
  }
  // The street as the letterhead spells it, where nobody has corrected the one first seeded.
  await prisma.location.updateMany({
    where: { code: 'CHN-DEMO', addressLines: 'No 116, Devaneri Village Road, Sholavaram' },
    data: { addressLines: 'Door No. 116, Devaneri Village Road, Sholavaram Village' },
  })

  for (const office of [
    { code: 'GGN-OFF', name: 'Acme Gurgaon office', city: 'Gurgaon', state: 'Haryana', stateCode: '06' },
    { code: 'MUM-OFF', name: 'Acme Regional Office, Mumbai', city: 'Mumbai', state: 'Maharashtra', stateCode: '27' },
  ]) {
    await prisma.location.upsert({
      where: { code: office.code },
      update: {},
      create: { ...office, type: 'REGIONAL_OFFICE', addressLines: office.name },
    })
  }

  return chennai
}

async function seedDocumentTypes() {
  // The dropdown lists on the Demo Request Form, plus the papers the workflow
  // chart names as required.
  const types = [
    ['AUTH_FORM', 'Returnable Demo Authorisation Form (SCM-QR-011)', 10],
    ['SALES_EVAL_AGREEMENT', 'Signed Sales Evaluation Agreement', 20],
    ['TENDER_DOCUMENT', 'Tender document', 30],
    ['CUSTOMER_REQUEST', 'Customer request — email or letter', 40],
    ['CHANNEL_PARTNER_LETTER', 'Channel Partner Declaration Letter', 50],
    ['SERVICEMAX_CASE', 'ServiceMax case number', 60],
    ['CUSTOMER_RRC_PO', 'Customer RRC or PO copy', 70],
    ['FSR_DEINSTALL', 'Field service report for the de-installation', 80],
    ['CUSTOMER_FEEDBACK', 'Customer feedback form', 90],
    ['CARRIER_PICKUP_REQUEST', 'Completed carrier pickup request', 100],
    ['SIGNED_CHALLAN', 'Signed Delivery Challan', 110],
    // The papers that come back from outside DIMS. The pickup is booked with the
    // carrier and the e-way bill is raised on the government portal; both return
    // a document that has to travel with the box, so Sales Admin uploads them
    // into the docket rather than the system pretending it drew them.
    ['WAYBILL_SLIP', 'Carrier waybill slip (the pickup response)', 120],
    // One paper since 23-Sep-2026: the portal's bill with Part B, recorded with
    // its number. The copy is kept for papers filed under it before.
    ['EWAY_BILL_COPY', 'E-way bill copy (filed before Part B)', 130],
    ['EWAY_BILL_PART_B', 'E-way bill (with Part B)', 135],
    // Optional proof against a movement, for the day somebody disputes it.
    ['DISPATCH_EVIDENCE', 'Dispatch evidence', 140],
    ['DELIVERY_EVIDENCE', 'Delivery evidence', 150],
  ] as const

  for (const [code, label, sortOrder] of types) {
    await prisma.documentType.upsert({ where: { code }, update: { label }, create: { code, label, sortOrder } })
  }
}

async function seedCategories() {
  // Durations from the Demo Workflow Chart's "Allowed Duration" block and from
  // SOP QP-MKT-001.
  //
  // Every purpose counts its demo from installation. The allowance is the
  // length of a demo, and a demo begins when the instrument is working at the
  // customer — not when it left Chennai, which is what the statutory clock
  // measures. Category A said so first; the rest were counting shipping days
  // against a demo window and reading a fortnight short.
  const categories: Prisma.CategoryMasterCreateInput[] = [
    {
      categoryCode: 'A', name: 'Sales — Evaluation', sortOrder: 1, orderType: 'ZDEM',
      legMaxDurationDays: 90, legAgeingBasis: 'INSTALLATION', requiresEvaluationAgreement: true,
      requiresInstallationCase: true, approverRoleKey: 'BUSINESS_HEAD',
      closureEvidenceKeys: ['FSR_DEINSTALL'],
    },
    {
      categoryCode: 'B', name: 'Sales — Demo / Trunk Stock', sortOrder: 2, orderType: 'ZDEM',
      legMaxDurationDays: 45, legAgeingBasis: 'INSTALLATION', approverRoleKey: 'BUSINESS_HEAD',
      requiresInstallationCase: false,
      closureEvidenceKeys: ['FSR_DEINSTALL'],
    },
    {
      categoryCode: 'C', name: 'Service — Stand-by', sortOrder: 3, orderType: 'ZSTB',
      legMaxDurationDays: 90, legAgeingBasis: 'INSTALLATION', approverRoleKey: 'SERVICE_HEAD',
      // The case log is for the four purposes Jorja named: A, C, G and H.
      requiresInstallationCase: true,
      closureEvidenceKeys: ['FSR_DEINSTALL'],
    },
    {
      // "Regulatory = No TAT" on the workflow chart. The leg clock is off; the
      // case clock still runs, because 180 days is GST law, not SOP.
      categoryCode: 'D', name: 'Regulatory', sortOrder: 4, orderType: 'ZREG',
      legMaxDurationDays: null, legAgeingBasis: 'INSTALLATION', excludeFromLegEscalation: true,
      approverRoleKey: 'RAQA_MANAGER', requiresInstallationCase: false,
    },
    {
      categoryCode: 'E', name: 'Internal Training / Internal Usage', sortOrder: 5, orderType: 'ZINT',
      legMaxDurationDays: 45, legAgeingBasis: 'INSTALLATION', approverRoleKey: 'BUSINESS_HEAD',
      requiresInstallationCase: false,
    },
    {
      categoryCode: 'F', name: 'Marketing Activities / Tradeshows', sortOrder: 6, orderType: 'ZMKT',
      legMaxDurationDays: 45, legAgeingBasis: 'INSTALLATION', approverRoleKey: 'MARKETING_DIRECTOR',
      requiresInstallationCase: false,
    },
    {
      categoryCode: 'G', name: 'Sales — Stand-by', sortOrder: 7, orderType: 'ZSTB',
      legMaxDurationDays: 90, legAgeingBasis: 'INSTALLATION', approverRoleKey: 'BUSINESS_HEAD',
      requiresInstallationCase: true,
    },
    {
      // On the request form's own dropdown as a distinct purpose, so it is
      // seeded as one rather than folded into A.
      categoryCode: 'H', name: 'Tender Requirement', sortOrder: 8, orderType: 'ZDEM',
      legMaxDurationDays: 90, legAgeingBasis: 'INSTALLATION', approverRoleKey: 'BUSINESS_HEAD',
      requiresInstallationCase: true,
    },
  ]

  for (const category of categories) {
    await prisma.categoryMaster.upsert({
      where: { categoryCode: category.categoryCode },
      update: category,
      create: category,
    })
  }

  /**
   * The authorisation form is offered for every purpose and blocks none of them.
   *
   * SCM-QR-011 asks for what the request form now captures, field for field, so
   * requiring both is asking the same person for the same facts twice ("it will
   * be a double work for them", 31:38). The printable review of the request
   * stands in for it. It stays listed rather than deleted until Aruna confirms
   * the SOP can drop it, and anybody who wants to attach one still can.
   */
  const requirements: [string, string, boolean, string][] = [
    ...categories.map((c) => [c.categoryCode, 'AUTH_FORM', false, 'REQUEST'] as [string, string, boolean, string]),
    ['A', 'SALES_EVAL_AGREEMENT', true, 'REQUEST'],
    ['C', 'SERVICEMAX_CASE', true, 'REQUEST'],
    ['G', 'CUSTOMER_RRC_PO', true, 'REQUEST'],
    ['H', 'TENDER_DOCUMENT', true, 'REQUEST'],
    ['A', 'FSR_DEINSTALL', true, 'RETURN'],
    ['B', 'FSR_DEINSTALL', true, 'RETURN'],
    ['C', 'FSR_DEINSTALL', true, 'RETURN'],
    // The pickup request sheet is generated by the system at challan time now,
    // so a scanned copy stops being a gate. The type stays so anything already
    // attached remains attached and legible.
    ...categories.map(
      (c) => [c.categoryCode, 'CARRIER_PICKUP_REQUEST', false, 'RETURN'] as [string, string, boolean, string],
    ),
  ]

  for (const [categoryCode, documentTypeCode, isMandatory, phase] of requirements) {
    await prisma.categoryDocumentRequirement.upsert({
      where: { categoryCode_documentTypeCode_phase: { categoryCode, documentTypeCode, phase } },
      update: { isMandatory },
      create: { categoryCode, documentTypeCode, isMandatory, phase },
    })
  }

  /*
   * Two papers nobody needs (27-Sep-2026, Jorja): the customer feedback form
   * is required for no purpose, and the customer's request letter neither.
   * The types stay, so anything already attached under them is still filed
   * and legible; the requirements go -- here, and in every environment the
   * seed has already written them to, which an upsert alone would leave
   * standing.
   */
  await prisma.categoryDocumentRequirement.deleteMany({
    where: { documentTypeCode: { in: ['CUSTOMER_REQUEST', 'CUSTOMER_FEEDBACK'] } },
  })

  // The channel-partner rule as a condition rather than a branch in code
  // (FR-1.6): a declaration letter becomes mandatory in any category when the
  // ship-to party is a channel partner. It used to name distributors too; the
  // desk uses the two words for one kind of party, so there is now one word.
  for (const category of categories) {
    await prisma.categoryDocumentRequirement.upsert({
      where: {
        categoryCode_documentTypeCode_phase: {
          categoryCode: category.categoryCode,
          documentTypeCode: 'CHANNEL_PARTNER_LETTER',
          phase: 'REQUEST',
        },
      },
      update: { appliesWhen: { field: 'shipToPartyType', in: ['Channel partner'] } },
      create: {
        categoryCode: category.categoryCode,
        documentTypeCode: 'CHANNEL_PARTNER_LETTER',
        isMandatory: true,
        phase: 'REQUEST',
        appliesWhen: { field: 'shipToPartyType', in: ['Channel partner'] },
      },
    })
  }
}

async function seedNumberingSeries() {
  const series = [
    { seriesCode: 'DEMO_FWD', description: 'Forward challan series — any destination that is not the origin warehouse', prefix: 'DEMO', suffixPattern: 'YY' },
    { seriesCode: 'DEMO_RET', description: 'Return challan series — any destination that is the origin warehouse', prefix: 'RET', suffixPattern: 'YY' },
  ]
  for (const s of series) {
    await prisma.numberingSeries.upsert({
      where: { seriesCode: s.seriesCode },
      update: { description: s.description },
      create: { ...s, sequenceWidth: 3, resetPolicy: 'FINANCIAL_YEAR', periodKey: 'FY2627', nextValue: 1 },
    })
  }
  // Non-statutory internal references.
  for (const s of [
    { seriesCode: 'REQ_REF', description: 'Internal draft request reference', prefix: 'REQ', sequenceWidth: 5 },
    { seriesCode: 'CASE_REF', description: 'Case reference', prefix: 'CASE', sequenceWidth: 4 },
    { seriesCode: 'GRN_REF', description: 'System-generated GRN reference, used only when the demo room supplies none', prefix: 'DIMS/GRN', sequenceWidth: 4 },
  ]) {
    await prisma.numberingSeries.upsert({
      where: { seriesCode: s.seriesCode },
      update: {},
      create: { ...s, suffixPattern: null, resetPolicy: 'CALENDAR_YEAR', periodKey: 'CY2026', nextValue: 1 },
    })
  }
}

async function seedReasonCodes() {
  const codes: [string, 'CANCELLATION' | 'BLOCK' | 'VERIFICATION' | 'REJECTION', string, number][] = [
    ['CUSTOMER_CANCELLED', 'CANCELLATION', 'Customer cancelled', 10],
    ['TENDER_NOT_AWARDED', 'CANCELLATION', 'Tender not awarded', 20],
    ['DEMO_DEFERRED', 'CANCELLATION', 'Demo deferred', 30],
    ['STOCK_UNAVAILABLE', 'CANCELLATION', 'Stock became unavailable', 40],
    ['OTHER', 'CANCELLATION', 'Other', 50],
    ['UNDER_REPAIR', 'BLOCK', 'Under repair', 10],
    ['UNDER_QC', 'BLOCK', 'Under QC check', 20],
    ['AWAITING_SPARES', 'BLOCK', 'Awaiting spares', 30],
    ['DAMAGED', 'BLOCK', 'Damaged', 40],
    ['RECEIVED_INTACT', 'VERIFICATION', 'Received intact', 10],
    ['RECEIVED_DAMAGED', 'VERIFICATION', 'Received damaged', 20],
    ['SERIAL_MISMATCH', 'VERIFICATION', 'Serial mismatch', 30],
    ['SHORT_SHIPMENT', 'VERIFICATION', 'Short shipment', 40],
  ]
  for (const [code, domain, label, sortOrder] of codes) {
    await prisma.reasonCode.upsert({ where: { code }, update: { label }, create: { code, domain, label, sortOrder } })
  }
}

type Role = 'REQUESTOR' | 'SALES_ADMIN' | 'APPROVER' | 'FINANCE_ASSETS' | 'SYS_ADMIN'

/**
 * Everything, for the two people who run this.
 *
 * Not a sixth role: it is every role at once, so the API grants exactly what
 * it always would and nothing new has to be trusted. What it buys is that a
 * support conversation can be had on the screen somebody is actually looking
 * at, whichever screen that is.
 */
const EVERYTHING: Role[] = ['SALES_ADMIN', 'SYS_ADMIN', 'APPROVER', 'FINANCE_ASSETS', 'REQUESTOR']

/**
 * Three of the cast were seeded under invented dotted addresses and are real
 * people on the approval matrix under their underscored ones. The migration
 * `20260923020000_real_addresses` renames them; this does the same before the
 * upserts below, so a seed that runs before that migration renames the row
 * rather than creating a twin the migration would then collide with.
 */
const RENAMED: readonly (readonly [string, string])[] = [
  ['jorja.dornan@example.com', 'jorja_dornan@example.com'],
  ['feargal.butala@example.com', 'feargal_butala@example.com'],
  ['beauden.vasquez@example.com', 'beauden_vasquez@example.com'],
]

async function renameCast() {
  for (const [dotted, real] of RENAMED) {
    const [old, taken] = await Promise.all([
      prisma.appUser.findUnique({ where: { email: dotted }, select: { id: true } }),
      prisma.appUser.findUnique({ where: { email: real }, select: { id: true } }),
    ])
    if (old && !taken) await prisma.appUser.update({ where: { id: old.id }, data: { email: real } })
  }
}

async function seedUsers(defaultLocationId: string) {
  await renameCast()

  // Real people from the source material. Several sources give first names
  // only; no surnames have been invented beyond what the design carries.
  const users: [string, string, 'LSG' | 'CDG' | null, Role[]][] = [
    ['shashank_srivastava@example.com', 'Shashank Srivastava', null, EVERYTHING],
    ['arjun.pike@example.com', 'Arjun Pike', 'LSG', ['REQUESTOR']],
    ['alison.lillis@example.com', 'Alison Lillis', 'LSG', ['REQUESTOR']],
    ['ashlee.branaola@example.com', 'Ashlee Branaola', 'CDG', ['REQUESTOR']],
    ['jorja_dornan@example.com', 'Jorja Dornan', null, EVERYTHING],
    ['gogan.boylan@example.com', 'Gogan Boylan', null, ['SALES_ADMIN']],
    ['feargal_butala@example.com', 'Feargal Butala', 'LSG', ['APPROVER']],
    ['beauden_vasquez@example.com', 'Beauden Vasquez', 'CDG', ['APPROVER']],
    ['ganga.roach@example.com', 'Ganga Roach', null, ['APPROVER']],
    ['iain.blevins@example.com', 'Iain Blevins', 'LSG', ['APPROVER']],
    // Marketing activities and tradeshows are his to approve, whichever
    // division raises them -- category F routes to him and nobody else.
    ['chavvi_hare@example.com', 'Chavvi Hare', null, ['APPROVER']],
    ['ebony.caffrey@example.com', 'Ebony Caffrey', null, ['FINANCE_ASSETS']],
    ['anandaraj.p@example.com', 'Anandaraj P', null, ['FINANCE_ASSETS']],
  ]

  /*
   * The people the approval matrix names, as requestors.
   *
   * Only column E is read. The rest of that sheet describes an approval chain
   * DIMS does not implement yet, and seeding half a rule is how a system
   * routes work to somebody who was never told they own it.
   */
  const matrixPeople = readSeed<PersonRow>('people.json')
  const already = new Set(users.map(([email]) => email))
  for (const person of matrixPeople) {
    if (already.has(person.email)) continue
    users.push([person.email, person.name, person.division, ['REQUESTOR']])
  }

  /*
   * Kirstin has moved to another group. Her account stays, because the audit
   * trail points at it and a name on a change somebody made is not ours to
   * erase; it is simply no longer one of the people this system is for.
   */
  await prisma.appUser
    .update({ where: { email: 'kirstin.esson@example.com' }, data: { isActive: false } })
    .catch(() => undefined)

  const created: Record<string, string> = {}
  for (const [email, displayName, division, roles] of users) {
    const user = await prisma.appUser.upsert({
      where: { email },
      update: { displayName },
      create: { email, displayName, division, defaultLocationId },
    })
    created[email] = user.id
    for (const roleKey of roles) {
      await prisma.appRoleAssignment.upsert({
        where: { userId_roleKey: { userId: user.id, roleKey } },
        update: {},
        create: { userId: user.id, roleKey },
      })
    }
  }
  return created
}

/**
 * The group mailboxes the approval matrix names, and who reads each.
 *
 * From v3 of the matrix (24-Sep-2026) the Sales Admin column names
 * sa_india@example.com rather than Jorja, on every row. Nobody signs in as a
 * shared mailbox, so it is kept as an account marked as a group, holding the
 * role its column means, and the people who read it are its members: they
 * sign in as themselves and act for it, the way the Japan returns project's
 * service review mailbox works. Mail to it goes to the address itself.
 *
 * Bootstrap only. An account that exists is marked as a group and keeps its
 * name; a member IT has added or taken out in User Management stays that way,
 * because the seed never removes one and adds a member only to a group that
 * has none.
 */
const GROUP_MAILBOXES: readonly { email: string; name: string; roles: Role[]; members: string[] }[] = [
  { email: 'sa_india@example.com', name: 'Sales Admin India', roles: ['SALES_ADMIN'], members: ['jorja_dornan@example.com'] },
]

async function seedGroupMailboxes(users: Record<string, string>) {
  for (const group of GROUP_MAILBOXES) {
    const row = await prisma.appUser.upsert({
      where: { email: group.email },
      update: { isGroup: true },
      create: { email: group.email, displayName: group.name, isGroup: true },
      select: { id: true },
    })
    for (const roleKey of group.roles) {
      await prisma.appRoleAssignment.upsert({
        where: { userId_roleKey: { userId: row.id, roleKey } },
        update: {},
        create: { userId: row.id, roleKey },
      })
    }
    const has = await prisma.groupMember.count({ where: { groupId: row.id } })
    if (has) continue
    for (const email of group.members) {
      const memberId = users[email]
      if (memberId) await prisma.groupMember.create({ data: { groupId: row.id, memberId } })
    }
  }
}

async function seedApprovalMatrix(users: Record<string, string>) {
  // From the Demo Workflow Chart: Business Head LSG is Feargal Butala, Business
  // Head CDG is Beauden Vasquez, Service goes to the Service Head.
  const rows: { categoryCode: string; division: 'LSG' | 'CDG' | null; approver: string; delegate: string | null }[] = [
    { categoryCode: 'A', division: 'LSG', approver: 'feargal_butala@example.com', delegate: 'iain.blevins@example.com' },
    { categoryCode: 'A', division: 'CDG', approver: 'beauden_vasquez@example.com', delegate: null },
    { categoryCode: 'B', division: 'LSG', approver: 'feargal_butala@example.com', delegate: 'iain.blevins@example.com' },
    { categoryCode: 'B', division: 'CDG', approver: 'beauden_vasquez@example.com', delegate: null },
    { categoryCode: 'C', division: null, approver: 'ganga.roach@example.com', delegate: null },
    { categoryCode: 'D', division: null, approver: 'feargal_butala@example.com', delegate: null },
    { categoryCode: 'E', division: null, approver: 'feargal_butala@example.com', delegate: null },
    // Marketing Activities / Tradeshows. Asked for by name at the UAT round:
    // it is his budget and his stand, and it used to route to the LSG
    // business head along with everything else that had no rule of its own.
    { categoryCode: 'F', division: null, approver: 'chavvi_hare@example.com', delegate: null },
    { categoryCode: 'G', division: 'LSG', approver: 'feargal_butala@example.com', delegate: 'iain.blevins@example.com' },
    { categoryCode: 'G', division: 'CDG', approver: 'beauden_vasquez@example.com', delegate: null },
    { categoryCode: 'H', division: 'LSG', approver: 'feargal_butala@example.com', delegate: 'iain.blevins@example.com' },
  ]

  for (const row of rows) {
    const approverUserId = users[row.approver]!
    const delegateUserId = row.delegate ? users[row.delegate]! : null
    const existing = await prisma.approvalMatrix.findFirst({
      where: { categoryCode: row.categoryCode, division: row.division, isOnwardLeg: null },
    })
    /*
     * Who approves a purpose is a rule, and a rule that changes has to reach
     * an environment that already holds the old one. This used to `continue`
     * on an existing row, so moving Marketing to its own approver would have
     * been a change nobody outside a fresh database ever saw.
     */
    if (existing) {
      if (existing.approverUserId === approverUserId && existing.delegateUserId === delegateUserId) continue
      await prisma.approvalMatrix.update({
        where: { id: existing.id },
        data: { approverUserId, delegateUserId },
      })
      continue
    }
    await prisma.approvalMatrix.create({
      data: {
        categoryCode: row.categoryCode,
        division: row.division,
        approverUserId,
        delegateUserId,
        escalateAfterHours: 48,
      },
    })
  }
}

/**
 * The business's approval matrix: everybody it names, and who their requests
 * go to.
 *
 * Each version of the sheet is applied once, not on every run. Routes are
 * edited in User Management, and a seed that rewrote them on every deploy
 * would quietly undo IT's changes; one that only filled gaps would never
 * deliver a new version — the lesson the category table's rows already
 * taught. So the newest file in `master-data/approval-matrix/` goes through
 * the same writer the import uses, and is recorded as an import batch under
 * its hash. A hash already applied is left alone.
 */
async function seedApprovalRoutes(): Promise<string> {
  const folder = join(__dirname, '..', '..', '..', 'master-data', 'approval-matrix')
  const version = (name: string) => Number(/^Approval_Matrix_v(\d+)_/.exec(name)?.[1] ?? 0)
  const newest = readdirSync(folder)
    .filter((name) => version(name) > 0 && name.endsWith('.xlsx'))
    .sort((a, b) => version(a) - version(b))
    .at(-1)
  if (!newest) return 'no file'

  const bytes = readFileSync(join(folder, newest))
  const hash = createHash('sha256').update(bytes).digest('hex')
  const applied = await prisma.importBatch.findFirst({
    where: { sourceType: 'APPROVAL_MATRIX', sourceFileHash: hash, status: 'APPLIED' },
    select: { id: true },
  })
  if (applied) return `${newest}, already applied`

  const sheet = await readSheetRows(bytes)
  const read = (sheet?.rows ?? []).map((row) => readMatrixRow(row))
  const rows = read.filter((row): row is MatrixRow => !('reject' in row))
  const refused = read.length - rows.length
  const inFile = new Set(rows.map(matrixRowKey))
  const retire = (await currentMatrix(prisma)).filter((route) => !inFile.has(route.key)).map((route) => route.key)

  const done = await prisma.$transaction(
    async (tx) => {
      const written = await applyMatrixRows(tx, rows, retire)
      await tx.importBatch.create({
        data: {
          sourceType: 'APPROVAL_MATRIX',
          sourceChannel: 'UPLOAD',
          sourceFileName: newest,
          sourceFileHash: hash,
          // Not a person: the file came with the deployment.
          senderAddress: 'seed',
          rowCount: read.length,
          acceptedCount: rows.length,
          rejectedCount: refused,
          status: 'APPLIED',
          appliedAt: new Date(),
        },
      })
      return written
    },
    { timeout: 120_000 },
  )
  return `${newest}: ${done.routes} route(s), ${done.people} new people, ${done.retired} retired${refused ? `, ${refused} refused` : ''}`
}

async function seedNotificationRules() {
  const rules = [
    { ruleCode: 'LEG_REMINDER_1', level: 'LEG' as const, triggerType: 'BEFORE_DUE', offsetDays: 7, cadenceDays: null, severity: 'INFO' },
    { ruleCode: 'LEG_REMINDER_REPEAT', level: 'LEG' as const, triggerType: 'AFTER_FIRST_REMINDER', offsetDays: null, cadenceDays: 2, severity: 'INFO' },
    { ruleCode: 'LEG_ESCALATION', level: 'LEG' as const, triggerType: 'AFTER_DUE', offsetDays: 5, cadenceDays: null, severity: 'WARNING' },
    { ruleCode: 'CASE_RED_ALERT', level: 'CASE' as const, triggerType: 'BEFORE_STATUTORY_LIMIT', offsetDays: 25, cadenceDays: 3, severity: 'CRITICAL' },
  ]
  for (const rule of rules) {
    await prisma.notificationRule.upsert({
      where: { ruleCode: rule.ruleCode },
      update: {},
      create: { ...rule, recipientRoles: ['REQUESTOR', 'SALES_ADMIN'], ccRoles: rule.level === 'CASE' ? ['APPROVER'] : [] },
    })
  }
}

async function seedSettings() {
  const settings: [string, string][] = [
    ['REQUESTS_FROZEN', 'false'],
    ['REQUESTS_FROZEN_UNTIL', ''],
    ['RESERVATION_HOLD_HOURS', '48'],
    ['EWAY_BILL_THRESHOLD', '50000'],

    ['DEFAULT_GST_RATE', '18'],
    // A booking's return-by promise stops this many days short of the case's
    // statutory wall, so the transit home has margin.
    ['RETURN_BUFFER_DAYS', '5'],
    // The system raises the return itself when the statutory due date is
    // closer than this many days and nobody has raised one.
    ['AUTO_RETURN_LEAD_DAYS', '10'],
    // A unit already past its statutory limit in the field cannot be booked
    // until it has come home and been received.
    ['BLOCK_BOOKING_PAST_STATUTORY', 'true'],
    // Only the Audit log starts out of the sidebar: the look-up screens are the
    // desk's (24-Sep-2026), and the mailbox is the only place a composed
    // message can be read until mail is wired. Settings puts any back.
    ['HIDDEN_SCREENS', 's2'],
    // Approval by the business's matrix: FAS review, the desk, the manager.
    // Off until IT turns it on from Settings.
    ['APPROVAL_CHAIN', 'false'],
  ]
  for (const [key, value] of settings) {
    await prisma.systemSetting.upsert({ where: { key }, update: {}, create: { key, value } })
  }
}

/** Where the rates came from, said on the product so an auditor can ask. */
const ASSET_LIST_SOURCE = 'Demo inventory list, 22-Sep-2026'
const ASSET_LIST_AS_OF = new Date('2026-09-22T00:00:00Z')

async function seedProductsAndAssets(originLocationId: string) {
  /*
   * DIMS keeps the demo inventory now, so the seed only bootstraps it.
   *
   * It used to bring every existing row back into line with the register on
   * each run, matched on Finance's asset number. That made the register the
   * record and Master data a draft that the next deploy undid: a serial the
   * desk corrected came back wrong. An environment that already holds units is
   * changed through Master data and the import, which validate and say what
   * they did; the seed fills an empty one, and nothing else.
   */
  if (await prisma.demoAsset.count()) {
    console.log('  inventory already present: Master data and the import keep it')
    await standEverythingSomewhere(originLocationId)
    return { products: await prisma.product.count(), assets: await prisma.demoAsset.count() }
  }

  /*
   * A serial names one unit of its catalogue number. v3 carries one pair that
   * breaks that — 1961518 · 624BR860787 on two of Finance's assets — and the
   * import would refuse the second, so the seed does too, and says so.
   */
  const { kept: rows, refused } = splitDuplicateUnits(readSeed<AssetRow>('asset-register.json'), (row) => ({
    catalogueNumber: row.cat,
    serial: normaliseSerial(row.serial ?? ''),
    financeSerial: row.serialRaw || null,
    label: `asset ${row.asset}`,
  }))
  for (const one of refused) console.log(`  refused: ${one.reason}`)

  /*
   * One product per catalogue number.
   *
   * HSN and the IGST rate used to be left null here, because no file the
   * business had supplied carried them. The demo inventory list does now, so
   * they are taken from it -- for the 100 catalogue numbers it fills in. The
   * other 90 stay null and a challan still cannot be drawn without them,
   * which is the point: the gap is in the business's data, and the review
   * screen is where it is filled, per line, with a reason.
   *
   * The row a catalogue number takes its rates from is the first one that
   * has them, not simply the first row: the list repeats a catalogue number
   * once per unit and does not always fill every copy.
   */
  const byCatalogue = new Map<string, AssetRow>()
  for (const row of rows) {
    if (!row.cat) continue
    const held = byCatalogue.get(row.cat)
    if (!held || (!held.hsn && row.hsn)) byCatalogue.set(row.cat, row)
  }

  const existingProducts = new Set(
    (await prisma.product.findMany({ select: { catalogueNumber: true } })).map((p) => p.catalogueNumber),
  )
  const newProducts = [...byCatalogue.entries()]
    .filter(([catalogueNumber]) => !existingProducts.has(catalogueNumber))
    .map(([catalogueNumber, row]) => ({
      catalogueNumber,
      description: cleanDescription(row.desc),
      isSerialisedByDefault: !!row.serial,
      hsnCode: row.hsn ?? null,
      gstRate: row.gst ?? null,
      ...(row.hsn ? { hsnSource: ASSET_LIST_SOURCE, gstRateAsOf: ASSET_LIST_AS_OF } : {}),
    }))
  if (newProducts.length) await prisma.product.createMany({ data: newProducts, skipDuplicates: true })

  const productIds = new Map(
    (await prisma.product.findMany({ select: { id: true, catalogueNumber: true } })).map((p) => [
      p.catalogueNumber,
      p.id,
    ]),
  )

  const existingAssets = new Set(
    (await prisma.demoAsset.findMany({ select: { assetNumber: true } })).map((a) => a.assetNumber),
  )
  const newAssets = rows
    .filter((row) => !existingAssets.has(row.asset))
    .flatMap((row) => {
      // A unit is always a unit of a catalogue number; v3 gives every row one.
      const productId = row.cat ? productIds.get(row.cat) : undefined
      if (!productId) {
        console.log(`  refused: asset ${row.asset} names no catalogue number`)
        return []
      }
      return [{
      companyCode: '3006',
      assetNumber: row.asset,
      assetSubNumber: '0000',
      description1: cleanDescription(row.desc),
      description2: 'Demo Equipment',
      serialNumber: normaliseSerial(row.serial),
      serialNumberRaw: row.serialRaw || null,
      inventoryNumber: row.cat,
      productId,
      plant: row.plant,
      division: row.div,
      isSerialised: !!normaliseSerial(row.serial),
      category: categoryFromWord(row.category ?? '') ?? 'INSTRUMENT',
      netBookValue: row.nbv,
      acquisitionValue: row.acq,
      nbvAsOf: new Date('2026-08-12T00:00:00Z'),
      /*
       * What this unit moves at, as the list says, for every row. DIMS
       * applies no rule of its own: where the list says nothing the column
       * stays empty and the book value stands.
       */
      valueForMovement: row.move ?? null,
      }]
    })

  for (const chunk of chunked(newAssets, 500)) {
    await prisma.demoAsset.createMany({ data: chunk, skipDuplicates: true })
  }

  await standEverythingSomewhere(originLocationId)
  return { products: productIds.size, assets: await prisma.demoAsset.count() }
}

async function standEverythingSomewhere(originLocationId: string) {
  /**
   * Custody rows for anything that does not have one yet. Custody is never
   * touched again by a master-data load (AP-1) — only by a transaction.
   *
   * Standing at the origin warehouse, which is where an instrument nobody has
   * ever moved actually is. This used to be left null and every screen fell
   * back to "home" when printing it — which read correctly and measured wrongly:
   * the pin-code ranking had no pin to compare, and the review screen showed a
   * unit with no location at all.
   */
  const withoutStatus = await prisma.demoAsset.findMany({
    where: { status: { is: null } },
    select: { id: true },
  })
  for (const chunk of chunked(withoutStatus, 500)) {
    await prisma.assetStatus.createMany({
      data: chunk.map((a) => ({
        assetId: a.id,
        status: 'AVAILABLE' as const,
        currentLocationId: originLocationId,
      })),
      skipDuplicates: true,
    })
  }

  /**
   * And the ones seeded before this rule existed: a unit that is free, on no
   * case and on no leg, is on the shelf at Chennai by definition.
   */
  await prisma.assetStatus.updateMany({
    where: { currentLocationId: null, currentCaseId: null, currentLegId: null },
    data: { currentLocationId: originLocationId },
  })
}

async function seedCustomers() {
  const rows = readSeed<CustomerRow>('customer-master.json').filter((r) => r.code)

  // Bulk, not per-row upsert. Over a WAN a few thousand sequential round trips
  // takes twenty minutes; this takes seconds.
  const existing = new Set(
    (await prisma.customer.findMany({ select: { sapCustomerCode: true } })).map((c) => c.sapCustomerCode),
  )

  const fresh = rows
    .filter((row) => !existing.has(row.code))
    .map((row) => {
      // The City column holds a locality and a city in 182 of these rows, and
      // sometimes a state as well. Whole, it can never match a unit's city.
      const where = splitCityLocality(row.city)
      return {
      sapCustomerCode: row.code,
      name: cleanText(row.name),
      city: where.city || null,
      locality: where.locality,
      // Already a GST numeric code. Deriving it here from row.state would
      // write 'MH' into a field the tax split reads as a state code.
      stateCode: row.stateCode || null,
      gstin: row.gst || null,
      gstRegistrationStatus: row.gstStatus || 'UNKNOWN',
      addressLines: row.street || null,
      pincode: row.pin || null,
      email: row.email || null,
      isSapSourced: true,
      }
    })

  for (const chunk of chunked(fresh, 1000)) {
    await prisma.customer.createMany({ data: chunk, skipDuplicates: true })
  }

  const refreshed = await refreshSapCustomers(rows.filter((row) => existing.has(row.code)))
  return { total: await prisma.customer.count(), inserted: fresh.length, refreshed }
}

/**
 * Brings SAP-sourced customers back in line with the supplied master.
 *
 * The seed used to insert only, on the grounds that updating is the import's
 * job. That left an environment seeded from an older extract permanently
 * wrong — and one of those older extracts wrote the SAP two-letter state into
 * the GST state code field, which is the field the CGST/SGST-versus-IGST split
 * reads. A wrong state code there is a wrong tax on a challan, so it has to be
 * repairable by re-running the seed.
 *
 * Only master attributes are touched, and only on rows SAP owns. Nothing here
 * goes near custody — reservations, cases, legs and clocks are DIMS's own
 * record and no import may overwrite them (AP-1).
 */
async function refreshSapCustomers(rows: CustomerRow[]): Promise<number> {
  let changed = 0

  for (const chunk of chunked(rows, 500)) {
    const values = chunk
      .map((row) => {
        const cell = (v: string) => (v ? `'${v.replace(/'/g, "''")}'` : 'NULL')
        return `(${cell(row.code)}, ${cell(row.name)}, ${cell(row.city)}, ${cell(row.stateCode)}, ${cell(row.gst)}, ${cell(row.gstStatus) || "'UNKNOWN'"}, ${cell(row.street)}, ${cell(row.pin)}, ${cell(row.email)})`
      })
      .join(',')

    changed += await prisma.$executeRawUnsafe(`
      UPDATE "Customer" AS c SET
        "name" = v.name,
        "city" = v.city,
        "stateCode" = v."stateCode",
        "gstin" = v.gstin,
        "gstRegistrationStatus" = COALESCE(v."gstStatus", 'UNKNOWN'),
        "addressLines" = v."addressLines",
        "pincode" = v.pincode,
        "email" = v.email,
        "updatedAt" = now()
      FROM (VALUES ${values})
        AS v(code, name, city, "stateCode", gstin, "gstStatus", "addressLines", pincode, email)
      WHERE c."sapCustomerCode" = v.code
        AND c."isSapSourced" = true
        AND (
          c."name" IS DISTINCT FROM v.name
          OR c."city" IS DISTINCT FROM v.city
          OR c."stateCode" IS DISTINCT FROM v."stateCode"
          OR c."gstin" IS DISTINCT FROM v.gstin
          OR c."gstRegistrationStatus" IS DISTINCT FROM COALESCE(v."gstStatus", 'UNKNOWN')
          OR c."addressLines" IS DISTINCT FROM v."addressLines"
          OR c."pincode" IS DISTINCT FROM v.pincode
          OR c."email" IS DISTINCT FROM v.email
        )
    `)
  }

  return changed
}

async function seedChallanTemplate() {
  // Copy labels are the three captions on the received format.
  await prisma.documentTemplate.upsert({
    where: { templateCode_version: { templateCode: 'DELIVERY_CHALLAN', version: 1 } },
    update: {},
    create: {
      templateCode: 'DELIVERY_CHALLAN',
      version: 1,
      bodyHtml: '<!-- rendered by the challan renderer from stored leg data -->',
      copyLabels: [
        'Original Copy (For Consignee)',
        'Duplicate Copy (For Transporter)',
        'Triplicate Copy (for Consignor)',
      ],
      scopeGstin: '33ZZPCZ3594F1ZQ',
      isActive: true,
    },
  })
}

/**
 * The carriers, once the origin warehouse exists.
 *
 * The migration that created this table copied Blue Dart's account code off
 * `Location.carrierClientCode`, which works on an environment that already had
 * a warehouse and silently does nothing on a fresh one -- the migration runs
 * before the seed writes the location. The code prints as the "Code" on every
 * pickup request, so a new environment quietly lost it. The seed is where a
 * dependency between two pieces of reference data belongs.
 */
async function seedCarrierCodes(carrierClientCode: string | null) {
  if (!carrierClientCode) return
  await prisma.logisticsProvider.updateMany({
    where: { key: 'BLUEDART', accountCode: null },
    data: { accountCode: carrierClientCode },
  })
}

async function main() {
  console.log('Seeding DIMS reference data…')
  const chennai = await seedLocations()
  await seedCarrierCodes(chennai.carrierClientCode)
  await seedDocumentTypes()
  await seedCategories()
  await seedNumberingSeries()
  await seedReasonCodes()
  await seedNotificationRules()
  await seedSettings()
  await seedChallanTemplate()

  const users = await seedUsers(chennai.id)
  // Before the matrix, so the file's sa_india@ lands on the group and not on a new "Sa India".
  await seedGroupMailboxes(users)
  await seedApprovalMatrix(users)
  const routes = await seedApprovalRoutes()

  const { products, assets } = await seedProductsAndAssets(chennai.id)
  const customers = await seedCustomers()

  console.log(`  locations        ${await prisma.location.count()}`)
  console.log(`  users            ${Object.keys(users).length}`)
  console.log(`  group mailboxes  ${await prisma.appUser.count({ where: { isGroup: true } })}`)
  console.log(`  categories       ${await prisma.categoryMaster.count()}`)
  console.log(`  document types   ${await prisma.documentType.count()}`)
  console.log(`  doc requirements ${await prisma.categoryDocumentRequirement.count()}`)
  console.log(`  approval matrix  ${await prisma.approvalMatrix.count()}`)
  console.log(`  approval routes  ${await prisma.approvalRoute.count({ where: { isActive: true } })} (${routes})`)
  console.log(`  numbering series ${await prisma.numberingSeries.count()}`)
  console.log(`  reason codes     ${await prisma.reasonCode.count()}`)
  console.log(`  products         ${products}`)
  console.log(`  assets           ${assets}`)
  console.log(`  customers        ${customers.total} (${customers.inserted} new, ${customers.refreshed} refreshed)`)
  console.log('Done.')
}

main()
  .catch((error) => {
    console.error(error)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())
