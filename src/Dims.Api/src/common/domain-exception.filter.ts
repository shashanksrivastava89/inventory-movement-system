/**
 * Translates domain errors into HTTP.
 *
 * The domain layer has no I/O and no framework (blueprint C-1), so it throws
 * plain errors — `IllegalTransitionError` from the state machine and
 * `ValuationUnavailableError` from valuation. Without this filter Nest turns
 * both into "Internal Server Error", which is exactly the failure blueprint
 * section 7 warns about: a refusal the user could act on, shown as a crash.
 *
 * A guard saying no is not a server fault. It is 422 with the sentence the
 * domain wrote.
 */

import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common'
import type { Response } from 'express'
import { IllegalTransitionError } from '../domain/leg-state-machine'
import { ValuationUnavailableError } from '../domain/valuation'

@Catch()
export class DomainExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(DomainExceptionFilter.name)

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>()

    // Already an HTTP-shaped error, including DomainError. Pass it through.
    if (exception instanceof HttpException) {
      response.status(exception.getStatus()).json(exception.getResponse())
      return
    }

    if (exception instanceof IllegalTransitionError) {
      response.status(HttpStatus.UNPROCESSABLE_ENTITY).json({
        code: 'TRANSITION_REFUSED',
        message: exception.reason,
        // `step` is what the screen turns into the button in the red message.
        detail: { from: exception.from, trigger: exception.trigger, step: exception.step },
      })
      return
    }

    if (exception instanceof ValuationUnavailableError) {
      response.status(HttpStatus.UNPROCESSABLE_ENTITY).json({
        code: 'VALUATION_UNAVAILABLE',
        message: exception.message,
        detail: {},
      })
      return
    }

    // Anything else genuinely is a fault. Log it with its stack and return
    // nothing that could leak internals to the caller.
    this.logger.error(
      `Unhandled: ${(exception as Error)?.message}`,
      (exception as Error)?.stack,
    )
    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      code: 'INTERNAL_ERROR',
      message: 'Something went wrong at our end. The error has been logged.',
    })
  }
}
