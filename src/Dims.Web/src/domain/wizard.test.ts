import { describe, expect, it } from 'vitest'
import {
  addressChanged,
  answersFromDraft,
  demoWindowSummary,
  EMPTY,
  blockerFor,
  createBody,
  editBody,
  forSomebodyElse,
  heldFor,
  heldKey,
  ownAnswers,
  demoWindowProblem,
  fieldProblems,
  initialAnswers,
  blankAfter,
  chooseUnit,
  chosenFacts,
  leftLine,
  lockedPickup,
  papersNeededLine,
  reachableTo,
  shipToBody,
  stepFrom,
  stepsFor,
  thingsLeft,
  unitOfLine,
  unitsOfLine,
  unitWords,
  type Answers,
} from './wizard'

const TODAY = '2026-09-14'

function answers(over: Partial<Answers> = {}): Answers {
  return { ...EMPTY, ...over }
}

describe('the steps', () => {
  it('asks Sales Admin who it is for, and does not ask a requestor', () => {
    expect(stepsFor(true).map((step) => step.key)).toEqual(['for', 'what', 'where', 'purpose', 'when', 'papers', 'send'])
    expect(stepsFor(false).map((step) => step.key)).toEqual(['what', 'where', 'purpose', 'when', 'papers', 'send'])
  })

  /*
   * What before Where, so the Where step can draw the journey: the left-hand
   * end of it is the pickup point of the unit, which is not known until the
   * unit is chosen.
   */
  it('asks what is moving before where it goes', () => {
    for (const admin of [true, false]) {
      const keys = stepsFor(admin).map((step) => step.key)
      expect(keys.indexOf('what')).toBeLessThan(keys.indexOf('where'))
    }
  })

  /**
   * Step 3 is a different question for the two personas, so anything linking
   * to a particular question from outside the wizard names the key.
   */
  it('finds a step by its key as well as by its number', () => {
    const steps = stepsFor(false)
    expect(stepFrom(steps, 'what')?.key).toBe('what')
    expect(stepFrom(steps, '2')?.key).toBe('where')
    expect(stepFrom(stepsFor(true), '2')?.key).toBe('what')
    expect(stepFrom(steps, 'nonsense')).toBeUndefined()
  })

  it('numbers them from one, whoever is asking', () => {
    expect(stepsFor(false)[0]?.n).toBe(1)
    expect(stepsFor(true)[0]?.n).toBe(1)
  })
})

describe('what stands in the way', () => {
  it('wants a destination before anything else about it', () => {
    expect(blockerFor('where', answers())).toBe('Say where it is going.')
    expect(blockerFor('where', answers({ shipToName: 'AIIMS' }))).toContain('city and a state')
    expect(
      blockerFor('where', answers({ shipToName: 'AIIMS', city: 'Delhi', state: '07', stateName: 'Delhi' })),
    ).toBeNull()
  })

  /*
   * The code identifies the state and the name is what prints and what the API
   * is given. A destination carrying only the code passed this check and was
   * then refused at create with `"27" is not a state DIMS recognises` -- on the
   * When step, three steps after the mistake was made.
   */
  it('is not satisfied by a state code with no name behind it', () => {
    expect(blockerFor('where', answers({ shipToName: 'AIIMS', city: 'Mumbai', state: '27' }))).toContain(
      'city and a state',
    )
  })

  // A booking addressed to the warehouse is a return, and the API refuses it
  // at create, at submit and at approval.
  it('refuses the warehouse as a destination', () => {
    const home = answers({ shipToName: 'Acme Chennai demo room', city: 'Chennai', state: 'TN' })
    expect(blockerFor('where', home, { addressIsHome: true })).toContain('Chennai warehouse')
  })

  it('wants an instrument, a purpose and a division', () => {
    expect(blockerFor('what', answers())).toBe('Add at least one instrument.')
    expect(blockerFor('purpose', answers())).toBe('Say what it is for.')
    expect(blockerFor('purpose', answers({ purpose: 'A' }))).toContain('division')
    expect(blockerFor('purpose', answers({ purpose: 'A', division: 'LSG' }))).toBeNull()
  })

  it('names the papers that are missing, and counts them', () => {
    const one = blockerFor('papers', answers(), { missingPapers: [{ label: 'Customer request' }] })
    expect(one).toBe('One paper is still to attach: Customer request.')
    const two = blockerFor('papers', answers(), {
      missingPapers: [{ label: 'Customer request' }, { label: 'Signed Sales Evaluation Agreement' }],
    })
    expect(two).toContain('2 papers are still to attach')
  })

  it('lets the last step through, because it is the summary', () => {
    expect(blockerFor('send', answers())).toBeNull()
  })
})

