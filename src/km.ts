import type { Eintrag, KmStand } from './plan';

export interface Punkt {
  datum: string;
  km: number;
}

/** All known odometer readings (km log + maintenance entries), one per day, sorted by date. */
export function kmVerlauf(kmStaende: KmStand[], eintraege: Eintrag[]): Punkt[] {
  const proTag = new Map<string, number>();
  for (const p of [...kmStaende, ...eintraege]) {
    if (!p.datum || !Number.isFinite(p.km)) continue;
    proTag.set(p.datum, Math.max(proTag.get(p.datum) ?? 0, p.km));
  }
  return [...proTag.entries()].map(([datum, km]) => ({ datum, km })).sort((a, b) => a.datum.localeCompare(b.datum));
}

const ms = (d: string) => Date.parse(d + 'T00:00:00Z');

/** Odometer at a given date by linear interpolation between readings (null outside the known range). */
export function kmAm(verlauf: Punkt[], datum: string): number | null {
  if (!verlauf.length) return null;
  const t = ms(datum);
  if (t < ms(verlauf[0].datum) || t > ms(verlauf[verlauf.length - 1].datum)) return null;
  for (let i = 1; i < verlauf.length; i++) {
    const a = verlauf[i - 1];
    const b = verlauf[i];
    if (t <= ms(b.datum)) {
      const span = ms(b.datum) - ms(a.datum);
      return span === 0 ? b.km : a.km + ((b.km - a.km) * (t - ms(a.datum))) / span;
    }
  }
  return verlauf[verlauf.length - 1].km;
}

export interface Jahr {
  jahr: number;
  km: number;
  /** true if the year is only partly covered by readings (first/current year) */
  teilweise: boolean;
}

/** Kilometres driven per calendar year, readings interpolated at year boundaries. */
export function kmProJahr(verlauf: Punkt[]): Jahr[] {
  if (verlauf.length < 2) return [];
  const erst = verlauf[0].datum;
  const letzt = verlauf[verlauf.length - 1].datum;
  const von = Number(erst.slice(0, 4));
  const bis = Number(letzt.slice(0, 4));
  const jahre: Jahr[] = [];
  for (let j = von; j <= bis; j++) {
    const start = `${j}-01-01` < erst ? erst : `${j}-01-01`;
    const ende = `${j + 1}-01-01` > letzt ? letzt : `${j + 1}-01-01`;
    const a = kmAm(verlauf, start);
    const b = kmAm(verlauf, ende);
    if (a == null || b == null) continue;
    jahre.push({ jahr: j, km: Math.max(0, Math.round(b - a)), teilweise: start !== `${j}-01-01` || ende !== `${j + 1}-01-01` });
  }
  return jahre;
}

const TAG = 86_400_000;

/** Whole days between two YYYY-MM-DD dates (b - a). */
export const tageZwischen = (a: string, b: string) => Math.round((ms(b) - ms(a)) / TAG);

export function plusTage(datum: string, tage: number): string {
  return new Date(ms(datum) + Math.round(tage) * TAG).toISOString().slice(0, 10);
}

/**
 * Average km per day, taken over the last `fensterTage` days of readings
 * (or over everything if the history is shorter). null with fewer than two readings.
 */
export function kmProTag(verlauf: Punkt[], fensterTage = 365): number | null {
  if (verlauf.length < 2) return null;
  const letzt = verlauf[verlauf.length - 1];
  const start = plusTage(letzt.datum, -fensterTage);
  const von = start > verlauf[0].datum ? start : verlauf[0].datum;
  const kmVon = kmAm(verlauf, von);
  const tage = tageZwischen(von, letzt.datum);
  if (kmVon == null || tage <= 0) return null;
  return Math.max(0, (letzt.km - kmVon) / tage);
}

/** Estimated date at which `zielKm` is reached, based on the recent average. */
export function prognoseDatum(verlauf: Punkt[], zielKm: number): string | null {
  const rate = kmProTag(verlauf);
  if (!rate || !verlauf.length) return null;
  const letzt = verlauf[verlauf.length - 1];
  if (zielKm <= letzt.km) return letzt.datum;
  const tage = (zielKm - letzt.km) / rate;
  if (tage > 365 * 30) return null;
  return plusTage(letzt.datum, tage);
}

