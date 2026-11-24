/**
 * A ship-to address, written in the transaction that needs it.
 *
 * The wizard used to write the address with one call and the request that
 * named it with a second, so a request refused at create — a window too long
 * for its purpose, a unit somebody else had just claimed — left an address
 * behind that nothing pointed at, one per attempt. The request's own create
 * and edit take the address inline now and write it here, inside their own
 * transaction, so a refusal takes the address with it.
 * `POST /customers/ship-to` stays, for the one screen that files an address
 * on its own, and writes through the same function.
 */

import { IsOptional, IsString, MaxLength } from 'class-validator'
import { DomainError } from '../common/domain-error'
import type { CurrentUser } from '../common/identity'
import { placeOfSupplyFor } from '../domain/tax'
import type { AuditService } from '../infrastructure/audit.service'
import type { Tx } from '../infrastructure/prisma.service'

export class CreateShipToDto {
  @IsOptional() @IsString() customerId?: string
  @IsString() @MaxLength(60) partyType!: string
  @IsString() @MaxLength(200) name!: string
  @IsString() @MaxLength(400) addressLines!: string
  @IsString() @MaxLength(120) city!: string
  @IsString() @MaxLength(120) state!: string
  @IsOptional() @IsString() @MaxLength(12) pincode?: string
  @IsOptional() @IsString() @MaxLength(20) gstin?: string
  @IsOptional() @IsString() @MaxLength(120) contactName?: string
  @IsOptional() @IsString() @MaxLength(40) contactPhone?: string
  /** Who receives it has a mailbox too; the docket copies it on the way out. */
  @IsOptional() @IsString() @MaxLength(200) contactEmail?: string
}

export type ShipToFacts = Pick<
  CreateShipToDto,
  | 'customerId'
  | 'partyType'
  | 'name'
  | 'addressLines'
  | 'city'
  | 'state'
  | 'pincode'
  | 'gstin'
  | 'contactName'
  | 'contactPhone'
  | 'contactEmail'
>

export async function createShipToInTx(tx: Tx, audit: AuditService, facts: ShipToFacts, actor: CurrentUser) {
  const place = placeOfSupplyFor(facts)
  if (!place) {
    throw new DomainError(
      'STATE_NOT_RECOGNISED',
      `"${facts.state}" is not a state DIMS recognises. Place of supply is derived from it.`,
      { state: facts.state },
    )
  }

  const address = await tx.shipToAddress.create({
    data: {
      customerId: facts.customerId ?? null,
      partyType: facts.partyType,
      name: facts.name.trim(),
      addressLines: facts.addressLines.trim(),
      city: facts.city.trim(),
      state: facts.state.trim(),
      stateCode: place.stateCode,
      pincode: facts.pincode?.trim() || null,
      gstin: facts.gstin?.trim() || null,
      contactName: facts.contactName?.trim() || null,
      contactPhone: facts.contactPhone?.trim() || null,
      contactEmail: facts.contactEmail?.trim().toLowerCase() || null,
    },
  })
  await audit.record(tx, {
    entityType: 'ShipToAddress',
    entityId: address.id,
    action: 'SHIP_TO_CREATED',
    actor,
    detail: {
      name: address.name,
      partyType: address.partyType,
      stateCode: place.stateCode,
      ...(place.registeredElsewhere ? { registeredInState: place.registeredElsewhere } : {}),
    },
  })
  return address
}
