/**
 * User Management: who has access, what they may do, and who their requests
 * go to -- and the group mailboxes, and who reads each.
 *
 * IT's screen. Everybody the approval matrix names has an account; this is
 * where one is added, given or relieved of a role, switched off, and — for a
 * requester — given a different reviewer, manager or extension approver than
 * the last sheet said. A name the directory holds is shown and not offered
 * for change: Entra is where it is corrected.
 *
 * People are drawn by `ui/Person.tsx`, the same as on the approval matrix and
 * in the switcher: initials, the name, the address, and what they may do. A
 * role they have because a group mailbox they read holds it is drawn dashed,
 * with the group's name, so nobody hunts for a grant that was never made.
 *
 * **Group mailboxes** have a tab of their own. The matrix's Sales Admin column
 * is sa_india@example.com from v3, and nobody signs in as a shared mailbox:
 * its members do, as themselves, and act for it -- the way the Japan returns
 * project's service review works, kept as a list here because the address
 * alone does not tell the directory who reads a shared mailbox. Where the
 * address is a real group, "Ask the directory" adds its members once Graph is
 * connected; until then it says so.
 */

import { Fragment, useState } from 'react'
import type { PersonRow } from '../../api/client'
import { useAction, useResource } from '../../app/cache'
import { useRoute } from '../../app/router'
import { paths } from '../../app/routes'
import {
  addGroup,
  addGroupMember,
  addPerson,
  loadUsers,
  removeGroupMember,
  savePerson,
  syncGroup,
} from '../../app/store/actions'
import { inheritedRoles, matrixTags } from '../../domain/people'
import {
  matrixCountsOf,
  ROLE_ORDER,
  USER_LENSES,
  lensOf,
  peopleChoices,
  personEdit,
  personFormOf,
  personProblem,
  placeOf,
  roleWord,
  routeEdits,
  splitAccounts,
  usersHeading,
  usersIn,
  type PersonForm,
  type RouteForm,
} from '../../domain/users'
import { formatDate } from '../../lib/format'
import {
  Check,
  Chips,
  Cta,
  EmptyState,
  Eyebrow,
  Field,
  FieldMsg,
  Input,
  LinkButton,
  Page,
  PersonLine,
  PersonName,
  PillButton,
  Select,
  Tabs,
  Tag,
  Toggle,
  useForm,
  useSheet,
  useTab,
  useToast,
  type SheetCtl,
} from '../../ui'
import { FORM } from '../../ui/Sheet'

const TABS = [
  { key: 'people', label: 'People' },
  { key: 'groups', label: 'Group mailboxes' },
]