describe('the demo window', () => {
  it('says nothing until both dates are answered', () => {
    expect(demoWindowProblem({ demoDate: '', expectedReturnDate: '' }, 45, TODAY)).toBeNull()
    expect(demoWindowProblem({ demoDate: '2026-09-20', expectedReturnDate: '' }, 45, TODAY)).toBeNull()
  })

  it('refuses a plan for a day that has gone', () => {
    expect(demoWindowProblem({ demoDate: '2026-09-01', expectedReturnDate: '2026-09-20' }, 45, TODAY)).toContain(
      'in the past',
    )
  })

  it('refuses a return before the demo', () => {
    expect(demoWindowProblem({ demoDate: '2026-09-20', expectedReturnDate: '2026-09-18' }, 45, TODAY)).toContain(
      'cannot come back before it goes',
    )
  })

  it('counts the days against the allowance and names both numbers', () => {
    const over = demoWindowProblem({ demoDate: '2026-09-20', expectedReturnDate: '2026-12-20' }, 45, TODAY)
    expect(over).toBe('That is 91 days with the instrument, and this purpose allows 45.')
    expect(demoWindowProblem({ demoDate: '2026-09-20', expectedReturnDate: '2026-10-20' }, 45, TODAY)).toBeNull()
  })

  it('has no opinion where the purpose sets no allowance', () => {
    expect(demoWindowProblem({ demoDate: '2026-09-20', expectedReturnDate: '2027-09-20' }, null, TODAY)).toBeNull()
  })
})

describe('one request, one pickup point', () => {
  it('fixes the place on the first line', () => {
    expect(lockedPickup([])).toBeNull()
    expect(
      lockedPickup([
        { productId: 'p', catalogueNumber: 'c', description: 'd', slotId: 's', pickupKey: 'CHENNAI', pickupLabel: 'Chennai' },
      ]),
    ).toBe('CHENNAI')
  })
})

describe('what the API is given', () => {
  it('sends a slot, never a serial, and a line per instrument', () => {
    const body = createBody(
      answers({
        purpose: 'A',
        division: 'LSG',
        lines: [
          { productId: 'p1', catalogueNumber: 'c1', description: 'd1', slotId: 'slot-1', pickupKey: 'CHENNAI', pickupLabel: 'Chennai' },
        ],
      }),
      false,
    )
    expect(body['lines']).toEqual([{ productId: 'p1', quantityRequested: 1, preferredAssetId: 'slot-1' }])
    expect(body['categoryCode']).toBe('A')
  })

  it('carries the tender block only for a tender', () => {
    expect(createBody(answers({ purpose: 'A' }), false)['tenderNumber']).toBeUndefined()
    expect(createBody(answers({ purpose: 'H', tenderNumber: 'T-9' }), false)['tenderNumber']).toBe('T-9')
  })

  it('names the person it is raised for, only when the desk raises it for somebody else', () => {
    expect(createBody(answers(), true)['requestorUserId']).toBeUndefined()
    expect(createBody(answers({ forUserId: 'u-2' }), true)['requestorUserId']).toBe('u-2')
    // A requestor's own answers never name anybody: the API refuses it from them.
    expect(createBody(answers({ forUserId: 'u-2' }), false)['requestorUserId']).toBeUndefined()
    expect(editBody(answers({ forUserId: 'u-2' }))['requestorUserId']).toBeUndefined()
  })

  it('falls back to the city for an address with no street', () => {
    const body = shipToBody(answers({ shipToName: 'AIIMS', city: 'Delhi', state: 'DL' }))
    expect(body['addressLines']).toBe('Delhi')
    expect(body['gstin']).toBeNull()
  })
})

