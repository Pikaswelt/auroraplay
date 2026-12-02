import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { BannerSlide, GameMediaFeed, NewsCategory, NewsItem } from '../types';

interface NewsWidgetProps {
  feed: GameMediaFeed | null;
  loading: boolean;
  onSelectNews: (item: NewsItem) => void;
  onOpenExternal: (url: string) => void;
}

const TABS: { key: NewsCategory; label: string }[] = [
  { key: 'news', label: 'Informationen' },
  { key: 'events', label: 'Ereignisse' },
  { key: 'notices', label: 'Mitteilungen' },
];

export const NewsWidget: React.FC<NewsWidgetProps> = React.memo(({
  feed,
  loading,
  onSelectNews,
  onOpenExternal,
}) => {
  const [activeTab, setActiveTab] = useState<NewsCategory>('news');
  const [slideIdx, setSlideIdx] = useState(0);
  const [paused, setPaused] = useState(false);

  const banners: BannerSlide[] = feed?.banners ?? [];

  useEffect(() => {
    setSlideIdx(0);
    if (feed?.news && feed.news.length > 0) {
      const counts = {
        news: feed.news.filter((n) => n.category === 'news').length,
        events: feed.news.filter((n) => n.category === 'events').length,
        notices: feed.news.filter((n) => n.category === 'notices').length,
      };
      if (counts.news >= 2) setActiveTab('news');
      else if (counts.events >= 2) setActiveTab('events');
      else if (counts.notices >= 2) setActiveTab('notices');
      else if (counts.news > 0) setActiveTab('news');
      else if (counts.events > 0) setActiveTab('events');
      else setActiveTab('notices');
    }
  }, [feed?.gameId]);

  useEffect(() => {
    if (banners.length <= 1 || paused) return;
    const timer = setInterval(() => {
      if (!document.hidden) {
        setSlideIdx((prev) => (prev + 1) % banners.length);
      }
    }, 5200);
    return () => clearInterval(timer);
  }, [banners.length, paused]);

  const tabItems = useMemo(() => {
    if (!feed?.news) return [];
    const filtered = feed.news.filter((n) => n.category === activeTab);
    return filtered.slice(0, 3);
  }, [feed?.news, activeTab]);

  const activeSlide = banners[slideIdx % Math.max(banners.length, 1)];

  const handleBannerClick = () => {
    if (!activeSlide) return;
    if (activeSlide.newsItemId && feed?.news) {
      const found = feed.news.find((n) => n.id === activeSlide.newsItemId);
      if (found) {
        onSelectNews(found);
        return;
      }
    }
    if (activeSlide.url) {
      onOpenExternal(activeSlide.url);
    }
  };

  return (
    <div className="hoyo-unified-news-box">
      {/* Seamlessly Attached Top Banner Carousel */}
      {banners.length > 0 && activeSlide && (
        <div
          className="hoyo-carousel"
          onMouseEnter={() => setPaused(true)}
          onMouseLeave={() => setPaused(false)}
          onClick={handleBannerClick}
        >
          <img
            key={activeSlide.id}
            src={activeSlide.imageUrl}
            alt={activeSlide.title}
            className="carousel-img"
            decoding="async"
          />
          <div className="carousel-overlay">
            <div className="carousel-title">{activeSlide.title}</div>
          </div>

          {banners.length > 1 && (
            <>
              <button
                className="carousel-nav-btn prev"
                onClick={(e) => {
                  e.stopPropagation();
                  setSlideIdx((prev) => (prev - 1 + banners.length) % banners.length);
                }}
                aria-label="Vorheriges Banner"
              >
                <ChevronLeft size={15} />
              </button>
              <button
                className="carousel-nav-btn next"
                onClick={(e) => {
                  e.stopPropagation();
                  setSlideIdx((prev) => (prev + 1) % banners.length);
                }}
                aria-label="Nächstes Banner"
              >
                <ChevronRight size={15} />
              </button>

              <div className="carousel-dots">
                {banners.map((b, i) => (
                  <button
                    key={b.id}
                    className={`carousel-dot ${i === slideIdx ? 'active' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSlideIdx(i);
                    }}
                    aria-label={`Slide ${i + 1}`}
                  />
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {/* Seamlessly Attached Bottom News Panel (Zero Gap — 1:1 HoYoPlay) */}
      <div className="hoyo-news-body">
        <div className="news-tabs">
          {TABS.map((t) => (
            <button
              key={t.key}
              className={`news-tab-btn ${activeTab === t.key ? 'active' : ''}`}
              onClick={() => setActiveTab(t.key)}
            >
              <span>{t.label}</span>
              {activeTab === t.key && <span className="news-tab-dash" />}
            </button>
          ))}
        </div>

        <div className="news-list">
          {loading ? (
            <div className="news-empty">Aktuelle Informationen werden geladen…</div>
          ) : tabItems.length > 0 ? (
            tabItems.map((item) => (
              <button key={item.id} className="news-row" onClick={() => onSelectNews(item)}>
                <span className="news-row-title">{item.title}</span>
                <span className="news-row-date">{item.date.replace('.', '/')}</span>
              </button>
            ))
          ) : (
            <div className="news-empty">Keine Einträge in dieser Kategorie.</div>
          )}
        </div>
      </div>
    </div>
  );
});
