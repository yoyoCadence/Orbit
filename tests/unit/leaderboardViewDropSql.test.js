import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// PRO-014E3: the behavioural proof lives in tests/database/pro014e3.test.sql. This
// contract keeps the migration text to what it is for: drop the old view, nothing else,
// and never drop what depends on it.

const dir = new URL('../../pwa/db/', import.meta.url);
const read = name => readFileSync(new URL(name, dir), 'utf8');
const strip = sql => sql.replace(/--.*$/gm, '').replace(/\s+/g, ' ').trim();

describe('PRO-014E3 drop leaderboard_view migration', () => {
  it('only drops the view, repeatably and without CASCADE', () => {
    expect(strip(read('022_drop_leaderboard_view.sql'))).toBe('DROP VIEW IF EXISTS public.leaderboard_view;');
  });

  it('is the only 022 and comes after every migration that creates or changes the view', () => {
    const names = readdirSync(dir).filter(name => /^\d{3}_.*\.sql$/.test(name)).sort();
    expect(names.filter(name => name.startsWith('022_'))).toEqual(['022_drop_leaderboard_view.sql']);
    const touching = names.filter(name => name !== '022_drop_leaderboard_view.sql' && /leaderboard_view/.test(strip(read(name))));
    expect(touching).toEqual([
      '005_leaderboard.sql', '010_leaderboard_avatars.sql', '015_leaderboard_view_grants.sql', '018_leaderboard_display_name.sql',
    ]);
  });

  it('no app code reads the view any more (comments aside)', () => {
    const root = new URL('../../pwa/js/', import.meta.url);
    const files = readdirSync(root, { recursive: true }).filter(name => String(name).endsWith('.js'));
    expect(files.length).toBeGreaterThan(50);
    for (const file of files) {
      const code = readFileSync(new URL(String(file), root), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      expect(code, String(file)).not.toMatch(/leaderboard_view/);
    }
  });
});