describe('the plan, said back', () => {
  /**
   * Filling in two dates produced no answer at all unless the plan broke a
   * rule — a form that only ever speaks to say no. The length is the fact both
   * the requestor and the approver are weighing, and it was nowhere on the
   * screen that asked for it.
   */
  it('says how long the instrument is out for, and what the purpose allows', () => {
    expect(demoWindowSummary({ demoDate: '2026-09-28', expectedReturnDate: '2026-11-20' }, 90)).toBe(
      '53 days with the instrument · this purpose allows 90',
    )
  })

  it('leaves out an allowance nobody has set', () => {
    expect(demoWindowSummary({ demoDate: '2026-09-28', expectedReturnDate: '2026-10-01' }, null)).toBe(
      '3 days with the instrument',
    )
  })

  it('says nothing until both ends of the plan exist', () => {
    expect(demoWindowSummary({ demoDate: '2026-09-28', expectedReturnDate: '' }, 90)).toBeNull()
    expect(demoWindowSummary({ demoDate: '', expectedReturnDate: '2026-11-20' }, 90)).toBeNull()
  })

  /** A backwards plan is a refusal's business, not a summary's. */
  it('says nothing about a return that is before the demo', () => {
    expect(demoWindowSummary({ demoDate: '2026-11-20', expectedReturnDate: '2026-09-28' }, 90)).toBeNull()
  })
})


/**
 * Values that are present and cannot be what they claim to be.
 *
 * "GSTIN GSTCustomer" and "Test / 9999999999" both went through the wizard,
 * onto a request, past a review and onto an approval. Master data's own
 * location form has checked a GSTIN for fifteen characters all along; the form
 * sixty salespeople use checked nothing.
 */
describe('a value that cannot be what it says it is', () => {
  it('knows GSTCustomer is not a registration', () => {
    expect(fieldProblems({ gstin: 'GSTCustomer' }).gstin).toContain('15 characters')
  })

  it('takes a real one', () => {
    expect(fieldProblems({ gstin: '27AABCU9603R1ZM' })).toEqual({})
  })

  it('does not mind the case it was typed in', () => {
    expect(fieldProblems({ gstin: '27aabcu9603r1zm' })).toEqual({})
  })

  it('knows 9999999999 is not a mobile number', () => {
    expect(fieldProblems({ contactPhone: '9999999999' })).toEqual({})
    expect(fieldProblems({ contactPhone: '1234567890' }).contactPhone).toContain('6 to 9')
  })

  it('reads a number typed with spaces or a dash', () => {
    expect(fieldProblems({ contactPhone: '98200 11223' })).toEqual({})
    expect(fieldProblems({ contactPhone: '98200-11223' })).toEqual({})
  })

  it('wants six digits in a pin code, not starting at zero', () => {
    expect(fieldProblems({ pincode: '400012' })).toEqual({})
    expect(fieldProblems({ pincode: '40001' }).pincode).toContain('six digits')
    expect(fieldProblems({ pincode: '040012' }).pincode).toContain('six digits')
  })

  /**
   * Blank is the blocker's business. A form that nags about an empty optional
   * field is a form that teaches people to read past its messages.
   */
  it('says nothing at all about a blank field', () => {
    expect(fieldProblems({ gstin: '', contactPhone: '', pincode: '' })).toEqual({})
    expect(fieldProblems({})).toEqual({})
  })
})

describe('what the form already knows', () => {
  const arjun = { id: 'u1', displayName: 'Arjun Pike', division: 'LSG' as const }

  /**
   * The account says LSG, the request is his, and Purpose still asked -- and
   * gated Continue on the answer.
   */
  it('takes the division off the account of the person raising it', () => {
    expect(initialAnswers(arjun, false).division).toBe('LSG')
    expect(blockerFor('purpose', { ...initialAnswers(arjun, false), purpose: 'SALES_EVAL' })).toBeNull()
  })

  it('names them as the owner, so the first step is already answered', () => {
    expect(initialAnswers(arjun, false).forWhom).toBe('me')
    expect(initialAnswers(arjun, false).forName).toBe('Arjun Pike')
  })

  /** The desk raises bookings for other people; their division is not the answer. */
  it('assumes nothing when the desk is raising it', () => {
    expect(initialAnswers(arjun, true)).toEqual(EMPTY)
  })

  it('assumes nothing before the account is known', () => {
    expect(initialAnswers(null, false)).toEqual(EMPTY)
  })
})

/**
 * The breadcrumb used to be a way round the Continue button: every step was a
 * link, so a person could press Send from the first question and land on a
 * summary of nothing. `reachableTo` is the same rule Continue applies, applied
 * to all of them at once, and the stepper draws anything past it as dead.
 */
