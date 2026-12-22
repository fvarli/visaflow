import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { FileQuestion, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { PageBody } from '@/components/ui/section'

/** An address no route answers to. */
export function NotFoundPage() {
  const { t } = useTranslation('common')
  return (
    <PageBody>
      <PageHeader title={t('errorPages.notFound.title')} />
      <EmptyState
        icon={FileQuestion}
        title={t('errorPages.notFound.description')}
        action={
          <Button asChild>
            <Link to="/">{t('actions.goToDashboard')}</Link>
          </Button>
        }
      />
    </PageBody>
  )
}

/**
 * What a page that threw is replaced with.
 *
 * Also what a tab left open across a deployment sees: its lazy chunks no longer
 * exist, and reloading is the fix. The error itself is deliberately not shown —
 * a message can quote what the user typed, and this is the screen people
 * screenshot when asking for help.
 */
export function PageCrash({ standalone = false }: { standalone?: boolean }) {
  const { t } = useTranslation('common')
  const body = (
    <PageBody>
      <PageHeader title={t('errorPages.crash.title')} />
      <EmptyState
        role="alert"
        icon={TriangleAlert}
        title={t('errorPages.crash.description')}
        description={standalone ? undefined : t('errorPages.crash.sessionOnly')}
        action={
          <Button onClick={() => window.location.reload()}>
            {t('errorPages.crash.reload')}
          </Button>
        }
      />
    </PageBody>
  )
  return standalone ? <main className="p-6">{body}</main> : body
}
