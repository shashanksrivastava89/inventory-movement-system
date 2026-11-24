/**
 * Per-file test setup.
 *
 * The scheduled jobs are the one thing in DIMS that acts without being asked.
 * A test that boots the Nest application gets them too, and a reservation
 * sweeper firing halfway through an assertion about a held reservation is a
 * failure that reproduces once in twenty runs and looks like a race in the
 * code under test.
 *
 * So the schedule is off, everywhere, and a job is exercised by calling it.
 * `jobs.spec.ts` does exactly that — which is a better test anyway, because it
 * can say when the job ran.
 */

process.env.DIMS_DISABLE_SCHEDULE = '1'

// Documents are written to a temporary directory per run rather than to the
// developer's .storage folder, so a test can never overwrite a document of
// record and a failed run leaves nothing behind to confuse the next one.
process.env.BLOB_DRIVER ??= 'local'
