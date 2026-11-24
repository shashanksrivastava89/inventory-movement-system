/**
 * Master-data import endpoints (A7).
 *
 * Uploading and applying are separate calls because they are separate
 * decisions. The upload answers "what would this change, and which rows are
 * refused and why"; accepting is somebody saying yes to the rows that passed,
 * and discarding is somebody saying no to the lot. The refused rows come back
 * as a workbook of their own, in the file's columns with a Why beside each.
 */

import {
  Body,
  Controller,
  Get,
  Module,
  Param,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import { IsIn, IsString } from 'class-validator'
import { ImportService, IMPORT_DATASETS } from './import.service'
import { AdminModule } from '../admin/admin.module'
import { Roles, User, type CurrentUser } from '../common/identity'
import { DomainError } from '../common/domain-error'
import { contentDisposition } from '../domain/uploads'
import type { Response } from 'express'

/** 25 MB — a full customer extract is under a megabyte. */
const MAX_IMPORT_BYTES = 25 * 1024 * 1024

const SPREADSHEET_TYPES = new Set([
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'application/octet-stream',
])

class StageImportDto {
  @IsString() @IsIn(IMPORT_DATASETS.map((d) => d.code)) sourceType!: string
}

@Controller('imports')
export class ImportsController {
  constructor(private readonly imports: ImportService) {}

  /** What can be imported, and what each file has to contain. */
  @Get('datasets')
  datasets() {
    return IMPORT_DATASETS
  }

  @Get()
  history(@Query('take') take?: string) {
    return this.imports.history(Math.min(Math.max(Number(take) || 25, 1), 100))
  }

  /**
   * The master as it stands, as a workbook you can edit and send back.
   *
   * A list of column names is a blank sheet: changing nine customers out of
   * five thousand meant retyping five thousand. The columns come from the
   * dataset definition beside the parser, so the file this hands out is the
   * file the upload expects.
   */
  @Get('datasets/:dataset/template')
  @Roles('SALES_ADMIN', 'FINANCE_INDIA', 'FINANCE_ASSETS', 'SYS_ADMIN')
  async template(@Param('dataset') dataset: string, @Res() response: Response) {
    const { fileName, bytes } = await this.imports.template(dataset)
    response.setHeader('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    response.setHeader('content-disposition', contentDisposition('attachment', fileName))
    response.send(bytes)
  }

  @Get(':id/exceptions')
  exceptions(@Param('id') id: string) {
    return this.imports.exceptions(id)
  }

  /**
   * Uploads a file and reports what it would change. Nothing in the master
   * data moves as a result of this call.
   */
  @Post()
  @Roles('SALES_ADMIN', 'FINANCE_INDIA', 'FINANCE_ASSETS', 'SYS_ADMIN')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_IMPORT_BYTES } }))
  async stage(
    @Body() dto: StageImportDto,
    @UploadedFile() file: Express.Multer.File | undefined,
    @User() actor: CurrentUser,
  ) {
    if (!file) throw new DomainError('NO_FILE', 'No file was received.')
    if (!SPREADSHEET_TYPES.has(file.mimetype) && !/\.xlsx?$/i.test(file.originalname)) {
      throw new DomainError(
        'FILE_TYPE_REFUSED',
        'Master data has to arrive as an Excel workbook.',
        { received: file.mimetype },
      )
    }
    return this.imports.stage(dto.sourceType, file, actor)
  }

  /** Accepts the rows of a staged batch that passed, once somebody has looked at the report. */
  @Post(':id/apply')
  @Roles('SALES_ADMIN', 'FINANCE_INDIA', 'FINANCE_ASSETS', 'SYS_ADMIN')
  apply(@Param('id') id: string, @User() actor: CurrentUser) {
    return this.imports.apply(id, actor)
  }

  /** Says no to a staged batch: nothing is written, and it stays on the record as refused. */
  @Post(':id/discard')
  @Roles('SALES_ADMIN', 'FINANCE_INDIA', 'FINANCE_ASSETS', 'SYS_ADMIN')
  discard(@Param('id') id: string, @User() actor: CurrentUser) {
    return this.imports.discard(id, actor)
  }

  /** The refused rows, in the file's own columns with a Why beside each, to correct and send again. */
  @Get(':id/rejected')
  @Roles('SALES_ADMIN', 'FINANCE_INDIA', 'FINANCE_ASSETS', 'SYS_ADMIN')
  async rejected(@Param('id') id: string, @Res() response: Response) {
    const { fileName, bytes } = await this.imports.rejected(id)
    response.setHeader('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    response.setHeader('content-disposition', contentDisposition('attachment', fileName))
    response.send(bytes)
  }
}

@Module({
  // The register's new catalogue numbers are made by the same writer as Master data's Add sheet.
  imports: [AdminModule],
  controllers: [ImportsController],
  providers: [ImportService],
  exports: [ImportService],
})
export class ImportsModule {}
