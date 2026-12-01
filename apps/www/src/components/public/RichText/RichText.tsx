'use client';

import { useMemo } from 'react';
import { sanitizeRichText } from '@/lib/sanitize-rich-text';

interface RichTextProps {
  html: string;
  className?: string;
}

/**
 * Rich text from the panel, and the only component of this app that renders
 * stored HTML. The list of formats is applied during the render itself, so it
 * covers the first load, in-app navigation and live updates alike.
 */
export const RichText = ({ html, className }: RichTextProps) => {
  const safeHtml = useMemo(() => sanitizeRichText(html), [html]);

  return <div className={className} dangerouslySetInnerHTML={{ __html: safeHtml }} />;
};
