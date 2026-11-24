/**
 * What DIMS knows about the world it did not decide.
 *
 * It used to be a file-drop and a list of past imports: everything about the
 * data except the data. The questions asked here are "is the D-100 on the
 * list", "what HSN does it carry", "do we have this customer" — so the data
 * itself leads, one master per tab, and the machinery for changing it sits in
 * a tab of its own.
 *
 * Tabs rather than one long page because these five have nothing to say to
 * each other, and stacked they made a screen a metre tall in which whatever
 * you came for was always somewhere else.
 *
 * Three of the masters can be corrected here and three cannot, and the line
 * between them is who owns the data. SAP owns the customers and Entra the
 * people, so those are shown and not touched. Nothing upstream owns the demo
 * inventory, the catalogue or the logistics providers -- the register is a
 * workbook somebody maintains by hand -- so DIMS keeps them: a unit is added,
 * corrected, deleted where it was never booked and retired where it was, all
 * here, role-guarded and audited field by field. A file still comes in, in
 * three steps: chosen, checked, accepted -- with the refused rows handed back.
 *
 * A blank cell is still a blank cell in the business's own file rather than
 * something this screen declined to draw.
 */

import { useState } from 'react'
import { dims, type LocationRow, type MasterPage, type MasterRow, type StagedImport } from '../../api/client'
import { useAction, useResource } from '../../app/cache'
import {
  addCarrier,
  addUnit,
  discardImport,
  findProducts,
  loadAllCarriers,
  saveCarrier,
  saveProduct,
  saveUnit,
  takeUnitOff,
} from '../../app/store/actions'
import { useSearchResource } from '../../app/store/search'
import { KEYS } from '../../app/store/keys'
import { shortPlaceName } from '../../domain/journey/names'
import { useRoute } from '../../app/router'
import { useSession } from '../../app/session'
import { ChallanNumbers } from './ChallanNumbers'
import { MasterTable, type Column } from './MasterTable'
import { custodiesOf, STANDING_WORDS, type Standing } from '../../domain/register'
import {
  addedWord,
  applyBlocker,
  applyConsequence,
  applyLabel,
  batchSummary,
  batchTone,
  batchWord,
  changedWord,
  countsOf,
  EDITABLE,
  EMPTY_NEW_UNIT,
  EVERY_UNIT,
  IMPORT_STEPS,
  importStep,
  inLens,
  inventoryValues,
  LOCATION_FIELDS,
  locationConsequence,
  masterHeading,
  masterSub,
  newUnitBody,
  newUnitProblem,
  OUTCOME_TONE,
  OUTCOME_WORD,
  ourLocations,
  previewLine,
  productDiff,
  ratesFrom,
  removalOf,
  say,
  unitDiff,
  valueOf,
  type InventoryForm,
  type Lens,
  type NewUnitForm,
} from '../../domain/masterData'
import { formatDate } from '../../lib/format'
import {
  Cta,
  Eyebrow,
  EmptyState,
  Field,
  FieldMsg,
  Input,
  LinkButton,
  Page,
  PillButton,
  FieldNote,
  Tabs,
  Tag,
  Toggle,
  useForm,
  useSheet,
  useTab,
  useToast,
  type Rule,
  type SheetCtl,
} from '../../ui'
import { FORM } from '../../ui/Sheet'

/*
 * The demo inventory list, column for column as the business sends it, plus
 * the two facts DIMS adds: where the unit is standing and whether it is free.
 */
/*
 * The demo inventory, in the order the business's own file has it, and
 * sortable on the columns the server will order by — `domain/master-sort.ts`
 * holds that list, because the table pages on the server and ordering the
 * fifty rows that arrived would put the right order on the wrong rows.
 *
 * Category and HSN are not sortable: one has three values and the other is a
 * code nobody reads down a column. Standing and At are computed per row.
 */
const ASSET_COLUMNS: Column[] = [
  { key: 'catalogueNumber', label: 'Catalogue', mono: true, sortBy: 'catalogueNumber' },
  { key: 'description', label: 'Description', sortBy: 'description' },
  { key: 'serialNumber', label: 'Serial', mono: true, sortBy: 'serialNumber' },
  { key: 'category', label: 'Category' },
  { key: 'division', label: 'Division', sortBy: 'division' },
  { key: 'hsnCode', label: 'HSN', mono: true },
  { key: 'gstRate', label: 'IGST %', align: 'right' },
  { key: 'netBookValue', label: 'Book value', align: 'right', mono: true, sortBy: 'netBookValue' },
  { key: 'movementValue', label: 'Moves at', align: 'right', mono: true, sortBy: 'movementValue' },
  /*
   * DIMS's own number: what names a unit with no serial, and the column the
   * downloaded register carries after the business's ten.
   */
  { key: 'unitNo', label: 'DIMS no.', mono: true, sortBy: 'unitNumber' },
  /*
   * The catalogue number's, not this unit's, and here because it decides when
   * the demo clock starts -- a plug-and-play unit is working the moment it is
   * unboxed. It used to be on a Catalogue tab of its own.
   */
  {
    key: 'requiresInstallation',
    label: 'Installs',
    text: (row) =>
      row['requiresInstallation'] === null ? 'not said' : row['requiresInstallation'] ? 'engineer' : 'plug and play',
    tone: (row) => (row['requiresInstallation'] === null ? 'yellow' : 'grey'),
  },
  {
    key: 'custody',
    label: 'Standing',
    text: (row) => custodyWord(row),
    tone: (row) => (row['custody'] === 'AVAILABLE' ? 'green' : row['custody'] === 'BLOCKED' ? 'red' : 'blue'),
  },
  /*
   * Short, because the warehouse's legal name is fifty characters and this is
   * the last column of a wide table: it wrapped to five lines and made every
   * row in the grid a hundred and twenty pixels tall.
   */
  { key: 'standingAt', label: 'At', text: (row) => shortPlaceName(String(row['standingAt'] ?? '')) },
]

