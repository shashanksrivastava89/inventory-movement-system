/**
 * Numbering. The service is exported for the challan module to use inside its
 * own transaction; the controller exposes the continuity report, which is
 * what Finance asks for, and the one administrative act a series has.
 *
 * NextValue is not editable as a field. It moves by allocation, and once a
 * year at most by a series start — the business's own number for where the
 * paper process stopped — which is a logged operation with its clashes named
 * before it is applied (`domain/series-start.ts`).
 */

import { Body, Controller, Get, Module, Param, Post, Query } from '@nestjs/common'
import { IsBoolean, IsNumber, IsOptional, IsString, MaxLength, MinLength } from 'class-validator'
import { NumberingService } from './numbering.service'
import { SeriesStartService } from './series-start.service'
import { PrismaService } from '../infrastructure/prisma.service'
import { Roles, User, type CurrentUser } from '../common/identity'

/**
 * Where the series continues, in the paper's own format. Deliberately loose:
 * `domain/series-start.ts` says what is wrong with an ask in sentences a
 * person can act on, and a preview has to be able to say them.
 */
class StartAskDto {
  @IsNumber() startValue!: number
  @IsString() @MaxLength(40) prefix!: string
  @IsNumber() sequenceWidth!: number
}

/** The start itself: why, and whether the numbers it clashes with may be voided. */
class StartSeriesDto extends StartAskDto {
  @IsOptional() @IsBoolean() voidClashes?: boolean
  @IsString() @MinLength(6) @MaxLength(200) reason!: string
}

const askOf = (dto: StartAskDto) => ({
  startValue: dto.startValue,
  prefix: dto.prefix.trim(),
  sequenceWidth: dto.sequenceWidth,
})

@Controller('numbering')
export class NumberingController {
  constructor(
    private readonly numbering: NumberingService,
    private readonly starts: SeriesStartService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('series')
  @Roles('SALES_ADMIN', 'FINANCE_INDIA', 'SYS_ADMIN')
  series() {
    return this.prisma.numberingSeries.findMany({ orderBy: { seriesCode: 'asc' } })
  }

  /** The Forward and Return series as Master data shows them. */
  @Get('challan-series')
  @Roles('SALES_ADMIN', 'FINANCE_INDIA', 'SYS_ADMIN')
  challanSeries() {
    return this.starts.challanSeries()
  }

  /** What starting a series at a number would do — the clashes named — before anything is done. */
  @Post('series/:code/start/preview')
  @Roles('SALES_ADMIN', 'SYS_ADMIN')
  previewStart(@Param('code') code: string, @Body() dto: StartAskDto, @User() actor: CurrentUser) {
    return this.starts.preview(code, askOf(dto), actor)
  }

  /**
   * The series continues from the paper's number. A start that clashes with
   * numbers DIMS issued this year is refused with the list, unless IT asks
   * for them to be voided and their movements reissued.
   */
  @Post('series/:code/start')
  @Roles('SALES_ADMIN', 'SYS_ADMIN')
  start(@Param('code') code: string, @Body() dto: StartSeriesDto, @User() actor: CurrentUser) {
    return this.starts.start(code, askOf(dto), { voidClashes: dto.voidClashes ?? false, reason: dto.reason.trim() }, actor)
  }

  /**
   * The continuity report. A gap is a finding, so it is answerable by one call
   * rather than by reading a spreadsheet.
   */
  @Get('continuity')
  @Roles('SALES_ADMIN', 'FINANCE_INDIA', 'SYS_ADMIN')
  async continuity(@Query('seriesCode') seriesCode: string, @Query('periodKey') periodKey?: string) {
    const series = await this.prisma.numberingSeries.findUnique({ where: { seriesCode } })
    const key = periodKey ?? series?.periodKey ?? ''
    return this.numbering.continuityReport(this.prisma, seriesCode, key)
  }

  /** Every number ever issued in a series, including cancelled and voided ones. */
  @Get('allocations')
  @Roles('SALES_ADMIN', 'FINANCE_INDIA', 'SYS_ADMIN')
  allocations(@Query('seriesCode') seriesCode: string, @Query('periodKey') periodKey?: string) {
    return this.prisma.numberAllocation.findMany({
      where: { seriesCode, ...(periodKey ? { periodKey } : {}) },
      orderBy: { sequenceValue: 'asc' },
      include: { movementLeg: { select: { id: true, status: true, demoCaseId: true } } },
    })
  }
}

@Module({
  controllers: [NumberingController],
  providers: [NumberingService, SeriesStartService],
  exports: [NumberingService],
})
export class NumberingModule {}
