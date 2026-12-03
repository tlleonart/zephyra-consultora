/**
 * Services section, new design (staging only, see ServicesSection.tsx): the layout depends only on the position of each block, and
 * every text comes from the (mocked) Convex response.
 *
 * vitest does not process CSS Modules: any class name resolves, even one that is
 * not in the stylesheet. So these tests also read the stylesheet, to check the
 * classes and the layout rules. The visual result needs a browser.
 */
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { getFunctionName } from 'convex/server';

const useQuery = vi.hoisted(() => vi.fn());
vi.mock('convex/react', () => ({ useQuery }));

import { ServicesSectionNuevo as ServicesSection } from '@/components/public/ServicesSection/ServicesSectionNuevo';

const css = fs.readFileSync(
  path.resolve(
    __dirname,
    '../../src/components/public/ServicesSection/ServicesSectionNuevo.module.css'
  ),
  'utf8'
);

const service = (id: string) => ({
  _id: id,
  title: `Servicio ${id}`,
  description: `Descripción ${id}`,
  iconName: `icono_${id}`,
});

const block = (id: string, serviceCount = 1) => ({
  _id: id,
  title: `Bloque ${id}`,
  subtitle: `Subtítulo ${id}`,
  imageUrl: `https://example.com/${id}.jpg` as string | null,
  services: Array.from({ length: serviceCount }, (_, i) =>
    service(`${id}-${i + 1}`)
  ),
});

/** The markup, with each class as in the stylesheet: `_block_1a2b3c` is `block`. */
const render = (response: unknown) => {
  useQuery.mockReturnValue(response);
  return renderToStaticMarkup(<ServicesSection />).replace(
    /_([a-zA-Z]+)_[0-9a-f]{6}(?=[ "])/g,
    '$1'
  );
};

const blocksOf = (html: string) =>
  [...html.matchAll(/<div class="(block(?: blockWide)?)">/g)].map((match) =>
    match[1] === 'block' ? 'half' : 'wide'
  );

const textsOf = (html: string, tag: string) =>
  [...html.matchAll(new RegExp(`<${tag}[ >][^<]*`, 'g'))].map((match) =>
    match[0].slice(match[0].indexOf('>') + 1)
  );

const columnsOf = (html: string) =>
  [...html.matchAll(/--service-columns:(\d+)/g)].map((match) =>
    Number(match[1])
  );

beforeEach(() => {
  useQuery.mockReset();
});

describe('block layout', () => {
  const EMPTY = 'Proximamente compartiremos nuestros servicios.';

  it.each([
    [0, []],
    [1, ['wide']],
    [2, ['half', 'half']],
    [3, ['half', 'half', 'wide']],
    [4, ['half', 'half', 'wide', 'wide']],
    [5, ['half', 'half', 'wide', 'wide', 'wide']],
  ])('with %i blocks, only the first two can share a row', (count, layout) => {
    // Neither ids nor titles are in alphabetical order.
    const ids = ['m', 'z', 'a', 'x', 'b'].slice(0, count);
    const html = render(ids.map((id) => block(id)));

    expect(blocksOf(html)).toEqual(layout);
    expect(textsOf(html, 'h3')).toEqual(ids.map((id) => `Bloque ${id}`));
    expect(html.includes(EMPTY)).toBe(count === 0);
  });

  it('uses the same layout while loading', () => {
    const html = render(undefined);

    expect(blocksOf(html)).toEqual(['half', 'half', 'wide']);
    expect(html).toContain('skeleton');
    expect(textsOf(html, 'h2')).toEqual(['Nuestros Servicios']);
    expect(html).not.toMatch(/<h[34]/);
    expect(html).not.toContain(EMPTY);
  });

  it('defines the layout in the stylesheet: two columns, and one on mobile', () => {
    const [desktop, mobile] = css.split('@media (max-width: 767px)');

    expect(desktop).toMatch(
      /\.blockList\s*\{[^}]*grid-template-columns:\s*repeat\(2,/
    );
    expect(desktop).toMatch(/\.blockWide\s*\{[^}]*grid-column:\s*1 \/ -1;/);
    expect(desktop).toMatch(
      /\.block\s*\{[^}]*grid-row:\s*span 2;[^}]*grid-template-rows:\s*subgrid;/
    );
    expect(mobile).toMatch(
      /\.blockList,[^}]*grid-template-columns:\s*minmax\(0, 1fr\);/
    );
  });

  it('only uses classes that the stylesheet defines', () => {
    const html = render([block('a', 2), block('b'), block('c', 3)]) + render([]);
    const used = [...html.matchAll(/class="([^"]+)"/g)]
      .flatMap((match) => match[1].split(' '))
      .filter((name) => name !== 'material-icons');

    expect(used).toContain('blockWide');
    for (const name of new Set(used)) {
      expect(css).toMatch(new RegExp(`\\.${name}\\b`));
    }
  });
});

describe('services in a block', () => {
  it.each([
    [1, 1],
    [2, 2],
    [3, 3],
    [4, 2],
    [5, 3],
    [6, 3],
  ])('puts %i services in a semantic list, with %i columns when wide', (count, columns) => {
    const html = render([block('a', count)]);

    expect(html.match(/<ul role="list" class="serviceList"/g)).toHaveLength(1);
    expect(html.match(/<li class="service">/g)).toHaveLength(count);
    expect(columnsOf(html)).toEqual([columns]);
  });

  it.each([
    [[4, 1], 'minmax(0, 2fr) minmax(0, 1fr)', [2, 1]],
    [[1, 4], 'minmax(0, 1fr) minmax(0, 2fr)', [1, 2]],
    [[2, 2], 'minmax(0, 1fr) minmax(0, 1fr)', [1, 1]],
    [[3, 3, 3], 'minmax(0, 2fr) minmax(0, 2fr)', [2, 2, 2]],
  ])('sizes the pair by its services: %j', (counts, pair, listColumns) => {
    const html = render(counts.map((n, i) => block(`b${i}`, n)));

    expect(html).toContain(`--pair-columns:${pair}`);
    expect(
      [...html.matchAll(/--pair-list-columns:(\d+)/g)].map((m) => Number(m[1]))
    ).toEqual(listColumns);
  });

  it('gives a lone block no pair widths', () => {
    expect(render([block('a', 4)])).not.toContain('--pair-columns');
  });

  it('puts one block per row, with two columns of services, on tablet', () => {
    const tablet = css.split('@media (max-width: 1023px)')[1].split('@media')[0];

    expect(tablet).toMatch(
      /\.blockList\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\);/
    );
    expect(tablet).toMatch(
      /\.block:not\(\.blockWide\) \.serviceList\s*\{[^}]*grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\);/
    );
  });

  it('centers a lone service, and in the pair also vertically', () => {
    expect(css).toMatch(
      /\.block:not\(\.blockWide\) \.serviceList:has\(> \.service:only-child\)\s*\{[^}]*align-content:\s*center;/
    );
    expect(css).toMatch(
      /\n\.service:only-child\s*\{[^}]*align-items:\s*center;[^}]*text-align:\s*center;/
    );
  });

  it('keeps the header and leaves out the list when there are no services', () => {
    const html = render([block('a', 0), block('b', 1)]);

    expect(textsOf(html, 'h3')).toEqual(['Bloque a', 'Bloque b']);
    expect(blocksOf(html)).toEqual(['half', 'half']);
    expect(html.match(/<ul/g)).toHaveLength(1);
  });

  it('shows icon, title and description, with the icon hidden from screen readers', () => {
    const html = render([block('a', 2), block('b', 1)]);

    for (const id of ['a-1', 'a-2', 'b-1']) {
      expect(html).toContain(
        '<div class="serviceIcon" aria-hidden="true">' +
          `<span class="material-icons">icono_${id}</span></div>`
      );
      expect(html).toMatch(
        new RegExp(`<h4[^>]*>Servicio ${id}</h4><p[^>]*>Descripción ${id}</p>`)
      );
    }
    expect(html).not.toContain('tabindex');
  });
});

