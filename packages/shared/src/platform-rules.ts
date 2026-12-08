/**
 * Platform publishing rules used for previews and validation warnings.
 *
 * Platforms change these limits regularly. Every rule lives in this one file
 * with the date it was last checked; review it before relying on it.
 * Last checked: 2026-12-07.
 *   - Instagram caption 2,200 characters; Instagram announced a cap of 5
 *     hashtags per post/Reel in December 2025 (some guides still list 30).
 *   - Instagram carousels: 20 items in the app, 10 through Meta's publishing API.
 *   - YouTube Shorts: vertical or square, up to 3 minutes; titles up to 100
 *     characters; descriptions up to 5,000 characters.
 *   - Facebook post text up to 63,206 characters.
 *   - YouTube tags: up to 500 characters in total (commas count; a tag with a
 *     space counts two extra characters for its quotes).
 */
export const PLATFORM_RULES_CHECKED = '2026-12-07';

export const CONTENT_PLATFORMS = ['instagram', 'facebook', 'youtube'] as const;
export type ContentPlatform = (typeof CONTENT_PLATFORMS)[number];

export const CONTENT_PLATFORM_LABELS: Record<ContentPlatform, string> = {
  instagram: 'Instagram',
  facebook: 'Facebook',
  youtube: 'YouTube',
};

export const CONTENT_FORMATS = {
  instagram: ['reel', 'post', 'carousel', 'story'],
  facebook: ['post', 'reel', 'story'],
  youtube: ['short', 'video'],
} as const satisfies Record<ContentPlatform, readonly string[]>;

export type ContentFormat = (typeof CONTENT_FORMATS)[ContentPlatform][number];

export const CONTENT_FORMAT_LABELS: Record<ContentFormat, string> = {
  reel: 'Reel',
  post: 'Post',
  carousel: 'Carousel',
  story: 'Story',
  short: 'Short',
  video: 'Video',
};

export function isFormatFor(platform: ContentPlatform, format: string): format is ContentFormat {
  return (CONTENT_FORMATS[platform] as readonly string[]).includes(format);
}

export const LIMITS = {
  instagramCaption: 2200,
  instagramHashtags: 5,
  instagramCarouselApp: 20,
  instagramCarouselApi: 10,
  facebookText: 63206,
  youtubeTitle: 100,
  youtubeDescription: 5000,
  youtubeShortSeconds: 180,
  youtubeTags: 500,
} as const;

/** The parts of a media asset the rules need. */
export interface RuleMedia {
  id: string;
  name: string;
  kind: 'image' | 'video' | 'document';
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
}

export interface RuleVariant {
  platform: ContentPlatform;
  format: ContentFormat;
  title: string;
  caption: string;
  hashtags: string[];
  /** YouTube tags (not hashtags). Empty for other platforms. */
  tags?: string[];
}

export interface ValidationIssue {
  level: 'error' | 'warning';
  field: 'title' | 'caption' | 'hashtags' | 'tags' | 'media';
  message: string;
}

// \p{M} (combining marks) is needed for Malayalam and other Indic scripts:
// most Malayalam words contain vowel signs, e.g. #കേരളം.
const HASHTAG_IN_TEXT = /(^|\s)#[\p{L}\p{M}\p{N}_]+/gu;
/** One hashtag without its #: letters (with marks), numbers and underscores. */
export const HASHTAG_WORD = /^[\p{L}\p{M}\p{N}_]{1,100}$/u;

/** Characters YouTube counts for a tag list: commas between tags, quotes around tags with spaces. */
export function youtubeTagsLength(tags: string[]): number {
  if (tags.length === 0) return 0;
  return tags.reduce((n, t) => n + [...t].length + (/\s/.test(t) ? 2 : 0), 0) + (tags.length - 1);
}

/** Hashtags written in the caption plus those in the hashtag list, without duplicates. */
export function countHashtags(caption: string, hashtags: string[]): number {
  const inCaption = (caption.match(HASHTAG_IN_TEXT) ?? []).map((t) => t.trim().slice(1).toLowerCase());
  return new Set([...inCaption, ...hashtags.map((h) => h.toLowerCase())]).size;
}

type Shape = 'vertical' | 'square' | 'landscape' | 'unknown';

export function shapeOf(m: Pick<RuleMedia, 'width' | 'height'>): Shape {
  if (!m.width || !m.height) return 'unknown';
  const r = m.width / m.height;
  if (r < 0.95) return 'vertical';
  if (r <= 1.05) return 'square';
  return 'landscape';
}

/** Close enough to 9:16 to fill a phone screen. */
function isNineSixteen(m: RuleMedia): boolean {
  if (!m.width || !m.height) return false;
  return Math.abs(m.width / m.height - 9 / 16) < 0.03;
}

/**
 * Check one platform version against that platform's rules.
 * Errors block scheduling; warnings are shown but don't block.
 */
