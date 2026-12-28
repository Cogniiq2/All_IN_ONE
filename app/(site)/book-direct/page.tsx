import type { Metadata } from 'next';
import { pageMetadata } from '@/lib/content/page-metadata';
import BookDirectClient from './book-direct-client';

export const metadata: Metadata = pageMetadata({
  title: 'Direkt anfragen',
  description:
    'Warum es sich lohnt, direkt bei der Familie anzufragen statt über eine Plattform: persönliche Antworten, klare Absprachen, kein Umweg.',
  path: '/book-direct',
});

export default function BookDirectPage() {
  return <BookDirectClient />;
}
