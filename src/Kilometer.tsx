import { useMemo, useRef, useState } from 'react';
import { auffaelligePunkte, kmProJahr, kmProTag, kmVerlaufBereinigt, plausibilitaet, type Jahr, type Punkt } from './km';
import type { Eintrag, KmStand } from './plan';

const kmFmt = (n: number) => Math.round(n).toLocaleString('de-DE') + ' km';
const datumFmt = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('de-DE');
const ms = (d: string) => Date.parse(d + 'T00:00:00Z');

const B = 640; // viewBox width
const H = 220; // viewBox height
const RAND = { links: 52, rechts: 12, oben: 12, unten: 26 };

function schoeneSkala(max: number, schritte = 4): number[] {
  if (max <= 0) return [0];
  const roh = max / schritte;
  const mag = 10 ** Math.floor(Math.log10(roh));
  const schritt = [1, 2, 2.5, 5, 10].map((f) => f * mag).find((s) => s >= roh)!;
  const werte: number[] = [];
  for (let v = 0; v <= max + schritt * 0.001; v += schritt) werte.push(v);
  if (werte[werte.length - 1] < max) werte.push(werte[werte.length - 1] + schritt);
  return werte;
}

const kurz = (n: number) => (n >= 1000 ? `${(n / 1000).toLocaleString('de-DE')} Tsd.` : String(n));

const heute = () => new Date().toISOString().slice(0, 10);
const kmLesen = (s: string) => Number(s.replace(/[.\s]/g, ''));

/** Date + km input with plausibility check (asks for confirmation if the value looks wrong). */
export function KmEingabe(props: {
  andere: Punkt[];
  startDatum?: string;
  startKm?: string;
  titel: string;
  className?: string;
  knopf?: string;
  placeholder?: string;
  onSpeichern: (k: KmStand) => Promise<void>;
  onAbbrechen?: () => void;
  onLoeschen?: () => Promise<void>;
}) {
  const [datum, setDatum] = useState(props.startDatum ?? heute());
  const [km, setKm] = useState(props.startKm ?? '');
  const [warnungBestaetigt, setWarnungBestaetigt] = useState(false);
  const [speichert, setSpeichert] = useState(false);
  const wert = kmLesen(km);
  const gueltig = !!datum && Number.isFinite(wert) && wert > 0;
  const warnung = gueltig ? plausibilitaet(props.andere, { datum, km: wert }) : null;

  return (
    <form
      className={`km-eingabe ${props.className ?? ''}`}
      onSubmit={async (e) => {
        e.preventDefault();
        if (!gueltig) return;
        if (warnung && !warnungBestaetigt) {
          setWarnungBestaetigt(true);
          return;
        }
        setSpeichert(true);
        try {
          await props.onSpeichern({ datum, km: wert });
          if (!props.startKm) {
            setKm('');
            setDatum(heute());
          }
        } finally {
          setSpeichert(false);
          setWarnungBestaetigt(false);
        }
      }}
    >
      <span className="km-eingabe-titel">{props.titel}</span>
      <div className="zeile">
        <input
          type="date"
          aria-label="Datum"
          className="datum"
          value={datum}
          max={heute()}
          required
          onChange={(e) => {
            setDatum(e.target.value);
            setWarnungBestaetigt(false);
          }}
        />
        <input
          aria-label="Km-Stand"
          inputMode="numeric"
          placeholder={props.placeholder ?? 'z. B. 45000'}
          value={km}
          onChange={(e) => {
            setKm(e.target.value);
            setWarnungBestaetigt(false);
          }}
        />
      </div>
      {warnung && <p className={`km-warnung${warnungBestaetigt ? ' bestaetigen' : ''}`}>⚠ {warnung}{warnungBestaetigt && ' Wirklich so speichern?'}</p>}
      <div className="zeile">
        <button className="primaer" disabled={speichert || !gueltig}>
          {speichert ? 'Speichert …' : warnungBestaetigt ? 'Trotzdem speichern' : (props.knopf ?? 'Speichern')}
        </button>
        {props.onAbbrechen && (
          <button type="button" onClick={props.onAbbrechen} disabled={speichert}>
            Abbrechen
          </button>
        )}
        {props.onLoeschen && (
          <button
            type="button"
            className="link gefahr"
            disabled={speichert}
            onClick={async () => {
              if (!confirm(`Km-Stand vom ${datumFmt(props.startDatum ?? datum)} löschen?`)) return;
              setSpeichert(true);
              try {
                await props.onLoeschen!();
              } finally {
                setSpeichert(false);
              }
            }}
          >
            Löschen
          </button>
        )}
      </div>
    </form>
  );
}