export function Users() {
  const route = useRoute()
  const sheet = useSheet()
  const toast = useToast()
  const [tab, openTab] = useTab('people')
  const query = route.query.get('q') ?? ''
  const lens = lensOf(route.query.get('lens'))
  const accounts = useResource('admin-users', () => loadUsers(), { maxAge: 10_000 })
  const save = useAction(savePerson, { invalidate: ['admin-users'] })
  const add = useAction(addPerson, { invalidate: ['admin-users'] })

  const everyone = accounts.data ?? []
  const { people, groups } = splitAccounts(everyone)
  const shown = usersIn(people, lens, query)

  const change = async (person: PersonRow) => {
    const form = await sheet.open<PersonForm>({
      eyebrow: person.email,
      title: person.displayName,
      sub: 'Changes take effect on their next request.',
      wide: true,
      body: (ctl) => <PersonBody ctl={ctl} person={person} everyone={everyone} />,
      actions: [
        { label: 'Leave it', value: null, tone: 'sec' },
        { label: 'Save', value: FORM, tone: 'primary' },
      ],
      validate: (value) => (value ? personProblem(value) : null),
    })
    if (!form) return
    const edit = personEdit(person, form)
    const routes = routeEdits(person, form)
    if (!Object.keys(edit).length && !routes.length) return
    const done = await save.run(person.id, edit, routes)
    if (done === null) return
    toast.toast(`${person.displayName} saved.`)
  }

  const addSomebody = async () => {
    const form = await sheet.open<NewPerson>({
      eyebrow: 'User Management',
      title: 'Add a person',
      sub: 'Their name is guessed from the address until Entra says otherwise.',
      body: (ctl) => <NewPersonBody ctl={ctl} />,
      actions: [
        { label: 'Leave it', value: null, tone: 'sec' },
        { label: 'Add them', value: FORM, tone: 'primary' },
      ],
      validate: (value) => (value && /@example\.com$/i.test(value.email.trim()) ? null : 'A Acme address.'),
    })
    if (!form) return
    const done = await add.run({
      email: form.email.trim(),
      ...(form.displayName.trim() ? { displayName: form.displayName.trim() } : {}),
      roles: [...form.roles],
    })
    if (done) toast.toast(`${done.displayName} added.`)
  }

  return (
    <Page
      head={tab === 'groups' ? `${groups.length} group ${groups.length === 1 ? 'mailbox' : 'mailboxes'}` : usersHeading(shown.length, accounts.loading && !accounts.data)}
      sub="Access, roles, who approves, and who reads each group mailbox."
      aside={
        <PillButton href={paths.approvalMatrix()}>
          The approval matrix
        </PillButton>
      }
    >
      {accounts.error ? <FieldMsg kind="block" error={accounts.error} /> : null}
      {save.refusal ? <FieldMsg kind="block" error={save.refusal} /> : null}
      {add.refusal ? <FieldMsg kind="block" error={add.refusal} /> : null}

      <Tabs tabs={TABS.map((one) => ({ ...one, n: one.key === 'groups' ? groups.length : people.length }))} open={tab} onOpen={openTab} />

      {tab === 'groups' ? (
        <GroupMailboxes groups={groups} people={people} />
      ) : (
        <>
          <div className="doc-fields mt-20">
            <Input
              value={query}
              placeholder="Name or address"
              aria-label="Find a person"
              onChange={(value) => route.setQuery({ q: value || null })}
            />
            <Cta kind="sec" onClick={() => void addSomebody()}>
              Add a person
            </Cta>
          </div>

          <div className="mt-14">
            <Chips
              small
              options={USER_LENSES.map((one) => ({ value: one.key, label: one.label }))}
              value={lens}
              onPick={(value) => route.setQuery({ lens: value && value !== 'all' ? value : null })}
            />
          </div>

          <div className="card mt-18">
            {shown.length === 0 ? (
              <EmptyState>{query ? 'Nobody matches that.' : 'Nobody here yet.'}</EmptyState>
            ) : (
              <div className="mtx-wrap">
                <table className="mtx acts">
                  <thead>
                    <tr>
                      <th>Person</th>
                      <th>What they may do</th>
                      <th>On the approval matrix</th>
                      <th>Access</th>
                      <th className="act">Change</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((person) => {
                      const tags = matrixTags(matrixCountsOf(person))
                      return (
                        <tr
                          key={person.id}
                          onClick={(event) => {
                            // The whole row opens the sheet; its own Change button already does.
                            if ((event.target as HTMLElement).closest('button, a')) return
                            void change(person)
                          }}
                        >
                          <td>
                            <PersonLine
                              person={person}
                              note={[
                                person.division,
                                person.groups.length ? `reads ${person.groups.map((g) => g.displayName).join(', ')}` : null,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                              size="sm"
                            />
                          </td>
                          <td>
                            <span className="chips">
                              {person.roles.map((role) => (
                                <Tag key={role}>{roleWord(role)}</Tag>
                              ))}
                              {inheritedRoles(person.roles, person.groups).map((one) => (
                                <span key={one.role} className="tag pad p-via">
                                  {roleWord(one.role)} · via {one.via}
                                </span>
                              ))}
                            </span>
                          </td>
                          <td>
                            {tags.length ? <span className="small">{tags.join(' · ')}</span> : <span className="deco">—</span>}
                            {person.routes
                              .filter((r) => r.isActive)
                              .map((r) => (
                                <div key={r.id} className="small muted">
                                  {placeOf(r)}
                                </div>
                              ))}
                          </td>
                          <td>{person.isActive ? <Tag tone="green">Can sign in</Tag> : <Tag>Switched off</Tag>}</td>
                          <td className="act">
                            <LinkButton quiet onClick={() => void change(person)}>
                              Change
                            </LinkButton>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </Page>
  )
}

// ---- group mailboxes ---------------------------------------------------------------

function GroupMailboxes({ groups, people }: { groups: readonly PersonRow[]; people: readonly PersonRow[] }) {
  const sheet = useSheet()
  const toast = useToast()
  const create = useAction(addGroup, { invalidate: ['admin-users'] })

  const addOne = async () => {
    const form = await sheet.open<NewGroup>({
      eyebrow: 'Group mailboxes',
      title: 'Add a group mailbox',
      sub: 'An address nobody signs in as. Its members do, as themselves, and act for it.',
      body: (ctl) => <NewGroupBody ctl={ctl} />,
      actions: [
        { label: 'Leave it', value: null, tone: 'sec' },
        { label: 'Add it', value: FORM, tone: 'primary' },
      ],
      validate: (value) =>
        !value || !/@example\.com$/i.test(value.email.trim())
          ? 'A Acme address.'
          : value.displayName.trim().length < 2
            ? 'Give it a name people will know it by.'
            : null,
    })
    if (!form) return
    const done = await create.run({ email: form.email.trim(), displayName: form.displayName.trim(), roles: [...form.roles] })
    if (done) toast.toast(`${form.displayName.trim()} added. Now add who reads it.`)
  }

  return (
    <>
      <div className="foot mt-18">
        <span className="small muted">Mail goes to the group's own address; its members see it in DIMS too.</span>
        <Cta kind="sec" busy={create.running} onClick={() => void addOne()}>
          Add a group mailbox
        </Cta>
      </div>
      {create.refusal ? <FieldMsg kind="block" error={create.refusal} /> : null}
      {groups.map((group) => (
        <GroupCard key={group.id} group={group} people={people} />
      ))}
      {!groups.length ? <EmptyState>No group mailboxes yet.</EmptyState> : null}
    </>
  )
}

function GroupCard({ group, people }: { group: PersonRow; people: readonly PersonRow[] }) {
  const toast = useToast()
  const [adding, setAdding] = useState('')
  const [said, setSaid] = useState<string | null>(null)
  const add = useAction(addGroupMember, { invalidate: ['admin-users'] })
  const remove = useAction(removeGroupMember, { invalidate: ['admin-users'] })
  const sync = useAction(syncGroup, { invalidate: ['admin-users'] })

  const members = new Set(group.members.map((one) => one.id))
  const choices = peopleChoices(people.filter((person) => !members.has(person.id)), null)

  return (
    <section className="card mt-16">
      <div className="card-body">
        <PersonLine
          person={group}
          roles={group.roles}
          note={`${group.members.length} ${group.members.length === 1 ? 'member' : 'members'} · each may do what the group may${
            group.groupSyncedAt ? ` · directory asked ${formatDate(group.groupSyncedAt)}` : ''
          }`}
        />
      </div>
      <div className="card-body">
        <Eyebrow>Who reads it</Eyebrow>
        <div className="grp-members mt-8">
          {group.members.map((member) => (
            <div key={member.id} className="grp-member">
              <PersonName person={member} />
              <Tag tone="grey">{member.source === 'DIRECTORY' ? 'from the directory' : 'added here'}</Tag>
              <LinkButton
                quiet
                onClick={() =>
                  void remove.run(group.id, member.id).then((done) => done !== null && toast.toast(`${member.displayName} taken out.`))
                }
              >
                Take out
              </LinkButton>
            </div>
          ))}
          {!group.members.length ? (
            <div className="small muted">Nobody yet. Until somebody is added, nobody can act for this mailbox.</div>
          ) : null}
        </div>
        <div className="grp-add mt-12">
          <Select value={adding} options={choices} placeholder="Add somebody who reads it" onChange={setAdding} />
          <PillButton
            busy={add.running}
            disabled={!adding}
            onClick={() =>
              void add.run(group.id, adding).then((done) => {
                if (done === null) return
                setAdding('')
                toast.toast('Added. They may act for the group now.')
              })
            }
          >
            Add them
          </PillButton>
          <PillButton
            kind="outline"
            busy={sync.running}
            onClick={() =>
              void sync.run(group.id).then((done) => {
                if (done) setSaid(done.said)
              })
            }
          >
            Ask the directory
          </PillButton>
        </div>
        {said ? <div className="small muted mt-8">{said}</div> : null}
        {add.refusal ? <FieldMsg kind="block" error={add.refusal} /> : null}
        {remove.refusal ? <FieldMsg kind="block" error={remove.refusal} /> : null}
        {sync.refusal ? <FieldMsg kind="block" error={sync.refusal} /> : null}
      </div>
    </section>
  )
}

interface NewGroup {
  readonly email: string
  readonly displayName: string
  readonly roles: readonly string[]
}

function NewGroupBody({ ctl }: { ctl: SheetCtl<NewGroup> }) {
  const form = useForm<NewGroup>({ email: '', displayName: '', roles: ['SALES_ADMIN'] }, [], ctl)
  return (
    <>
      <Field label="Its address">
        <Input
          type="email"
          value={form.values.email}
          autoFocus
          placeholder="team_india@example.com"
          onChange={(value) => form.set({ email: value })}
        />
      </Field>
      <Field label="What it is called">
        <Input value={form.values.displayName} placeholder="Sales Admin India" onChange={(value) => form.set({ displayName: value })} />
      </Field>
      <Field label="What its members may do" as="group">
        <div>
          {ROLE_ORDER.map((role) => (
            <Check
              key={role}
              checked={form.values.roles.includes(role)}
              onChange={(on) =>
                form.set({
                  roles: on ? [...form.values.roles, role] : form.values.roles.filter((one) => one !== role),
                })
              }
            >
              {roleWord(role)}
            </Check>
          ))}
        </div>
      </Field>
    </>
  )
}

/** One person: their name, where they sit, whether they can sign in, what they may do, and their routes. */
function PersonBody({
  ctl,
  person,
  everyone,
}: {
  ctl: SheetCtl<PersonForm>
  person: PersonRow
  everyone: readonly PersonRow[]
}) {
  const form = useForm<PersonForm>(personFormOf(person), [], ctl)
  const people = peopleChoices(everyone, null)
  const optional = peopleChoices(everyone, 'Nobody')
  const setRoute = (id: string, patch: Partial<RouteForm>) =>
    form.set({ routes: { ...form.values.routes, [id]: { ...form.values.routes[id]!, ...patch } } })
  const inherited = inheritedRoles(form.values.roles, person.groups)

  return (
    <>
      <Field label="Name">
        <Input
          value={form.values.displayName}
          disabled={person.knownToEntra}
          onChange={(value) => form.set({ displayName: value })}
        />
      </Field>
      {person.knownToEntra ? <div className="small muted">Entra holds this name.</div> : null}

      <Field label="Division" as="group">
        <Toggle
          options={[
            { value: 'LSG', label: 'LSG' },
            { value: 'CDG', label: 'CDG' },
            { value: '', label: 'Neither' },
          ]}
          value={form.values.division}
          onPick={(value) => form.set({ division: value })}
        />
      </Field>

      <Field label="Access" as="group">
        <Toggle
          options={[
            { value: 'on', label: 'Can sign in' },
            { value: 'off', label: 'Switched off' },
          ]}
          value={form.values.isActive ? 'on' : 'off'}
          onPick={(value) => form.set({ isActive: value === 'on' })}
        />
      </Field>

      <Field label="What they may do" as="group">
        <div>
          {ROLE_ORDER.map((role) => (
            <Check
              key={role}
              checked={form.values.roles.includes(role)}
              onChange={(on) =>
                form.set({
                  roles: on ? [...form.values.roles, role] : form.values.roles.filter((one) => one !== role),
                })
              }
            >
              {roleWord(role)}
            </Check>
          ))}
        </div>
      </Field>
      {inherited.length ? (
        <div className="small muted">
          Also, through a group mailbox they read: {inherited.map((one) => `${roleWord(one.role)} (${one.via})`).join(', ')}.
        </div>
      ) : null}

      <Check checked={form.values.isGroup} onChange={(on) => form.set({ isGroup: on })}>
        This address is a group mailbox: nobody signs in as it, and its members act for it
      </Check>

      {person.routes.map((route) => {
        const now = form.values.routes[route.id]
        if (!now) return null
        return (
          <Fragment key={route.id}>
            <Eyebrow>Route · {placeOf(route)}</Eyebrow>
            <Field label="FAS reviewer">
              <Select value={now.reviewer} options={optional} onChange={(value) => setRoute(route.id, { reviewer: value })} />
            </Field>
            <Field label="Sales Admin">
              <Select value={now.desk} options={optional} onChange={(value) => setRoute(route.id, { desk: value })} />
            </Field>
            <Field label="Sales Manager">
              <Select
                value={now.manager}
                options={people}
                placeholder="Pick somebody"
                onChange={(value) => setRoute(route.id, { manager: value })}
              />
            </Field>
            <Field label="Extension approver">
              <Select
                value={now.extension}
                options={peopleChoices(everyone, 'Their manager')}
                onChange={(value) => setRoute(route.id, { extension: value })}
              />
            </Field>
            <Check checked={now.isActive} onChange={(on) => setRoute(route.id, { isActive: on })}>
              Route in use
            </Check>
          </Fragment>
        )
      })}
    </>
  )
}

interface NewPerson {
  readonly email: string
  readonly displayName: string
  readonly roles: readonly string[]
}

function NewPersonBody({ ctl }: { ctl: SheetCtl<NewPerson> }) {
  const form = useForm<NewPerson>({ email: '', displayName: '', roles: ['REQUESTOR'] }, [], ctl)
  return (
    <>
      <Field label="Acme address">
        <Input
          type="email"
          value={form.values.email}
          autoFocus
          placeholder="first_last@example.com"
          onChange={(value) => form.set({ email: value })}
        />
      </Field>
      <Field label="Name" optional>
        <Input value={form.values.displayName} onChange={(value) => form.set({ displayName: value })} />
      </Field>
      <Field label="What they may do" as="group">
        <div>
          {ROLE_ORDER.map((role) => (
            <Check
              key={role}
              checked={form.values.roles.includes(role)}
              onChange={(on) =>
                form.set({
                  roles: on ? [...form.values.roles, role] : form.values.roles.filter((one) => one !== role),
                })
              }
            >
              {roleWord(role)}
            </Check>
          ))}
        </div>
      </Field>
    </>
  )
}
