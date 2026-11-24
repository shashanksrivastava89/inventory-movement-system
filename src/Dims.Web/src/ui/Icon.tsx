/**
 * Line icons on a 16-unit grid — the set the design canvas uses, plus the few
 * DIMS needs that a finance workbench did not: a truck, a box, a pin, a rupee.
 *
 * One path each, `currentColor`, `aria-hidden`. An icon never carries meaning
 * on its own here; it sits beside the word.
 */

const PATHS = {
  tick: 'M3 8.5l3 3 7-7.5',
  chevR: 'M6 3l5 5-5 5',
  chevL: 'M9.5 3.5 5 8l4.5 4.5',
  chevD: 'M3.5 6 8 10.5 12.5 6',
  x: 'M4 4l8 8M12 4l-8 8',
  plus: 'M8 3v10M3 8h10',
  minus: 'M4 8h8',
  pen: 'M2 13.5h12 M4 10.8 10.8 4a1.6 1.6 0 0 1 2.3 2.3L6.3 13H4z',
  doc: 'M4 1.5h5.5L13 5v9.5H4z M9.5 1.5V5H13',
  upload: 'M4 1.5h5.5L13 5v9.5H4z M8 7v5 M6 9l2-2 2 2',
  download: 'M8 2v8 M5 7.5 8 10.5 11 7.5 M3 13.5h10',
  mail: 'M2.5 4h11v8h-11z M2.5 4l5.5 4.5L13.5 4',
  shield: 'M8 1.5 13 3.5v4c0 3.5-2.2 5.8-5 7-2.8-1.2-5-3.5-5-7v-4z',
  home: 'M2 13.5h12 M4 13.5V6l4-3 4 3v7.5 M6.5 13.5v-3h3v3',
  arrowR: 'M2.5 8h11 M9 3.5 13.5 8 9 12.5',
  arrowIn: 'M2.5 8h8.5 M7.5 4.5 11 8l-3.5 3.5 M13.5 3v10',
  bang: 'M8 3.5v5.5M8 12v.5',
  /** A wait gone too long, a date passed: the red state's glyph (28-Sep). */
  warn: 'M8 2 14.5 13.5h-13z M8 6.5v3 M8 11.5v.5',
  info: 'M8 7v5 M8 4.5v.5',
  clock: 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11z M8 5v3.5l2.5 1.5',
  user: 'M8 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M2.5 14a5.5 5.5 0 0 1 11 0',
  users: 'M6 7.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z M1.5 13.5a4.5 4.5 0 0 1 9 0 M10.5 2.7a2.5 2.5 0 0 1 0 4.6 M12 9.3a4.5 4.5 0 0 1 2.5 4.2',
  external: 'M6.5 3.5H3v9.5h9.5V9 M9 3h4v4 M13 3 7.5 8.5',
  // Opening a paper no longer leaves the page, so it is not an outward arrow.
  expand: 'M2.5 6V2.5H6 M10 2.5h3.5V6 M13.5 10v3.5H10 M6 13.5H2.5V10',
  copy: 'M5.5 5.5h7v8h-7z M3.5 10.5v-8h7',
  refresh: 'M13 8a5 5 0 1 1-1.5-3.6 M13 2.5v3h-3',
  swap: 'M3 6h9 M9.5 3.5 12 6 9.5 8.5 M13 10H4 M6.5 7.5 4 10l2.5 2.5',
  question: 'M6 6a2 2 0 1 1 3 1.7c-.7.4-1 .9-1 1.6 M8 12v.5',
  back: 'M13 8H3 M7 3.5 2.5 8 7 12.5',
  bell: 'M4 11.5h8l-1-1.5V7a3 3 0 0 0-6 0v3z M6.5 13.5a1.5 1.5 0 0 0 3 0',
  search: 'M7.2 12.4a5.2 5.2 0 1 0 0-10.4 5.2 5.2 0 0 0 0 10.4z M11 11l3.2 3.2',
  menu: 'M2.5 4.5h11 M2.5 8h11 M2.5 11.5h11',
  // DIMS's own: the box, the truck that carries it, the place it stands.
  box: 'M2.5 5.2 8 2.4l5.5 2.8v5.6L8 13.6l-5.5-2.8z M2.5 5.2 8 8l5.5-2.8 M8 8v5.6',
  truck: 'M1.5 4.5h8v6h-8z M9.5 7h2.5l2 2.2v1.3h-4.5z M4.5 12.4a1.4 1.4 0 1 0 0-2.8 1.4 1.4 0 0 0 0 2.8z M11.5 12.4a1.4 1.4 0 1 0 0-2.8 1.4 1.4 0 0 0 0 2.8z',
  // Air or road is the one thing a pickup answers that changes the shape of
  // the week, so the itinerary draws it rather than spelling it.
  plane: 'M14.5 1.8 1.8 7 6.6 9.2 9.4 14.2z M14.5 1.8 6.6 9.2',
  pin: 'M8 14.5S3 9.9 3 6.6a5 5 0 0 1 10 0c0 3.3-5 7.9-5 7.9z M8 8.2a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6z',
  print: 'M4.5 6V2.5h7V6 M4.5 12H3V6h10v6h-1.5 M4.5 9.5h7v4.5h-7z',
  rupee: 'M4.5 3h7 M4.5 6h7 M10 3c0 2.2-1.6 3-4 3h-.5l5 7',
  building: 'M3 13.5h10 M4 13.5V3.5h8v10 M6.5 6h1 M9 6h1 M6.5 8.5h1 M9 8.5h1 M7 13.5v-2.2h2v2.2',
  // The rail's glyphs: one per screen, read before its name is.
  grid: 'M2.5 2.5h4.5v4.5h-4.5z M9 2.5h4.5v4.5H9z M2.5 9h4.5v4.5h-4.5z M9 9h4.5v4.5H9z',
  folder: 'M1.8 4.2a1 1 0 0 1 1-1h3.4l1.6 1.6h5.4a1 1 0 0 1 1 1v6.9a1 1 0 0 1-1 1H2.8a1 1 0 0 1-1-1z',
  map: 'M1.8 3.6 5.8 2l4.4 1.6 4-1.6v10.4l-4 1.6-4.4-1.6-4 1.6z M5.8 2v10.4 M10.2 3.6V14',
  flag: 'M3 14.5V2 M3 2.5h8.5l-1.8 3 1.8 3H3',
  chart: 'M2 14h12 M4.5 11.5V8 M8 11.5V4.5 M11.5 11.5V6.5',
  archive: 'M1.8 2.8h12.4v3H1.8z M2.8 5.8v7.4h10.4V5.8 M6.3 8.5h3.4',
  database: 'M8 2c3.3 0 6 .9 6 2s-2.7 2-6 2-6-.9-6-2 2.7-2 6-2z M2 4v8c0 1.1 2.7 2 6 2s6-.9 6-2V4 M2 8c0 1.1 2.7 2 6 2s6-.9 6-2',
  gear: 'M8 10.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4z M8 1.5v2 M8 12.5v2 M1.5 8h2 M12.5 8h2 M3.4 3.4l1.4 1.4 M11.2 11.2l1.4 1.4 M3.4 12.6l1.4-1.4 M11.2 4.8l1.4-1.4',
  table: 'M2 2.5h12v11H2z M2 6h12 M2 9.5h12 M6 2.5v11',
  inbox: 'M2 9.5h3.2l1 1.8h3.6l1-1.8H14 M3.6 3.5h8.8L14 9.5v4H2v-4z',
  list: 'M5.5 4h8 M5.5 8h8 M5.5 12h8 M2.5 4h.01 M2.5 8h.01 M2.5 12h.01',
  // Light and dark: the switch in the bar shows where it would take you.
  moon: 'M13.5 9.6A5.6 5.6 0 0 1 6.4 2.5a5.6 5.6 0 1 0 7.1 7.1z',
  sun: 'M8 10.8a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6z M8 1.5v1.6 M8 12.9v1.6 M1.5 8h1.6 M12.9 8h1.6 M3.4 3.4l1.1 1.1 M11.5 11.5l1.1 1.1 M3.4 12.6l1.1-1.1 M11.5 4.5l1.1-1.1',
} as const

export type IconName = keyof typeof PATHS

export function Icon({
  name,
  size = 16,
  stroke = 2,
}: {
  name: IconName
  size?: number | undefined
  stroke?: number | undefined
}) {
  return (
    <svg
      viewBox="0 0 16 16"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{ flex: 'none' }}
    >
      <path d={PATHS[name]} />
    </svg>
  )
}