interface Messpunkt extends Punkt {
  key: string;
  quelle: 'erfasst' | 'wartung';
  stand?: KmStand;
  auchWartung?: boolean;
  warnung?: string | null;
}

/** All readings as a list: own km readings (editable) plus km from maintenance entries (read-only). */
function messpunkte(kmStaende: KmStand[], eintraege: Eintrag[]): Messpunkt[] {
  const wartung = new Map<string, Punkt>();
  for (const e of eintraege) if (e.datum && Number.isFinite(e.km) && e.km > 0) wartung.set(`${e.datum}|${e.km}`, { datum: e.datum, km: e.km });
  const liste: Messpunkt[] = kmStaende.map((k, i) => ({
    datum: k.datum,
    km: k.km,
    key: `k${k.zeile ?? i}`,
    quelle: 'erfasst',
    stand: k,
    auchWartung: wartung.delete(`${k.datum}|${k.km}`),
  }));
  for (const [key, p] of wartung) liste.push({ ...p, key: `w${key}`, quelle: 'wartung' });
  const raus = auffaelligePunkte(liste);
  const gut = liste.filter((_, i) => !raus.has(i));
  liste.forEach((p, i) => {
    if (raus.has(i)) p.warnung = plausibilitaet(gut, p) ?? 'Passt nicht zu den anderen Km-Ständen.';
  });
  return liste.sort((a, b) => b.datum.localeCompare(a.datum) || b.km - a.km);
}

export function Kilometer(props: {
  kmStaende: KmStand[];
  eintraege: Eintrag[];
  onNeu: (k: KmStand) => Promise<void>;
  onAendern: (alt: KmStand, neu: KmStand) => Promise<void>;
  onLoeschen: (alt: KmStand) => Promise<void>;
}) {
  const { kmStaende, eintraege } = props;
  const verlauf = useMemo(() => kmVerlaufBereinigt(kmStaende, eintraege), [kmStaende, eintraege]);
  const jahre = useMemo(() => kmProJahr(verlauf), [verlauf]);
  const punkte = useMemo(() => messpunkte(kmStaende, eintraege), [kmStaende, eintraege]);
  const [bearbeiten, setBearbeiten] = useState<string | null>(null);
  const [alle, setAlle] = useState(false);
  const proTag = kmProTag(verlauf);
  const auffaellig = punkte.filter((p) => p.warnung).length;
  const sichtbar = alle ? punkte : punkte.slice(0, 10);

  return (
    <>
      <h2>Kilometer</h2>
      {verlauf.length > 0 && (
        <div className="kennzahlen">
          <div className="karte kennzahl">
            <small>Aktuell</small>
            <strong>{kmFmt(verlauf[verlauf.length - 1].km)}</strong>
            <small>am {datumFmt(verlauf[verlauf.length - 1].datum)}</small>
          </div>
          <div className="karte kennzahl">
            <small>Ø pro Jahr</small>
            <strong>{proTag != null ? kmFmt(proTag * 365) : '–'}</strong>
            <small>letzte 12 Monate</small>
          </div>
        </div>
      )}

      <KmEingabe
        className="karte"
        titel="Km-Stand erfassen"
        andere={punkte}
        placeholder={verlauf.length ? String(verlauf[verlauf.length - 1].km) : undefined}
        onSpeichern={props.onNeu}
      />

      {verlauf.length >= 2 ? (
        <>
          <section className="karte diagramm">
            <h3>Km-Stand über die Zeit</h3>
            <Verlaufsdiagramm punkte={verlauf} />
          </section>

          <section className="karte diagramm">
            <h3>Gefahrene Km pro Jahr</h3>
            <Jahresdiagramm jahre={jahre} />
            {jahre.some((j) => j.teilweise) && <p className="klein">Heller: Jahr nur teilweise erfasst.</p>}
          </section>
        </>
      ) : (
        <p>Sobald mindestens zwei Km-Stände erfasst sind, siehst du hier den Verlauf.</p>
      )}

      <h2>Alle Km-Stände</h2>
      <p className="klein">
        Tippe auf einen Km-Stand, um Datum oder Km zu korrigieren oder ihn zu löschen. Km aus Wartungseinträgen zählen mit und lassen
        sich im Verlauf ändern.
      </p>
      {auffaellig > 0 && (
        <div className="hinweis">
          {auffaellig === 1 ? 'Ein Km-Stand passt' : `${auffaellig} Km-Stände passen`} nicht zu den anderen (markiert mit ⚠). Vielleicht ein
          Tippfehler? Für Diagramme, Durchschnitt und Prognosen werden sie ignoriert.
        </div>
      )}
      <ul className="liste km-liste">
        {sichtbar.map((p) =>
          bearbeiten === p.key && p.stand ? (
            <li key={p.key} className="karte">
              <KmEingabe
                titel="Km-Stand bearbeiten"
                andere={punkte.filter((q) => q !== p)}
                startDatum={p.datum}
                startKm={String(p.km)}
                onSpeichern={async (neu) => {
                  await props.onAendern(p.stand!, neu);
                  setBearbeiten(null);
                }}
                onLoeschen={async () => {
                  await props.onLoeschen(p.stand!);
                  setBearbeiten(null);
                }}
                onAbbrechen={() => setBearbeiten(null)}
              />
            </li>
          ) : (
            <li key={p.key} className={`karte km-punkt${p.warnung ? ' unplausibel' : ''}`}>
              <button
                className="km-punkt-knopf"
                disabled={!p.stand}
                onClick={() => setBearbeiten(p.key)}
                aria-label={p.stand ? `Km-Stand vom ${datumFmt(p.datum)} bearbeiten` : undefined}
              >
                <span className="titel">
                  <strong>{kmFmt(p.km)}</strong>
                  <small>
                    {datumFmt(p.datum)}
                    {p.quelle === 'wartung' ? ' · aus Wartungseintrag' : p.auchWartung ? ' · auch im Wartungseintrag' : ''}
                  </small>
                  {p.warnung && <small className="km-warnung">⚠ {p.warnung}</small>}
                </span>
                {p.stand && <span className="bearbeiten-hinweis">Bearbeiten</span>}
              </button>
            </li>
          ),
        )}
      </ul>
      {punkte.length > 10 && (
        <button className="link" onClick={() => setAlle(!alle)}>
          {alle ? 'Weniger anzeigen' : `Alle ${punkte.length} anzeigen`}
        </button>
      )}
    </>
  );
}

