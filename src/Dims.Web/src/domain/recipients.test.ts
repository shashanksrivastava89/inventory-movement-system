import { describe, expect, it } from 'vitest'
import { addressProblem, MAX_RECIPIENTS, outsideAcme, parseAddresses } from './recipients'

describe('who a docket goes to, typed', () => {
  it('reads commas, semicolons and spaces, once each and without case', () => {
    expect(parseAddresses(' Murugan@Carrier.example; a@example.com,  a@example.com ')).toEqual([
      'murugan@carrier.example',
      'a@example.com',
    ])
  })

  it('takes any address, and refuses what is not one', () => {
    expect(addressProblem(['murugan@carrier.example'], true)).toBeNull()
    expect(addressProblem(['murugan'], true)).toBe('murugan is not an email address.')
  })

  it('needs somebody on To, and nobody on Cc', () => {
    expect(addressProblem([], true)).toBe('The docket has to go to somebody.')
    expect(addressProblem([], false)).toBeNull()
  })

  it('stops at ten on a line, as the API does', () => {
    const many = Array.from({ length: MAX_RECIPIENTS + 1 }, (_, i) => `p${i}@example.com`)
    expect(addressProblem(many, true)).toBe('At most 10 addresses on one line.')
  })

  it('says which addresses leave Acme', () => {
    expect(outsideAcme(['a@example.com', 'murugan@carrier.example'])).toEqual(['murugan@carrier.example'])
  })
})
