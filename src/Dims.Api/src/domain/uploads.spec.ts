/**
 * Filenames, as they actually arrive.
 *
 * The first case in here is a real row from the development database, copied
 * exactly. It is worth keeping in that form rather than reduced to a neat
 * example: it is what somebody saw on a screen, and it is what proves the fix.
 */

import { describe, expect, it } from 'vitest'
import { contentDisposition, normaliseFileName, repairFileNameEncoding } from './uploads'

describe('a filename that arrived mangled', () => {
  /**
   * Busboy decodes a multipart filename as latin1; browsers send UTF-8. Every
   * byte above 0x7F therefore arrives as the wrong character — and all the
   * bytes are still there, which is why it can be put back.
   */
  it('puts back the one from the development database', () => {
    /**
     * The row reads `Signed Sales Evaluation Agreement ç»å (4).png` on screen.
     * The mangling is reconstructed here rather than pasted, because several
     * of its characters are non-printing and did not survive being copied out
     * of a terminal — which is itself a small lesson about storing the wrong
     * bytes and hoping to read them back later.
     */
    const real = 'Signed Sales Evaluation Agreement 签名 (4).png'
    const asStored = Buffer.from(real, 'utf8').toString('latin1')

    expect(asStored).toContain('ç')
    expect(repairFileNameEncoding(asStored)).toBe(real)
  })

  it('recovers an accented name a European customer would send', () => {
    const sent = 'Dépôt de garantie.pdf'
    const asMultipartGivesIt = Buffer.from(sent, 'utf8').toString('latin1')
    expect(repairFileNameEncoding(asMultipartGivesIt)).toBe(sent)
  })

  it('leaves a plain ASCII name exactly alone', () => {
    expect(repairFileNameEncoding('authorisation-form.pdf')).toBe('authorisation-form.pdf')
  })

  /**
   * The guess has to be safe in the other direction too. A name that really
   * was latin1 would be destroyed by an unconditional round trip, so the
   * repair is kept only when it decodes cleanly and comes out *shorter* in
   * non-ASCII characters — mojibake always spends two or three where the
   * original spent one.
   */
  it('does not touch a name whose bytes are not UTF-8 underneath', () => {
    const genuinelyLatin1 = 'résumé.pdf'
    expect(repairFileNameEncoding(genuinelyLatin1)).toBe(genuinelyLatin1)
  })
})

describe('making a filename safe to store', () => {
  it('turns a challan number into something that is not a path', () => {
    expect(normaliseFileName('DEMO/016/26 challan.pdf')).toBe('DEMO-016-26 challan.pdf')
  })

  it('refuses to be walked out of its folder', () => {
    expect(normaliseFileName('../../etc/passwd')).toBe('..-..-etc-passwd')
  })

  it('strips control characters, which break every header they reach', () => {
    expect(normaliseFileName('report\r\n\tX.pdf')).toBe('reportX.pdf')
  })

  it('falls back to a name rather than storing an empty one', () => {
    expect(normaliseFileName('   ')).toBe('attachment')
  })

  it('caps the length and keeps the extension, which is the part a computer reads', () => {
    const long = `${'a'.repeat(400)}.pdf`
    const capped = normaliseFileName(long)
    expect(capped.length).toBe(180)
    expect(capped.endsWith('.pdf')).toBe(true)
  })

  it('repairs before it sanitises, so a mangled name is not sanitised twice', () => {
    const mangled = Buffer.from('签名/report.pdf', 'utf8').toString('latin1')
    expect(normaliseFileName(mangled)).toBe('签名-report.pdf')
  })
})

describe('sending it back out', () => {
  /**
   * Two spellings of the same name is the specification, not caution:
   * `filename` for clients older than about 2011, `filename*` for everything
   * since. Sending only the first turns the repaired name back into question
   * marks at the last step.
   */
  it('carries the real name alongside an ASCII one', () => {
    const header = contentDisposition('attachment', '签名 (4).png')
    // One underscore per character that cannot be spelled in ASCII.
    expect(header).toContain('filename="__ (4).png"')
    expect(header).toContain("filename*=UTF-8''%E7%AD%BE%E5%90%8D%20(4).png")
  })

  it('never lets a quote out of the ASCII spelling', () => {
    expect(contentDisposition('inline', 'the "final" copy.pdf')).toContain('filename="the \'final\' copy.pdf"')
  })
})