function useHover() {
  const ref = useRef<SVGSVGElement>(null);
  const zuX = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    return ((clientX - r.left) / r.width) * B;
  };
  return { ref, zuX };
}

function Verlaufsdiagramm({ punkte }: { punkte: Punkt[] }) {
  const { ref, zuX } = useHover();
  const [aktiv, setAktiv] = useState<number | null>(null);

  const t0 = ms(punkte[0].datum);
  const t1 = ms(punkte[punkte.length - 1].datum);
  const skala = schoeneSkala(punkte[punkte.length - 1].km);
  const yMax = skala[skala.length - 1];
  const x = (d: string) => RAND.links + ((ms(d) - t0) / (t1 - t0 || 1)) * (B - RAND.links - RAND.rechts);
  const y = (km: number) => H - RAND.unten - (km / yMax) * (H - RAND.oben - RAND.unten);

  const jahrTicks: number[] = [];
  for (let j = new Date(t0).getUTCFullYear() + 1; j <= new Date(t1).getUTCFullYear(); j++) jahrTicks.push(j);
  const jahrSchritt = Math.ceil(jahrTicks.length / 7);

  const pfad = punkte.map((p, i) => `${i ? 'L' : 'M'}${x(p.datum).toFixed(1)},${y(p.km).toFixed(1)}`).join(' ');
  const p = aktiv != null ? punkte[aktiv] : null;

  return (
    <div className="diagramm-flaeche">
      <svg
        ref={ref}
        viewBox={`0 0 ${B} ${H}`}
        role="img"
        aria-label={`Km-Stand von ${kmFmt(punkte[0].km)} bis ${kmFmt(punkte[punkte.length - 1].km)}`}
        onPointerMove={(e) => {
          const px = zuX(e.clientX);
          let best = 0;
          punkte.forEach((q, i) => {
            if (Math.abs(x(q.datum) - px) < Math.abs(x(punkte[best].datum) - px)) best = i;
          });
          setAktiv(best);
        }}
        onPointerLeave={() => setAktiv(null)}
      >
        {skala.map((v) => (
          <g key={v}>
            <line className="gitter" x1={RAND.links} x2={B - RAND.rechts} y1={y(v)} y2={y(v)} />
            <text className="achse" x={RAND.links - 6} y={y(v)} dy="0.32em" textAnchor="end">
              {kurz(v)}
            </text>
          </g>
        ))}
        {jahrTicks
          .filter((_, i) => i % jahrSchritt === 0)
          .map((j) => (
            <text key={j} className="achse" x={x(`${j}-01-01`)} y={H - 6} textAnchor="middle">
              {j}
            </text>
          ))}
        <path className="linie" d={pfad} />
        {punkte.map((q, i) => (
          <circle key={q.datum} className={`marker${i === aktiv ? ' aktiv' : ''}`} cx={x(q.datum)} cy={y(q.km)} r={i === aktiv ? 5 : 3} />
        ))}
        {p && <line className="fadenkreuz" x1={x(p.datum)} x2={x(p.datum)} y1={RAND.oben} y2={H - RAND.unten} />}
      </svg>
      {p && (
        <div className="tooltip" style={{ left: `${Math.min(88, Math.max(12, (x(p.datum) / B) * 100))}%` }}>
          <strong>{kmFmt(p.km)}</strong>
          <small>{datumFmt(p.datum)}</small>
        </div>
      )}
    </div>
  );
}

