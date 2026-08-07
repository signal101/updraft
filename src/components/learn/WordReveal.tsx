import { Fragment } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { cn } from '@/lib/utils';

// Shared entrance easing (design.md §5): entrances cubic-bezier(0.22,1,0.36,1).
export const EASE = [0.22, 1, 0.36, 1] as [number, number, number, number];

export interface WordRevealProps {
  text: string;
  className?: string;
  /** 'load' animates on mount (hero); 'view' animates when scrolled into view. */
  mode?: 'load' | 'view';
  /** Seconds between words (design: 0.09 hero, 0.06–0.1 elsewhere). */
  stagger?: number;
  /** Extra delay before the first word (seconds). */
  delay?: number;
}

// Word-level split reveal (design.md §5 — character-level is too flashy).
// Reduced motion: opacity only.
export default function WordReveal({ text, className, mode = 'view', stagger = 0.09, delay = 0 }: WordRevealProps) {
  const reduced = useReducedMotion();
  const words = text.split(' ');
  return (
    <span className={cn('inline-block', className)} aria-label={text}>
      {words.map((w, i) => (
        // Space must live OUTSIDE the inline-block span — a trailing space
        // inside an inline-block collapses to zero width and words fuse.
        <Fragment key={`${w}-${i}`}>
          <motion.span
            aria-hidden
            className="inline-block will-change-transform"
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: 18 }}
            {...(mode === 'load'
              ? { animate: reduced ? { opacity: 1 } : { opacity: 1, y: 0 } }
              : {
                  whileInView: reduced ? { opacity: 1 } : { opacity: 1, y: 0 },
                  viewport: { once: true, amount: 0.25 },
                })}
            transition={{ duration: 0.5, delay: delay + i * stagger, ease: EASE }}
          >
            {w}
          </motion.span>
          {i < words.length - 1 ? ' ' : null}
        </Fragment>
      ))}
    </span>
  );
}
