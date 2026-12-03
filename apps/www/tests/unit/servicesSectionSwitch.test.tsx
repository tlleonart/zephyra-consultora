/**
 * The new Services design is closed by default: only an environment with
 * NEXT_PUBLIC_SERVICES_REDESIGN=1 (the staging project) shows it. Production
 * keeps the previous design until the client approves the new one.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

const useQuery = vi.hoisted(() => vi.fn());
vi.mock('convex/react', () => ({ useQuery }));
vi.mock('next/image', () => ({ default: () => null }));

import { ServicesSection } from '@/components/public/ServicesSection';

const blocks = [
  {
    _id: 'a',
    title: 'Bloque a',
    subtitle: 'Subtítulo a',
    imageUrl: null,
    services: [
      { _id: 's', title: 'Servicio s', description: 'Descripción s', iconName: 'eco' },
    ],
  },
];

const render = () => {
  useQuery.mockReturnValue(blocks);
  return renderToStaticMarkup(<ServicesSection />);
};

// Classes that exist only in one of the two stylesheets.
const PREVIOUS = /class="[^"]*_servicesGrid_/;
const NEW = /class="[^"]*_serviceList_/;

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('Services design switch', () => {
  it.each([[undefined], [''], ['0'], ['true'], ['nuevo']])(
    'shows the previous design when the variable is %j',
    (value) => {
      vi.stubEnv('NEXT_PUBLIC_SERVICES_REDESIGN', value as string | undefined);
      const html = render();

      expect(html).toMatch(PREVIOUS);
      expect(html).not.toMatch(NEW);
      expect(html).toContain('Servicio s');
    }
  );

  it('shows the new design only with the variable set to 1', () => {
    vi.stubEnv('NEXT_PUBLIC_SERVICES_REDESIGN', '1');
    const html = render();

    expect(html).toMatch(NEW);
    expect(html).not.toMatch(PREVIOUS);
    expect(html).toContain('Servicio s');
  });
});
