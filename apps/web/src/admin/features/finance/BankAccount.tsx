import { useMemo } from 'react'
import { Button as AriaButton } from 'react-aria-components'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { subDays } from 'date-fns'
import { cardPaymentsSince, type Expense, type IncomeLine } from '@hellokido/core/api'
import { bankAccount, type BankAccount, type Period } from '@hellokido/core/view'
import { keys } from '../../data/queries'
import { useI18n } from '../../providers/I18n'
import { LoadError, Skeleton } from '../../ui/Bits'
import { cx } from '../../ui/cx'
import { MINUS } from './bits'
import type { ShowWhat } from './Overview'

/**
 * The bank account over the period on screen. Card money counts on the day it reaches the account,
 * so the card payments of the `settle` days before the period are read as well.
 */
export function useBankAccount({
  income,
  expenses,
  period,
  settle,
  today,
  payouts,
  enabled
}: {
  income: IncomeLine[] | undefined
  expenses: Expense[] | undefined
  period: Period
  /** Days until card money reaches the bank; null while it loads. */
  settle: number | null
  today: Date
  payouts: Set<string> | undefined
  enabled: boolean
}) {
  const cards = useQuery({
    queryKey: keys.finance('cards-before', period.start.toISOString(), settle ?? 0),
    queryFn: () => cardPaymentsSince(subDays(period.start, settle ?? 0), period.start),
    enabled: enabled && settle !== null,
    placeholderData: keepPreviousData
  })
  const data = useMemo(
    () => (income && expenses && cards.data && settle !== null ? bankAccount(income, cards.data, expenses, { period, settle, today, payouts }) : undefined),
    [income, expenses, cards.data, period, settle, today, payouts]
  )
  return { data, isError: cards.isError, waiting: cards.isPlaceholderData, retry: () => void cards.refetch() }
}

/**
 * "Bankada kalan": the figure the owners hold against the bank's own app, for any period, with the
 * sum behind it: transfers and card money in, expenses and the bank part of the salaries out. It
 * stays on screen once salaries are paid, when the large card above turns to the pay-out.
 */
