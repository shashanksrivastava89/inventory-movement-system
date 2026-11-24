/**
 * The DIMS truck's shape, apart from the Acme lockup it carries (`acmeMark.ts`).
 *
 * One source for the truck on screen (`Truck.tsx`) and for the logo files a link preview and
 * the Azure app registration show (`scripts/brand-images.mjs`, which reads this file as it
 * is). Plain data in the moving truck's 560 x 150 box; parked, the box starts at the tail.
 */

export const TRUCK_BOX = { width: 560, height: 150, tail: 70 } as const
/** Where the lockup sits on the truck's side, in its own 391 x 103 box. */
export const LOCKUP_AT = { x: 76, y: 14 } as const
export const CHASSIS = { x: 92, y: 114, width: 384, height: 9, rx: 4.5 } as const
export const CAB = 'M474 120V40q0-8 8-8h36q9 0 13 8l17 32q3 6 3 13v35z'
export const GLASS = 'M486 42h31q5 0 7 4l12 26h-50z'
export const LAMP = { x: 540, y: 92, width: 9, height: 8, rx: 2 } as const
export const BUMPER = { x: 536, y: 114, width: 18, height: 7, rx: 3.5 } as const
export const WHEELS = [150, 398, 516] as const
export const WHEEL = { cy: 124, tyre: 17, rim: 8 } as const
/** Two strokes across a wheel, so a turning one is seen to turn. */
export const spokes = (cx: number): string => `M${cx} 116v16M${cx - 7} 120l14 8`
/** Behind a moving truck: [x1, y1, x2, y2] each. */
export const SPEED_LINES = [
  [10, 50, 60, 50],
  [0, 74, 60, 74],
  [18, 98, 60, 98],
] as const
