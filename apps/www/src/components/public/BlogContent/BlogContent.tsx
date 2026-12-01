'use client';

import { RichText } from '@/components/public/RichText';
import styles from './BlogContent.module.css';

interface BlogContentProps {
  html: string;
}

export const BlogContent = ({ html }: BlogContentProps) => (
  <RichText className={styles.content} html={html} />
);
