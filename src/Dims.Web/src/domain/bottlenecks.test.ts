import { describe, expect, it } from 'vitest'
import {
  bottlenecksHeading,
  bottlenecksSub,
  byLeastUsed,
  days,
  daysOwnedBy,
  inUnitLens,
  lifeOf,
  ninthInTen,
  ownerNote,
  percent,
  shareOf,
  slowest,
  stageCount,
  stagesOwnedBy,
  tripsWord,
  type Owner,
  type Stage,
  type Unit,
} from './bottlenecks'

function stage(over: Partial<Stage> & { key: string; owner: Owner }): Stage {
  return {
    label: over.key,
    n: 4,
    p50: null,
    p90: null,
    worst: null,
    outOfOrder: 0,
    ...over,
  }
}

function unit(over: Partial<Unit> & { assetId: string }): Unit {
  return {
    assetNumber: over.assetId,
    unitNumber: 1,
    serialNumber: null,
    instrument: 'GELIMAGER GO',
    city: null,
    trips: 0,
    observedDays: 100,
    inUseDays: 0,
    onRoadDays: 0,
    idleDays: 100,
    utilisation: null,
    ...over,
  }
}

describe('a duration said the way somebody says it', () => {
  it('calls anything under a day the same day, and never "0 days"', () => {
    expect(days(0)).toBe('same day')
    expect(days(0.4)).toBe('same day')
    expect(days(1)).toBe('1 day')
    expect(days(1.6)).toBe('2 days')
  })

  it('leaves an unreached stage blank rather than calling it instant', () => {
    expect(days(null)).toBe('—')
    expect(stageCount(stage({ key: 'a', owner: 'SALES_ADMIN', n: 0 }))).toBe('not reached yet')
  })

  it('keeps the slow tail off the figure slot, and says nothing when there is none', () => {
    expect(ninthInTen(stage({ key: 'a', owner: 'SALES_ADMIN', p90: 200 }))).toBe('9 in 10 · 200 days')
    expect(ninthInTen(stage({ key: 'a', owner: 'SALES_ADMIN', p90: null }))).toBeNull()
  })
})

describe('the headline reads as a sentence at every speed', () => {
  it('takes an article when the trip is quicker than a day', () => {
    expect(bottlenecksHeading({ p50: 0.3 })).toBe(
      'Booked to working at the customer on the same day, typically.',
    )
  })

  it('takes "in" when there are whole days to name', () => {
    expect(bottlenecksHeading({ p50: 12 })).toContain('in 12 days, typically.')
  })

  it('says nothing has finished rather than showing a nought', () => {
    expect(bottlenecksHeading({ p50: null })).toBe('Nothing has completed the trip yet.')
    expect(bottlenecksHeading(undefined)).toBe('Nothing has completed the trip yet.')
  })

  it('spells the ninth in ten the same way', () => {
    expect(bottlenecksSub({ p90: 0.2 }, 15)).toBe('The ninth in ten takes the same day · over 15 cases')
    expect(bottlenecksSub({ p90: 9 }, 15)).toBe('The ninth in ten takes 9 days · over 15 cases')
    expect(bottlenecksSub({ p90: null }, 15)).toBe('')
  })
})

describe('where the days go', () => {
  const stages = [
    stage({ key: 'review', owner: 'SALES_ADMIN', p50: 2 }),
    stage({ key: 'decide', owner: 'APPROVER', p50: 6 }),
    stage({ key: 'install', owner: 'REQUESTOR', p50: null }),
    stage({ key: 'carry', owner: 'THIRD_PARTY', p50: 2 }),
  ]

  it('shares out only the stages that have been measured', () => {
    const shared = shareOf(stages)
    expect(shared.map((s) => s.stage.key)).toEqual(['review', 'decide', 'carry'])
    expect(shared.map((s) => s.pct)).toEqual([20, 60, 20])
  })

  it('draws nothing rather than dividing by zero when no stage has a time', () => {
    expect(shareOf([stage({ key: 'a', owner: 'APPROVER' })])).toEqual([])
  })

  it('adds up the days one owner is waited on, counting unreached stages as none', () => {
    expect(daysOwnedBy(stages, 'APPROVER')).toBe(6)
    expect(daysOwnedBy(stages, 'REQUESTOR')).toBe(0)
    expect(stagesOwnedBy(stages, 'REQUESTOR')).toBe(1)
  })

  it('counts one stage as a stage', () => {
    expect(ownerNote(stages, 'APPROVER', 0)).toBe('1 stage · 0 waiting now')
    expect(ownerNote(stages, 'SALES_ADMIN', 8)).toBe('1 stage · 8 waiting now')
    expect(ownerNote([...stages, ...stages], 'SALES_ADMIN', 8)).toBe('2 stages · 8 waiting now')
  })

  it('never scales a bar against zero', () => {
    expect(slowest(stages)).toBe(6)
    expect(slowest([])).toBe(1)
  })
})

describe('what each instrument did', () => {
  const never = unit({ assetId: 'a', trips: 0, utilisation: null })
  const busy = unit({ assetId: 'b', trips: 3, utilisation: 0.8 })
  const idle = unit({ assetId: 'c', trips: 1, utilisation: 0.1 })

  it('separates the units that have never left from the ones that have', () => {
    expect(inUnitLens(never, 'never')).toBe(true)
    expect(inUnitLens(busy, 'never')).toBe(false)
    expect(inUnitLens(never, 'moved')).toBe(false)
    expect(inUnitLens(never, 'all')).toBe(true)
  })

  /** The Working tile filters like its neighbours; it was a figure that looked pressable. */
  it('finds the ones that have worked: a day or more installed, whatever the trips', () => {
    const worked = unit({ assetId: 'w', trips: 1, inUseDays: 12, utilisation: 0.4 })
    const drove = unit({ assetId: 'x', trips: 2, inUseDays: 0, utilisation: 0 })
    expect(inUnitLens(worked, 'working')).toBe(true)
    expect(inUnitLens(drove, 'working')).toBe(false)
    expect(inUnitLens(never, 'working')).toBe(false)
  })

  it('puts the least used first, with the never-measured ahead of the measured', () => {
    expect(byLeastUsed([busy, idle, never]).map((u) => u.assetId)).toEqual(['a', 'c', 'b'])
  })

  it('counts one trip as a trip', () => {
    expect(tripsWord(0)).toBe('no trips')
    expect(tripsWord(1)).toBe('1 trip')
    expect(tripsWord(3)).toBe('3 trips')
  })

  it('leaves a unit that was never out blank rather than calling it nought per cent', () => {
    expect(percent(null)).toBe('—')
    expect(percent(0.8)).toBe('80%')
  })

  it('splits a life into three parts that never exceed the whole', () => {
    const life = lifeOf(unit({ assetId: 'd', observedDays: 200, inUseDays: 120, onRoadDays: 40 }))
    expect(life).toEqual({ working: 60, travelling: 20, idle: 20 })
  })

  it('survives a unit observed for no days at all', () => {
    const life = lifeOf(unit({ assetId: 'e', observedDays: 0 }))
    expect(life.working + life.travelling + life.idle).toBe(100)
  })
})
