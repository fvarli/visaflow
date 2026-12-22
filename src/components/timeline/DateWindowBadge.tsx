import { useTranslation } from 'react-i18next'
import { CalendarClock } from 'lucide-react'
import { useFormatters } from '@/lib/format'
import { cn } from '@/lib/utils'

interface DateWindowBadgeProps {
  /** ISO target date, or null when it can't be computed (no appointment). */
  date: string | null
  className?: string
}

/**
 * A recommended target date + relative countdown ("By 14 Aug · in 6 days"). It
 * states a *plan* target, never an official deadline — the wording is
 * "By {date}". With no date there is no window to name, so it renders nothing;
 * the plan's own note explains why.
 */
export function DateWindowBadge({ date, className }: DateWindowBadgeProps) {
  const { t } = useTranslation('timeline')
  const f = useFormatters()

  if (!date) return null

  return (
    <span
      className={cn(
        'text-caption text-muted-foreground inline-flex flex-wrap items-center gap-x-1.5',
        className
      )}
    >
      <CalendarClock aria-hidden className="size-3.5 shrink-0" />
      <span className="text-foreground">
        {t('plan.targetBy', { date: f.dateShort(date) })}
      </span>
      <span aria-hidden>·</span>
      <span>{f.relativeDays(date)}</span>
    </span>
  )
}
