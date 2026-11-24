/**
 * A notification body, with its links live.
 *
 * Parsed by `domain/rich-text.ts` rather than handed over as HTML: nothing in
 * this app calls dangerouslySetInnerHTML, and a body is written by a person,
 * which is exactly the kind of string that should never become markup.
 */

import type { ReactNode } from 'react'
import { parseBody } from '../domain/rich-text'

export function Linkified({ body }: { body: string }): ReactNode {
  return (
    <div className="richtext">
      {parseBody(body).map((run, index) =>
        run.kind === 'link' ? (
          <a
            key={index}
            href={run.url}
            target="_blank"
            rel="noreferrer noopener"
          >
            {run.text}
          </a>
        ) : (
          <span key={index}>{run.text}</span>
        ),
      )}
    </div>
  )
}
