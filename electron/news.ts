import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import type { BannerSlide, GameEntry, GameMediaFeed, NewsCategory, NewsItem } from './types';

interface DiskCacheEntry {
  fetchedAt: number;
  data: GameMediaFeed;
}

const feedCache = new Map<string, DiskCacheEntry>();
const inFlightFetches = new Map<string, Promise<GameMediaFeed>>();
const CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
let diskLoaded = false;
let persistTimer: NodeJS.Timeout | null = null;
let cacheDirty = false;

function getCacheFilePath(): string {
  return path.join(app.getPath('userData'), 'media-cache.json');
}

export function loadDiskFeedCache(): Record<string, GameMediaFeed> {
  if (!diskLoaded) {
    diskLoaded = true;
    try {
      const fp = getCacheFilePath();
      if (fs.existsSync(fp)) {
        const parsed = JSON.parse(fs.readFileSync(fp, 'utf8')) as Record<string, DiskCacheEntry>;
        for (const [k, v] of Object.entries(parsed)) {
          if (v && v.data) feedCache.set(k, v);
        }
      }
    } catch {
      // ignore corrupted cache
    }
  }
  const out: Record<string, GameMediaFeed> = {};
  for (const [k, v] of feedCache.entries()) {
    out[k] = v.data;
  }
  return out;
}

function schedulePersistDiskFeedCache(): void {
  cacheDirty = true;
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    if (!cacheDirty) return;
    cacheDirty = false;
    const fp = getCacheFilePath();
    const obj: Record<string, DiskCacheEntry> = {};
    for (const [k, v] of feedCache.entries()) {
      obj[k] = v;
    }
    void fs.promises
      .mkdir(path.dirname(fp), { recursive: true })
      .then(() => fs.promises.writeFile(fp, JSON.stringify(obj), 'utf8'))
      .catch(() => {
        // ignore
      });
  }, 1200);
}

export function flushFeedCacheSync(): void {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  if (!cacheDirty) return;
  cacheDirty = false;
  try {
    const fp = getCacheFilePath();
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    const obj: Record<string, DiskCacheEntry> = {};
    for (const [k, v] of feedCache.entries()) {
      obj[k] = v;
    }
    fs.writeFileSync(fp, JSON.stringify(obj), 'utf8');
  } catch {
    // ignore
  }
}

function formatShortDate(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}.${mm}`;
}

function formatFullDate(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}.${mm}.${d.getFullYear()}`;
}

