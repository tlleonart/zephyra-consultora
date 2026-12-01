/**
 * The closed list of formats for projects and blog posts.
 *
 * The first half pins that every format the panel's editor emits is kept. Those
 * samples are the editor's real output, only with void tags and
 * empty attributes as the serializer writes them (`<br />`, `origin`). The second half pins that anything else is
 * left out. The suite runs in node: `expectOnlyListedFormats` reads the result
 * with its own strict grammar, so nothing outside the list can go unnoticed.
 */
import { describe, expect, it } from 'vitest';
import { RICH_TEXT_ALLOWED_TAGS, sanitizeRichText as clean } from '@/lib/sanitize-rich-text';

const VIDEO_ATTRIBUTES =
  'width="640" height="480" allowfullscreen="true" autoplay="false" disablekbcontrols="false" enableiframeapi="false" endtime="0" ivloadpolicy="0" loop="false" modestbranding="false" origin playlist rel="1"';
const VIDEO_SRC = 'https://www.youtube-nocookie.com/embed/abc?rel=1';
const video = (src: string) =>
  `<div data-youtube-video><iframe ${VIDEO_ATTRIBUTES} src="${src}" start="0"></iframe></div>`;

const LISTED_ATTRIBUTES: Record<string, Record<string, RegExp>> = {
  a: {
    href: /^(?:https?:\/\/[^/]|mailto:)/i,
    target: /^_blank$/,
    rel: /^noopener noreferrer$/,
  },
  img: { src: /^https:\/\/[^/]/i, alt: /^/, title: /^/, class: /^editor-image$/ },
  table: { style: /^(?:(?:min-)?width:\s*[\d.]+(?:px|%);\s?)+$/ },
  col: { style: /^(?:(?:min-)?width:\s*[\d.]+(?:px|%);\s?)+$/ },
  th: { colspan: /^/, rowspan: /^/, colwidth: /^/ },
  td: { colspan: /^/, rowspan: /^/, colwidth: /^/ },
  div: { 'data-youtube-video': /^$/ },
  iframe: {
    src: /^https:\/\/www\.youtube(?:-nocookie)?\.com\//,
    ...Object.fromEntries(
      [...VIDEO_ATTRIBUTES.matchAll(/([a-z]+)(?:=|\s)/g)].map(([, name]) => [name, /^/])
    ),
    start: /^/,
  },
};