describe('content', () => {
  it('reads serviceBlocks.listPublic, and nothing else', () => {
    render([]);

    expect(useQuery).toHaveBeenCalledTimes(1);
    expect(getFunctionName(useQuery.mock.calls[0][0])).toBe(
      'serviceBlocks:listPublic'
    );
  });

  it('changes when a title changes in the response', () => {
    const before = [block('a'), block('b'), block('c')];
    const after = before.map((item) =>
      item._id === 'b' ? { ...item, title: 'Otro título' } : item
    );

    expect(textsOf(render(before), 'h3')).toEqual([
      'Bloque a',
      'Bloque b',
      'Bloque c',
    ]);
    const html = render(after);
    expect(textsOf(html, 'h3')).toEqual(['Bloque a', 'Otro título', 'Bloque c']);
    expect(html).not.toContain('Bloque b');
  });

  it('changes when the order of blocks or services changes in the response', () => {
    const [a, b, c] = [block('a', 2), block('b'), block('c')];
    const reversed = { ...a, services: [...a.services].reverse() };
    const html = render([c, reversed, b]);

    expect(textsOf(html, 'h3')).toEqual(['Bloque c', 'Bloque a', 'Bloque b']);
    expect(textsOf(html, 'h4')).toEqual([
      'Servicio c-1',
      'Servicio a-2',
      'Servicio a-1',
      'Servicio b-1',
    ]);
    // "c" was full width and now shares the first row; "b" is the opposite.
    expect(blocksOf(html)).toEqual(['half', 'half', 'wide']);
  });

  it('shows no image, with or without imageUrl', () => {
    const html = render([block('a'), { ...block('b'), imageUrl: null }]);

    expect(html).not.toMatch(/<img|<picture|background-image|example\.com/);
  });

  it('shows the subtitle, and no empty paragraph when it is blank', () => {
    const html = render([block('a'), { ...block('b'), subtitle: '' }]);

    expect(html.match(/<p class="blockSubtitle">/g)).toHaveLength(1);
    expect(html).toContain('Subtítulo a');
  });

  it('goes h2, h3, h4, keeps the anchor and the intro text', () => {
    const html = render([block('a', 2), block('b', 1)]);

    expect([...html.matchAll(/<h([1-6])/g)].map((m) => m[1]).join('')).toBe(
      '234434'
    );
    expect(html).toMatch(/^<section id="servicios"/);
    expect(textsOf(html, 'p')[0]).toBe(
      'Diseñamos soluciones a medida para que cada organización pueda ' +
        'integrar el impacto social y ambiental en el corazón de su estrategia.'
    );
  });
});