export function BankAccountCard({
  account,
  isError,
  waiting,
  onRetry,
  onShow
}: {
  account: BankAccount | undefined
  isError: boolean
  waiting: boolean
  onRetry: () => void
  onShow: (what: ShowWhat) => void
}) {
  const { t, fmt, plural, money } = useI18n()
  const words = t.finance.account
  const signed = (value: number) => `${value < 0 ? MINUS : ''}${money(Math.abs(value))}`
  // A part of the sum: "+413.850 ₺", "−192.550,92 ₺", and a plain "0 ₺"
  const part = (sign: string, value: number) => `${value > 0 ? sign : ''}${money(value)}`
  const hints = account && [
    account.salaries > 0 && fmt(words.beforeSalaries, { amount: signed(account.beforeSalaries) }),
    account.left < 0 && words.over,
    account.salaries === 0 && account.left >= 0 && words.hint
  ]

  if (isError) {
    return (
      <div className="rounded-panel bg-felt p-5">
        <LoadError message={t.common.loadFailed} retryLabel={t.common.retry} onRetry={onRetry} />
      </div>
    )
  }

  return (
    <section
      aria-labelledby="bank-account"
      aria-busy={waiting || !account}
      className={cx('on-felt @container rounded-panel bg-felt px-5 py-5 transition-opacity duration-200 sm:px-6', waiting && 'opacity-60')}
    >
      {/* Phone: the figure over a list of its parts. Wider: the parts in a row under it, then beside it */}
      <div className="flex flex-col gap-4 @[58rem]:flex-row @[58rem]:gap-7">
        <div className="min-w-0 @[58rem]:w-[17rem] @[58rem]:shrink-0">
          <h2 id="bank-account" className="flex items-center gap-[7px] text-[0.9375rem] leading-5 font-medium text-ink-2">
            <span aria-hidden className="size-[7px] shrink-0 rounded-full bg-sky" />
            {words.title}
          </h2>
          {account ? (
            <>
              <p className={cx('mt-1 text-[1.875rem] leading-9 font-semibold tracking-[-0.025em] whitespace-nowrap tabular', account.left < 0 && 'text-negative-ink')}>
                {signed(account.left)}
              </p>
              {hints?.filter(Boolean).map((line) => (
                <p key={String(line)} className="mt-0.5 text-[0.84375rem] leading-[1.125rem] text-ink-3 text-pretty">
                  {line}
                </p>
              ))}
            </>
          ) : (
            <div aria-hidden>
              <Skeleton className="mt-2 h-8 w-44" />
              <Skeleton className="mt-2 h-3.5 w-52" />
            </div>
          )}
        </div>

        <div className="flex min-w-0 flex-1 flex-col border-t border-line @[40rem]:flex-row @[40rem]:pt-2.5 @[58rem]:border-t-0 @[58rem]:border-l @[58rem]:pt-0 @[58rem]:pl-7">
          {account ? (
            <>
              <Part
                label={words.transfers}
                amount={part('+', account.transfers.amount)}
                note={plural(t.finance.balance.payments, account.transfers.count)}
                hint={words.showIn}
                onPress={account.transfers.count > 0 ? () => onShow('bankIn') : undefined}
              />
              {account.cards.count > 0 && (
                <Part
                  label={words.cards}
                  amount={part('+', account.cards.amount)}
                  note={account.cards.earlier === account.cards.count ? words.earlier : plural(t.finance.card.payments, account.cards.count)}
                />
              )}
              <Part
                label={words.out}
                amount={part(MINUS, account.out.amount)}
                note={plural(t.finance.balance.expenses, account.out.count)}
                hint={words.showOut}
                onPress={account.out.count > 0 ? () => onShow('bankOut') : undefined}
              />
              {account.salaries > 0 && <Part label={words.salaries} amount={part(MINUS, account.salaries)} />}
            </>
          ) : (
            <div aria-hidden className="flex flex-1 gap-4 pt-4 @[40rem]:pt-1 @[58rem]:pt-0">
              <Skeleton className="h-12 flex-1" />
              <Skeleton className="h-12 flex-1" />
            </div>
          )}
        </div>
      </div>
    </section>
  )
}

/** One part of the sum: a column on a wide card, a row with its amount at the right on a phone. */
function Part({ label, amount, note, hint, onPress }: { label: string; amount: string; note?: string; hint?: string; onPress?: () => void }) {
  const body = (
    <>
      <span className={cx('col-start-1 row-start-1 text-[0.84375rem] leading-[1.125rem] text-ink-2', !note && 'row-span-2')}>{label}</span>
      <span className="col-start-2 row-span-2 row-start-1 text-[1.0625rem] leading-[1.375rem] font-semibold whitespace-nowrap text-ink tabular @[40rem]:mt-1">{amount}</span>
      {note && <span className="col-start-1 text-[0.8125rem] leading-[1.0625rem] text-ink-3 @[40rem]:mt-0.5">{note}</span>}
    </>
  )
  const partClass = cx(
    'grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 py-2.5 text-left',
    '@[40rem]:-ml-3 @[40rem]:flex @[40rem]:max-w-[14rem] @[40rem]:flex-1 @[40rem]:flex-col @[40rem]:items-start @[40rem]:gap-0 @[40rem]:px-3 @[40rem]:py-1 @[40rem]:not-first:ml-0'
  )
  if (!onPress) return <div className={cx(partClass, 'border-line not-first:border-t @[40rem]:not-first:border-t-0')}>{body}</div>
  return (
    <AriaButton
      onPress={onPress}
      aria-label={[label, amount, note, hint].filter(Boolean).join('. ')}
      className={cx(
        partClass,
        'border-line outline-none transition-colors duration-150 not-first:border-t data-hovered:bg-hover data-focus-visible:ring-2 data-focus-visible:ring-focus',
        '@[40rem]:rounded-control @[40rem]:not-first:border-t-0'
      )}
    >
      {body}
    </AriaButton>
  )
}