const CUSTOMER_COLUMNS: Column[] = [
  { key: 'sapCustomerCode', label: 'Code', mono: true, sortBy: 'sapCustomerCode' },
  { key: 'name', label: 'Name', sortBy: 'name' },
  { key: 'city', label: 'City', sortBy: 'city' },
  { key: 'stateName', label: 'State' },
  { key: 'stateCode', label: 'GST state', mono: true },
  { key: 'pincode', label: 'Pin', mono: true },
  { key: 'gstin', label: 'GSTIN', mono: true },
  {
    key: 'isSapSourced',
    label: 'Source',
    text: (row) => (row['isSapSourced'] ? 'SAP' : 'typed here'),
    tone: (row) => (row['isSapSourced'] ? 'grey' : 'yellow'),
  },
]

const PEOPLE_COLUMNS: Column[] = [
  { key: 'displayName', label: 'Name', sortBy: 'displayName' },
  { key: 'email', label: 'Email', mono: true, sortBy: 'email' },
  { key: 'division', label: 'Division', sortBy: 'division' },
  { key: 'roles', label: 'Can do' },
  {
    key: 'known',
    label: 'Account',
    text: (row) => (row['known'] ? 'from the directory' : 'typed here'),
    tone: (row) => (row['known'] ? 'grey' : 'yellow'),
  },
]

/**
 * One tab per master, and the demo inventory is one master.
 *
 * There used to be two tabs over it -- Demo inventory, one row per unit, and
 * Catalogue, one row per catalogue number -- and three files to feed them:
 * the register, a separate HSN and GST sheet, and a daily stock list. Which
 * meant that answering "what does DIMS think about the D-100" took two screens
 * and knowing which of three files last said so. The register carries all of
 * it now, so there is one file, one tab and one sheet, and the sheet says
 * which fields reach every unit of a catalogue number.
 */
const TABS = [
  { key: 'inventory', label: 'Demo inventory' },
  { key: 'customers', label: 'Customers' },
  { key: 'people', label: 'People' },
  { key: 'locations', label: 'Our locations' },
  { key: 'carriers', label: 'Logistics providers' },
  { key: 'numbers', label: 'Challan numbers' },
  { key: 'imports', label: 'Bring a file in' },
]

/** Finance reads the demo inventory and nothing else. */
const FINANCE_TABS = [{ key: 'inventory', label: 'Asset master' }]

const ASSET_LENSES = [
  { key: 'all', label: 'Everything' },
  { key: 'instruments', label: 'Instruments' },
  { key: 'accessories', label: 'Accessories' },
  { key: 'software', label: 'Software' },
  { key: 'no-hsn', label: 'No HSN yet' },
]

const CUSTOMER_LENSES = [
  { key: 'all', label: 'Everything' },
  { key: 'sap', label: 'From SAP' },
  { key: 'typed', label: 'Typed here' },
  { key: 'no-gstin', label: 'No GSTIN' },
]

/**
 * Custody in the words the desk uses, not the enum. It named IN_TRANSIT and
 * AT_CUSTOMER, which the enum has never held, so a unit out with a customer
 * read "at destination" -- the enum's word lower-cased.
 */
const CUSTODY_WORDS: Readonly<Record<string, string>> = {
  AVAILABLE: STANDING_WORDS.shelf,
  RESERVED: STANDING_WORDS.packing,
  COMMITTED: STANDING_WORDS.packing,
  IN_TRANSIT_OUT: STANDING_WORDS.road,
  AT_DESTINATION: STANDING_WORDS.customer,
  IN_TRANSIT_IN: 'on the road home',
  WITH_SERVICE: 'out of action · with service',
  BLOCKED: STANDING_WORDS.blocked,
  INACTIVE: 'retired',
}

function custodyWord(row: MasterRow): string {
  const said = String(row['custody'] ?? '')
  return CUSTODY_WORDS[said] ?? (said ? said.toLowerCase().replace(/_/g, ' ') : '')
}

/**
 * The Standing filter (29-Sep-2026: "Standing filter needed"): the register's
 * one rule and Inventory's words (`domain/register.ts`), so "On the shelf" here
 * is Inventory's On the shelf, unit for unit. Each option is the custody values
 * it covers, which the server filters by.
 */
const custodyList = (...standings: Standing[]) => standings.flatMap(custodiesOf).join(',')
const STANDINGS = [
  { value: custodyList('shelf'), label: 'On the shelf' },
  { value: custodyList('packing', 'road', 'customer'), label: 'Out' },
  { value: custodyList('packing'), label: 'Out · being packed' },
  { value: custodyList('road'), label: 'Out · on the road' },
  { value: custodyList('customer'), label: 'Out · at a customer' },
  { value: custodyList('blocked'), label: 'Out of action' },
] as const

