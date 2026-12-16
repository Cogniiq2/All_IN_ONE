'use client';

import { motion, useReducedMotion } from 'framer-motion';
import { type ReactNode } from 'react';

/**
 * The single scroll reveal used across the site.
 *
 * Replaces the previous set of five variants plus a dozen bespoke inline
 * animations. One motion, one easing, one duration — applied sparingly.
 */
export function Reveal({
  children,
  className,
  delay = 0,
  as = 'div',
}: {
  children: ReactNode;
  className?: string;
  delay?: number;
  as?: 'div' | 'section' | 'li' | 'article';
}) {
  const reduce = useReducedMotion();
  const Component = motion[as];

  // The SAME element on the server and on every client render. The server
  // cannot know the visitor's motion preference, so it always emits the
  // hidden starting style; swapping to a plain element after hydration left
  // that inline `opacity: 0` in place (React does not patch attributes while
  // hydrating) and hid the content for visitors who prefer reduced motion.
  // Reduced motion now means: no travel, no duration — it simply appears.
  return (
    <Component
      className={className}
      initial={{ opacity: 0, y: reduce ? 0 : 18 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-60px' }}
      transition={reduce ? { duration: 0 } : { duration: 0.55, delay, ease: [0.22, 1, 0.36, 1] }}
    >
      {children}
    </Component>
  );
}
