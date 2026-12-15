import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import type { BannerSlide, GameEntry, GameMediaFeed, NewsCategory, NewsItem } from './types';
import { toMediaUrl } from './scanners';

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

export function invalidateFeedCache(gameId: string): void {
  loadDiskFeedCache();
  feedCache.delete(gameId);
  schedulePersistDiskFeedCache();
}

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
        'User-Agent': 'AuroraPlay/1.5',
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

async function fetchTextWithTimeout(url: string, timeoutMs = 7000): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'AuroraPlay/1.5 (Desktop Game Launcher)',
        'Accept-Language': 'de-DE,de;q=0.9,en;q=0.8',
        Accept: 'application/rss+xml, application/atom+xml, application/xml, application/feed+json, application/json, text/xml, text/html;q=0.8, */*;q=0.5',
      },
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function decodeXmlEntities(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(parseInt(n, 10)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

function stripHtmlClean(raw: string): string {
  if (!raw) return '';
  return decodeXmlEntities(raw)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function parseDateToUnix(raw?: string | number | null): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw > 1e12 ? Math.floor(raw / 1000) : Math.floor(raw);
  }
  if (typeof raw === 'string' && raw.trim()) {
    const ms = Date.parse(raw.trim());
    if (Number.isFinite(ms)) return Math.floor(ms / 1000);
  }
  return Math.floor(Date.now() / 1000);
}

function extractXmlTag(block: string, tag: string): string {
  const rx = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const m = block.match(rx);
  return m?.[1] ? decodeXmlEntities(m[1]).trim() : '';
}

function extractXmlImage(block: string): string | undefined {
  const mediaThumb = block.match(/<media:thumbnail[^>]+url=["']([^"']+)["']/i)?.[1];
  if (mediaThumb) return decodeXmlEntities(mediaThumb);
  const mediaContent = block.match(/<media:content[^>]+url=["']([^"']+\.(?:jpg|jpeg|png|webp)[^"']*)["']/i)?.[1];
  if (mediaContent) return decodeXmlEntities(mediaContent);
  const enclosure = block.match(/<enclosure[^>]+type=["']image\/[^"']+["'][^>]+url=["']([^"']+)["']/i)?.[1]
    ?? block.match(/<enclosure[^>]+url=["']([^"']+\.(?:jpg|jpeg|png|webp)[^"']*)["']/i)?.[1];
  if (enclosure) return decodeXmlEntities(enclosure);
  const decoded = decodeXmlEntities(block);
  const imgTag = decoded.match(/<img[^>]+src=["'](https?:\/\/[^"']+)["']/i)?.[1];
  if (imgTag) return imgTag;
  const ytId = block.match(/<yt:videoId>([^<]+)<\/yt:videoId>/i)?.[1]?.trim();
  if (ytId) return `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`;
  return undefined;
}

function parseRssOrAtomXml(
  xml: string,
  sourceLabel: string,
  fallbackUrl: string,
  idPrefix: string
): { news: NewsItem[]; banners: BannerSlide[] } {
  const news: NewsItem[] = [];
  const banners: BannerSlide[] = [];

  const isAtom = /<feed[\s>]/i.test(xml) && /<entry[\s>]/i.test(xml);
  const itemMatches = isAtom
    ? xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) ?? []
    : xml.match(/<item[\s>][\s\S]*?<\/item>/gi) ?? [];

  let idx = 0;
  for (const block of itemMatches.slice(0, 16)) {
    const title = stripHtmlClean(extractXmlTag(block, 'title'));
    if (!title) continue;

    let link = '';
    if (isAtom) {
      link =
        block.match(/<link[^>]+rel=["']alternate["'][^>]+href=["']([^"']+)["']/i)?.[1] ??
        block.match(/<link[^>]+href=["']([^"']+)["']/i)?.[1] ??
        '';
    } else {
      link = extractXmlTag(block, 'link') || extractXmlTag(block, 'guid');
    }
    link = decodeXmlEntities(link).trim() || fallbackUrl;

    const rawDate =
      extractXmlTag(block, 'pubDate') ||
      extractXmlTag(block, 'published') ||
      extractXmlTag(block, 'updated') ||
      extractXmlTag(block, 'dc:date');
    const ts = parseDateToUnix(rawDate);

    const rawBody =
      extractXmlTag(block, 'content:encoded') ||
      extractXmlTag(block, 'media:description') ||
      extractXmlTag(block, 'content') ||
      extractXmlTag(block, 'description') ||
      extractXmlTag(block, 'summary');
    const cleaned = stripHtmlClean(rawBody);
    const author =
      stripHtmlClean(extractXmlTag(block, 'author')) ||
      stripHtmlClean(extractXmlTag(block, 'dc:creator')) ||
      sourceLabel;
    const img = extractXmlImage(block);

    const category = classifySteamNews(title, sourceLabel, []);
    const itemId = `${idPrefix}-${idx++}-${ts}`;
    const newsItem: NewsItem = {
      id: itemId,
      title,
      date: formatShortDate(ts),
      fullDate: formatFullDate(ts),
      timestamp: ts,
      category,
      summary: cleaned
        ? cleaned.slice(0, 220) + (cleaned.length > 220 ? '…' : '')
        : `Öffne den Beitrag auf ${sourceLabel}.`,
      content: cleaned || `Öffne den vollständigen Beitrag unter:\n${link}`,
      url: link,
      imageUrl: img,
      author: author.slice(0, 60) || sourceLabel,
    };
    news.push(newsItem);

    if (img && banners.length < 5) {
      banners.push({
        id: `${idPrefix}-banner-${idx}`,
        title,
        subtitle: `${sourceLabel} • ${newsItem.date}`,
        imageUrl: img,
        url: link,
        newsItemId: itemId,
      });
    }
  }

  return { news, banners };
}

function parseJsonNewsFeed(
  rawJson: unknown,
  sourceLabel: string,
  fallbackUrl: string,
  idPrefix: string
): { news: NewsItem[]; banners: BannerSlide[] } {
  const news: NewsItem[] = [];
  const banners: BannerSlide[] = [];

  // Reddit JSON listing support
  const rootObj = rawJson && typeof rawJson === 'object' ? (rawJson as Record<string, unknown>) : null;
  if (rootObj?.data && typeof rootObj.data === 'object') {
    const children = (rootObj.data as { children?: Array<{ data?: Record<string, unknown> }> }).children;
    if (Array.isArray(children)) {
      let idx = 0;
      for (const ch of children.slice(0, 15)) {
        const d = ch?.data;
        if (!d || typeof d.title !== 'string') continue;
        if (d.stickied === true && idx > 2) continue;
        const title = decodeXmlEntities(d.title).trim();
        const permalink = typeof d.permalink === 'string' ? `https://www.reddit.com${d.permalink}` : fallbackUrl;
        const ts = parseDateToUnix(typeof d.created_utc === 'number' ? d.created_utc : undefined);
        const selftext = typeof d.selftext === 'string' ? d.selftext.trim() : '';
        const flair = typeof d.link_flair_text === 'string' ? d.link_flair_text : '';

        let img: string | undefined;
        const preview = d.preview as { images?: Array<{ source?: { url?: string } }> } | undefined;
        const previewUrl = preview?.images?.[0]?.source?.url;
        if (previewUrl) {
          img = decodeXmlEntities(previewUrl);
        } else if (typeof d.url_overridden_by_dest === 'string' && /\.(jpg|jpeg|png|webp)(\?|$)/i.test(d.url_overridden_by_dest)) {
          img = d.url_overridden_by_dest;
        } else if (typeof d.thumbnail === 'string' && d.thumbnail.startsWith('http')) {
          img = d.thumbnail;
        }

        const itemId = `${idPrefix}-rd-${idx++}`;
        const item: NewsItem = {
          id: itemId,
          title,
          date: formatShortDate(ts),
          fullDate: formatFullDate(ts),
          timestamp: ts,
          category: classifySteamNews(title, flair, []),
          summary: selftext
            ? selftext.slice(0, 220) + (selftext.length > 220 ? '…' : '')
            : `${flair ? `[${flair}] ` : ''}Diskussion auf ${sourceLabel}`,
          content: selftext || `Öffne den Beitrag auf Reddit:\n${permalink}`,
          url: permalink,
          imageUrl: img,
          author: typeof d.author === 'string' ? `u/${d.author} • ${sourceLabel}` : sourceLabel,
        };
        news.push(item);
        if (img && banners.length < 5) {
          banners.push({
            id: `${idPrefix}-rdb-${idx}`,
            title,
            subtitle: `${sourceLabel} • ${item.date}`,
            imageUrl: img,
            url: permalink,
            newsItemId: itemId,
          });
        }
      }
      return { news, banners };
    }
  }

  // Standard JSON Feed 1.0 / 1.1 or generic array of articles
  const items = Array.isArray(rawJson)
    ? rawJson
    : Array.isArray(rootObj?.items)
      ? rootObj.items
      : Array.isArray(rootObj?.articles)
        ? rootObj.articles
        : Array.isArray(rootObj?.news)
          ? rootObj.news
          : [];

  let idx = 0;
  for (const entry of items.slice(0, 16)) {
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Record<string, unknown>;
    const title = String(e.title ?? e.headline ?? e.name ?? '').trim();
    if (!title) continue;
    const url = String(e.url ?? e.external_url ?? e.link ?? fallbackUrl).trim();
    const rawContent = String(e.content_text ?? e.summary ?? e.description ?? e.content_html ?? '').trim();
    const cleaned = stripHtmlClean(rawContent);
    const ts = parseDateToUnix(
      (e.date_published ?? e.date_modified ?? e.publishedAt ?? e.date ?? e.timestamp) as string | number | undefined
    );
    const img =
      typeof e.image === 'string'
        ? e.image
        : typeof e.banner_image === 'string'
          ? e.banner_image
          : typeof e.imageUrl === 'string'
            ? e.imageUrl
            : undefined;
    const itemId = `${idPrefix}-js-${idx++}`;
    const item: NewsItem = {
      id: itemId,
      title,
      date: formatShortDate(ts),
      fullDate: formatFullDate(ts),
      timestamp: ts,
      category: classifySteamNews(title, sourceLabel, []),
      summary: cleaned.slice(0, 220) + (cleaned.length > 220 ? '…' : ''),
      content: cleaned || `Öffne den Beitrag:\n${url}`,
      url,
      imageUrl: img,
      author: sourceLabel,
    };
    news.push(item);
    if (img && banners.length < 5) {
      banners.push({
        id: `${idPrefix}-jsb-${idx}`,
        title,
        subtitle: `${sourceLabel} • ${item.date}`,
        imageUrl: img,
        url,
        newsItemId: itemId,
      });
    }
  }

  return { news, banners };
}

/**
 * Universal custom News-Feed fetcher so ANY user can connect news for ANY game:
 * - Steam App-ID or Steam Store URL (e.g. "1091500" or "https://store.steampowered.com/app/1091500")
 * - Reddit Subreddit URL (e.g. "https://www.reddit.com/r/SilverPalace" or "r/SilverPalace")
 * - YouTube Channel / @handle / Playlist URL (auto-resolves to YouTube Atom RSS!)
 * - RSS 2.0 / Atom XML feeds (blogs, GitHub Releases .atom, gaming sites)
 * - JSON Feed 1.0/1.1 or generic JSON news arrays
 * - Normal websites (auto-discovers <link rel="alternate" type="application/rss+xml|atom+xml">)
 */
async function fetchCustomNewsFeed(
  rawInput: string,
  game: GameEntry
): Promise<{
  news: NewsItem[];
  banners: BannerSlide[];
  description?: string;
  developer?: string;
  genres?: string[];
  autoVideoUrl?: string;
}> {
  const input = rawInput.trim();
  if (!input) return { news: [], banners: [] };

  // 1) Steam App-ID or Steam Store URL
  const steamIdMatch =
    input.match(/^(\d{3,10})$/) ?? input.match(/store\.steampowered\.com\/app\/(\d{3,10})/i);
  if (steamIdMatch?.[1]) {
    const appId = steamIdMatch[1];
    const [newsRes, detailsBundle] = await Promise.all([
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
        `https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=${appId}&count=15&maxlength=0&format=json`,
        6000
      ),
      fetchSteamDetailsWithTrailerFallback(appId, 6000),
    ]);
    const news: NewsItem[] = [];
    const banners: BannerSlide[] = [];
    for (const item of newsRes?.appnews?.newsitems ?? []) {
      const img = extractImageFromContent(item.contents);
      const cleaned = cleanSteamText(item.contents);
      const newsItem: NewsItem = {
        id: `custom-steam-${item.gid}`,
        title: item.title,
        date: formatShortDate(item.date),
        fullDate: formatFullDate(item.date),
        timestamp: item.date,
        category: classifySteamNews(item.title, item.feedlabel ?? '', item.tags ?? []),
        summary: cleaned.slice(0, 220) + (cleaned.length > 220 ? '…' : ''),
        content: cleaned || 'Öffne den Beitrag auf Steam.',
        url: item.url,
        imageUrl: img,
        author: item.author || item.feedlabel || 'Steam News',
      };
      news.push(newsItem);
      if (img && banners.length < 3) {
        banners.push({
          id: `custom-steamb-${item.gid}`,
          title: item.title,
          subtitle: `${item.feedlabel || 'Update'} • ${newsItem.date}`,
          imageUrl: img,
          url: item.url,
          newsItemId: newsItem.id,
        });
      }
    }
    for (const shot of detailsBundle.appDetails?.screenshots ?? []) {
      if (banners.length >= 5) break;
      banners.push({
        id: `custom-shot-${shot.id}`,
        title: game.name,
        subtitle: 'Steam Galerie',
        imageUrl: shot.path_full || shot.path_thumbnail,
        url: game.storeUrl || `https://store.steampowered.com/app/${appId}/`,
      });
    }
    return {
      news,
      banners,
      description: detailsBundle.appDetails?.short_description,
      developer: detailsBundle.appDetails?.developers?.[0],
      genres: detailsBundle.appDetails?.genres?.map((g) => g.description),
      autoVideoUrl: detailsBundle.autoVideoUrl,
    };
  }

  // 2) Reddit Subreddit shortcut ("r/SilverPalace" or "https://www.reddit.com/r/SilverPalace")
  const redditMatch = input.match(/^(?:https?:\/\/(?:www\.|old\.)?reddit\.com\/)?r\/([a-zA-Z0-9_]+)/i);
  if (redditMatch?.[1] && !input.endsWith('.rss') && !input.endsWith('.xml')) {
    const sub = redditMatch[1];
    const jsonUrl = `https://www.reddit.com/r/${sub}/hot.json?limit=14`;
    const rdJson = await fetchJsonWithTimeout<unknown>(jsonUrl, 7000);
    if (rdJson) {
      const parsed = parseJsonNewsFeed(rdJson, `r/${sub}`, `https://www.reddit.com/r/${sub}`, `rd-${sub}`);
      if (parsed.news.length > 0) return parsed;
    }
    // Fallback to Reddit RSS
    const rssXml = await fetchTextWithTimeout(`https://www.reddit.com/r/${sub}/.rss`, 7000);
    if (rssXml) {
      return parseRssOrAtomXml(rssXml, `r/${sub}`, `https://www.reddit.com/r/${sub}`, `rdrss-${sub}`);
    }
    return { news: [], banners: [] };
  }

  // Normalize URL
  let targetUrl = input;
  if (!/^https?:\/\//i.test(targetUrl)) {
    targetUrl = `https://${targetUrl}`;
  }

  // 3) YouTube channel / playlist / @handle URL -> YouTube Atom feed
  const ytChannelMatch = targetUrl.match(/youtube\.com\/channel\/(UC[a-zA-Z0-9_-]+)/i);
  const ytPlaylistMatch = targetUrl.match(/youtube\.com\/playlist\?list=([a-zA-Z0-9_-]+)/i);
  if (ytChannelMatch?.[1]) {
    targetUrl = `https://www.youtube.com/feeds/videos.xml?channel_id=${ytChannelMatch[1]}`;
  } else if (ytPlaylistMatch?.[1]) {
    targetUrl = `https://www.youtube.com/feeds/videos.xml?playlist_id=${ytPlaylistMatch[1]}`;
  } else if (/youtube\.com\/@[^/?#]+/i.test(targetUrl)) {
    const ytPage = await fetchTextWithTimeout(targetUrl, 7000);
    const chId =
      ytPage?.match(/"channelId":"(UC[a-zA-Z0-9_-]+)"/)?.[1] ??
      ytPage?.match(/channel_id=(UC[a-zA-Z0-9_-]+)/)?.[1];
    if (chId) {
      targetUrl = `https://www.youtube.com/feeds/videos.xml?channel_id=${chId}`;
    }
  }

  let hostLabel = 'News-Feed';
  try {
    hostLabel = new URL(targetUrl).hostname.replace(/^www\./, '');
  } catch {
    return { news: [], banners: [] };
  }

  const body = await fetchTextWithTimeout(targetUrl, 7500);
  if (!body) return { news: [], banners: [] };

  const trimmed = body.trim();
  // JSON Feed / JSON response
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsedJson = JSON.parse(trimmed);
      return parseJsonNewsFeed(parsedJson, hostLabel, targetUrl, `custom-${game.id}`);
    } catch {
      return { news: [], banners: [] };
    }
  }

  // RSS / Atom XML
  if (/<rss[\s>]|<feed[\s>]|<rdf:RDF[\s>]/i.test(trimmed)) {
    return parseRssOrAtomXml(trimmed, hostLabel, targetUrl, `custom-${game.id}`);
  }

  // HTML page: auto-discover <link rel="alternate" type="application/rss+xml|atom+xml|feed+json">
  const altLinkMatch = trimmed.match(
    /<link[^>]+rel=["'][^"']*alternate[^"']*["'][^>]+type=["']application\/(rss\+xml|atom\+xml|feed\+json)["'][^>]+href=["']([^"']+)["']/i
  ) ?? trimmed.match(
    /<link[^>]+type=["']application\/(rss\+xml|atom\+xml|feed\+json)["'][^>]+href=["']([^"']+)["']/i
  );
  if (altLinkMatch?.[2]) {
    try {
      const discoveredUrl = new URL(decodeXmlEntities(altLinkMatch[2]), targetUrl).toString();
      const feedBody = await fetchTextWithTimeout(discoveredUrl, 7000);
      if (feedBody) {
        const ft = feedBody.trim();
        if (ft.startsWith('{') || ft.startsWith('[')) {
          return parseJsonNewsFeed(JSON.parse(ft), hostLabel, discoveredUrl, `disc-${game.id}`);
        }
        return parseRssOrAtomXml(ft, hostLabel, discoveredUrl, `disc-${game.id}`);
      }
    } catch {
      // ignore discovery parse failure
    }
  }

  return { news: [], banners: [] };
}

interface SilverPalaceManifestLangEntry {
  content?: string;
  link?: string;
  image?: {
    cdn?: string;
    local?: string;
    link?: string;
  };
}

interface SilverPalaceManifestItem {
  slotId?: number;
  startTime?: number;
  endTime?: number;
  langs?: Record<string, SilverPalaceManifestLangEntry>;
}

interface SilverPalaceLauncherManifest {
  modules?: {
    active?: SilverPalaceManifestItem[];
    announcements?: SilverPalaceManifestItem[];
    info?: SilverPalaceManifestItem[];
    carousel?: SilverPalaceManifestItem[];
  };
}

/**
 * Loads official Silver Palace German news & carousel banners from the official
 * Silver Palace Launcher's manifest.json (auto-updated by Elementa) + supplements
 * with the official Silver Palace YouTube channel Atom feed.
 */
async function loadSilverPalaceOfficialFeed(game: GameEntry): Promise<{
  news: NewsItem[];
  banners: BannerSlide[];
}> {
  const news: NewsItem[] = [];
  const banners: BannerSlide[] = [];
  const linkToBannerImg = new Map<string, string>();
  const linkToNewsId = new Map<string, string>();

  const appData = process.env.APPDATA || app.getPath('appData');
  const templateDir = path.join(appData, 'SilverPalaceLauncherGlobal', 'template');
  const manifestPath = path.join(templateDir, 'manifest.json');

  if (fs.existsSync(manifestPath)) {
    try {
      const raw = fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, '');
      const manifest = JSON.parse(raw) as SilverPalaceLauncherManifest;
      const pickLang = (langs?: Record<string, SilverPalaceManifestLangEntry>) =>
        langs?.de_DE ?? langs?.en_US ?? Object.values(langs ?? {})[0];

      // 1) Collect carousel image map first so we can attach official HD thumbnails to news
      const carouselEntries: Array<{ img: string; link: string; slotId: number }> = [];
      for (const c of manifest.modules?.carousel ?? []) {
        const entry = pickLang(c.langs);
        const imgObj = entry?.image;
        if (!imgObj) continue;
        const localFile = imgObj.local ? path.join(templateDir, imgObj.local) : '';
        const imgUrl = localFile && fs.existsSync(localFile) ? toMediaUrl(localFile) : imgObj.cdn;
        const link = imgObj.link || game.storeUrl || 'https://silverpalace.elementagames.com/de-de/';
        if (imgUrl) {
          carouselEntries.push({ img: imgUrl, link, slotId: c.slotId ?? carouselEntries.length });
          if (link && !linkToBannerImg.has(link)) {
            linkToBannerImg.set(link, imgUrl);
          }
        }
      }

      const nowUnix = Math.floor(Date.now() / 1000);
      const titleByLink = new Map<string, string>();

      const addManifestGroup = (
        items: SilverPalaceManifestItem[] | undefined,
        category: NewsCategory,
        groupLabel: string
      ) => {
        if (!Array.isArray(items)) return;
        items.forEach((item, idx) => {
          const langEntry = pickLang(item.langs);
          const title = langEntry?.content?.trim();
          if (!title) return;
          const link = langEntry?.link?.trim() || 'https://silverpalace.elementagames.com/de-de/';
          const ts = item.startTime ? parseDateToUnix(item.startTime) : nowUnix - idx * 1800;
          const id = `sp-${category}-${item.slotId ?? idx}`;
          const img = linkToBannerImg.get(link);

          titleByLink.set(link, title);
          linkToNewsId.set(link, id);

          news.push({
            id,
            title,
            date: formatShortDate(ts),
            fullDate: formatFullDate(ts),
            timestamp: ts,
            category,
            summary: `Offizielle Silver Palace ${groupLabel} von Elementa Games — klicke für die vollständigen Details.`,
            content: `${title}\n\nOffizielle ${groupLabel} aus dem Silver Palace Launcher.\n\nKlicke unten auf „Im Browser öffnen“, um den vollständigen deutschen Artikel auf der offiziellen Silver Palace Webseite zu lesen.`,
            url: link,
            imageUrl: img,
            author: `Silver Palace • ${groupLabel}`,
          });
        });
      };

      addManifestGroup(manifest.modules?.announcements, 'notices', 'Mitteilung');
      addManifestGroup(manifest.modules?.active, 'events', 'Event');
      addManifestGroup(manifest.modules?.info, 'news', 'News');

      // 2) Build official German Carousel Banners linked to their matching news item
      for (const ce of carouselEntries.slice(0, 6)) {
        const matchedTitle = titleByLink.get(ce.link) || 'Silver Palace — Offizielle Neuigkeiten';
        banners.push({
          id: `sp-carousel-${ce.slotId}`,
          title: matchedTitle,
          subtitle: 'Silver Palace • Offiziell',
          imageUrl: ce.img,
          url: ce.link,
          newsItemId: linkToNewsId.get(ce.link),
        });
      }
    } catch {
      // ignore malformed local manifest
    }
  }

  // 3) Supplement with official Silver Palace YouTube channel Atom feed (fresh trailers & announcements!)
  try {
    const ytXml = await fetchTextWithTimeout(
      'https://www.youtube.com/feeds/videos.xml?channel_id=UC53zdVfeiX0CSqm-pwol-3A',
      6000
    );
    if (ytXml) {
      const ytParsed = parseRssOrAtomXml(
        ytXml,
        'Silver Palace Official',
        'https://www.youtube.com/channel/UC53zdVfeiX0CSqm-pwol-3A',
        'sp-yt'
      );
      for (const item of ytParsed.news.slice(0, 6)) {
        news.push({ ...item, category: 'news' });
      }
      if (banners.length === 0) {
        banners.push(...ytParsed.banners.slice(0, 4));
      }
    }
  } catch {
    // ignore YouTube feed fetch failure
  }

  return { news, banners };
}

interface SteamMovieItem {
  id: number;
  name?: string;
  mp4?: { max?: string; '480'?: string };
  webm?: { max?: string; '480'?: string };
  hls_h264?: string;
  highlight?: boolean;
}

interface SteamAppDetailsData {
  short_description?: string;
  developers?: string[];
  genres?: Array<{ description: string }>;
  release_date?: { coming_soon?: boolean; date?: string };
  screenshots?: Array<{ id: number; path_thumbnail: string; path_full: string }>;
  movies?: SteamMovieItem[];
  header_image?: string;
}

type SteamAppDetailsResponse = Record<
  string,
  {
    success: boolean;
    data?: SteamAppDetailsData;
  }
>;

function getSteamMovieUrl(movie?: SteamMovieItem): string | undefined {
  if (!movie) return undefined;
  return (
    movie.mp4?.max ||
    movie.webm?.max ||
    movie.hls_h264 ||
    movie.mp4?.['480'] ||
    movie.webm?.['480']
  );
}

function pickBestSteamMovieUrl(movies?: SteamMovieItem[]): string | undefined {
  if (!movies || movies.length === 0) return undefined;
  const playable = movies
    .map((m) => ({ movie: m, url: getSteamMovieUrl(m) }))
    .filter((entry): entry is { movie: SteamMovieItem; url: string } => Boolean(entry.url));
  if (playable.length === 0) return undefined;

  const isGermanMovie = (m: SteamMovieItem) =>
    /\b(de|ger|german|deutsch)\b|_de\b/i.test(m.name ?? '');

  const germanHighlight = playable.find((e) => e.movie.highlight && isGermanMovie(e.movie));
  if (germanHighlight) return germanHighlight.url;
  const germanAny = playable.find((e) => isGermanMovie(e.movie));
  if (germanAny) return germanAny.url;
  const highlight = playable.find((e) => e.movie.highlight);
  if (highlight) return highlight.url;
  return playable[0].url;
}

async function fetchSteamDetailsWithTrailerFallback(
  appId: string,
  timeoutMs = 6500
): Promise<{ appDetails?: SteamAppDetailsData; autoVideoUrl?: string }> {
  const deRes = await fetchJsonWithTimeout<SteamAppDetailsResponse>(
    `https://store.steampowered.com/api/appdetails?appids=${appId}&l=german`,
    timeoutMs
  );
  const deData = deRes?.[appId]?.success ? deRes[appId].data : undefined;
  let autoVideoUrl = pickBestSteamMovieUrl(deData?.movies);
  let bestDetails = deData;

  // Steam Germany (cc=de) strips trailers from appdetails for some titles (e.g. NTE, FPS Chess).
  // Try German metadata with cc=us next (preserves German trailers & text), then fall back to English (cc=us).
  if (!autoVideoUrl || !bestDetails) {
    const deUsRes = await fetchJsonWithTimeout<SteamAppDetailsResponse>(
      `https://store.steampowered.com/api/appdetails?appids=${appId}&l=german&cc=us`,
      timeoutMs
    );
    const deUsData = deUsRes?.[appId]?.success ? deUsRes[appId].data : undefined;
    if (!bestDetails && deUsData) bestDetails = deUsData;
    if (!autoVideoUrl) {
      autoVideoUrl = pickBestSteamMovieUrl(deUsData?.movies);
    }
  }

  if (!autoVideoUrl || !bestDetails) {
    const enUsRes = await fetchJsonWithTimeout<SteamAppDetailsResponse>(
      `https://store.steampowered.com/api/appdetails?appids=${appId}&l=english&cc=us`,
      timeoutMs
    );
    const enUsData = enUsRes?.[appId]?.success ? enUsRes[appId].data : undefined;
    if (!bestDetails && enUsData) bestDetails = enUsData;
    if (!autoVideoUrl) {
      autoVideoUrl = pickBestSteamMovieUrl(enUsData?.movies);
    }
  }

  return { appDetails: bestDetails, autoVideoUrl };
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

  // 0) User-configured universal custom News-Feed URL takes priority for ANY game!
  if (game.newsFeedUrl && game.newsFeedUrl.trim()) {
    const customFeed = await fetchCustomNewsFeed(game.newsFeedUrl, game);
    if (customFeed.news.length > 0) news.push(...customFeed.news);
    if (customFeed.banners.length > 0) banners.push(...customFeed.banners);
    if (customFeed.description) description = customFeed.description;
    if (customFeed.developer) developer = customFeed.developer;
    if (customFeed.genres) genres = customFeed.genres;
    if (customFeed.autoVideoUrl) autoVideoUrl = customFeed.autoVideoUrl;
  }

  // Works for both installed Steam games AND Steam-backed upcoming/hype games
  if (news.length === 0 && game.appId && (game.platform === 'steam' || game.platform === 'hype')) {
    const [newsRes, detailsBundle] = await Promise.all([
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
      fetchSteamDetailsWithTrailerFallback(game.appId, 6500),
    ]);

    const appDetails = detailsBundle.appDetails;
    if (detailsBundle.autoVideoUrl) {
      autoVideoUrl = detailsBundle.autoVideoUrl;
    }
    if (appDetails) {
      if (appDetails.short_description) description = appDetails.short_description;
      if (appDetails.developers?.[0]) developer = appDetails.developers[0];
      genres = appDetails.genres?.map((g) => g.description);

      if (appDetails.release_date) {
        comingSoon = Boolean(appDetails.release_date.coming_soon);
        if (appDetails.release_date.date) releaseDateText = appDetails.release_date.date;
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
  } else if ((game.platform === 'epic' || game.platform === 'heroic') && /fortnite/i.test(game.name)) {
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
  } else if (game.platform === 'epic' || game.platform === 'heroic' || game.platform === 'lutris') {
    // Universal Epic / Heroic / Lutris enrichment: lookup public store metadata (HD artwork, trailer, description, news)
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
      const [newsRes, detailsBundle] = await Promise.all([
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
        fetchSteamDetailsWithTrailerFallback(matchedId, 5000),
      ]);

      const appDetails = detailsBundle.appDetails;
      if (detailsBundle.autoVideoUrl) {
        autoVideoUrl = detailsBundle.autoVideoUrl;
      }
      if (appDetails) {
        if (appDetails.short_description) description = appDetails.short_description;
        if (appDetails.developers?.[0]) developer = appDetails.developers[0];
        genres = appDetails.genres?.map((g) => g.description);
        if (!game.heroUrl && appDetails.screenshots?.[0]?.path_full) {
          autoHeroUrl = appDetails.screenshots[0].path_full;
        } else if (!game.heroUrl && appDetails.header_image) {
          autoHeroUrl = appDetails.header_image;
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
  } else if (game.platform === 'roblox') {
    developer = 'Roblox Corporation';
    genres = ['Sandbox', 'Multiplayer', 'Plattform'];
    description =
      game.hypeTagline ||
      'Entdecke Millionen interaktiver 3D-Erlebnisse und Spiele der weltweiten Community — spielbar mit Freunden.';

    if (news.length === 0) {
      const rssXml = await fetchTextWithTimeout(
        'https://devforum.roblox.com/c/updates/announcements/36.rss',
        6500
      );
      if (rssXml) {
        const parsed = parseRssOrAtomXml(
          rssXml,
          'Roblox Announcements',
          'https://devforum.roblox.com/c/updates/announcements/36',
          'roblox-ann'
        );
        if (parsed.news.length > 0) news.push(...parsed.news.slice(0, 12));
        if (parsed.banners.length > 0) banners.push(...parsed.banners.slice(0, 4));
      }
    }
  }

  if (/silver\s*palace/i.test(game.name)) {
    developer = developer || 'Silver Studio • Elementa';
    genres = genres || ['Open-World', 'Action-RPG', 'Detektiv'];
    description =
      description ||
      'Viktorianisches Open-World-Detektiv-Action-RPG in der Metropole Silvernia — startet über den offiziellen Silver Palace Launcher.';
    if (news.length === 0) {
      const spFeed = await loadSilverPalaceOfficialFeed(game);
      if (spFeed.banners.length > 0) banners.push(...spFeed.banners);
      if (spFeed.news.length > 0) news.push(...spFeed.news);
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
              : game.platform === 'heroic'
                ? 'Heroic Games Launcher • Bereit zum Start'
                : game.platform === 'lutris'
                  ? 'Lutris Bibliothek • Bereit zum Start'
                  : game.platform === 'steam'
                    ? 'Steam Bibliothek • Bereit zum Start'
                    : game.platform === 'roblox'
                      ? 'Roblox • Bereit zum Start'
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
          : game.platform === 'heroic'
            ? 'Heroic'
            : game.platform === 'lutris'
              ? 'Lutris'
              : game.platform === 'steam'
                ? 'Steam'
                : game.platform === 'roblox'
                  ? 'Roblox'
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

export async function prewarmAllFeeds(games: GameEntry[], active: () => boolean): Promise<void> {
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
    while (active() && cursor < ordered.length) {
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
