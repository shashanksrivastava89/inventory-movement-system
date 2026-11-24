/**
 * Where a request is, as the reason there is nothing left to decide on a step.
 *
 * Shared by every door a decision comes through — the app, the emailed link,
 * the approve page — because the old sentence called everything a withdrawal,
 * which was wrong the first time a request was sent back rather than
 * withdrawn.
 */
export function staleWords(status: string): string {
  switch (status) {
    case 'RETURNED':
      return 'This request was sent back to be changed. It will come round again as a new round.'
    case 'WITHDRAWN':
      return 'This request was withdrawn — there is nothing left to decide.'
    case 'REJECTED':
      return 'This request has already been declined.'
    case 'APPROVED':
    case 'FULFILLED':
      return 'This request has already been approved.'
    default:
      return `This request is ${status.toLowerCase().replace(/_/g, ' ')} — there is nothing left to decide here.`
  }
}
