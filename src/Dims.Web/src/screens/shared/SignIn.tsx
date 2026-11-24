/**
 * Sign-in.
 *
 * There is one button and it is SSO. Blueprint AP-9: no external or
 * unauthenticated users, ever — the Acme account decides what a person can
 * do, and nobody is asked to pick a role. No form, no credential: Azure App
 * Service authenticates the request before it reaches this application.
 *
 * The navy half is the only thing on screen before anybody has signed in, and
 * it is what says which of the Acme apps this is: the DIMS truck, the
 * Acme lockup as its container, on the brand's navy.
 */

import { Cta, DimsTruck, Eyebrow, FieldMsg, Icon } from '../../ui'

export function SignIn({ error }: { error?: string | null }) {
  return (
    <div className="signin">
      <div className="lede">
        <DimsTruck height={48} tone="navy" />
        <Eyebrow>Demo Inventory Movement System</Eyebrow>
        <h1>Where every demo instrument is, and for how long</h1>
        <p className="two">
          Two clocks on every case: the days the category allows, and the 180 days GST allows.
        </p>
      </div>

      <div className="door">
        <div className="in">
          <h2>Sign in</h2>
          <Cta href="/.auth/login/aad">
            <Icon name="arrowR" />
            Continue with Acme SSO
          </Cta>
          {error ? <FieldMsg kind="block">{error}</FieldMsg> : null}
          <div className="rule">Your Acme account decides what you can do here.</div>
        </div>
      </div>
    </div>
  )
}
