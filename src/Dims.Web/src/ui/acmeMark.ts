/**
 * The Acme lockup as two paths, in its own 391.28 x 103.4 box: the green pill and the white
 * wordmark. Shared by the logo and by the DIMS truck, which carries the official lockup as its
 * container rather than a redrawing of it.
 */
export const ACME_VIEWBOX = { width: 391.28, height: 103.4 } as const

/** The pill. Filled Acme green (#0E9F8E) wherever it is drawn. */
export const ACME_PILL =
  'M52 0H339C368 0 391 23 391 52S368 103 339 103H52C23 103 0 80 0 52S23 0 52 0Z'

/** The wordmark, drawn white inside the pill. */
export const ACME_WORD =
  'M70 28H321A7 7 0 0 1 321 42H70A7 7 0 0 1 70 28ZM70 45H321A7 7 0 0 1 321 59H70A7 7 0 0 1 70 45ZM70 62H321A7 7 0 0 1 321 76H70A7 7 0 0 1 70 62Z'
