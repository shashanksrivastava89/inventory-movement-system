/**
 * Turning what somebody types into what SAP actually stored.
 *
 * The customer master holds names as SAP holds them — `ALL INDIA INST OF MED
 * SCI - JODHPUR`, `TATA MEMORIAL HOSPITAL-BOMBAY` — and nobody in the building
 * says any of that out loud. They say AIIMS, and they say Bombay when the
 * record says Mumbai. Searching for AIIMS returned nothing at all, which reads
 * as "that customer is not in DIMS".
 *
 * This is a search layer and only a search layer. It expands what was typed
 * into extra terms to look for; the master data is never rewritten, and nothing
 * here changes what a challan says. When the customer master is next refreshed
 * the aliases still work, because they were never in it.
 *
 * Pure, so the expansion can be tested without a database.
 */

/**
 * What people say, and what SAP wrote down.
 *
 * Keys are what somebody types. Values are fragments that appear in the stored
 * name — deliberately fragments rather than whole names, because the same
 * institute appears with a dozen different city suffixes.
 */
const ALIASES: Readonly<Record<string, readonly string[]>> = {
  // The acronym everyone uses; the master spells it out, and inconsistently.
  AIIMS: ['ALL INDIA INST', 'ALL INDIA INS'],
  // Institutes whose acronyms are used far more often than their names.
  NIV: ['NATIONAL INSTITUTE OF VIROLOGY'],
  NCCS: ['NATIONAL CENTRE FOR CELL SCIENCE'],
  IISC: ['INDIAN INST OF SCIENCE', 'INDIAN INSTITUTE OF SCIENCE'],
  IISER: ['INDIAN INST OF SCIENCE EDUCATION'],
  IIT: ['INDIAN INST OF TECH', 'INDIAN INSTITUTE OF TECH'],
  ICMR: ['INDIAN COUNCIL OF MEDICAL RESEARCH'],
  ICAR: ['INDIAN COUNCIL OF AGRICULTURAL RESEARCH', 'ICAR'],
  CSIR: ['COUNCIL OF SCIENTIFIC'],
  CDFD: ['CENTRE FOR DNA FINGERPRINTING'],
  NIMHANS: ['NATIONAL INST OF MENTAL HEALTH'],
  PGI: ['POSTGRADUATE INST', 'POST GRADUATE INST'],
  PGIMER: ['POSTGRADUATE INST', 'POST GRADUATE INST'],
  JIPMER: ['JAWAHARLAL INST'],
  SGPGI: ['SANJAY GANDHI'],
  TMC: ['TATA MEMORIAL'],
  TIFR: ['TATA INST OF FUNDAMENTAL', 'TATA INSTITUTE OF FUNDAMENTAL'],
  CCMB: ['CENTRE FOR CELLULAR'],
  IGIB: ['INSTITUTE OF GENOMICS'],
  NIB: ['NATIONAL INSTITUTE OF BIOLOGICALS'],
  KGMU: ['KING GEORGE'],
  AFMC: ['ARMED FORCES MEDICAL'],

  // Cities people still call by their former names.
  BOMBAY: ['MUMBAI'],
  MUMBAI: ['BOMBAY'],
  CALCUTTA: ['KOLKATA'],
  KOLKATA: ['CALCUTTA'],
  MADRAS: ['CHENNAI'],
  CHENNAI: ['MADRAS'],
  BANGALORE: ['BENGALURU'],
  BENGALURU: ['BANGALORE'],
  POONA: ['PUNE'],
  BARODA: ['VADODARA'],
  VADODARA: ['BARODA'],
  TRIVANDRUM: ['THIRUVANANTHAPURAM'],
  THIRUVANANTHAPURAM: ['TRIVANDRUM'],
  GURGAON: ['GURUGRAM'],
  GURUGRAM: ['GURGAON'],
  MYSORE: ['MYSURU'],
  MYSURU: ['MYSORE'],
  MANGALORE: ['MANGALURU'],
  MANGALURU: ['MANGALORE'],

  // Words the master abbreviates, so the full word finds them too.
  INSTITUTE: ['INST'],
  UNIVERSITY: ['UNIV'],
  HOSPITAL: ['HOSP'],
  LABORATORY: ['LAB'],
  MEDICAL: ['MED'],
  SCIENCES: ['SCI', 'SCNS', 'SCINS'],
  RESEARCH: ['RES', 'RESRCH'],
  COLLEGE: ['COLL'],
  DEPARTMENT: ['DEPT'],
  NATIONAL: ['NATL', 'NAT'],
  GOVERNMENT: ['GOVT'],
  PRIVATE: ['PVT'],
  LIMITED: ['LTD'],
}

/**
 * Every term worth searching for, given what was typed.
 *
 * The typed text always comes first, so an exact match still wins the ordering
 * the caller applies. Aliases are added, never substituted — searching for
 * `INSTITUTE` must still find a record that spells it out.
 */
export function expandSearchTerms(query: string): string[] {
  const typed = query.trim()
  if (!typed) return []

  const terms = [typed]
  const upper = typed.toUpperCase()

  const add = (term: string) => {
    if (term && !terms.some((t) => t.toUpperCase() === term.toUpperCase())) terms.push(term)
  }

  // The whole phrase, for `AIIMS` or `Bombay` on their own.
  for (const alias of ALIASES[upper] ?? []) add(alias)

  // A word inside the phrase, for `AIIMS Jodhpur` or `Tata Memorial Bombay`.
  const words = upper.split(/[\s,]+/).filter((w) => w.length >= 3)
  if (words.length > 1) {
    for (const word of words) {
      for (const alias of ALIASES[word] ?? []) {
        // Rebuild the phrase with the alias in place of the word people used,
        // so `AIIMS Jodhpur` looks for `ALL INDIA INST … JODHPUR` rather than
        // for every AIIMS in the country.
        add(upper.replace(new RegExp(`\\b${word}\\b`), alias))
        add(alias)
      }
    }
  }

  // Cap it. Each term is another OR branch on an indexed column, and a query
  // with fifty of them is slower than the search is useful.
  return terms.slice(0, 12)
}

/** Whether a query only found anything because of an alias, so we can say so. */
export function matchedViaAlias(query: string, name: string): boolean {
  const typed = query.trim().toUpperCase()
  if (!typed) return false
  return !name.toUpperCase().includes(typed)
}