describe('how far the breadcrumb may go', () => {
  const steps = stepsFor(false)

  it('stops at the first question with no answer', () => {
    expect(reachableTo(steps, answers())).toBe(stepsFor(false)[0]?.n)
  })

  it('moves on as the questions are answered', () => {
    const chosen = answers({
      lines: [
        {
          productId: 'p1',
          catalogueNumber: '56962516',
          description: 'GELIMAGER GO',
          slotId: null,
          pickupKey: 'chennai',
          pickupLabel: 'Chennai demo room, Chennai',
        },
      ],
    })
    expect(reachableTo(steps, chosen)).toBe(2)

    const addressed = answers({
      ...chosen,
      shipToName: 'TATA MEMORIAL',
      city: 'Mumbai',
      state: '27',
      stateName: 'Maharashtra',
    })
    expect(reachableTo(steps, addressed)).toBe(3)
  })

  /** Everything answered means the last step, not one past the end. */
  it('never points past the last step', () => {
    const done = answers({
      lines: [
        {
          productId: 'p1',
          catalogueNumber: '56962516',
          description: 'GELIMAGER GO',
          slotId: null,
          pickupKey: 'chennai',
          pickupLabel: 'Chennai demo room, Chennai',
        },
      ],
      shipToName: 'TATA MEMORIAL',
      city: 'Mumbai',
      state: '27',
      stateName: 'Maharashtra',
      purpose: 'A',
      division: 'LSG',
    })
    expect(reachableTo(steps, done)).toBe(steps[steps.length - 1]?.n)
  })
})

/**
 * "Clear all next steps content when a previous step is altered... the only
 * direction is to move forward with a clean slate at each step."
 *
 * Two live bugs came out of not doing this. The catalogue read the destination
 * — a later answer — and told somebody "Nearest Patna first" from a form they
 * had abandoned days before. And going back to change the consignee kept the
 * purpose, the dates and the papers that had been chosen for the old one.
 */
describe('altering an answer', () => {
  const full: Answers = answers({
    forWhom: 'other',
    forUserId: 'u-9',
    forName: 'Constance Condron',
    lines: [
      {
        productId: 'p1',
        catalogueNumber: '56962516',
        description: 'GELIMAGER GO',
        slotId: null,
        pickupKey: 'chennai',
        pickupLabel: 'Chennai demo room, Chennai',
      },
    ],
    shipToName: 'TATA MEMORIAL',
    city: 'Mumbai',
    state: '27',
    stateName: 'Maharashtra',
    purpose: 'A',
    division: 'LSG',
    demoDate: '2026-10-01',
    remarks: 'a note',
  })

  it('voids everything after it and nothing before it', () => {
    const after = { ...full, ...blankAfter('where') }
    expect(after.city).toBe('Mumbai')
    expect(after.lines).toHaveLength(1)
    expect(after.forName).toBe('Constance Condron')
    expect(after.purpose).toBeNull()
    expect(after.demoDate).toBe('')
    expect(after.remarks).toBe('')
  })

  it('takes the destination with it when the instrument changes', () => {
    const after = { ...full, ...blankAfter('what') }
    expect(after.lines).toHaveLength(1)
    expect(after.city).toBe('')
    expect(after.shipToName).toBe('')
    expect(after.purpose).toBeNull()
  })

  it('leaves the last question with nothing to void', () => {
    expect(blankAfter('send')).toEqual({})
  })
})

describe('what the Papers step will ask for', () => {
  const doc = (label: string, isMandatory = true) => ({ label, isMandatory })

  it('says nothing when the purpose needs nothing', () => {
    expect(papersNeededLine([])).toBeNull()
    expect(papersNeededLine([doc('Nice to have', false)])).toBeNull()
  })

  it('names one', () => {
    expect(papersNeededLine([doc('Customer request letter')])).toBe('Needs the customer request letter.')
  })

  it('names two', () => {
    expect(papersNeededLine([doc('Customer request letter'), doc('Authorisation form')])).toBe(
      'Needs the customer request letter, authorisation form.',
    )
  })

  /** A screen string is ninety characters and three paper labels are longer. */
  it('carries the rest as a count rather than running over the line', () => {
    const line = papersNeededLine([
      doc('Signed sales evaluation agreement'),
      doc('Customer request letter'),
      doc('Authorisation form'),
      doc('Channel partner letter'),
    ])
    expect(line).toContain('and 2 more')
    expect(line!.length).toBeLessThanOrEqual(90)
  })

  it('shows at least one name however long it is', () => {
    const line = papersNeededLine([doc('A paper with an unreasonably long official name indeed, truly')])
    expect(line).toContain('a paper with an unreasonably long')
  })
})

