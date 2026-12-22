import { describe, it, expect } from 'vitest'
import { cn } from '@/lib/utils'

describe('cn', () => {
  it('keeps a text colour beside a size from our own type scale', () => {
    expect(cn('text-primary-foreground', 'text-body')).toBe(
      'text-primary-foreground text-body'
    )
  })

  it('still lets the later of two sizes win', () => {
    expect(cn('text-body', 'text-caption')).toBe('text-caption')
  })
})
