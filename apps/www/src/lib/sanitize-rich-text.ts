import sanitizeHtml from 'sanitize-html';

/**
 * Rich text of projects and blog posts, reduced to a CLOSED list of formats.
 *
 * The list mirrors what the panel's editor emits. Tags outside it are removed
 * and their text is kept; attributes outside it are dropped. Widening the list
 * is a product decision, not a local fix.
 *
 * It runs in the browser as well as in Node: both pages read their content
 * with a client-side `useQuery`.
 */
export const RICH_TEXT_ALLOWED_TAGS = [
  // Same text formats as the course description in apps/academia.
  'p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'ul', 'ol', 'li',
  'h2', 'h3', 'h4', 'blockquote', 'a',
  'hr', 'code', 'pre',
  'img',
  'table', 'colgroup', 'col', 'thead', 'tbody', 'tr', 'th', 'td',
  // `div` only as the video wrapper: see `exclusiveFilter`.
  'div', 'iframe',
] as const;

/** Exactly what the editor's video extension emits, as configured there. */
const VIDEO_ATTRIBUTES = [
  'src', 'width', 'height', 'allowfullscreen', 'autoplay',
  'disablekbcontrols', 'enableiframeapi', 'endtime', 'ivloadpolicy', 'loop',
  'modestbranding', 'origin', 'playlist', 'rel', 'start',
];

const VIDEO_HOSTS = ['www.youtube-nocookie.com', 'www.youtube.com'];

const CELL_ATTRIBUTES = ['colspan', 'rowspan', 'colwidth'];

/** `width: 120px`, `min-width: 25%`. No other property, unit or function. */
const COLUMN_WIDTH = /^(?:min-)?width:\s*\d+(?:\.\d+)?(?:px|%)$/i;

// Browsers drop some of these characters or read them as another one, so an
// address that carries them is not the address it looks like.
const AMBIGUOUS_CHARACTERS = /[\u0000-\u001f\u007f\\]/;

type Attributes = sanitizeHtml.Attributes;

/** The address if it is absolute and uses one of `protocols`. */
function absoluteUrl(value: string | undefined, protocols: string[]): string | undefined {
  const url = (value ?? '').trim();
  if (AMBIGUOUS_CHARACTERS.test(url)) return undefined;

  let protocol: string;
  try {
    protocol = new URL(url).protocol;
  } catch {
    return undefined; // Relative addresses are not on the list.
  }
  if (!protocols.includes(protocol)) return undefined;
  // `new URL` also takes "https:page", which a page resolves as relative.
  if (protocol !== 'mailto:' && !/^https?:\/\/[^/]/i.test(url)) return undefined;
  return url;
}

/** The whole origin is compared as text: no ports, users or other hosts. */
function videoUrl(value: string | undefined): string | undefined {
  const url = (value ?? '').trim();
  if (AMBIGUOUS_CHARACTERS.test(url) || /\s/.test(url)) return undefined;
  return VIDEO_HOSTS.some((host) => url.startsWith(`https://${host}/`)) ? url : undefined;
}

/** `attribs` with `name` set to `value`, or without it when there is none. */
function withAttribute(
  attribs: Attributes,
  name: string,
  value: string | undefined
): Attributes {
  const next = { ...attribs };
  if (value) next[name] = value;
  else delete next[name];
  return next;
}

const columnWidths: sanitizeHtml.Transformer = (tagName, attribs) => {
  const style = (attribs.style ?? '')
    .split(';')
    .map((declaration) => declaration.trim())
    .filter((declaration) => COLUMN_WIDTH.test(declaration))
    .join('; ');
  return { tagName, attribs: withAttribute(attribs, 'style', style && `${style};`) };
};

const OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [...RICH_TEXT_ALLOWED_TAGS],
  allowedAttributes: {
    a: ['href', 'target', 'rel'],
    img: ['src', 'alt', 'title'],
    table: ['style'],
    col: ['style'],
    th: CELL_ATTRIBUTES,
    td: CELL_ATTRIBUTES,
    div: ['data-youtube-video'],
    iframe: VIDEO_ATTRIBUTES,
  },
  allowedClasses: { img: ['editor-image'] },
  allowedSchemes: ['http', 'https', 'mailto'],
  allowedSchemesByTag: { img: ['https'], iframe: ['https'] },
  allowedSchemesAppliedToAttributes: ['href', 'src'],
  allowProtocolRelative: false,
  allowedIframeHostnames: VIDEO_HOSTS,
  allowIframeRelativeUrls: false,
  // `columnWidths` filters `style`. The library's own parser is off because it
  // is not meant for the browser.
  parseStyleAttributes: false,
  disallowedTagsMode: 'discard',
  // These go together with everything inside them: the library's default list
  // plus `noscript`.
  nonTextTags: ['script', 'style', 'textarea', 'option', 'xmp', 'noscript'],
  transformTags: {
    a: (tagName, { href, target }) => {
      const url = absoluteUrl(href, ['http:', 'https:', 'mailto:']);
      const attribs: Attributes = url ? { href: url } : {};
      // A link keeps opening where it did; `rel` is ours, never the source's.
      if (url && target?.toLowerCase() === '_blank') {
        attribs.target = '_blank';
        attribs.rel = 'noopener noreferrer';
      }
      return { tagName, attribs };
    },
    img: (tagName, attribs) => ({
      tagName,
      attribs: withAttribute(attribs, 'src', absoluteUrl(attribs.src, ['https:'])),
    }),
    table: columnWidths,
    col: columnWidths,
    div: (tagName, source) => {
      const attribs: Attributes = {};
      if ('data-youtube-video' in source) attribs['data-youtube-video'] = '';
      return { tagName, attribs };
    },
    iframe: (tagName, attribs) => ({
      tagName,
      attribs: withAttribute(attribs, 'src', videoUrl(attribs.src)),
      text: '', // A video has no content of its own.
    }),
  },
  // Runs after the attributes were filtered.
  exclusiveFilter: ({ tag, attribs }) => {
    if (tag === 'img' || tag === 'iframe') return !attribs.src;
    if (tag === 'div' && !('data-youtube-video' in attribs)) return 'excludeTag';
    return false;
  },
};

export function sanitizeRichText(html: string): string {
  if (!html) return '';
  // The parser reads some tags differently inside SVG and MathML. The first
  // pass removes both, so the second reads the content as a page does.
  return sanitizeHtml(sanitizeHtml(html, OPTIONS), OPTIONS);
}