describe('answers belong to whoever is writing them', () => {
  const me = { id: 'jairaj', displayName: 'Jairaj Ware', division: 'LSG' as const }

  /*
   * Jorja picked "for Sheila", switched to Jairaj, and Jairaj — who is never
   * asked who a booking is for — sent Sheila's id and was refused.
   */
  it('keeps nothing held for another person, persona or draft', () => {
    const held = { owner: 'jorja:admin', draftId: null, answers: answers({ forUserId: 'sheila' }) }
    expect(heldFor(held, 'jairaj:requestor', null)).toBeNull()
    expect(heldFor(held, 'jorja:admin', 'draft-9')).toBeNull()
    expect(heldFor(held, 'jorja:admin', null)?.forUserId).toBe('sheila')
    expect(heldKey('jairaj:requestor')).toBe('dims.wizard:jairaj:requestor')
  })

  it('makes a requestor the owner of their booking, whatever was held', () => {
    const owned = ownAnswers(answers({ forWhom: 'other', forUserId: 'sheila', forName: 'Sheila Keary' }), me, false)
    expect(owned).toMatchObject({ forWhom: 'me', forUserId: 'jairaj', forName: 'Jairaj Ware', division: 'LSG' })
    expect(forSomebodyElse(owned, 'jairaj', false)).toBe(false)
    // The desk may raise it for somebody else, and says so.
    const desk = ownAnswers(answers({ forUserId: 'sheila' }), { ...me, id: 'jorja' }, true)
    expect(forSomebodyElse(desk, 'jorja', true)).toBe(true)
  })

  it('keeps the division when an instrument is added', () => {
    // The person decides it; nothing answered after them blanks it.
    for (const key of ['for', 'what', 'where', 'purpose', 'when'] as const) {
      expect(blankAfter(key)).not.toHaveProperty('division')
    }
  })

  it('rebuilds a draft into answers, so carrying on opens what the server holds', () => {
    const rebuilt = answersFromDraft(
      {
        requestorUserId: 'jairaj',
        requestor: 'Jairaj Ware',
        division: 'LSG',
        customerId: 'cust-1',
        shipTo: {
          name: 'AIIMS Patna',
          addressLines: 'Phulwari Sharif',
          city: 'Patna',
          state: 'Bihar',
          pincode: '801507',
          gstin: null,
          contactName: 'Dr Goda',
          contactPhone: '9876543210',
        },
        shipToPartyType: 'Customer',
        endUserLocation: null,
        lines: [
          {
            id: 'l1',
            productId: 'p1',
            catalogueNumber: '6310008',
            description: 'GENE PULSER',
            quantity: 1,
            slotId: 'slot-1',
            pickedFrom: { city: 'Chennai', stateCode: '33', pincode: '600067', pickupKey: 'loc:1', pickupLabel: 'Chennai demo room', inField: false },
            struckAt: null,
            struckReason: null,
          },
        ],
        categoryCode: 'A',
        requestingFunction: 'Sales',
        plannedDemoDate: '2026-10-01T06:30:00.000Z',
        plannedReturnDate: '2026-11-01T06:30:00.000Z',
        tenderNumber: null,
        demonstrationAt: null,
        venue: null,
        remarks: 'Handle with care',
      },
      [{ code: '10', name: 'Bihar' }] as never,
      'jairaj',
    )
    expect(rebuilt).toMatchObject({
      forWhom: 'me',
      forUserId: 'jairaj',
      division: 'LSG',
      shipToName: 'AIIMS Patna',
      state: '10',
      stateName: 'Bihar',
      purpose: 'A',
      demoDate: '2026-10-01',
      expectedReturnDate: '2026-11-01',
      remarks: 'Handle with care',
    })
    expect(rebuilt.lines).toEqual([
      { productId: 'p1', catalogueNumber: '6310008', description: 'GENE PULSER', slotId: 'slot-1', pickupKey: 'loc:1', pickupLabel: 'Chennai demo room' },
    ])
    expect(addressChanged(rebuilt, {
      name: 'AIIMS Patna', addressLines: 'Phulwari Sharif', city: 'Patna', state: 'Bihar', pincode: '801507',
      gstin: null, contactName: 'Dr Goda', contactPhone: '9876543210',
    })).toBe(false)
    expect(addressChanged({ ...rebuilt, pincode: '800001' }, {
      name: 'AIIMS Patna', addressLines: 'Phulwari Sharif', city: 'Patna', state: 'Bihar', pincode: '801507',
      gstin: null, contactName: 'Dr Goda', contactPhone: '9876543210',
    })).toBe(true)
  })
})

