import { describe, expect, it } from 'vitest'
import { addressLine, bodyHtml, bodyText, mailCopy } from './mail-copy'

describe('a composed mail, as it pastes into Outlook', () => {
  it('keeps every line break', () => {
    expect(bodyHtml('Hello Arjun,\n\nThe papers:\n· Challan')).toContain('Hello Arjun,<br><br>The papers:<br>· Challan')
  })

  it('escapes whatever somebody typed', () => {
    const html = bodyHtml('Ask for <Katie Gorman> & "the gate" at 4')
    expect(html).toContain('Ask for &lt;Katie Gorman&gt; &amp; &quot;the gate&quot; at 4')
    expect(html).not.toContain('<Dr')
  })

  it('turns the one link notation into a link, and only for http and https', () => {
    const html = bodyHtml('Open [the docket](https://dims.example/d/1) or [this](javascript:alert(1)).')
    expect(html).toContain('<a href="https://dims.example/d/1" style="color:#0B6B69;text-decoration:underline;">the docket</a>')
    expect(html).not.toContain('href="javascript')
  })

  it('styles inline with literal colours, because Outlook keeps nothing else', () => {
    const html = bodyHtml('Hello')
    expect(html).toMatch(/^<div style="font:14px\/1\.5 Arial, Helvetica, sans-serif;color:#1C1F1D;">/)
    expect(html).not.toMatch(/class=|var\(--/)
  })

  it('writes each link out in the plain text, beside its label', () => {
    expect(bodyText('Open [the docket](https://dims.example/d/1). Or https://dims.example/d/2.')).toBe(
      'Open the docket (https://dims.example/d/1). Or https://dims.example/d/2.',
    )
  })

  it('prefers the server’s own drawing where there is one — the pickup request’s table', () => {
    const copy = mailCopy({ subject: 'Pickup', body: 'Code: X', html: '<table><tr><td>Code</td></tr></table>' })
    expect(copy).toEqual({ html: '<table><tr><td>Code</td></tr></table>', text: 'Code: X' })
  })

  it('addresses the way Outlook’s boxes take them', () => {
    expect(addressLine(['a@example.com', 'murugan@carrier.example'])).toBe('a@example.com; murugan@carrier.example')
  })
})
