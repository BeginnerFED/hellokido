import { useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { grantAdmin, listAdmins, revokeAdmin, type Admin, type PanelRole } from '@hellokido/core/api'
import { keys, useRefresh } from '../../data/queries'
import { useI18n } from '../../providers/I18n'
import { useToast } from '../../providers/Toasts'
import { initialsOf, LoadError, Mark } from '../../ui/Bits'
import { Button } from '../../ui/Button'
import { RadioList } from '../../ui/Choice'
import { cx } from '../../ui/cx'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { TextField } from '../../ui/Field'
import { PAD, SettingBody, SettingList, SettingSkeleton } from './bits'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// "ayse.yilmaz@…" gives "AY", the way the account button shows it
const initialsOfEmail = (email: string) => initialsOf((email.split('@')[0] ?? '').replace(/[._-]+/g, ' '))

const failedWith = (error: unknown, code: string) => String((error as Error)?.message).includes(code)

/**
 * Who may enter the panel, and as what: an admin sees and changes everything, staff see the children,
 * the lessons and the calendar only, without money. Accounts themselves are made in the Supabase
 * dashboard; here an existing account gets access, a new role (the same form again) or loses it.
 */
export function Access() {
  const { t, fmt } = useI18n()
  const toast = useToast()
  const refresh = useRefresh()
  const admins = useQuery({ queryKey: keys.admins, queryFn: listAdmins })
  const [email, setEmail] = useState('')
  // The narrower role first: giving too little is put right in a moment, giving too much is not
  const [role, setRole] = useState<PanelRole>('staff')
  const [error, setError] = useState<string | undefined>()
  const [granting, setGranting] = useState(false)
  const [removing, setRemoving] = useState<Admin | null>(null)
  const [revoking, setRevoking] = useState(false)
  const copy = t.settings.access

  const grant = async (event: FormEvent) => {
    event.preventDefault()
    const value = email.trim()
    if (granting || !value) return
    if (!EMAIL.test(value)) {
      setError(copy.emailInvalid)
      return
    }
    const listed = admins.data?.some((admin) => admin.email.toLowerCase() === value.toLowerCase())
    setGranting(true)
    setError(undefined)
    try {
      await grantAdmin(value, role)
      toast({
        tone: 'success',
        title: listed ? fmt(copy.changed, { email: value, role: copy.rolesInText[role] }) : fmt(copy.granted, { email: value })
      })
      setEmail('')
    } catch (failure) {
      if (failedWith(failure, 'user_not_found')) setError(copy.userNotFound)
      else toast({ tone: 'error', title: failedWith(failure, 'cannot_change_self') ? copy.cannotChangeSelf : copy.grantFailed })
    } finally {
      setGranting(false)
      void refresh.admins()
    }
  }

  const revoke = async () => {
    if (!removing) return
    setRevoking(true)
    try {
      await revokeAdmin(removing.user_id)
      toast({ tone: 'success', title: copy.removed })
      setRemoving(null)
    } catch (failure) {
      toast({ tone: 'error', title: failedWith(failure, 'cannot_revoke_self') ? copy.cannotRemoveSelf : copy.removeFailed })
    } finally {
      setRevoking(false)
      void refresh.admins()
    }
  }

  return (
    <>
      {admins.isError ? (
        <SettingBody>
          <LoadError message={t.common.loadFailed} retryLabel={t.common.retry} onRetry={() => void admins.refetch()} />
        </SettingBody>
      ) : !admins.data ? (
        <SettingSkeleton rows={2} />
      ) : (
        <SettingList>
          {admins.data.map((admin) => (
            <li key={admin.user_id} className={cx('flex min-h-[3.5rem] items-center gap-3 border-t border-line py-2 first:border-t-0', PAD)}>
              <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-piece text-[0.8125rem] font-semibold text-ink-2">
                {initialsOfEmail(admin.email)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[0.96875rem] font-medium text-ink">{admin.email}</span>
                <span className="block text-[0.8125rem] text-ink-3">{copy.roles[admin.role]}</span>
              </span>
              {admin.is_self ? (
                <Mark tone="neutral">{copy.you}</Mark>
              ) : (
                <Button
                  variant="secondary"
                  size="sm"
                  className="shrink-0 max-lg:h-10"
                  aria-label={fmt(copy.removeLabel, { email: admin.email })}
                  onPress={() => setRemoving(admin)}
                >
                  {copy.remove}
                </Button>
              )}
            </li>
          ))}
        </SettingList>
      )}

      <form onSubmit={(event) => void grant(event)} noValidate className={cx(PAD, 'flex flex-col items-start gap-3 border-t border-line pt-4 pb-5')}>
        <TextField
          type="email"
          label={copy.email}
          placeholder={copy.emailPlaceholder}
          value={email}
          onChange={(text) => {
            setEmail(text)
            setError(undefined)
          }}
          inputMode="email"
          autoComplete="off"
          validationBehavior="aria"
          errorMessage={error}
          className="w-full max-w-[28rem]"
        />
        <RadioList<PanelRole>
          label={copy.role}
          value={role}
          onChange={setRole}
          isDisabled={granting}
          options={[
            { id: 'staff', label: copy.roles.staff, description: copy.roleHints.staff },
            { id: 'admin', label: copy.roles.admin, description: copy.roleHints.admin }
          ]}
          className="w-full max-w-[28rem]"
        />
        <Button type="submit" variant="secondary" isDisabled={!email.trim()} isPending={granting}>
          {copy.grant}
        </Button>
      </form>

      <ConfirmDialog
        isOpen={removing !== null}
        onOpenChange={(open) => !open && !revoking && setRemoving(null)}
        title={copy.removeTitle}
        body={removing && fmt(copy.removeBody, { email: removing.email })}
        confirmLabel={copy.remove}
        tone="danger"
        isPending={revoking}
        onConfirm={() => void revoke()}
      />
    </>
  )
}