function extractImageFromContent(raw: string): string | undefined {
  if (!raw) return undefined;
  const clanMatch = raw.match(/\{STEAM_CLAN_IMAGE\}\/([^\s"'\]<]+)/i);
  if (clanMatch?.[1]) {
    return `https://clan.fastly.steamstatic.com/images/${clanMatch[1]}`;
  }
  const imgTag = raw.match(/\[img\](https?:\/\/[^\[]+)\[\/img\]/i);
  if (imgTag?.[1]) return imgTag[1].trim();
  const htmlImg = raw.match(/<img[^>]+src=["'](https?:\/\/[^"']+)["']/i);
  if (htmlImg?.[1]) return htmlImg[1].trim();
  return undefined;
}

function cleanSteamText(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/\{STEAM_CLAN_IMAGE\}\/[^\s"'\]<]+/gi, '')
    .replace(/\[img\][\s\S]*?\[\/img\]/gi, '')
    .replace(/\[url=([^\]]+)\]([\s\S]*?)\[\/url\]/gi, '$2')
    .replace(/\[h[1-6]\]([\s\S]*?)\[\/h[1-6]\]/gi, '\n$1\n')
    .replace(/\[\*\]/g, '• ')
    .replace(
      /\[\/?(b|i|u|strike|spoiler|list|olist|quote|code|table|tr|th|td|p|previewyoutube=[^\]]*|dynamiclink[^\]]*)\]/gi,
      ''
    )
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function classifySteamNews(title: string, feedlabel: string, tags: string[]): NewsCategory {
  const text = `${title} ${feedlabel} ${tags.join(' ')}`.toLowerCase();
  if (
    /patch|hotfix|update|bug|fix|maintenance|wartung|notes|changelog|version|v\d+\.\d+|build/.test(
      text
    )
  ) {
    return 'notices';
  }
  if (
    /event|season|festival|sale|rabatt|tournament|turnier|giveaway|collab|playtest|beta|live|stream/.test(
      text
    )
  ) {
    return 'events';
  }
  return 'news';
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 6500): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'AuroraPlay/1.0',
        'Accept-Language': 'de-DE,de;q=0.9,en;q=0.8',
      },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchGameMediaFeed(game: GameEntry): Promise<GameMediaFeed> {
  loadDiskFeedCache();
  const cached = feedCache.get(game.id);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return cached.data;
  }
  const inFlight = inFlightFetches.get(game.id);
  if (inFlight) return inFlight;

  const task = fetchGameMediaFeedInternal(game).finally(() => {
    inFlightFetches.delete(game.id);
  });
  inFlightFetches.set(game.id, task);
  return task;
}

async function fetchGameMediaFeedInternal(game: GameEntry): Promise<GameMediaFeed> {

  const banners: BannerSlide[] = [];
  const news: NewsItem[] = [];
  let description: string | undefined = game.hypeTagline;
  let genres: string[] | undefined;
  let developer: string | undefined = game.hypeDeveloper;
  let autoVideoUrl: string | undefined;
  let autoHeroUrl: string | undefined;
  let comingSoon: boolean | undefined = game.isHype ? true : undefined;
  let releaseDateText: string | undefined = game.releaseLabel;

  // Works for both installed Steam games AND Steam-backed upcoming/hype games
  if (game.appId && (game.platform === 'steam' || game.platform === 'hype')) {
    const [newsRes, detailsRes] = await Promise.all([
      fetchJsonWithTimeout<{
        appnews?: {
          newsitems?: Array<{
            gid: string;
            title: string;
            url: string;
            author?: string;
            contents: string;
            feedlabel?: string;
            date: number;
            tags?: string[];
          }>;
        };
      }>(
        `https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=${game.appId}&count=20&maxlength=0&format=json`
      ),
      fetchJsonWithTimeout<
        Record<
          string,
          {
            success: boolean;
            data?: {
              short_description?: string;
              developers?: string[];
              genres?: Array<{ description: string }>;
              release_date?: { coming_soon?: boolean; date?: string };
              screenshots?: Array<{ id: number; path_thumbnail: string; path_full: string }>;
              movies?: Array<{
                id: number;
                name?: string;
                mp4?: { max?: string; '480'?: string };
                webm?: { max?: string; '480'?: string };
                hls_h264?: string;
                highlight?: boolean;
              }>;
              header_image?: string;
            };
          }
        >
      >(`https://store.steampowered.com/api/appdetails?appids=${game.appId}&l=german`),
    ]);

    const appDetails = detailsRes?.[game.appId]?.success ? detailsRes[game.appId].data : undefined;
    if (appDetails) {
      if (appDetails.short_description) description = appDetails.short_description;
      if (appDetails.developers?.[0]) developer = appDetails.developers[0];
      genres = appDetails.genres?.map((g) => g.description);

      if (appDetails.release_date) {
        comingSoon = Boolean(appDetails.release_date.coming_soon);
        if (appDetails.release_date.date) releaseDateText = appDetails.release_date.date;
      }

      const movies = appDetails.movies ?? [];
      const firstMovie = movies.find((m) => m.highlight) ?? movies[0];
      if (firstMovie) {
        autoVideoUrl =
          firstMovie.mp4?.max ||
          firstMovie.webm?.max ||
          firstMovie.hls_h264 ||
          firstMovie.mp4?.['480'] ||
          firstMovie.webm?.['480'];
      }
    }

    const rawItems = newsRes?.appnews?.newsitems ?? [];
    for (const item of rawItems) {
      const img = extractImageFromContent(item.contents);
      const cleaned = cleanSteamText(item.contents);
      const category = classifySteamNews(item.title, item.feedlabel ?? '', item.tags ?? []);
      const newsItem: NewsItem = {
        id: item.gid,
        title: item.title,
        date: formatShortDate(item.date),
        fullDate: formatFullDate(item.date),
        timestamp: item.date,
        category,
        summary: cleaned.slice(0, 220) + (cleaned.length > 220 ? '…' : ''),
        content: cleaned || 'Öffne den vollständigen Beitrag auf Steam für alle Details.',
        url: item.url,
        imageUrl: img,
        author: item.author || item.feedlabel || 'Steam News',
      };
      news.push(newsItem);

      if (img && banners.length < 3) {
        banners.push({
          id: `news-${item.gid}`,
          title: item.title,
          subtitle: `${item.feedlabel || 'Update'} • ${newsItem.date}`,
          imageUrl: img,
          url: item.url,
          newsItemId: item.gid,
        });
      }
    }

    const screenshots = appDetails?.screenshots ?? [];
    for (const shot of screenshots) {
      if (banners.length >= 5) break;
      banners.push({
        id: `shot-${shot.id}`,
        title: game.name,
        subtitle: developer ? `${developer} • Steam Galerie` : 'Steam Galerie',
        imageUrl: shot.path_full || shot.path_thumbnail,
        url: game.storeUrl,
      });
    }
  } else if (game.platform === 'epic' && /fortnite/i.test(game.name)) {
    const fnRes = await fetchJsonWithTimeout<{
      data?: {
        date?: string;
        image?: string;
        motds?: Array<{
          id: string;
          title: string;
          tabTitle?: string;
          body: string;
          image?: string;
          tileImage?: string;
        }>;
      };
    }>('https://fortnite-api.com/v2/news/br?language=de');

    developer = 'Epic Games';
    genres = ['Battle Royale', 'Action', 'Multiplayer'];
    description =
      'Erstelle, spiele und kämpfe mit Freunden kostenlos in Fortnite — Battle Royale, Null Bauen, Reload, Festival und mehr.';

    const motds = fnRes?.data?.motds ?? [];
    const unixNow = fnRes?.data?.date
      ? Math.floor(new Date(fnRes.data.date).getTime() / 1000)
      : Math.floor(Date.now() / 1000);

    if (motds.length > 0) {
      const bestHero = motds.find((m) => m.image)?.image;
      if (bestHero) autoHeroUrl = bestHero;

      motds.slice(0, 6).forEach((m, i) => {
        const newsId = `fn-${m.id || i}`;
        const item: NewsItem = {
          id: newsId,
          title: m.title || m.tabTitle || 'Fortnite Event',
          date: formatShortDate(unixNow),
          fullDate: formatFullDate(unixNow),
          timestamp: unixNow - i * 60,
          category: i % 2 === 0 ? 'events' : 'news',
          summary: m.body,
          content: m.body,
          url: 'https://www.fortnite.com/news?lang=de',
          imageUrl: m.image || m.tileImage,
          author: 'Epic Games • Fortnite',
        };
        news.push(item);

        if ((m.image || m.tileImage) && banners.length < 5) {
          banners.push({
            id: `fn-banner-${m.id || i}`,
            title: m.title || m.tabTitle || 'Fortnite',
            subtitle: 'Fortnite Battle Royale • Aktuell',
            imageUrl: m.image || m.tileImage!,
            url: 'https://www.fortnite.com/news?lang=de',
            newsItemId: newsId,
          });
        }
      });
    }
  } else if (game.platform === 'epic') {
    // Universal Epic Games enrichment: lookup public store metadata (HD artwork, trailer, description, news)
    const searchRes = await fetchJsonWithTimeout<{
      items?: Array<{ id: number; name: string }>;
    }>(
      `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(game.name)}&l=german&cc=DE`,
      5000
    );
    const normTarget = game.name.toLowerCase().replace(/[^a-z0-9]/g, '');
    const bestMatch =
      searchRes?.items?.find(
        (it) => it.name.toLowerCase().replace(/[^a-z0-9]/g, '') === normTarget
      ) ?? searchRes?.items?.[0];

    if (bestMatch?.id) {
      const matchedId = String(bestMatch.id);
      const [newsRes, detailsRes] = await Promise.all([
        fetchJsonWithTimeout<{
          appnews?: {
            newsitems?: Array<{
              gid: string;
              title: string;
              url: string;
              author?: string;
              contents: string;
              feedlabel?: string;
              date: number;
              tags?: string[];
            }>;
          };
        }>(
          `https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=${matchedId}&count=12&maxlength=0&format=json`,
          5000
        ),
        fetchJsonWithTimeout<
          Record<
            string,
            {
              success: boolean;
              data?: {
                short_description?: string;
                developers?: string[];
                genres?: Array<{ description: string }>;
                screenshots?: Array<{ id: number; path_thumbnail: string; path_full: string }>;
                movies?: Array<{
                  id: number;
                  mp4?: { max?: string; '480'?: string };
                  webm?: { max?: string; '480'?: string };
                  hls_h264?: string;
                  highlight?: boolean;
                }>;
                header_image?: string;
              };
            }
          >
        >(`https://store.steampowered.com/api/appdetails?appids=${matchedId}&l=german`, 5000),
      ]);

      const appDetails = detailsRes?.[matchedId]?.success ? detailsRes[matchedId].data : undefined;
      if (appDetails) {
        if (appDetails.short_description) description = appDetails.short_description;
        if (appDetails.developers?.[0]) developer = appDetails.developers[0];
        genres = appDetails.genres?.map((g) => g.description);
        if (!game.heroUrl && appDetails.screenshots?.[0]?.path_full) {
          autoHeroUrl = appDetails.screenshots[0].path_full;
        } else if (!game.heroUrl && appDetails.header_image) {
          autoHeroUrl = appDetails.header_image;
        }
        const movies = appDetails.movies ?? [];
        const firstMovie = movies.find((m) => m.highlight) ?? movies[0];
        if (firstMovie) {
          autoVideoUrl =
            firstMovie.mp4?.max ||
            firstMovie.webm?.max ||
            firstMovie.hls_h264 ||
            firstMovie.mp4?.['480'] ||
            firstMovie.webm?.['480'];
        }
        for (const shot of appDetails.screenshots ?? []) {
          if (banners.length >= 5) break;
          banners.push({
            id: `epic-shot-${shot.id}`,
            title: game.name,
            subtitle: developer ? `${developer} • Epic Games` : 'Epic Games Galerie',
            imageUrl: shot.path_full || shot.path_thumbnail,
            url: game.storeUrl,
          });
        }
      }

      for (const item of newsRes?.appnews?.newsitems ?? []) {
        const img = extractImageFromContent(item.contents);
        const cleaned = cleanSteamText(item.contents);
        const category = classifySteamNews(item.title, item.feedlabel ?? '', item.tags ?? []);
        news.push({
          id: `epic-news-${item.gid}`,
          title: item.title,
          date: formatShortDate(item.date),
          fullDate: formatFullDate(item.date),
          timestamp: item.date,
          category,
          summary: cleaned.slice(0, 220) + (cleaned.length > 220 ? '…' : ''),
          content: cleaned || 'Öffne den Beitrag für alle Details.',
          url: item.url,
          imageUrl: img,
          author: item.author || item.feedlabel || 'Epic Games News',
        });
      }
    }
  }

  if (banners.length === 0) {
    const primaryImg =
      autoHeroUrl || game.headerUrl || game.heroUrl || game.heroFallbackUrl || game.capsuleUrl;
    if (primaryImg) {
      banners.push({
        id: `hero-banner-${game.id}`,
        title: game.name,
        subtitle:
          game.platform === 'hype'
            ? `Hype Game • Release ${releaseDateText ?? 'Bald'}`
            : game.platform === 'epic'
              ? 'Epic Games Bibliothek • Bereit zum Start'
              : game.platform === 'steam'
                ? 'Steam Bibliothek • Bereit zum Start'
                : 'Lokales PC-Spiel • Bereit zum Start',
        imageUrl: primaryImg,
        url: game.storeUrl,
      });
    }
  }

  if (news.length === 0) {
    const now = Math.floor(Date.now() / 1000);
    const shortNow = formatShortDate(now);
    const fullNow = formatFullDate(now);
    const platformLabel =
      game.platform === 'hype'
        ? 'Hype Game'
        : game.platform === 'epic'
          ? 'Epic Games'
          : game.platform === 'steam'
            ? 'Steam'
            : 'Benutzerdefiniert';

    news.push(
      {
        id: `${game.id}-ready`,
        title: game.isHype
          ? `${game.name} — Release am ${releaseDateText ?? 'Demnächst'} (${platformLabel})`
          : `${game.name} ist spielbereit (${platformLabel})`,
        date: shortNow,
        fullDate: fullNow,
        timestamp: now,
        category: 'news',
        summary: game.isHype
          ? `Verfolge den Live-Countdown bis zum Release von ${game.name} und lade es direkt nach Veröffentlichung herunter.`
          : `Starte ${game.name} direkt über AuroraPlay oder passe Hintergrundbild und Video individuell an.`,
        content: game.isHype
          ? `${game.name} steht auf deiner Hype-Liste!\n\nSobald der Release auf Steam freigeschaltet wird, wechselt der Button automatisch auf „Spiel herunterladen“ und installiert das Spiel direkt über Steam.`
          : `${game.name} wurde erfolgreich in deiner ${platformLabel}-Bibliothek erkannt.\n\nInstallationspfad:\n${game.installDir || 'Nicht angegeben'}`,
        url: game.storeUrl || '',
        author: 'AuroraPlay Hub',
      },
      {
        id: `${game.id}-tips`,
        title: 'Eigenes Wallpaper oder MP4-Video als Hintergrund festlegen',
        date: shortNow,
        fullDate: fullNow,
        timestamp: now - 3600,
        category: 'notices',
        summary: 'Gestalte jede Spielseite mit eigenen 4K-Bildern oder animierten MP4/WebM-Videos.',
        content:
          'Klicke rechts auf das Bild-Symbol oder auf „Anpassen“, um ein lokales Bild oder ein animiertes MP4/WebM-Video für dieses Spiel auszuwählen.',
        url: game.communityUrl || game.storeUrl || '',
        author: 'Launcher-Tipp',
      },
      {
        id: `${game.id}-store`,
        title: 'Offizielle Store-Seite & Neuigkeiten ansehen',
        date: shortNow,
        fullDate: fullNow,
        timestamp: now - 7200,
        category: 'events',
        summary: `Besuche die offizielle ${platformLabel}-Seite für Ankündigungen und Updates.`,
        content: `Öffne die offizielle Seite von ${game.name}, um aktuelle Patch-Notes, Trailer und Community-Events anzusehen.`,
        url: game.storeUrl || '',
        author: platformLabel,
      }
    );
  }

  const result: GameMediaFeed = {
    gameId: game.id,
    banners,
    news,
    description,
    genres,
    developer,
    autoVideoUrl,
    autoHeroUrl,
    comingSoon,
    releaseDateText,
  };

  feedCache.set(game.id, { fetchedAt: Date.now(), data: result });
  schedulePersistDiskFeedCache();
  return result;
}

export async function prewarmAllFeeds(games: GameEntry[]): Promise<void> {
  loadDiskFeedCache();
  // Prioritize pinned & hype games first, then throttle concurrency to avoid Steam API bursts & CPU spikes
  const ordered = [...games].sort((a, b) => {
    const prioA = a.pinned || a.isHype ? 0 : 1;
    const prioB = b.pinned || b.isHype ? 0 : 1;
    return prioA - prioB;
  });

  const CONCURRENCY = 3;
  let cursor = 0;

  async function worker() {
    while (cursor < ordered.length) {
      const idx = cursor++;
      const game = ordered[idx];
      if (!game) continue;
      const cached = feedCache.get(game.id);
      if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) continue;
      try {
        await fetchGameMediaFeed(game);
      } catch {
        // ignore individual feed failures
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, ordered.length) }, () => worker()));
}