/**
 * Checks a new or edited reading against all other readings: the odometer must not
 * be lower than an earlier reading or higher than a later one. Returns a warning or null.
 */
export function plausibilitaet(andere: Punkt[], kandidat: Punkt, heute = heuteISO()): string | null {
  const vorher = andere.filter((p) => p.datum < kandidat.datum && p.km > kandidat.km).sort((a, b) => b.km - a.km)[0];
  if (vorher) return `Am ${datumDE(vorher.datum)} waren es schon ${kmDE(vorher.km)}, also mehr als ${kmDE(kandidat.km)}.`;
  const nachher = andere.filter((p) => p.datum > kandidat.datum && p.km < kandidat.km).sort((a, b) => a.km - b.km)[0];
  if (nachher) return `Am ${datumDE(nachher.datum)} waren es erst ${kmDE(nachher.km)}, also weniger als ${kmDE(kandidat.km)}.`;
  const davor = andere.filter((p) => p.datum < kandidat.datum).sort((a, b) => b.datum.localeCompare(a.datum))[0];
  if (davor) {
    const proTag = (kandidat.km - davor.km) / Math.max(1, tageZwischen(davor.datum, kandidat.datum));
    if (proTag > MAX_KM_PRO_TAG)
      return `Seit ${datumDE(davor.datum)} (${kmDE(davor.km)}) wären das ${kmDE(proTag)} pro Tag.`;
  }
  if (kandidat.datum > heute) return 'Das Datum liegt in der Zukunft.';
  return null;
}

/** More than this per day is almost certainly a typo. */
export const MAX_KM_PRO_TAG = 1500;

const datumDE = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString('de-DE', { timeZone: 'UTC' });
const kmDE = (n: number) => Math.round(n).toLocaleString('de-DE') + ' km';
const heuteISO = () => new Date().toISOString().slice(0, 10);

const widerspricht = (a: Punkt, b: Punkt) => (a.datum < b.datum && a.km > b.km) || (a.datum > b.datum && a.km < b.km);

/**
 * Finds readings that are probably typos: repeatedly drops the reading that contradicts the
 * most others (odometer going backwards; on a tie the newest), then drops readings with an impossible jump since the
 * previous one. Returns the indices of the suspicious readings.
 */
export function auffaelligePunkte(punkte: Punkt[]): Set<number> {
  const raus = new Set<number>();
  for (;;) {
    const zaehler = punkte.map((p, i) =>
      raus.has(i) ? 0 : punkte.reduce((n, q, j) => n + (j !== i && !raus.has(j) && widerspricht(p, q) ? 1 : 0), 0),
    );
    const max = Math.max(0, ...zaehler);
    if (max === 0) break;
    // On a tie the newer reading is the more likely typo (it was entered last)
    let wahl = -1;
    zaehler.forEach((z, i) => {
      if (z === max && (wahl < 0 || punkte[i].datum > punkte[wahl].datum)) wahl = i;
    });
    raus.add(wahl);
  }
  const rest = punkte.map((p, i) => ({ p, i })).filter(({ i }) => !raus.has(i)).sort((a, b) => a.p.datum.localeCompare(b.p.datum));
  let davor: Punkt | null = null;
  for (const { p, i } of rest) {
    if (davor && (p.km - davor.km) / Math.max(1, tageZwischen(davor.datum, p.datum)) > MAX_KM_PRO_TAG) raus.add(i);
    else davor = p;
  }
  return raus;
}

/** The km history without suspicious readings (used for charts, averages and forecasts). */
export function kmVerlaufBereinigt(kmStaende: KmStand[], eintraege: Eintrag[]): Punkt[] {
  const roh: Punkt[] = [...kmStaende, ...eintraege].filter((p) => p.datum && Number.isFinite(p.km) && p.km > 0);
  const raus = auffaelligePunkte(roh);
  return kmVerlauf(roh.filter((_, i) => !raus.has(i)), []);
}
