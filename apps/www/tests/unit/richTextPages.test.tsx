/**
 * Project and blog pages show their rich text through the closed list of
 * formats (lib/sanitize-rich-text), and so does anything added later: the last
 * block fails when another file of this app writes HTML on its own.
 */
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { getFunctionName } from 'convex/server';

const useQuery = vi.hoisted(() => vi.fn());
vi.mock('convex/react', () => ({ useQuery }));
vi.mock('next/navigation', () => ({ useParams: () => ({ slug: 'uno' }) }));
vi.mock('next/image', () => ({ default: () => null }));

import { BlogPostContent } from '@/components/public/BlogPostContent';
import { ProyectoDetailContent } from '@/components/public/ProyectoDetailContent';

const LISTED = '<h2>Título</h2><p>Texto <strong>destacado</strong></p>';
const STORED = `${LISTED}<p onclick=x() class="y">fin</p><script>x()</script><iframe srcdoc="a"></iframe>`;
const SHOWN = `${LISTED}<p>fin</p>`;

const project = {
  _id: 'p1',
  title: 'Proyecto',
  excerpt: 'Extracto',
  description: STORED,
  achievements: [],
};
const post = {
  _id: 'b1',
  title: 'Nota',
  authorName: 'Autora',
  createdAt: 0,
  content: STORED,
};

beforeEach(() => {
  useQuery.mockReset();
  useQuery.mockImplementation((reference) => {
    switch (getFunctionName(reference)) {
      case 'projects:getBySlug':
        return project;
      case 'blogPosts:getBySlug':
        return post;
      default:
        return [];
    }
  });
});

describe('rich text on the pages', () => {
  it('a project shows its listed formats and nothing else', () => {
    const html = renderToStaticMarkup(<ProyectoDetailContent />);
    expect(html).toMatch(/<div class="[^"]*description[^"]*"><h2>/);
    expect(html).toContain(`>${SHOWN}</div>`);
    expect(html).not.toMatch(/<script|<iframe|onclick/);
  });

  it('a post shows its listed formats and nothing else, from the first render', () => {
    const html = renderToStaticMarkup(<BlogPostContent />);
    expect(html).toMatch(/<div class="[^"]*content[^"]*"><h2>/);
    expect(html).toContain(`>${SHOWN}</div>`);
    expect(html).not.toMatch(/<script|<iframe|onclick/);
  });
});

describe('HTML is written in one place', () => {
  const SRC = path.resolve(__dirname, '../../src');
  const RICH_TEXT = 'components/public/RichText/RichText.tsx';
  const HTML_WRITERS =
    /dangerouslySetInnerHTML|__html|\b(?:inner|outer)HTML\b|insertAdjacentHTML|createContextualFragment|setHTMLUnsafe|parseFromString|document\.write|srcDoc/g;

  const writersIn = (source: string) => source.match(HTML_WRITERS) ?? [];

  it('recognises each way of writing HTML', () => {
    expect(writersIn('<div dangerouslySetInnerHTML={{ __html: post.content }} />')).toHaveLength(2);
    expect(writersIn('const props = { "dangerouslySetInnerHTML": value }')).toHaveLength(1);
    expect(writersIn('ref.current.innerHTML = project.description')).toHaveLength(1);
    expect(writersIn('<iframe srcDoc={post.content} />')).toHaveLength(1);
    expect(writersIn('<RichText html={post.content} />')).toHaveLength(0);
  });

  it('only RichText does it, with the result of the list', () => {
    const files = (fs.readdirSync(SRC, { recursive: true }) as string[])
      .map((file) => file.replaceAll('\\', '/'))
      .filter((file) => /\.[cm]?[jt]sx?$/.test(file));
    expect(files).toContain(RICH_TEXT);

    const read = (file: string) => fs.readFileSync(path.join(SRC, file), 'utf8');
    expect(files.filter((file) => writersIn(read(file)).length > 0)).toEqual([RICH_TEXT]);

    const source = read(RICH_TEXT);
    expect(writersIn(source)).toEqual(['dangerouslySetInnerHTML', '__html']);
    expect(source).toContain('const safeHtml = useMemo(() => sanitizeRichText(html), [html]);');
    expect(source).toContain('dangerouslySetInnerHTML={{ __html: safeHtml }}');
  });
});