export function MasterData() {
  const session = useSession()
  const sheet = useSheet()
  const toast = useToast()

  const isFinance = session.persona === 'finance'
  const mayEditLocations = session.can('SALES_ADMIN') || session.can('SYS_ADMIN')
  /* The rates are Finance's as much as the desk's; the units are the desk's. */
  const mayEditCatalogue = mayEditLocations || session.can('FINANCE_INDIA') || session.can('FINANCE_ASSETS')

  const locations = useResource(isFinance ? null : 'locations', () => dims.locations(), { maxAge: 60_000 })
  const carriers = useResource(mayEditLocations ? 'carriers:all' : null, loadAllCarriers, { maxAge: 60_000 })
  const datasets = useResource('datasets', () => dims.importDatasets(), { maxAge: 600_000 })
  const history = useResource('imports', () => dims.importHistory(20), { maxAge: 15_000 })

  const route = useRoute()
  const [tab, openTab] = useTab(isFinance ? 'inventory' : 'inventory')
  const query = route.query.get('q') ?? ''
  const filter = route.query.get('lens') ?? 'all'
  const page = Math.max(0, Number(route.query.get('page') ?? 0) || 0)
  // A search from one master means nothing in the next one.
  const goTab = (key: string) => {
    route.setQuery({ q: null, lens: null, page: null, sort: null, dir: null, standing: null })
    openTab(key)
  }
  const setQuery = (value: string) => route.setQuery({ q: value || null, page: null })
  const setFilter = (value: string) => route.setQuery({ lens: value === 'all' ? null : value, page: null })
  const setPage = (value: number) => route.setQuery({ page: value ? String(value) : null })
  const standing = route.query.get('standing') ?? ''
  const setStanding = (value: string) => route.setQuery({ standing: value || null, page: null })
  /*
   * In the address, per `screens/README.md`: a table somebody has sorted is a
   * view they can send to a colleague, and the back button walks the sorts.
   */
  const sort = {
    by: route.query.get('sort'),
    dir: route.query.get('dir') === 'desc' ? ('desc' as const) : ('asc' as const),
  }
  const setSort = (by: string | null, dir: 'asc' | 'desc') =>
    route.setQuery({ sort: by, dir: by && dir === 'desc' ? 'desc' : null, page: null })

  // `?dataset=` chooses the file to bring in: the approval matrix's "Upload the changed sheet" lands here.
  const [dataset, setDataset] = useState<string | null>(() => route.query.get('dataset'))
  const [staged, setStaged] = useState<StagedImport | null>(null)
  const [taken, setTaken] = useState<Taken | null>(null)
  const [lens, setLens] = useState<Lens>('all')
  const [openExceptions, setOpenExceptions] = useState<string | null>(null)

  const stage = useAction(async (type: string, file: File) => dims.stageImport(type, file))
  const apply = useAction(async (batchId: string) => dims.applyImport(batchId), {
    invalidate: ['imports', 'master:assets', 'master:products', 'products'],
  })
  const discard = useAction(discardImport)
  const add = useAction(addUnit)
  const off = useAction(takeUnitOff)
  const saveLocation = useAction(
    async (id: string, body: Record<string, string | null>) => dims.updateLocation(id, body),
    { invalidate: ['locations'] },
  )
  const changeCarrier = useAction(saveCarrier, { invalidate: ['carriers'] })
  const newCarrier = useAction(addCarrier, { invalidate: ['carriers'] })
  const changeUnit = useAction(saveUnit)
  const changeProduct = useAction(saveProduct)

  const chosen = dataset ?? datasets.data?.[0]?.code ?? null
  const described = datasets.data?.find((one) => one.code === chosen)
  const required = new Set(described?.requiredColumns ?? [])
  const columns = described?.columns ?? described?.requiredColumns ?? []

  const pick = async (file: File) => {
    if (!chosen) return
    setTaken(null)
    const result = await stage.run(chosen, file)
    if (result) {
      setStaged(result)
      setLens('all')
    }
  }

  const doApply = async () => {
    if (!staged) return
    const done = await apply.run(staged.batchId)
    if (!done) return
    setTaken({ batchId: staged.batchId, fileName: staged.fileName, written: done.rowsWritten, refused: done.refused })
    setStaged(null)
    history.refresh()
  }

  /** Saying no to the lot: nothing from the file is written, and it stays on the record as discarded. */
  const doDiscard = async () => {
    if (!staged) return
    const done = await discard.run(staged.batchId)
    if (done === null) return
    setStaged(null)
    history.refresh()
    toast.toast('Discarded. Nothing from it was written.')
  }

  const editLocation = async (row: LocationRow) => {
    const next = await sheet.open<Record<string, string>>({
      eyebrow: 'Location',
      title: row.name,
      sub: locationConsequence(row),
      wide: true,
      body: (ctl) => <LocationBody ctl={ctl} row={row} />,
      actions: [
        { label: 'Leave it as it is', value: null, tone: 'sec' },
        { label: 'Save the changes', value: FORM, tone: 'primary' },
      ],
    })
    if (!next) return
    const body: Record<string, string | null> = {}
    for (const field of EDITABLE) body[field.key] = next[field.key]?.trim() || null
    const done = await saveLocation.run(row.id, body)
    if (done) toast.toast(`${body['name'] ?? row.name} updated. Challans drawn from now on print it.`)
  }

  /**
   * A carrier, added or changed.
   *
   * The account code is the whole reason this screen exists: it prints as the
   * "Code" on every pickup request, Acme has one per carrier, and adding
   * Expeditors used to mean a deployment.
   */
  const editCarrier = async (row: CarrierRow | null) => {
    const answer = await sheet.open<{ name: string; accountCode: string; active: 'yes' | 'no' }>({
      eyebrow: 'Logistics provider',
      title: row ? row.name : 'Add a logistics provider',
      sub: 'The code prints on the pickup request sent to them.',
      body: (ctl) => <CarrierBody ctl={ctl} row={row} />,
      actions: [
        { label: 'Leave it', value: null, tone: 'sec' },
        { label: row ? 'Save it' : 'Add it', value: FORM, tone: 'primary' },
      ],
      validate: (value) => (value?.name.trim() ? null : 'A provider needs a name.'),
    })
    if (!answer) return
    const named = answer.name.trim()
    const accountCode = answer.accountCode.trim()
    const done = row
      ? await changeCarrier.run(row.id, { name: named, accountCode, isActive: answer.active === 'yes' })
      : await newCarrier.run({ name: named, ...(accountCode ? { accountCode } : {}) })
    if (done !== null) toast.toast(`${named} saved.`)
  }

  /**
   * Correcting one row of the demo inventory.
   *
   * One sheet over two records, because the register is one file over two:
   * six of its columns describe this unit and four describe the catalogue
   * number, which is every unit of it. The sheet says so under a heading
   * rather than hoping somebody knows, because "does this change one unit or
   * forty" is the question asked with a hand on the keyboard.
   *
   * Two requests, and only the halves that moved. A row whose rates are
   * untouched never sends a product write at all, so an audit of a rate is
   * still a list of the times somebody changed a rate.
   */
  const editRow = async (row: MasterRow) => {
    const before = inventoryValues(row)
    const answer = await sheet.open<InventoryForm | 'off'>({
      eyebrow: `Unit ${say(row['unitNo'])}${row['assetNumber'] ? ` · asset ${say(row['assetNumber'])}` : ''}`,
      title: say(row['description']) || 'This unit',
      sub: ratesFrom(row),
      wide: true,
      body: (ctl) => <InventoryBody ctl={ctl} start={before} />,
      actions: [
        { label: 'Leave it as it is', value: null, tone: 'sec' },
        ...(mayEditLocations ? [{ label: 'Take it off the list', value: 'off' as const, tone: 'quiet' as const }] : []),
        { label: 'Save it', value: FORM, tone: 'primary' },
      ],
      validate: (value) =>
        value === 'off' || value?.description.trim() ? null : 'A unit needs a description.',
    })
    if (!answer) return
    if (answer === 'off') return takeOff(row)

    const unit = unitDiff(before, answer)
    const product = productDiff(before, answer)
    const productId = say(row['productId'])
    if (!Object.keys(unit).length && !Object.keys(product).length) return toast.toast('Nothing changed.')

    let moved = 0
    if (Object.keys(unit).length) {
      const done = await changeUnit.run(say(row['id']), unit)
      if (!done) return
      moved += done.changed
    }
    if (Object.keys(product).length && productId) {
      const done = await changeProduct.run(productId, product)
      if (!done) return
      moved += done.changed
    }
    toast.toast(changedWord(moved))
  }

  /**
   * Adding a unit DIMS did not have: of a catalogue number it carries, or of a
   * new one made with it. It goes on the shelf at the demo room.
   */
  const addRow = async () => {
    const answer = await sheet.open<NewUnitForm>({
      eyebrow: 'Demo inventory',
      title: 'Add a unit',
      sub: 'It goes on the list, standing at the demo room, free to book.',
      wide: true,
      body: (ctl) => <AddUnitBody ctl={ctl} />,
      actions: [
        { label: 'Leave it', value: null, tone: 'sec' },
        { label: 'Add it', value: FORM, tone: 'primary' },
      ],
      validate: (value) => (value ? newUnitProblem(value) : 'Pick the catalogue number it is a unit of.'),
    })
    if (!answer) return
    const done = await add.run(newUnitBody(answer))
    if (done) toast.toast(addedWord(done.label))
  }

  /** Off the list: deleted where it was never booked, retired with a reason where it was. */
  const takeOff = async (row: MasterRow) => {
    const removal = removalOf(row)
    const reason =
      removal.kind === 'retire'
        ? await sheet.open<{ reason: string }>({
            eyebrow: 'Demo inventory',
            title: removal.title,
            sub: removal.sub,
            body: (ctl) => <RetireBody ctl={ctl} />,
            actions: [
              { label: 'Keep it', value: null, tone: 'sec' },
              { label: 'Retire it', value: FORM, tone: 'dark' },
            ],
            validate: (value) => ((value?.reason.trim().length ?? 0) >= 3 ? null : 'Say why it is being retired.'),
          })
        : await sheet.open<true>({
            eyebrow: 'Demo inventory',
            title: removal.title,
            sub: removal.sub,
            actions: [
              { label: 'Keep it', value: null, tone: 'sec' },
              { label: 'Delete it', value: true, tone: 'dark' },
            ],
          })
    if (!reason) return
    const done = await off.run(say(row['id']), reason === true ? null : { reason: reason.reason.trim() })
    if (done) toast.toast(done === 'deleted' ? 'Deleted.' : 'Retired. Its record stays.')
  }

  return (
    <Page head={masterHeading(history.data ?? [], history.loading && !history.data)} sub={masterSub(!isFinance)}>
      {stage.refusal ? <FieldMsg kind="block" error={stage.refusal} /> : null}
      {apply.refusal ? <FieldMsg kind="block" error={apply.refusal} /> : null}
      {saveLocation.refusal ? <FieldMsg kind="block" error={saveLocation.refusal} /> : null}
      {changeCarrier.refusal ? <FieldMsg kind="block" error={changeCarrier.refusal} /> : null}
      {newCarrier.refusal ? <FieldMsg kind="block" error={newCarrier.refusal} /> : null}
      {changeUnit.refusal ? <FieldMsg kind="block" error={changeUnit.refusal} /> : null}
      {changeProduct.refusal ? <FieldMsg kind="block" error={changeProduct.refusal} /> : null}
      {add.refusal ? <FieldMsg kind="block" error={add.refusal} /> : null}
      {off.refusal ? <FieldMsg kind="block" error={off.refusal} /> : null}
      {discard.refusal ? <FieldMsg kind="block" error={discard.refusal} /> : null}

      <Tabs tabs={isFinance ? FINANCE_TABS : TABS} open={tab} onOpen={goTab} />

      {tab === 'inventory' && mayEditLocations ? (
        <div className="foot mt-16">
          <Cta size="sm" onClick={() => void addRow()}>
            Add a unit
          </Cta>
        </div>
      ) : null}

      {tab === 'inventory' ? (
        <MasterTable
          dataset="assets"
          columns={ASSET_COLUMNS}
          lenses={ASSET_LENSES}
          query={query}
          onQuery={setQuery}
          lens={filter}
          onLens={setFilter}
          page={page}
          onPage={setPage}
          sort={sort}
          onSort={setSort}
          onEdit={mayEditCatalogue ? editRow : undefined}
          standing={{ label: 'Standing', value: standing, options: STANDINGS, onChange: setStanding }}
          placeholder="Description, serial, catalogue, asset or DIMS number"
          nothing="No unit matches that."
        />
      ) : null}

      {tab === 'customers' ? (
        <MasterTable
          dataset="customers"
          columns={CUSTOMER_COLUMNS}
          lenses={CUSTOMER_LENSES}
          query={query}
          onQuery={setQuery}
          lens={filter}
          onLens={setFilter}
          page={page}
          onPage={setPage}
          sort={sort}
          onSort={setSort}
          placeholder="Name, city, SAP code or GSTIN"
          nothing="No customer matches that."
        />
      ) : null}

      {tab === 'people' ? (
        <MasterTable
          dataset="people"
          columns={PEOPLE_COLUMNS}
          lenses={[{ key: 'all', label: 'Everyone' }]}
          query={query}
          onQuery={setQuery}
          lens={filter}
          onLens={setFilter}
          page={page}
          onPage={setPage}
          sort={sort}
          onSort={setSort}
          placeholder="Name or email"
          nothing="Nobody by that name."
        />
      ) : null}

      {tab === 'locations' ? (
        <div className="card mt-20">
          <Eyebrow style={{ padding: '16px 20px 4px' }}>Our locations</Eyebrow>
          {ourLocations(locations.data ?? []).map((row) => (
            <div key={row.id}>
              <div className="korow">
                <span className="fv">
                  <span className="f">{row.isOriginWarehouse ? 'The demo room' : 'Office'}</span>
                  <span className="v">
                    {row.code}
                    <span className="note">{row.isOriginWarehouse ? 'where every movement starts' : row.type}</span>
                  </span>
                </span>
                {mayEditLocations ? (
                  <PillButton size="sm" onClick={() => void editLocation(row)}>
                    Change
                  </PillButton>
                ) : (
                  <span />
                )}
              </div>
              {LOCATION_FIELDS.map((field) => (
                <div className="korow" key={field.key}>
                  <span className="fv">
                    <span className="f">{field.label}</span>
                    <span className={field.mono ? 'v' : 'v plain'}>{valueOf(row, field)}</span>
                  </span>
                  <span />
                </div>
              ))}
            </div>
          ))}
          {locations.data && locations.data.length === 0 ? (
            <EmptyState>No location has been set up yet.</EmptyState>
          ) : null}
        </div>
      ) : null}

      {tab === 'carriers' ? (
        <div className="card mt-20">
          <Eyebrow className="card-eyebrow">Who DIMS books with</Eyebrow>
          {(carriers.data ?? []).map((row) => (
            <div className="korow" key={row.id}>
              <span className="fv">
                <span className="f">{row.name}</span>
                <span className="v">
                  {row.accountCode ?? '—'}
                  <span className="note">{row.isActive ? 'offered' : 'retired'}</span>
                </span>
              </span>
              <PillButton size="sm" onClick={() => void editCarrier(row)}>
                Change
              </PillButton>
            </div>
          ))}
          {carriers.data && carriers.data.length === 0 ? (
            <EmptyState>No logistics provider has been set up yet.</EmptyState>
          ) : null}
          <div className="korow">
            <span className="fv">
              <span className="f">Somebody new</span>
              <span className="v plain">Their name, and our account code with them.</span>
            </span>
            <PillButton size="sm" onClick={() => void editCarrier(null)}>
              Add one
            </PillButton>
          </div>
        </div>
      ) : null}

      {tab === 'numbers' ? <ChallanNumbers /> : null}

      {tab === 'imports' ? (
        <>
          <ImportSteps at={importStep(staged, taken !== null)} />

          <div className="card mt-16">
            <Eyebrow className="card-eyebrow">Choose the file</Eyebrow>
            <div className="card-body">
              <div className="chips">
                {(datasets.data ?? []).map((one) => (
                  <button
                    key={one.code}
                    type="button"
                    className={`opt sm${chosen === one.code ? ' on' : ''}`}
                    aria-pressed={chosen === one.code}
                    onClick={() => setDataset(one.code)}
                  >
                    {one.label}
                  </button>
                ))}
              </div>
              {columns.length ? (
                <>
                  <Eyebrow className="mt-18">The columns it reads · * must be there</Eyebrow>
                  <div className="chips mt-8">
                    {columns.map((column) => (
                      <Tag key={column} tone="grey">
                        {column.trim()}
                        {required.has(column) ? <span className="req"> *</span> : null}
                      </Tag>
                    ))}
                  </div>
                </>
              ) : null}
              <div className="pick-file">
                <Workbook busy={stage.running} onFile={(file) => void pick(file)} />
                {/*
                  * Start from what is already there. Changing nine customers out
                  * of five thousand should not start with retyping five thousand:
                  * the download is the master as it stands, in the shape the
                  * parser reads -- with DIMS's own number on every unit.
                  */}
                {chosen ? (
                  <PillButton external href={dims.importTemplateUrl(chosen)}>
                    Download what is there now
                  </PillButton>
                ) : null}
              </div>
            </div>
          </div>

          {staged ? (
            <div className="card">
              <Eyebrow className="card-eyebrow">Check it · {staged.fileName}</Eyebrow>
              <div className="card-body">
                <Tag tone="yellow" icon="info">
                  Nothing has changed yet
                </Tag>
              </div>
              <div className="kpis card-body">
                {countsOf(staged).map((count) => (
                  <button
                    key={count.lens}
                    type="button"
                    className="kpi"
                    aria-pressed={lens === count.lens}
                    onClick={() => setLens(count.lens)}
                  >
                    <span className="k">{count.label}</span>
                    <span className={`v${count.lens === 'refused' && count.n ? ' red' : count.lens === 'new' || count.lens === 'change' ? ' green' : ''}`}>
                      {count.n}
                    </span>
                  </button>
                ))}
              </div>
              <div className="preview">
                {staged.preview
                  .filter((row) => inLens(row.outcome, lens))
                  .map((row) => (
                    <div className="korow" key={`${row.rowNumber}:${row.key}`}>
                      <span className="fv">
                        <span className="f">row {row.rowNumber}</span>
                        <span className="v plain">
                          {row.key}
                          <span className="note">{previewLine(row)}</span>
                        </span>
                      </span>
                      <Tag tone={OUTCOME_TONE[row.outcome]}>{OUTCOME_WORD[row.outcome]}</Tag>
                    </div>
                  ))}
              </div>
              <div className="card-body">
                <Eyebrow>Accept it</Eyebrow>
                <div className="small muted mt-4">{applyConsequence(staged)}</div>
                <div className="foot mt-10">
                  <Cta reason={applyBlocker(staged)} busy={apply.running} onClick={() => void doApply()}>
                    {applyLabel(staged)}
                  </Cta>
                  {staged.rejectedCount ? (
                    <PillButton external href={dims.importRejectedUrl(staged.batchId)}>
                      Download the refused rows
                    </PillButton>
                  ) : null}
                  <LinkButton quiet onClick={() => void doDiscard()}>
                    Discard the file
                  </LinkButton>
                </div>
              </div>
            </div>
          ) : null}

          {taken ? (
            <div className="card">
              <Eyebrow className="card-eyebrow">Done · {taken.fileName}</Eyebrow>
              <div className="card-body">
                <Tag tone="green" icon="tick">
                  {`${taken.written} ${taken.written === 1 ? 'row' : 'rows'} written`}
                </Tag>
                {taken.refused ? (
                  <div className="foot mt-10">
                    <span className="small muted">
                      {taken.refused === 1 ? 'One row was refused.' : `${taken.refused} rows were refused.`}
                    </span>
                    <PillButton external href={dims.importRejectedUrl(taken.batchId)}>
                      Download the refused rows
                    </PillButton>
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}

          <div className="card">
            <Eyebrow className="card-eyebrow">What has come in</Eyebrow>
            {(history.data ?? []).length === 0 ? (
              <EmptyState>No file has come in yet.</EmptyState>
            ) : (
              (history.data ?? []).map((batch) => (
                <div key={batch.id}>
                  <div className="korow">
                    <span className="fv">
                      <span className="f">{batch.fileName}</span>
                      <span className="v plain">
                        {batch.label}
                        <span className="note">
                          {formatDate(batch.receivedAt)} · {batch.uploadedBy} · {batchSummary(batch)}
                        </span>
                      </span>
                    </span>
                    <Tag tone={batchTone(batch)}>{batchWord(batch)}</Tag>
                  </div>
                  {batch.exceptionCount ? (
                    <div className="card-body foot">
                      <LinkButton onClick={() => setOpenExceptions(openExceptions === batch.id ? null : batch.id)}>
                        {batch.exceptionCount} refused
                      </LinkButton>
                      <PillButton size="sm" external href={dims.importRejectedUrl(batch.id)}>
                        Download them
                      </PillButton>
                      {openExceptions === batch.id ? <Exceptions batchId={batch.id} /> : null}
                    </div>
                  ) : null}
                </div>
              ))
            )}
          </div>
        </>
      ) : null}
    </Page>
  )
}

/** What a taken-in file left behind, for the Done step. */
interface Taken {
  readonly batchId: string
  readonly fileName: string
  readonly written: number
  readonly refused: number
}

/**
 * The three steps a file takes, and the fourth that says it is over. Not
 * links: a step is where the file is, not a place to go back to.
 */
function ImportSteps({ at }: { at: number }) {
  return (
    <nav className="stepper mt-16" aria-label="Bringing a file in">
      {IMPORT_STEPS.map((label, index) => {
        const n = index + 1
        const state = n < at ? 'done' : n === at ? 'on' : ''
        return (
          <span
            key={label}
            className={`seg ${state}`.trim()}
            aria-label={`Step ${n} of ${IMPORT_STEPS.length}: ${label}`}
            {...(n === at ? { 'aria-current': 'step' as const } : {})}
          >
            <span className="fill">
              <i />
            </span>
            <span className="lab">
              <span className="num">{n}</span>
              <span className="txt">{label}</span>
            </span>
          </span>
        )
      })}
    </nav>
  )
}

function Workbook({ busy, onFile }: { busy: boolean; onFile: (file: File) => void }) {
  const [over, setOver] = useState(false)
  return (
    <label
      className={over ? 'drop over' : 'drop'}
      onDragOver={(event) => {
        event.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault()
        setOver(false)
        const file = event.dataTransfer.files?.[0]
        if (file) onFile(file)
      }}
    >
      <input
        type="file"
        accept=".xlsx,.xls"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) onFile(file)
        }}
      />
      <span className="cta sm">{busy ? 'Reading…' : 'Choose a workbook'}</span>
    </label>
  )
}

