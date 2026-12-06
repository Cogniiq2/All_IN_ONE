import type { Metadata } from 'next';
import { galleryContent } from '@/lib/gallery/source';
import { GalleryHome } from '@/app/(gallery)/gallery/home-client';

export const metadata: Metadata = {
  title: { absolute: 'Galerie 26 — Originale in Bayreuth' },
  description: 'Galerie 26 in Bayreuth zeigt Originale. Aktuelle Ausstellung: Malerei von Milan Marin. Anfragen zu jedem Werk beantworten wir persönlich.',
  alternates: { canonical: '/gallery' },
};

export default async function GalleryPage() {
  const content = await galleryContent();
  return <GalleryHome content={content} />;
}
