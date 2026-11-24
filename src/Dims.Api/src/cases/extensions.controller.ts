/**
 * More time on an overrun demo, over HTTP. The rules are in
 * `ExtensionsService`; this only says who may knock.
 *
 * Asking and withdrawing carry no role here, like ending a demo: the service
 * lets the case's owners and the desk through, and "owner" is not a role.
 * Deciding is for approvers, and the service narrows that to the people this
 * extension names.
 */

import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common'
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator'
import { Roles, User, type CurrentUser } from '../common/identity'
import { ExtensionsService } from './extensions.service'

class AskExtensionDto {
  /** The day the demo should now run to, as a date box writes it. */
  @IsString() @MaxLength(10) askedTo!: string
  @IsString() @MaxLength(2000) reason!: string
}

class DecideExtensionDto {
  @IsIn(['GRANT', 'REFUSE']) decision!: 'GRANT' | 'REFUSE'
  @IsOptional() @IsString() @MaxLength(2000) note?: string
}

@Controller()
export class ExtensionsController {
  constructor(private readonly extensions: ExtensionsService) {}

  @Post('legs/:id/extensions')
  ask(@Param('id') legId: string, @Body() dto: AskExtensionDto, @User() actor: CurrentUser) {
    return this.extensions.ask(legId, dto, actor)
  }

  /** What is waiting on the signed-in person to decide. */
  @Get('extensions')
  @Roles('APPROVER', 'SALES_ADMIN', 'SYS_ADMIN')
  queue(@User() actor: CurrentUser) {
    return this.extensions.queue(actor)
  }

  // Before `extensions/:id`, or "decided" would be read as an id.
  @Get('extensions/decided')
  @Roles('APPROVER', 'SALES_ADMIN', 'SYS_ADMIN')
  decided(@User() actor: CurrentUser, @Query('take') take?: string) {
    return this.extensions.decided(actor, take)
  }

  @Get('extensions/:id')
  one(@Param('id') id: string, @User() actor: CurrentUser) {
    return this.extensions.one(id, actor)
  }

  @Post('extensions/:id/decide')
  @Roles('APPROVER')
  decide(@Param('id') id: string, @Body() dto: DecideExtensionDto, @User() actor: CurrentUser) {
    return this.extensions.decide(id, dto, actor)
  }

  @Post('extensions/:id/withdraw')
  withdraw(@Param('id') id: string, @User() actor: CurrentUser) {
    return this.extensions.withdraw(id, actor)
  }
}