/**
 * Sample Ordering's "things left": everything between this step and the next,
 * counted, with the first named -- so fixing one never reveals a surprise.
 */
describe('the things left on a step', () => {
  it('lists every one, in the order a person would fix them', () => {
    expect(thingsLeft('where', answers())).toEqual([
      'Say where it is going.',
      'A city and a state are needed — the state decides the tax.',
    ])
    expect(thingsLeft('purpose', answers())).toEqual(['Say what it is for.', 'Pick the division — it decides who approves.'])
    expect(thingsLeft('purpose', answers({ purpose: 'A', division: 'LSG' }))).toEqual([])
    expect(thingsLeft('papers', answers(), { missingPapers: [{ label: 'Customer request letter' }] })).toEqual([
      'Attach the customer request letter.',
    ])
  })

  it('says how many and names the first, or just the one', () => {
    expect(leftLine([])).toBeNull()
    expect(leftLine(['Say what it is for.'])).toBe('Say what it is for.')
    expect(leftLine(['Say what it is for.', 'Pick the division — it decides who approves.'])).toBe(
      '2 things left · Say what it is for.',
    )
  })

  it('still gives the button its first thing, the way it always did', () => {
    expect(blockerFor('purpose', answers())).toBe(thingsLeft('purpose', answers())[0])
  })
})

describe('a chosen product, as a row', () => {
  it('says what it is, where it is collected and what it moves at', () => {
    const line = {
      productId: 'p1',
      catalogueNumber: '6310008',
      description: 'GENE PULSER XCELL MAIN UNIT',
      slotId: 's1',
      pickupKey: 'chennai',
      pickupLabel: 'Chennai demo room',
      category: 'Instrument',
      movesAt: { low: '281854.23', high: '281854.23', varies: false },
    }
    expect(chosenFacts(line, 'Chennai demo room')).toBe(
      '6310008 · Instrument · collected from Chennai demo room · moves at ₹2,81,854',
    )
    expect(chosenFacts({ ...line, category: null, movesAt: null }, '')).toBe('6310008')
  })
})

/*
 * 29-Sep-2026 (Shashank: "Allow requester to choose specific unit. When Sales
 * Admin reviews, they can change the unit"): the catalogue names each free
 * unit at a collection point, and a line may be bound to any of them.
 */
describe('choosing the unit', () => {
  const point = {
    key: 'loc:1',
    label: 'Chennai demo room',
    city: 'Chennai',
    addressLines: null,
    pincode: '600032',
    free: 2,
    slotIds: ['u-1', 'u-2'],
    units: [
      { slotId: 'u-1', unit: '983BR597623', valueForMovement: '10000' },
      { slotId: 'u-2', unit: '738BR34598', valueForMovement: '281854.23' },
    ],
  }
  const line = {
    productId: 'p1',
    catalogueNumber: '6310008',
    description: 'GENE PULSER',
    slotId: 'u-1',
    pickupKey: 'loc:1',
    pickupLabel: 'Chennai demo room',
    options: [point],
  }

  it('offers the units standing where it is collected, each by name and value', () => {
    expect(unitsOfLine(line).map(unitWords)).toEqual(['983BR597623 · moves at ₹10,000', '738BR34598 · moves at ₹2,81,854'])
  })

  it('binds the line to the unit chosen there, and to nothing standing elsewhere', () => {
    const [chosen] = chooseUnit([line], 'p1', 'u-2')
    expect(chosen?.slotId).toBe('u-2')
    expect(chosenFacts(chosen!, 'Chennai demo room')).toContain('moves at ₹2,81,854')
    const [kept] = chooseUnit([line], 'p1', 'somewhere-else')
    expect(kept?.slotId).toBe('u-1')
  })

  it('says the bound unit, where the catalogue named it', () => {
    expect(unitOfLine(line)?.unit).toBe('983BR597623')
    expect(unitOfLine({ ...line, options: undefined })).toBeNull()
  })
})
