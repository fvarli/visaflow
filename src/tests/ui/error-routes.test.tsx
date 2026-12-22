import { afterEach, describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import '@/i18n'
import { LocaleProvider } from '@/app/providers/LocaleProvider'
import { ThemeProvider } from '@/app/providers/ThemeProvider'
import { DossierProvider } from '@/app/providers/DossierProvider'
import { WorkspaceProvider } from '@/app/providers/WorkspaceProvider'
import { TooltipProvider } from '@/components/ui/tooltip'
import { router } from '@/app/router/routes'

vi.mock('@/pages/NotesPage', () => ({
  default: () => {
    throw new Error('Test Applicant P1234567')
  },
}))

function open(path: string) {
  // The shipped route table, not a copy of it.
  render(
    <LocaleProvider>
      <ThemeProvider>
        <DossierProvider>
          <WorkspaceProvider untitledLabel="Untitled">
            <TooltipProvider>
              <RouterProvider
                router={createMemoryRouter(router.routes, {
                  initialEntries: [path],
                })}
              />
            </TooltipProvider>
          </WorkspaceProvider>
        </DossierProvider>
      </ThemeProvider>
    </LocaleProvider>
  )
}

afterEach(() => vi.restoreAllMocks())

describe('addresses and pages that cannot be shown', () => {
  it('answers an unknown address inside the shell', async () => {
    open('/no-such-page')
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Sayfa bulunamadı' })
    ).toBeInTheDocument()
    expect(screen.getAllByRole('navigation').length).toBeGreaterThan(0)
  })

  it('keeps the navigation when a page throws, and quotes no data', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    open('/notes')
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'Bu sayfa gösterilemedi',
      })
    ).toBeInTheDocument()
    expect(screen.getAllByRole('navigation').length).toBeGreaterThan(0)
    expect(document.body.textContent).not.toContain('P1234567')
  })
})
