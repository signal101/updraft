import Hero from '@/components/learn/Hero';
import Tracks from '@/components/learn/Tracks';
import ChapterIndex from '@/components/learn/ChapterIndex';
import ExplainLoop from '@/components/learn/ExplainLoop';
import TeaserRows from '@/components/learn/TeaserRows';
import BookTools from '@/components/learn/BookTools';
import ClosingBand from '@/components/learn/ClosingBand';

// Learn (learn.md) — landing for the 15-chapter static textbook served at
// /learn/*. Chapter/tool links are plain <a href> (full page loads into the
// static pages); in-app links use react-router Link. Motion is framer-motion
// whileInView throughout (design.md §5 entrance language; reduced-motion safe).
// No freshness chips — this surface is static content (learn.md page notes).

export default function Learn() {
  return (
    <>
      <Hero />
      <Tracks />
      <ChapterIndex />
      <ExplainLoop />
      <TeaserRows />
      <BookTools />
      <ClosingBand />
    </>
  );
}
