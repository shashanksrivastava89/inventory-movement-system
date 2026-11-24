/**
 * Query strings, typed.
 *
 * Eighteen handlers read `@Query` as a bare string, and three of those cast
 * the result straight into a Prisma enum. A cast is not a check: Prisma is
 * handed a value its schema has never heard of, the database refuses it, and
 * the person who mistyped a status in a URL gets a 500 with a stack trace
 * where they should have got "that is not a status".
 *
 * A DTO turns each of those into a 400 with the allowed values in it, because
 * the global `ValidationPipe` already runs with `whitelist` and
 * `forbidNonWhitelisted`. There is nothing clever here — the point is only
 * that the check exists, once per shape, where the shape is declared.
 */

import { Transform } from 'class-transformer'
import { IsEnum, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator'
import { ApprovalTaskStatus, AssetCustodyStatus, Division, ReasonDomain } from '@prisma/client'

/** `?q=` — a search term, bounded so a pathological one cannot reach the database. */
export class SearchTermDto {
  @IsOptional() @IsString() @MaxLength(120) q?: string
}

/**
 * `?scope=mine` — the caller asking for their own rows.
 *
 * Distinct from what they are *allowed* to see, which is `access.ts`. Rolling
 * the two together is what stopped an approver seeing the case they approved.
 */
export class ScopeDto {
  @IsOptional() @IsIn(['mine', 'all']) scope?: 'mine' | 'all'
}

export class AssetSearchDto {
  @IsOptional() @IsString() @MaxLength(120) q?: string
  @IsOptional() @IsEnum(Division) division?: Division
  /**
   * 'All' is a real answer from the filter row, not a missing one, so it is
   * part of the type rather than something the handler strips first.
   */
  @IsOptional()
  @IsIn([...Object.values(AssetCustodyStatus), 'All'])
  status?: AssetCustodyStatus | 'All'

  @IsOptional() @Transform(({ value }) => Number(value)) @IsInt() @Min(1) @Max(500) take?: number
  @IsOptional() @Transform(({ value }) => Number(value)) @IsInt() @Min(0) skip?: number
}

export class ApprovalQueueDto {
  @IsOptional() @IsEnum(ApprovalTaskStatus) status?: ApprovalTaskStatus
}

export class ReasonCodesDto {
  @IsOptional() @IsEnum(ReasonDomain) domain?: ReasonDomain
}