function Exceptions({ batchId }: { batchId: string }) {
  const rows = useResource(`exceptions:${batchId}`, () => dims.importExceptions(batchId), { maxAge: 60_000 })
  return (
    <div className="mt-10">
      {(rows.data ?? []).slice(0, 60).map((row) => (
        <div className="small mt-4" key={row.id}>
          row {row.rowNumber ?? '—'} · {row.message}
        </div>
      ))}
    </div>
  )
}

/*
 * The issuer block on every challan, so the two fields a tax officer reads
 * are judged as they are typed rather than after the challan is drawn.
 */
interface CarrierRow {
  id: string
  key: string
  name: string
  accountCode: string | null
  isActive: boolean
}

/**
 * Name, code, offered.
 *
 * The key a movement stores is generated from the name when the row is made
 * and is not shown: a stored value that followed a display name around is how
 * a two-year-old challan stops saying who carried it. Retiring a provider
 * takes it out of the picker and leaves every movement that used it readable.
 */
/**
 * One row of the demo inventory, under two headings.
 *
 * In the register's own order, so somebody with the workbook open and the
 * screen open is reading the same list twice rather than hunting. The heading
 * is what carries the consequence: everything under the second one is the
 * catalogue number's, which is every unit of it.
 */
function InventoryBody({ ctl, start }: { ctl: SheetCtl<InventoryForm | 'off'>; start: InventoryForm }) {
  const form = useForm<InventoryForm>(start, [], ctl as SheetCtl<InventoryForm>)
  return (
    <>
      <Field label="Description">
        <Input value={form.values.description} onChange={(value) => form.set({ description: value })} />
      </Field>
      <Field label="Serial number" optional>
        <Input
          shape="serial"
          value={form.values.serialNumber}
          onChange={(value) => form.set({ serialNumber: value })}
          placeholder="Blank where the unit has none"
        />
      </Field>
      <Field label="Category" as="group">
        <Toggle
          options={[
            { value: 'Instrument', label: 'Instrument' },
            { value: 'Accessories', label: 'Accessories' },
            { value: 'Software', label: 'Software' },
          ]}
          value={form.values.category}
          onPick={(value) => form.set({ category: value })}
        />
      </Field>
      <Field label="Division" as="group">
        <Toggle
          options={[
            { value: 'LSG', label: 'LSG' },
            { value: 'CDG', label: 'CDG' },
            { value: '', label: 'Neither' },
          ]}
          value={form.values.division}
          onPick={(value) => form.set({ division: value })}
        />
      </Field>
      <Field label="Net book value">
        <Input shape="money" value={form.values.netBookValue} onChange={(value) => form.set({ netBookValue: value })} />
      </Field>
      <Field label="Value for movement" optional>
        <Input
          shape="money"
          value={form.values.movementValue}
          onChange={(value) => form.set({ movementValue: value })}
          placeholder="What it moves at"
        />
      </Field>
      <div className="small muted mt-8">The figure the challan carries when the book value is nil.</div>

      <div className="sect mt-22">{EVERY_UNIT}</div>
      <Field label="Catalogue number">
        <Input
          value={form.values.catalogueNumber}
          onChange={(value) => form.set({ catalogueNumber: value })}
        />
      </Field>
      <div className="small muted mt-8">Respelling it moves every unit of it; it cannot take another's.</div>
      <Field label="HSN">
        <Input shape="hsn" value={form.values.hsnCode} onChange={(value) => form.set({ hsnCode: value })} />
      </Field>
      <Field label="IGST rate, per cent">
        <Input shape="gstRate" value={form.values.gstRate} onChange={(value) => form.set({ gstRate: value })} />
      </Field>
      <Field label="Compensation cess, per cent" optional>
        <Input
          shape="gstRate"
          value={form.values.cessRate}
          onChange={(value) => form.set({ cessRate: value })}
          placeholder="Blank where the HSN attracts none"
        />
      </Field>
      <Field label="Before the demo can start, this" as="group">
        <Toggle
          options={[
            { value: 'true', label: 'Needs installing' },
            { value: 'false', label: 'Is plug and play' },
            { value: '', label: 'Nobody has said' },
          ]}
          value={form.values.requiresInstallation}
          onPick={(value) => form.set({ requiresInstallation: value })}
        />
      </Field>
      <div className="small muted mt-8">It decides whether the demo clock starts at installation or at delivery.</div>
    </>
  )
}