export function validateVariant(variant: RuleVariant, media: RuleMedia[]): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const error = (field: ValidationIssue['field'], message: string) => issues.push({ level: 'error', field, message });
  const warn = (field: ValidationIssue['field'], message: string) => issues.push({ level: 'warning', field, message });

  const videos = media.filter((m) => m.kind === 'video');
  const images = media.filter((m) => m.kind === 'image');
  const docs = media.filter((m) => m.kind === 'document');
  const captionLength = [...variant.caption].length;
  const tagCount = countHashtags(variant.caption, variant.hashtags);

  if (docs.length > 0) error('media', `Documents can't be posted. Remove ${docs.map((d) => d.name).join(', ')}.`);

  const needOneVideo = (what: string) => {
    if (videos.length === 0) error('media', `A ${what} needs a video.`);
    else if (media.length > 1) error('media', `A ${what} takes exactly one video.`);
    if (images.length > 0 && videos.length > 0) error('media', `A ${what} can't include images.`);
  };
  const unknownSize = (m: RuleMedia) => !m.width || !m.height;
  const noteUnknown = () => {
    if (media.some(unknownSize)) warn('media', "Some media has unknown dimensions, so its shape couldn't be checked.");
  };

  if (variant.platform !== 'youtube' && (variant.tags?.length ?? 0) > 0) {
    error('tags', 'Tags are only used on YouTube. Use hashtags on other platforms.');
  }

  switch (variant.platform) {
    case 'instagram': {
      if (captionLength > LIMITS.instagramCaption) {
        error('caption', `Instagram captions can be up to ${LIMITS.instagramCaption.toLocaleString('en-IN')} characters (now ${captionLength.toLocaleString('en-IN')}).`);
      }
      if (variant.format !== 'story' && tagCount > LIMITS.instagramHashtags) {
        error('hashtags', `Instagram allows ${LIMITS.instagramHashtags} hashtags per post or Reel (now ${tagCount}).`);
      }
      if (variant.format === 'reel') {
        needOneVideo('Reel');
        const v = videos[0];
        if (v && !unknownSize(v) && !isNineSixteen(v)) warn('media', 'Reels look best at 9:16 (for example 1080 x 1920).');
      } else if (variant.format === 'post') {
        if (media.length === 0) error('media', 'A post needs one image or video.');
        else if (media.length > 1) error('media', 'A post takes one image or video. Use Carousel for more.');
      } else if (variant.format === 'carousel') {
        if (media.length < 2) error('media', 'A carousel needs at least 2 images or videos.');
        if (media.length > LIMITS.instagramCarouselApp) {
          error('media', `A carousel can hold up to ${LIMITS.instagramCarouselApp} items (now ${media.length}).`);
        } else if (media.length > LIMITS.instagramCarouselApi) {
          warn('media', `Meta's publishing API accepts ${LIMITS.instagramCarouselApi} carousel items; more than that must be posted by hand.`);
        }
      } else if (variant.format === 'story') {
        if (media.length !== 1) error('media', 'A story takes exactly one image or video.');
        const m = media[0];
        if (m && !unknownSize(m) && !isNineSixteen(m)) warn('media', 'Stories fill the screen at 9:16 (for example 1080 x 1920).');
        if (variant.caption.trim()) warn('caption', "Instagram doesn't show captions on stories. Add any text to the image or video itself.");
      }
      break;
    }
    case 'facebook': {
      if (captionLength > LIMITS.facebookText) {
        error('caption', `Facebook posts can be up to ${LIMITS.facebookText.toLocaleString('en-IN')} characters.`);
      }
      if (variant.format === 'post') {
        if (media.length === 0 && !variant.caption.trim()) error('caption', 'A post needs text, media or both.');
        if (videos.length > 0 && media.length > 1) error('media', 'A Facebook post can have one video, or images only.');
      } else if (variant.format === 'reel') {
        needOneVideo('Reel');
        const v = videos[0];
        if (v && !unknownSize(v) && !isNineSixteen(v)) warn('media', 'Facebook Reels look best at 9:16.');
      } else if (variant.format === 'story') {
        if (media.length !== 1) error('media', 'A story takes exactly one image or video.');
      }
      break;
    }
    case 'youtube': {
      const tagsLength = youtubeTagsLength(variant.tags ?? []);
      if (tagsLength > LIMITS.youtubeTags) {
        error('tags', `YouTube tags can be up to ${LIMITS.youtubeTags} characters in total (now ${tagsLength}).`);
      }
      const titleLength = [...variant.title.trim()].length;
      if (titleLength === 0) error('title', 'YouTube needs a title.');
      else if (titleLength > LIMITS.youtubeTitle) error('title', `YouTube titles can be up to ${LIMITS.youtubeTitle} characters (now ${titleLength}).`);
      if (captionLength > LIMITS.youtubeDescription) {
        error('caption', `YouTube descriptions can be up to ${LIMITS.youtubeDescription.toLocaleString('en-IN')} characters.`);
      }
      needOneVideo(variant.format === 'short' ? 'Short' : 'YouTube video');
      const v = videos[0];
      if (v) {
        const shape = shapeOf(v);
        const seconds = v.durationSeconds;
        if (variant.format === 'short') {
          if (seconds !== null && seconds > LIMITS.youtubeShortSeconds) {
            error('media', `Shorts can be up to 3 minutes (this video is ${Math.round(seconds)} seconds).`);
          }
          if (shape === 'landscape') warn('media', "Landscape videos aren't treated as Shorts. Use a vertical or square video.");
        } else if ((shape === 'vertical' || shape === 'square') && seconds !== null && seconds <= LIMITS.youtubeShortSeconds) {
          warn('media', 'YouTube will treat a vertical or square video up to 3 minutes as a Short.');
        }
        if (seconds === null) warn('media', "The video's length is unknown, so it couldn't be checked.");
      }
      break;
    }
  }
  if (['reel', 'story', 'short', 'video'].includes(variant.format)) noteUnknown();
  if (!variant.caption.trim() && variant.format !== 'story' && variant.platform !== 'facebook') {
    warn('caption', variant.platform === 'youtube' ? 'Add a description to help people find the video.' : 'Add a caption.');
  }
  return issues;
}
