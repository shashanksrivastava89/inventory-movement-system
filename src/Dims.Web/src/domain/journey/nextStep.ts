/**
 * What to do next, out of what the server says is legal.
 *
 * `GET /cases/:id/actions` returns every action the state machine would accept
 * from here, each with the words for it and — when it would be refused — the
 * sentence saying why. No screen writes a list of statuses; it asks this.
 *
 * ## The bug this file exists to have fixed
 *
 * It used to take the first runnable action as the page's primary button, and
 * the server built its list by concatenating two sources with the *stay*
 * actions first. So "Log the installation call" was the big green button at
 * every stage of every journey: on a movement still in Chennai, on the day the
 * box arrived, and on a demo that had already finished. The thing the page
 * actually existed to ask for — "Confirm it arrived" — sat beside it as a
 * quiet pill.
 *
 * The server now says which kind each action is and where it sits in the
 * journey. This reads that rather than guessing from position.
 *
 * ## The shape a screen renders
 *
 *   primary        the green button, or the grey one with its reason beside it
 *   alternatives   other real steps that can be taken now, as quiet pills
 *   stay           things to record about where it already is, under "Meanwhile"
 *   blocked        what cannot be done, each with the server's own sentence
 *   destructive    cancelling, which is never the primary and sits at the foot
 *
 * When nothing is runnable the primary is still shown — greyed, with the
 * server's own words — because hiding it leaves a person wondering what
 * happened to the button, and wondering is what sends them back to email.
 */

import type { LegAction } from '../../api/client'

export { STAY_WHY, verbFor } from './words'

export type Viewer = 'SALES_ADMIN' | 'HOLDER' | 'ANY'

export interface NextStepPlan {
  readonly primary: LegAction | null
  /** True when the primary is shown greyed and its reason is the sentence. */
  readonly primaryBlocked: boolean
  /** Other real steps, runnable now. */
  readonly alternatives: readonly LegAction[]
  /** Facts to record about the stay. Never the primary. */
  readonly stay: readonly LegAction[]
  readonly blocked: readonly LegAction[]
  readonly destructive: readonly LegAction[]
}

/**
 * The movement an action is recorded against.
 *
 * Almost always the one it was offered on. The exception is the
 * de-installation after a return has been raised: it is offered on the return,
 * because that is the movement the person is looking at, and recorded against
 * the forward leg, because that is where the engineer went. Posting it to the
 * return leg would write the date onto the wrong row and leave the challan
 * still blocked.
 */
export function legIdFor(action: LegAction, offeredOn: string): string {
  return action.targetLegId ?? offeredOn
}

/** Cancelling is never offered as the thing to do next. */
export const DESTRUCTIVE: readonly string[] = ['CANCEL']

/**
 * Actions that are alternatives to one another rather than a sequence.
 *
 * Sending an instrument home and sending it on to another customer are the two
 * answers to one question, so neither is "next" and one must not be promoted
 * above the other by an accident of ordering. The screen offers the question,
 * not the smaller-numbered answer.
 */
export const PEERS: readonly (readonly string[])[] = [['REQUEST_RETURN', 'RAISE_ONWARD_LEG']]

const peersOf = (trigger: string): readonly string[] => PEERS.find((set) => set.includes(trigger)) ?? []

/**
 * Acts that are a question inside another act's sheet.
 *
 * "Finished — where next?" asks where the instrument goes, so offering "Send
 * it home" beside it is the two-step model the sheet exists to remove: the
 * requestor answers one question and the screen shows them the second half of
 * it anyway. Once the demo has actually ended and the sheet is gone, the
 * absorbing act is no longer runnable and this stops applying — which is
 * exactly when somebody who answered "not sure" needs the choice back.
 */
export const ABSORBED_BY: Readonly<Record<string, string>> = {
  REQUEST_RETURN: 'RELEASE_FOR_MOVE',
}

export function deriveNextStep(
  actions: readonly LegAction[],
  viewer: Viewer,
  destructive: readonly string[] = DESTRUCTIVE,
): NextStepPlan {
  const mine = actions.filter((action) => viewer === 'ANY' || action.actor === viewer)
  const isDestructive = (action: LegAction) => destructive.includes(action.trigger)

  const runnableNow = new Set(mine.filter((action) => action.blockedReason === null).map((action) => action.trigger))
  const absorbed = (action: LegAction) => {
    const by = ABSORBED_BY[action.trigger]
    return by !== undefined && runnableNow.has(by)
  }

  const ordinary = mine.filter((action) => !isDestructive(action) && !absorbed(action))
  const byJourney = [...ordinary].sort((a, b) => a.priority - b.priority)

  const steps = byJourney.filter((action) => action.kind !== 'stay')
  const stays = byJourney.filter((action) => action.kind === 'stay')

  const runnableSteps = steps.filter((action) => action.blockedReason === null)
  const blockedSteps = steps.filter((action) => action.blockedReason !== null)
  const runnableStays = stays.filter((action) => action.blockedReason === null)
  const blockedStays = stays.filter((action) => action.blockedReason !== null)

  const cancel = mine.filter(isDestructive)
  const allBlocked = [...blockedSteps, ...blockedStays]
  const [first, ...rest] = runnableSteps

  /**
   * A step that is one of two answers to the same question is not "next".
   *
   * "Send it home" and "Send it to another customer" are the two ways of
   * answering "where does this go?", so promoting whichever happens to sort
   * first makes a choice look like a recommendation — and on the day a demo is
   * installed that put the end of the booking one mis-click away.
   *
   * It only bites when the choice is genuinely all there is to do. Anywhere
   * earlier in the journey a real step outranks both and becomes the primary,
   * with these two as quiet alternatives.
   */
  const choosing = first !== undefined && rest.some((other) => peersOf(first.trigger).includes(other.trigger))

  if (choosing) {
    return {
      primary: null,
      primaryBlocked: false,
      alternatives: runnableSteps,
      stay: runnableStays,
      blocked: allBlocked,
      destructive: cancel,
    }
  }

  if (first) {
    return { primary: first, primaryBlocked: false, alternatives: rest, stay: runnableStays, blocked: allBlocked, destructive: cancel }
  }

  /**
   * No real step at all, but something to record: that recording *is* the next
   * thing, so it gets the button rather than a place under "Meanwhile".
   *
   * "Meanwhile" is for what can be done alongside a real next step. Once the
   * return is raised, the only thing left for the requestor is the
   * de-installation — and putting it below a heading that says "Next" with
   * nothing under it is how the page came to show an empty section above the
   * one thing it wanted.
   */
  if (steps.length === 0 && runnableStays.length > 0) {
    const [firstStay, ...otherStays] = runnableStays
    return {
      primary: firstStay ?? null,
      primaryBlocked: false,
      alternatives: [],
      stay: otherStays,
      blocked: blockedStays,
      destructive: cancel,
    }
  }

  /**
   * Nothing can be done, so the nearest real step is shown greyed with the
   * server's own sentence. Hiding it leaves somebody wondering where the
   * button went, and wondering is what sends them back to email.
   */
  const [greyed, ...otherBlocked] = blockedSteps
  return {
    primary: greyed ?? null,
    primaryBlocked: greyed !== undefined,
    alternatives: [],
    stay: runnableStays,
    blocked: [...otherBlocked, ...blockedStays],
    destructive: cancel,
  }
}