function expectOnlyListedFormats(html: string) {
  const rest = html.replace(
    /<(\/?)([a-z][a-z0-9]*)((?: [a-z-]+(?:="[^"<>]*")?)*)( \/)?>/g,
    (_, closing: string, tag: string, attributes: string) => {
      expect(RICH_TEXT_ALLOWED_TAGS).toContain(tag);
      if (closing) expect(attributes).toBe('');
      for (const [, name, value = ''] of attributes.matchAll(/ ([a-z-]+)(?:="([^"]*)")?/g)) {
        expect(LISTED_ATTRIBUTES[tag]?.[name], `${tag}[${name}]`).toBeDefined();
        expect(value, `${tag}[${name}]`).toMatch(LISTED_ATTRIBUTES[tag][name]);
      }
      return '';
    }
  );
  // What is left is text: no tag, comment or declaration.
  expect(rest).not.toMatch(/[<>]/);
  // A video never carries content.
  expect(html.replace(/<iframe [^>]*><\/iframe>/g, '')).not.toMatch(/<\/?iframe/);
}

describe('the formats the editor emits are kept', () => {
  it.each<[string, string]>([
    ['text styles', '<p><strong>a</strong> <em>b</em> <u>c</u> <s>d</s> <code>e</code><br />f</p>'],
    ['older text styles', '<p><b>a</b> <i>b</i></p>'],
    ['headings', '<h2>a</h2><h3>b</h3><h4>c</h4>'],
    ['lists', '<ul><li><p>a</p><ul><li><p>b</p></li></ul></li></ul><ol><li><p>c</p></li></ol>'],
    ['quotes and separators', '<blockquote><p>a</p></blockquote><hr />'],
    ['code blocks', '<pre><code>x &lt; y\n  z &amp;&amp; w</code></pre>'],
    ['images', '<img class="editor-image" src="https://example.com/a.png" />'],
    [
      'images with their texts',
      '<img class="editor-image" src="https://example.com/a.png?w=1&amp;h=2" alt="Alt" title="Título" />',
    ],
    [
      'new tables',
      '<table style="min-width: 50px;"><colgroup><col style="min-width: 25px;" /><col style="min-width: 25px;" /></colgroup><tbody><tr><th colspan="1" rowspan="1"><p></p></th></tr><tr><td colspan="1" rowspan="1"><p></p></td></tr></tbody></table>',
    ],
    [
      'tables with column widths and merged cells',
      '<table style="width: 320px;"><colgroup><col style="width: 120px;" /><col style="width: 200px;" /></colgroup><tbody><tr><th colspan="1" rowspan="2" colwidth="120"><p>a</p></th></tr><tr><td colspan="2" rowspan="1" colwidth="120,200"><p>c</p></td></tr></tbody></table>',
    ],
    ['table headers and widths in %', '<table style="width: 50.5%;"><thead><tr><th>a</th></tr></thead></table>'],
    ['videos', video(VIDEO_SRC)],
    ['videos with a start time', video('https://www.youtube-nocookie.com/embed/abc?start=42&amp;rel=1')],
    ['playlists', video('https://www.youtube-nocookie.com/embed/videoseries?list=PL1&amp;rel=1')],
    ['videos from the other listed host', video('https://www.youtube.com/embed/abc')],
    ['accents, quotes and spaces', '<p>Ñandú «cita» "comillas" — 100 %   fin</p>'],
  ])('%s', (_, html) => {
    expect(clean(html)).toBe(html);
    expectOnlyListedFormats(clean(html));
  });

  it('links keep their address and where they open', () => {
    for (const href of ['https://example.com/x?a=1&amp;b=2#c', 'http://example.com', 'mailto:a@example.com']) {
      expect(
        clean(
          `<a target="_blank" rel="noopener noreferrer nofollow" class="editor-link" href="${href}">x</a>`
        )
      ).toBe(`<a href="${href}" target="_blank" rel="noopener noreferrer">x</a>`);
      expect(clean(`<a href="${href}">x</a>`)).toBe(`<a href="${href}">x</a>`);
      expect(clean(`<a target="_self" href="${href}">x</a>`)).toBe(`<a href="${href}">x</a>`);
    }
  });

  it('the text of a format outside the list is kept', () => {
    expect(clean('<h1>a</h1><section><span class="x">b</span></section><div class="y">c</div>')).toBe(
      'abc'
    );
    expect(clean('<div><div data-youtube-video="x">a</div><div>b</div></div><p>c</p>')).toBe(
      '<div data-youtube-video>a</div>b<p>c</p>'
    );
  });

  it('text that looks like code stays as text', () => {
    const html = '<p>javascript: onclick="x" &lt;script&gt;</p>';
    expect(clean(html)).toBe(html);
  });

  it('empty content', () => {
    expect(clean('')).toBe('');
    expect(clean(undefined as unknown as string)).toBe('');
  });
});

it('the list of tags is exactly the agreed one', () => {
  expect([...RICH_TEXT_ALLOWED_TAGS].sort()).toEqual(
    (
      'p br strong b em i u s ul ol li h2 h3 h4 blockquote a hr code pre img ' +
      'table colgroup col thead tbody tr th td div iframe'
    )
      .split(' ')
      .sort()
  );
});

/** Content outside the list, by group. Each sample ends in a visible text. */
const OUTSIDE: Record<string, string[]> = {
  scripts: [
    '<script>x()</script>',
    '<SCRIPT SRC=//example.com/x.js></SCRIPT>',
    '<script\n>x()</script\n>',
    '<scr<script></script>ipt>x()</script>',
    '<script>x()</script/foo>',
    '<noscript><p title="</noscript><img src=x onerror=x()>"></noscript>',
  ],
  'event attributes': [
    '<p onclick="x()">a</p>',
    "<p onclick='x()'>a</p>",
    '<p onclick=x()>a</p>',
    '<p ONCLICK=x()>a</p>',
    '<p oNcLiCk = "x()">a</p>',
    '<img src=https://example.com/a.png onerror=x()>',
    '<img/src=https://example.com/a.png/onerror=x()>',
    '<img/onerror=x()/src="https://example.com/a.png">',
    '<img src="https://example.com/a.png"onerror=x()>',
    '<img src="https://example.com/a.png"\nonerror\n=\nx()>',
    '<img src="https://example.com/a.png"\fonerror=x()>',
    '<img src="https://example.com/a.png"\tonerror=x()\r\n>',
    '<img alt="`" src="https://example.com/a.png" title="\'>" onload="x()">',
    '<img src="https://example.com/a.png&quot; onerror=&quot;x()">',
    '<table onmouseover=x()><tr><td onfocus=x() tabindex=1>a</td></tr></table>',
    `<div data-youtube-video onclick=x() id=a class=b style="width:1px" data-x=1>a</div>`,
    `<iframe src="${VIDEO_SRC}" onload=x()></iframe>`,
    '<details open ontoggle=x()>a</details>',
    '<a href="https://example.com" onclick="x()" style="width:1px" id="a" name="b" download ping="https://example.com">a</a>',
  ],
  'link addresses': [
    'javascript:x()',
    'JaVaScRiPt:x()',
    ' \n javascript:x()',
    '\u0001javascript:x()',
    'java\tscript:x()',
    'java\nscript:x()',
    'java\r\nscript:x()',
    'java&#x09;script:x()',
    'java&#10;script:x()',
    'java&NewLine;script:x()',
    'java&Tab;script:x()',
    'java\0script:x()',
    'javascript&colon;x()',
    'javascript&#58;x()',
    '&#106;&#97;vascript:x()',
    '&#x6A&#x61vascript:x()',
    '&#0000106avascript:x()',
    'java<!-- -->script:x()',
    'view-source:javascript:x()',
    'vbscript:x()',
    'data:text/html,a',
    'data:text/html;base64,PHA+',
    'data&colon;text/html,a',
    'blob:https://example.com/a',
    'file:///a',
    'ftp://example.com',
    'tel:+540000',
    '//example.com',
    '/\\example.com',
    '\\\\example.com',
    'https:page',
    'https:/example.com',
    'https:\\\\example.com',
    'https:///example.com',
    'ht\ntps://example.com',
    '/page',
    'page',
    '#id',
    '?a=1',
    '',
  ].flatMap((url) => [
    `<a href="${url}">a</a>`,
    `<a target="_blank" rel="opener" href='${url}'>a</a>`,
    `<a xlink:href="${url}">a</a>`,
  ]),
  'image addresses': [
    ...['javascript:x()', 'data:image/svg+xml,a', 'data:image/png;base64,AAAA', 'DATA:image/png,a', 'da&Tab;ta:image/png,a', 'http://example.com/a.png', '//example.com/a.png', '/a.png', 'a.png', 'https:a.png', 'https:/a.png', 'https:\\\\example.com', 'blob:https://example.com/a', 'mailto:a@example.com', ''].map(
      (url) => `<img src="${url}" alt="texto">`
    ),
    '<img alt="texto">',
    '<img srcset="https://example.com/a.png 1x" alt="texto">',
    '<img src="https://example.com/a.png" srcset="data:image/png,a 1x" sizes="1px" lowsrc="javascript:x()" dynsrc=x longdesc=x usemap=#a width=9 height=9 style="width:9px" loading=lazy referrerpolicy=no-referrer class="editor-image modal other">',
    '<picture><source srcset="https://example.com/a.png"></picture>',
    '<image src="https://example.com/a.png" onerror=x()>',
    '<input type=image src=https://example.com/a.png onerror=x()>',
  ],
  'SVG and MathML': [
    '<svg onload=x()></svg>',
    '<svg/onload=x()>',
    '<svg><script>x()</script></svg>',
    '<svg><script href="data:,x()"/></svg>',
    '<svg><animate onbegin=x() attributeName=x dur=1s></svg>',
    '<svg><a><animate attributeName=href values="javascript:x()"/><text>a</text></a></svg>',
    '<svg><set attributeName=onload to=x() /></svg>',
    '<svg><use href="data:image/svg+xml,a#b"/></svg>',
    '<svg><foreignObject><iframe srcdoc="a"></iframe></foreignObject></svg>',
    '<svg><image href="https://example.com/a.png" onerror=x()></image></svg>',
    '<math href="javascript:x()">a</math>',
    '<math><maction actiontype="statusline" xlink:href="javascript:x()">a</maction></math>',
    '<math><annotation-xml encoding="text/html"><img src=x onerror=x()></annotation-xml></math>',
  ],
  'inline styles': [
    ...[
      'background:url(https://example.com/a)',
      'width:url(https://example.com/a)',
      'width:expression(x())',
      'width:calc(100% - 1px)',
      'min-width:min(1px, 2px)',
      'width:var(--a)',
      'width:1e9px',
      'width:-1px',
      'width:10vw',
      'width:10em',
      'width:10',
      'width:auto',
      'width:10px !important',
      'width:10px/**/',
      'width:10px}a{',
      'width:1\\0px',
      'wid/**/th:10px',
      'max-width:10px',
      'height:10px',
      'position:fixed',
      '--a:1px',
      'behavior:url(a)',
      '-moz-binding:url(a)',
      'width&colon;url(a)',
    ].flatMap((style) => [
      `<table style="${style}"><colgroup><col style="${style}"></colgroup></table>`,
    ]),
    '<p style="width:10px">a</p>',
    '<table><tr style="width:10px"><td style="width:10px">a</td><th style="width:10px">a</th></tr></table>',
    '<table><colgroup style="width:10px" span=2><col span=2 width=9></colgroup></table>',
    '<table class=a border=1 background="javascript:x()"><tbody id=a></tbody></table>',
    '<style>p{color:red}</style>',
    '<style><img src=x onerror=x()></style>',
  ],
  'video addresses': [
    'https://example.com/embed/a',
    'http://www.youtube.com/embed/a',
    'https://youtube.com/embed/a',
    'https://m.youtube.com/embed/a',
    'https://youtube-nocookie.com/embed/a',
    'https://www.youtube.com.example.com/embed/a',
    'https://www.youtube.com@example.com/embed/a',
    'https://a@www.youtube.com/embed/a',
    'https://a:b@www.youtube.com/embed/a',
    'https://www.youtube.com:443/embed/a',
    'https://www.youtube.com:8443/embed/a',
    'https://www.youtube.com./embed/a',
    'https://www.youtube.com',
    'https://www.youtube.com?a',
    'https://www.youtube.com#a',
    'https://www.youtube.com\\@example.com/a',
    'https://www.youtube.com&#x5C;@example.com/a',
    'https://www.youtube.com&#x2e;example.com/a',
    'https://www.youtube.com%2eexample.com/a',
    'https://www.youtube.com。example.com/a',
    'https://www.yоutube.com/embed/a',
    'https://evilwww.youtube.com/embed/a',
    'https://www-youtube.com/embed/a',
    'https://example.com/https://www.youtube.com/embed/a',
    'https://example.com/?https://www.youtube.com/',
    'https:// www.youtube.com/embed/a',
    'https://www.youtube.com /embed/a',
    'https://www.youtube.com/em bed/a',
    'https://www.youtube.com/em&Tab;bed/a',
    'https:/www.youtube.com/embed/a',
    'https:www.youtube.com/embed/a',
    'https:///www.youtube.com/embed/a',
    'https:\\\\www.youtube.com/embed/a',
    '//www.youtube.com/embed/a',
    'www.youtube.com/embed/a',
    '/embed/a',
    'javascript:x()//https://www.youtube.com/',
    'jav&#x09;ascript:x()',
    'data:text/html,a',
    'about:blank',
    'about:srcdoc',
    '',
  ].map((url) => `<div data-youtube-video><iframe src="${url}"></iframe></div>`),
  'video content and attributes': [
    '<iframe></iframe>',
    '<iframe srcdoc="&lt;script&gt;x()&lt;/script&gt;"></iframe>',
    `<iframe src="${VIDEO_SRC}" srcdoc="a" name=a allow=camera sandbox="" style="width:1px" class=a id=a frameborder=0 referrerpolicy=unsafe-url title=a></iframe>`,
    `<iframe src="${VIDEO_SRC}"><img src=x onerror=x()></iframe>`,
    `<iframe src="${VIDEO_SRC}">&lt;/iframe&gt;&lt;img src=x onerror=x()&gt;</iframe>`,
    `<iframe src="${VIDEO_SRC}"></iframe/a><img src=x onerror=x()>`,
    `<iframe src="https://example.com" src="${VIDEO_SRC}"></iframe>`,
    '<iframe src="https://example.com"><img src=x onerror=x()></iframe>',
    `<svg><iframe src="${VIDEO_SRC}"><p>a</p></iframe></svg>`,
    `<math><iframe src="${VIDEO_SRC}"><iframe src="${VIDEO_SRC}"><p>a</p></iframe></iframe></math>`,
    '<frameset><frame src="javascript:x()"></frameset>',
  ],
  'other tags': [
    '<form action="javascript:x()"><input name=a autofocus onfocus=x()><button formaction="javascript:x()">a</button></form>',
    '<object data="javascript:x()"><param name=a value=b></object>',
    '<embed src="javascript:x()">',
    '<applet code=a></applet>',
    '<base href="https://example.com/">',
    '<meta http-equiv="refresh" content="0;url=javascript:x()">',
    '<link rel="stylesheet" href="https://example.com/a.css">',
    '<video src=x onerror=x()><source onerror=x()></video><audio src=x onerror=x()></audio>',
    '<map><area href="javascript:x()"></map>',
    '<marquee onstart=x()>a</marquee>',
    '<template><img src=x onerror=x()></template>',
    '<select><option><img src=x onerror=x()></option></select>',
    '<body onload=x()><html onclick=x()>',
    '<custom-tag onclick=x()>a</custom-tag>',
    '<svg:script>x()</svg:script>',
    '<isindex action=javascript:x() type=image>',
  ],
  'comments and unbalanced tags': [
    '<!-- a -->',
    '<!--><img src=x onerror=x()>-->',
    '<!---><img src=x onerror=x()>-->',
    '<!-- --!><img src=x onerror=x()> -->',
    '<!--[if IE]><script>x()</script><![endif]-->',
    '<![CDATA[<img src=x onerror=x()>]]>',
    '<svg><![CDATA[><img src=x onerror=x()>]]></svg>',
    '<!doctype html><?xml a="><img src=x onerror=x()>"?>',
    '</p></div></table><p>',
    '<<img src=x onerror=x()>>',
    '<p <img src=x onerror=x()>a</p>',
    '<p title="<img src=x onerror=x()>">a</p>',
    '<p"onclick=x()>a</p>',
    '<a href="https://example.com/"><a href="javascript:x()">a</a></a>',
    '<a href="https://example.com/&quot;><img src=x onerror=x()>">a</a>',
    '<img alt="</p><img src=x onerror=x()>" src="https://example.com/a.png">',
    '<table><p><td><tr><img src=x onerror=x()><table></td>',
    '<pre>\n\n<img src=x onerror=x()></pre><code><pre>',
    '<div><div data-youtube-video><div><p>a</div></p></div>',
    '<math><mtext><table><mglyph><style><!--</style><img title="--&gt;&lt;img src=x onerror=x()&gt;"></table></mtext></math>',
    '<form><math><mtext></form><form><mglyph><style></math><img src=x onerror=x()>',
    '<svg></p><style><a id="</style><img src=x onerror=x()>"></svg>',
    '<math><annotation-xml encoding="text/html"><style><img src=x onerror=x()></style></annotation-xml></math>',
    '<noscript><style></noscript><img src=x onerror=x()></style></noscript>',
    '<textarea><img src=x onerror=x()></textarea/><img src=x onerror=x()></textarea>',
    '<xmp><p title="</xmp><img src=x onerror=x()>"></xmp>',
    '<title><img src=x onerror=x()></title><plaintext hidden>',
    '&lt;img src=x onerror=x()&gt;&amp;lt;script&amp;gt;',
    '&#60;img src=x onerror=x()&#62;',
    '\u0000<\u0000img src=x onerror=x()>',
  ],
};

describe('anything else is left out', () => {
  for (const [group, samples] of Object.entries(OUTSIDE)) {
    it.each(samples)(`${group}: %j`, (sample) => {
      for (const html of [sample, `<p>antes</p>${sample}<p>después</p>`, `<ul><li>${sample}</ul>`]) {
        const result = clean(html);
        expectOnlyListedFormats(result);
        // A second pass finds nothing left to do.
        expect(clean(result)).toBe(result);
      }
    });
  }

  it('addresses outside the list lose the link and keep the text', () => {
    for (const sample of OUTSIDE['link addresses']) {
      expect(clean(sample)).toBe('<a>a</a>');
    }
  });

  it('images and videos outside the list are removed whole', () => {
    for (const sample of OUTSIDE['image addresses'].slice(0, 17)) {
      expect(clean(sample)).toBe('');
    }
    for (const sample of OUTSIDE['video addresses']) {
      expect(clean(sample)).toBe('<div data-youtube-video></div>');
    }
  });

  it('widths outside the list are dropped one by one', () => {
    const [widths, rest] = [OUTSIDE['inline styles'].slice(0, 24), OUTSIDE['inline styles'].slice(24)];
    for (const sample of widths) {
      expect(clean(sample)).toBe('<table><colgroup><col /></colgroup></table>');
    }
    for (const sample of rest) expect(clean(sample)).not.toMatch(/style|class|width/);

    expect(
      clean('<table style="color:red;width:10px;position:fixed;min-width: 5%;width:calc(1px)"></table>')
    ).toBe('<table style="width:10px; min-width: 5%;"></table>');
  });

  it('the visible text around a removed block stays', () => {
    for (const block of ['<script>x()</script>', '<style>x{}</style>', '<iframe>x</iframe>']) {
      expect(clean(`<p>antes</p>${block}<p>después</p>`)).toBe('<p>antes</p><p>después</p>');
    }
  });
});

it('combined fragments: the result is always on the list and stable', () => {
  const fragments = [
    ...'<p> </p> <div> </div> <div data-youtube-video> <table> </table> <tr> <td> </td> <a href="https://example.com"> </a> <pre> </pre> <svg> </svg> <math> <mtext> </math> <mglyph> <style> </style> <script> </script> <iframe> </iframe> <noscript> </noscript> <textarea> </textarea> <xmp> </xmp> <title> </title> <select> <option> <form> </form> <template> <!-- --> --!> <![CDATA[ ]]> <br/> <img src=https://example.com/a.png> "> \'> > < / a &lt; &gt; &quot; &amp;lt;'.split(
      ' '
    ),
    '<img src=x onerror=x()>',
    '<p title="</p><img src=x onerror=x()>">',
    `<iframe src="${VIDEO_SRC}">`,
    '\n',
  ].map((fragment) => fragment.replace(/ /g, ' '));

  // Fixed seed: every run checks the same 5000 combinations.
  let seed = 20261201;
  const next = (limit: number) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return Math.floor((seed / 2 ** 32) * limit);
  };
  for (let i = 0; i < 5000; i += 1) {
    const html = Array.from({ length: 2 + next(12) }, () => fragments[next(fragments.length)]).join('');
    const result = clean(html);
    expectOnlyListedFormats(result);
    expect(clean(result), html).toBe(result);
  }
});
