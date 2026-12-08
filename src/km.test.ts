import { describe, expect, it } from 'vitest';
import { auffaelligePunkte, kmAm, kmProJahr, kmProTag, kmVerlauf, kmVerlaufBereinigt, plausibilitaet, prognoseDatum } from './km';

const verlauf = kmVerlauf(
  [
    { datum: '2024-07-01', km: 10000 },
    { datum: '2025-07-01', km: 20000 },
  ],
  [{ id: 'a', datum: '2025-07-01', km: 20010, positionId: 'motoroel', aktion: 'R', teile: '', kosten: null, notiz: '', belege: [] }],
);

describe('km', () => {
  it('merges readings per day, keeping the highest', () => {
    expect(verlauf).toEqual([
      { datum: '2024-07-01', km: 10000 },
      { datum: '2025-07-01', km: 20010 },
    ]);
  });

  it('interpolates between readings', () => {
    const mitte = kmAm(verlauf, '2025-01-01')!;
    expect(mitte).toBeGreaterThan(15000);
    expect(mitte).toBeLessThan(15100);
    expect(kmAm(verlauf, '2023-01-01')).toBeNull();
  });

  it('splits driven km into calendar years', () => {
    const jahre = kmProJahr(verlauf);
    expect(jahre.map((j) => j.jahr)).toEqual([2024, 2025]);
    expect(jahre[0].km + jahre[1].km).toBe(10010);
    expect(jahre.every((j) => j.teilweise)).toBe(true);
  });

  it('averages km per day over the last 12 months', () => {
    const v = [
      { datum: '2020-01-01', km: 0 },
      { datum: '2025-01-01', km: 50000 },
      { datum: '2026-01-01', km: 53650 },
    ];
    expect(kmProTag(v)).toBeCloseTo(10, 5);
    expect(kmProTag([{ datum: '2026-01-01', km: 1 }])).toBeNull();
  });

  it('forecasts when a km limit is reached', () => {
    const v = [
      { datum: '2025-01-01', km: 10000 },
      { datum: '2026-01-01', km: 13650 },
    ];
    expect(prognoseDatum(v, 13650 + 100)).toBe('2026-01-11');
    expect(prognoseDatum(v, 5000)).toBe('2026-01-01');
  });

  it('flags readings that do not fit the others', () => {
    const andere = [
      { datum: '2025-09-10', km: 35024 },
      { datum: '2025-10-21', km: 35052 },
    ];
    const heute = '2026-12-08';
    expect(plausibilitaet(andere, { datum: '2026-05-01', km: 36000 }, heute)).toBeNull();
    expect(plausibilitaet(andere, { datum: '2026-05-01', km: 3600 }, heute)).toMatch(/schon 35.052 km/);
    expect(plausibilitaet(andere, { datum: '2025-10-01', km: 35100 }, heute)).toMatch(/erst 35.052 km/);
    expect(plausibilitaet(andere, { datum: '2025-10-22', km: 350520 }, heute)).toMatch(/pro Tag/);
    expect(plausibilitaet(andere, { datum: '2027-01-01', km: 36000 }, heute)).toMatch(/Zukunft/);
  });
});

describe('auffaelligePunkte', () => {
  it('flags only the typo, not the readings around it', () => {
    const p = [
      { datum: '2025-09-10', km: 35024 },
      { datum: '2025-10-21', km: 35052 },
      { datum: '2026-03-02', km: 350990 },
      { datum: '2026-06-01', km: 36500 },
      { datum: '2026-11-30', km: 37400 },
    ];
    expect([...auffaelligePunkte(p)]).toEqual([2]);
  });

  it('flags an impossible jump at the end', () => {
    const p = [
      { datum: '2025-09-10', km: 35024 },
      { datum: '2025-10-21', km: 350520 },
    ];
    expect([...auffaelligePunkte(p)]).toEqual([1]);
  });

  it('ignores flagged readings in the cleaned history', () => {
    const v = kmVerlaufBereinigt(
      [
        { datum: '2025-09-10', km: 35024 },
        { datum: '2026-03-02', km: 3599 },
        { datum: '2026-06-01', km: 36500 },
      ],
      [],
    );
    expect(v.map((x) => x.km)).toEqual([35024, 36500]);
  });
});
