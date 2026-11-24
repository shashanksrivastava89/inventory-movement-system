/**
 * Customers and ship-to addresses.
 *
 * The typeahead searches the SAP customer master. The "add a customer that is
 * not in SAP" path was raised twice in the workshop and must not be buried, so
 * it is a first-class endpoint here rather than an admin-only back door — an
 * ad-hoc customer is created marked isSapSourced = false and shows as Not in
 * SAP everywhere it appears.
 */

import { Body, Controller, Get, Module, Post, Query } from '@nestjs/common'
import { IsBoolean, IsOptional, IsString, MaxLength, MinLength } from 'class-validator'
import { PrismaService } from '../infrastructure/prisma.service'
import { expandSearchTerms, matchedViaAlias } from '../domain/customer-search'
import { placeOfSupplyFor } from '../domain/tax'
import { User, type CurrentUser } from '../common/identity'
import { AuditService } from '../infrastructure/audit.service'
import { DomainError } from '../common/domain-error'
import { CreateShipToDto, createShipToInTx } from './ship-to'

class CreateCustomerDto {
  @IsString() @MinLength(2) @MaxLength(200) name!: string
  @IsOptional() @IsString() @MaxLength(20) gstin?: string
  @IsString() @MaxLength(120) city!: string
  @IsString() @MaxLength(120) state!: string
  @IsOptional() @IsString() @MaxLength(400) addressLines?: string
  @IsOptional() @IsString() @MaxLength(12) pincode?: string
  @IsOptional() @IsString() @MaxLength(120) contactName?: string
  @IsOptional() @IsString() @MaxLength(40) contactPhone?: string
  @IsOptional() @IsBoolean() hasGstinExemptionLetter?: boolean
}

@Controller('customers')
export class CustomersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Customer search, over what people actually type.
   *
   * The master holds SAP's spelling — `ALL INDIA INST OF MED SCI - JODHPUR` —
   * and everybody says AIIMS. Searching for AIIMS returned nothing, which reads
   * as "not in DIMS" rather than "spelled differently". The query is expanded
   * with known aliases before it hits the database; the master data itself is
   * never touched, so a refresh cannot undo this and a challan still says
   * exactly what SAP says.
   */
  @Get()
  async search(@Query('q') q?: string) {
    const needle = q?.trim()
    if (!needle || needle.length < 2) return []

    const terms = expandSearchTerms(needle)

    const rows = await this.prisma.customer.findMany({
      where: {
        isActive: true,
        OR: terms.flatMap((term) => [
          { name: { contains: term, mode: 'insensitive' as const } },
          { city: { contains: term, mode: 'insensitive' as const } },
        ]),
      },
      // Wider than the ten shown, so the ranking below has something to rank.
      take: 40,
      orderBy: { name: 'asc' },
    })

    // What was literally typed comes first. An alias match is still a match,
    // but somebody who typed the real name should see it at the top.
    const literal = needle.toLowerCase()
    const ranked = [...rows].sort((a, b) => {
      const score = (c: typeof a) => {
        const name = (c.name ?? '').toLowerCase()
        if (name.startsWith(literal)) return 0
        if (name.includes(literal)) return 1
        if ((c.city ?? '').toLowerCase().includes(literal)) return 2
        return 3
      }
      const diff = score(a) - score(b)
      return diff !== 0 ? diff : (a.name ?? '').localeCompare(b.name ?? '')
    })

    return ranked.slice(0, 10).map((c) => ({
      id: c.id,
      sapCustomerCode: c.sapCustomerCode,
      name: c.name,
      city: c.city,
      stateCode: c.stateCode,
      gstin: c.gstin,
      addressLines: c.addressLines,
      pincode: c.pincode,
      isSapSourced: c.isSapSourced,
      /** True when only an alias found it, so the UI can explain the match. */
      matchedByAlias: matchedViaAlias(needle, c.name ?? ''),
    }))
  }

  /**
   * The add-a-customer-not-in-SAP path.
   *
   * The state code matters more than it looks: it decides the place of supply
   * and therefore whether the challan carries CGST plus SGST or a single IGST
   * line. It comes from the address, never from the GSTIN — see
   * `placeOfSupplyFor`, which is where that rule and the two faults it fixes
   * are written down.
   */
  @Post()
  async create(@Body() dto: CreateCustomerDto, @User() actor: CurrentUser) {
    const place = placeOfSupplyFor(dto)
    if (!place) {
      throw new DomainError(
        'STATE_NOT_RECOGNISED',
        `"${dto.state}" is not a state DIMS recognises. The state decides the GST split on the challan, so it has to be one of the 36.`,
        { state: dto.state },
      )
    }
    const stateCode = place.stateCode

    return this.prisma.runInTransaction(async (tx) => {
      const customer = await tx.customer.create({
        data: {
          name: dto.name.trim(),
          gstin: dto.gstin?.trim() || null,
          city: dto.city.trim(),
          stateCode,
          addressLines: dto.addressLines?.trim() || null,
          pincode: dto.pincode?.trim() || null,
          contactName: dto.contactName?.trim() || null,
          contactPhone: dto.contactPhone?.trim() || null,
          hasGstinExemptionLetter: dto.hasGstinExemptionLetter ?? false,
          isSapSourced: false,
        },
      })

      await this.audit.record(tx, {
        entityType: 'Customer',
        entityId: customer.id,
        action: 'CUSTOMER_CREATED_AD_HOC',
        actor,
        detail: {
          name: customer.name,
          stateCode,
          hasGstin: !!customer.gstin,
          // Recorded, not resolved: a registration in another state is the
          // ordinary bill-to / ship-to case and the first thing an auditor
          // asks about when the two disagree.
          ...(place.registeredElsewhere ? { registeredInState: place.registeredElsewhere } : {}),
        },
      })

      return customer
    })
  }

  /**
   * An address on its own. A request takes its address inline instead (see
   * `ship-to.ts`), so that a refused request leaves no address behind.
   */
  @Post('ship-to')
  async createShipTo(@Body() dto: CreateShipToDto, @User() actor: CurrentUser) {
    return this.prisma.runInTransaction((tx) => createShipToInTx(tx, this.audit, dto, actor))
  }
}

@Module({ controllers: [CustomersController] })
export class CustomersModule {}