function Jahresdiagramm({ jahre }: { jahre: Jahr[] }) {
  const [aktiv, setAktiv] = useState<number | null>(null);
  const skala = schoeneSkala(Math.max(...jahre.map((j) => j.km), 1));
  const yMax = skala[skala.length - 1];
  const breite = (B - RAND.links - RAND.rechts) / jahre.length;
  const balken = Math.min(48, breite - 2);
  const y = (km: number) => H - RAND.unten - (km / yMax) * (H - RAND.oben - RAND.unten);
  const j = aktiv != null ? jahre[aktiv] : null;
  const cx = (i: number) => RAND.links + breite * i + breite / 2;

  return (
    <div className="diagramm-flaeche">
      <svg viewBox={`0 0 ${B} ${H}`} role="img" aria-label="Gefahrene Kilometer pro Kalenderjahr" onPointerLeave={() => setAktiv(null)}>
        {skala.map((v) => (
          <g key={v}>
            <line className="gitter" x1={RAND.links} x2={B - RAND.rechts} y1={y(v)} y2={y(v)} />
            <text className="achse" x={RAND.links - 6} y={y(v)} dy="0.32em" textAnchor="end">
              {kurz(v)}
            </text>
          </g>
        ))}
        {jahre.map((jj, i) => {
          const hoehe = Math.max(0, y(0) - y(jj.km));
          const r = Math.min(4, hoehe / 2);
          const x0 = cx(i) - balken / 2;
          const top = y(jj.km);
          // rounded top, square base
          const d = `M${x0},${y(0)} V${top + r} Q${x0},${top} ${x0 + r},${top} H${x0 + balken - r} Q${x0 + balken},${top} ${x0 + balken},${top + r} V${y(0)} Z`;
          return (
            <g key={jj.jahr} onPointerEnter={() => setAktiv(i)} onClick={() => setAktiv(i)}>
              <rect x={cx(i) - breite / 2} y={RAND.oben} width={breite} height={H - RAND.oben - RAND.unten} fill="transparent" />
              <path className={`balken${jj.teilweise ? ' teilweise' : ''}${i === aktiv ? ' aktiv' : ''}`} d={d} />
              {(jahre.length <= 10 || i % 2 === 0) && (
                <text className="achse" x={cx(i)} y={H - 6} textAnchor="middle">
                  {jj.jahr}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {j && (
        <div className="tooltip" style={{ left: `${Math.min(88, Math.max(12, (cx(aktiv!) / B) * 100))}%` }}>
          <strong>{kmFmt(j.km)}</strong>
          <small>
            {j.jahr}
            {j.teilweise ? ' (teilweise)' : ''}
          </small>
        </div>
      )}
    </div>
  );
}
