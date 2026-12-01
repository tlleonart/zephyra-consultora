import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { getTeamMemberImage } from '@/lib/staticImages';

const APP = path.resolve(__dirname, '../..');

describe('static image fallbacks', () => {
  it('every mapped image exists in public/', () => {
    const source = fs.readFileSync(
      path.join(APP, 'src/lib/staticImages.ts'),
      'utf8'
    );
    const images = [...source.matchAll(/'(\/images\/[^']+)'/g)].map((m) => m[1]);

    expect(images.length).toBeGreaterThan(0);
    const missing = images.filter(
      (image) => !fs.existsSync(path.join(APP, 'public', image))
    );
    expect(missing).toEqual([]);
  });

  // TeamSection shows its icon placeholder when this returns null.
  it('a member with no mapped photo gets null, or their own uploaded photo', () => {
    expect(getTeamMemberImage('Persona Sin Foto', null)).toBeNull();
    expect(getTeamMemberImage('Persona Sin Foto', 'https://example.com/a.jpg')).toBe(
      'https://example.com/a.jpg'
    );
  });
});
