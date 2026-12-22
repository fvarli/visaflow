import { type ClassValue, clsx } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'

/**
 * The type scale in `index.css`, by name.
 *
 * tailwind-merge only knows Tailwind's own sizes. It took `text-body` for a
 * colour and removed the real one before it, so primary buttons lost their
 * light text and fell below the contrast minimum.
 */
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: [
        'display',
        'title',
        'heading',
        'body',
        'small',
        'caption',
        'eyebrow',
      ],
    },
  },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