/**
 * A unit DIMS did not have. The catalogue number first -- one DIMS carries,
 * picked, or a new one typed -- then the unit's own columns, in the
 * register's order.
 */
function AddUnitBody({ ctl }: { ctl: SheetCtl<NewUnitForm> }) {
  const form = useForm<NewUnitForm>(EMPTY_NEW_UNIT, [], ctl)
  const [term, setTerm] = useState('')
  const found = useSearchResource<MasterPage>(term, {
    key: (q) => KEYS.master('products', 'all', 0, q, null, 'asc'),
    fetch: (q) => findProducts(q),
    minLength: 2,
  })
  const v = form.values
  return (
    <>
      <Field label="A unit of" as="group">
        <Toggle
          options={[
            { value: 'known', label: 'A catalogue number DIMS has' },
            { value: 'new', label: 'A new catalogue number' },
          ]}
          value={v.of}
          onPick={(value) => form.set({ of: value })}
        />
      </Field>

      {v.of === 'known' ? (
        <>
          <Field label="Catalogue number" required>
            <Input
              value={v.productId ? v.productLabel : term}
              onChange={(value) => {
                setTerm(value)
                form.set({ productId: '', productLabel: '' })
              }}
              placeholder="Its number or its name"
            />
          </Field>
          {!v.productId && term.trim().length >= 2 ? (
            <div className="chips grid mt-8">
              {(found.data?.rows ?? []).slice(0, 8).map((row) => (
                <button
                  key={say(row['id'])}
                  type="button"
                  className="opt sm"
                  onClick={() =>
                    form.set({
                      productId: say(row['id']),
                      productLabel: `${say(row['catalogueNumber'])} · ${say(row['description'])}`,
                    })
                  }
                >
                  {`${say(row['catalogueNumber'])} · ${say(row['description'])}`}
                </button>
              ))}
              {found.data && !found.data.rows.length ? (
                <span className="small muted">DIMS carries nothing by that name. Add it as a new one.</span>
              ) : null}
            </div>
          ) : null}
        </>
      ) : (
        <>
          <Field label="Catalogue number" required>
            <Input value={v.catalogueNumber} onChange={(value) => form.set({ catalogueNumber: value })} />
          </Field>
          <Field label="What it is" required>
            <Input
              value={v.productDescription}
              onChange={(value) => form.set({ productDescription: value })}
              placeholder="As the register names it"
            />
          </Field>
          <Field label="HSN" optional>
            <Input shape="hsn" value={v.hsnCode} onChange={(value) => form.set({ hsnCode: value })} />
          </Field>
          <Field label="IGST rate, per cent" optional>
            <Input shape="gstRate" value={v.gstRate} onChange={(value) => form.set({ gstRate: value })} />
          </Field>
          <Field label="Before the demo can start, it" as="group">
            <Toggle
              options={[
                { value: 'true', label: 'Needs installing' },
                { value: 'false', label: 'Is plug and play' },
                { value: '', label: 'Nobody has said' },
              ]}
              value={v.requiresInstallation}
              onPick={(value) => form.set({ requiresInstallation: value })}
            />
          </Field>
        </>
      )}

      <div className="sect mt-22">This unit</div>
      <Field label="Serial number" optional>
        <Input
          shape="serial"
          value={v.serialNumber}
          onChange={(value) => form.set({ serialNumber: value })}
          placeholder="Blank where it has none: DIMS numbers it"
        />
      </Field>
      <Field label="Description" optional>
        <Input
          value={v.description}
          onChange={(value) => form.set({ description: value })}
          placeholder="The catalogue number's own, unless this one differs"
        />
      </Field>
      <Field label="Category" as="group">
        <Toggle
          options={[
            { value: 'Instrument', label: 'Instrument' },
            { value: 'Accessories', label: 'Accessories' },
            { value: 'Software', label: 'Software' },
          ]}
          value={v.category}
          onPick={(value) => form.set({ category: value })}
        />
      </Field>
      <Field label="Division" as="group">
        <Toggle
          options={[
            { value: 'LSG', label: 'LSG' },
            { value: 'CDG', label: 'CDG' },
            { value: '', label: 'Neither' },
          ]}
          value={v.division}
          onPick={(value) => form.set({ division: value })}
        />
      </Field>
      <Field label="Net book value" optional>
        <Input shape="money" value={v.netBookValue} onChange={(value) => form.set({ netBookValue: value })} />
      </Field>
      <Field label="Value for movement" optional>
        <Input
          shape="money"
          value={v.movementValue}
          onChange={(value) => form.set({ movementValue: value })}
          placeholder="What it moves at"
        />
      </Field>
    </>
  )
}

/** Why a unit with a history is leaving the list: it is kept with the record. */
function RetireBody({ ctl }: { ctl: SheetCtl<{ reason: string }> }) {
  const form = useForm<{ reason: string }>({ reason: '' }, [], ctl)
  return (
    <Field label="Why" required>
      <Input
        value={form.values.reason}
        onChange={(value) => form.set({ reason: value })}
        placeholder="Written off, sold, returned to the factory"
      />
    </Field>
  )
}

function CarrierBody({
  ctl,
  row,
}: {
  ctl: SheetCtl<{ name: string; accountCode: string; active: 'yes' | 'no' }>
  row: CarrierRow | null
}) {
  const form = useForm<{ name: string; accountCode: string; active: 'yes' | 'no' }>(
    {
      name: row?.name ?? '',
      accountCode: row?.accountCode ?? '',
      active: row === null || row.isActive ? 'yes' : 'no',
    },
    [],
    ctl,
  )
  return (
    <>
      <Field label="Name">
        <Input value={form.values.name} onChange={(value) => form.set({ name: value })} />
      </Field>
      <Field label="Code" optional>
        <Input
          value={form.values.accountCode}
          onChange={(value) => form.set({ accountCode: value })}
          placeholder="Our account with them"
        />
      </Field>
      {row ? (
        <Field label="Still offered?" as="group">
          <Toggle
            options={[
              { value: 'yes', label: 'Offered' },
              { value: 'no', label: 'Retired' },
            ]}
            value={form.values.active}
            onPick={(value) => form.set({ active: value })}
          />
        </Field>
      ) : null}
    </>
  )
}

function LocationBody({ ctl, row }: { ctl: SheetCtl<Record<string, string>>; row: LocationRow }) {
  const start: Record<string, string> = {}
  for (const field of EDITABLE) {
    const value = row[field.key]
    start[field.key] = typeof value === 'string' ? value : ''
  }
  const form = useForm<Record<string, string>>(start, LOCATION_RULES, ctl)
  return (
    <>
      {EDITABLE.map((field) => (
        <Field key={field.key} label={field.label}>
          <Input
            {...(field.shape ? { shape: field.shape } : {})}
            value={form.values[field.key] ?? ''}
            onChange={(value) => form.set({ [field.key]: value })}
          />
          <FieldNote>{form.msg(field.key)}</FieldNote>
        </Field>
      ))}
    </>
  )
}

const LOCATION_RULES: Rule<Record<string, string>>[] = [
  {
    on: 'pincode',
    when: (v) => (!v['pincode'] || /^\d{6}$/.test(v['pincode'].trim()) ? null : 'A pin code is six digits.'),
  },
  {
    on: 'gstin',
    when: (v) =>
      !v['gstin'] || v['gstin'].trim().length === 15 ? null : 'A GSTIN is fifteen characters.',
  },
]
