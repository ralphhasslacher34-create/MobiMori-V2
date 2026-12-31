/*
 * MobiMory Konto-Dienst (Schritt 13a seit 2.0.64, Abgleich und Sicherung 13b seit 2.0.65)
 *
 * Ein Cloudflare-Worker mit D1-Datenbank. Er kann:
 *   - Konto anlegen mit E-Mail + Passwort (die Adresse wird per Code bestätigt)
 *   - Anmelden mit E-Mail + Passwort
 *   - Anmelden mit E-Mail + Code (ohne Passwort; legt bei der ersten Anmeldung das Konto an)
 *   - Passwort setzen oder ändern, abmelden, Konto löschen
 * Jeder Nutzer bekommt beim ersten Bestätigen einen eigenen Datenraum.
 *
 * Alles liegt in dieser einen Datei, damit man sie im Cloudflare-Dashboard einfügen kann.
 * Die Einrichtung steht in server/EINRICHTUNG.md. Die Tabellen stehen in server/schema.sql.
 *
 * Nötig im Worker (siehe EINRICHTUNG.md):
 *   Bindung  DB                    die D1-Datenbank (Jurisdiktion EU, nur beim Anlegen einstellbar)
 *   Geheimnis PASSWORT_PEPPER       mindestens 32 zufällige Zeichen; geht es verloren, passt kein Passwort mehr
 *   Variable ERLAUBTE_URSPRUENGE    Adresse(n) der App, durch Komma getrennt, ohne Pfad
 * Für den echten Dienst zusätzlich:
 *   Bindung  EMAIL + Variable ABSENDER   Cloudflare Email Service (eigene Domain nötig)
 * Nur für einen Test-Dienst mit eigener Test-Datenbank:
 *   Variable ENTWICKLUNG = 1       der Code wird in der Antwort mitgeschickt statt per E-Mail.
 *                                  NIEMALS im echten Dienst setzen.
 *
 * 13b: Abgleich zwischen Geräten (nur die festgelegten Datenarten, ohne lokale Angaben wie Notizen) und verschlüsselte Sicherung
 *      (der Dienst speichert nur Bytes, die er nicht lesen kann). Dafür sind sechs weitere Tabellen nötig (schema.sql, ab „13b“).
 * 13d: Dateien (Fotos, Scans, Dokumente) liegen in Cloudflare R2 (Bindung DATEN, Jurisdiktion EU), die Angaben dazu stehen im Abgleich. Scans von
 *      Nachweisen kommen mit dem Schlüsselwort des Nutzers verschlüsselt an, der Dienst sieht nur Bytes. Eine weitere Tabelle „datei“ (schema.sql, ab „13d“).
 * 13c: Freigaben je Fahrzeug und Zeitraum (nur lesen, höchstens 12 Monate, Einladung per Code an die E-Mail-Adresse des Gastes) und die Kontroll-Freigabe
 *      per Code (ohne Konto, nur Papiere und Prüfergebnis, höchstens 7 Tage). Die Rechte werden bei jeder Anfrage auf dem Server geprüft. Zwei weitere
 *      Tabellen „freigabe“ und „kontrolle“ (schema.sql, ab „13c“).
 * 13h: Alarm-Nachrichten (Push und E-Mail) an die angemeldeten Geräte, Tabelle push_ziel (seit 2.0.120)
 * 13t: Warnung, wenn ein Wachgerät verstummt, Ladestrom weg, Akku niedrig (seit 2.0.148). Tabelle wache_leben (13t.sql).
 * 13v: Kontroll-Code mit Auswahl der Dokumente und einer verschlüsselten Beilage (seit 2.0.169). Eine Tabelle „kontrolle_auswahl“ (13v.sql).
 * 13u: Warnungen nennen Fahrzeug und Gerät, Alarm nennt die Richtung, Meldung nach Beenden aus der Ferne (seit 2.0.149). Nie ein Standort.
 *      Namen stehen nur während der Wache in wache_leben.namen (13u.sql).
 * 13i: Fahrzeug wiederfinden (seit 2.0.132). Nach einem Alarm meldet das wachende Gerät alle 30 Sekunden seine Position als Block, der auf dem Gerät
 *      mit dem Schlüsselwort verschlüsselt ist (der Dienst kann ihn nicht lesen). Je Gerät gibt es nur den letzten Block. Beim Beenden wird er geleert,
 *      nach sieben Tagen wird die Zeile gelöscht. Tabelle wache_lage (13i.sql).
 * 13p (seit 2.0.144): Leihtarif (10 € für 3 Monate, höchstens 2 in 9 Monaten je E-Mail), Plätze für geliehene Fahrzeuge, Leihen nur mit
 *   Mittel, Voll oder Leihtarif, Checks beim Leiher zählen beim Leiher, Erinnerungen 7 und 3 Tage vor Ablauf. SQL: 13p.sql (Tabellen leihtarif, leih_nutzung).
 * 13o (seit 2.0.143, Verleih neu): Leihen heißt immer nutzen, ein Code für mehrere Fahrzeuge, Fahrzeug nachtragen, keine Gäste-Grenze,
 *      kein zweiter Verleih desselben Fahrzeugs in derselben Zeit. Keine SQL-Zeile.
 * 13n (seit 2.0.142): POST /geteilt/staende. Betriebsstunden und Kilometer des Leihers gehen ins Fahrzeug des Besitzers. Keine SQL-Zeile.
 * 13m: Geliehenes Fahrzeug vollständig (Komponenten), Fixkosten-Anteil, Ersatzteilkosten, Reisekosten des Leihers nicht mehr ins Fahrzeug, Ausnahmen auch beim Kontroll-Code des Gastes (seit 2.0.140). Keine SQL-Zeile.
 * 13l: Person über Bord gibt zusätzlich die Bootsart weiter, für den Funktext auf dem zweiten Gerät (seit 2.0.138). Keine SQL-Zeile.
 * 13k: „Notruf abgesetzt“ nimmt die Uhrzeit vom Gerät an, auch für Alarme, die ohne Internet über den QR-Code weitergegeben wurden (seit 2.0.137). Keine SQL-Zeile.
 * 13j: Person über Bord an die anderen Geräte (seit 2.0.134), für alle Stufen. Das auslösende Gerät meldet Bootsname, Rufzeichen, MMSI, ATIS, Zeit,
 *      Position und Personenzahl. Diese Angaben sind NICHT mit dem Schlüsselwort verschlüsselt, damit jedes angemeldete Gerät den Notruf sofort zeigen kann.
 *      Beim Beenden werden sie geleert, nach zwei Tagen wird die Zeile gelöscht. Tabelle mob_lage (13j.sql).
 * 13g: Lesedienst für Smart Capture (Google Cloud Vision, EU-Adresse): Foto rein, Text mit Positionen raus, nichts gespeichert, nur gezählt (Tabelle lese_nutzung).
 *      Secret GOOGLE_VISION_KEY im Worker.
 * 13e: Stufen (Basic, Testwoche, Mittel, Voll, Entwickler ohne Grenzen) mit Grenzen für Geräte und Online-Checks. Die Online-Checks gehen über diesen Dienst: Er prüft Anmeldung,
 *      Stufe und Kontingent, zählt, reicht die Anfrage an den Recherche-Dienst weiter und speichert das Ergebnis (Check-Datenbank). Eine Testwoche je
 *      bestätigter E-Mail-Adresse. Vier weitere Tabellen (schema.sql, ab „13e“). Nötig dafür: Variable RECHERCHE_URL und Geheimnis RECHERCHE_TOKEN.
 * 13e-3 (seit 2.0.71): Kosten-Wächter. Alle 15 Minuten (Cron-Auslöser in wrangler-konto.jsonc) prüft der Dienst, ob die Kosten der Testwochen im Verhältnis
 *      zu den Einnahmen zu hoch werden oder ob zu viele neue Testwochen entstehen, und schickt dann höchstens eine Mail pro Stunde (nur Zahlen, keine Namen).
 *      Eine weitere Tabelle „waechter_stand“ (schema.sql, 13e-3.sql). Nötig dafür: Variable WAECHTER_EMAIL (Empfänger). Alle Schwellen und Preise sind
 *      Variablen mit Standardwerten (siehe „Kosten-Wächter“ weiter unten).
 * 13f-1 (seit 2.0.74, Bau B Verleih): Gäste gibt es ab der Stufe Mittel (und in der Testwoche, die auf Mittel-Niveau läuft); Anzahl Gäste = Geräte der Stufe minus eigene Geräte (Mittel 4, Voll 10, kein eigener Deckel);
 *      der Halter bestätigt bei jeder Einladung, dass er den Nachweis der Person gesehen hat (Art und „gültig bis“, kein Scan). Drei neue Spalten in „freigabe“ (13f-1.sql).
 * 13f-2 (seit 2.0.75, Bau 1 Mitnutzung): Eine Freigabe hat Rechte („lesen“ oder „mitnutzen“). Mit „mitnutzen“ erfasst der Gast Kilometer, Fahrzeugkosten (nicht Fixkosten) und Störungen
 *      im Fahrzeug des Besitzers (mit Namen des Gastes) und erzeugt Kontroll-Codes. Dokumente lassen sich je Freigabe ausnehmen. Drei neue Spalten in „freigabe“ (13f-2.sql).
 * 13f-3 (seit 2.0.76, Bau 2 Störung): Meldet ein Gast mit „mitnutzen“ eine Störung, bekommt der Besitzer eine Info-Mail (nur zur Information, ohne Antwortfunktion, höchstens 5 je Freigabe und Stunde).
 *      Der Gast sieht dazu die früheren Störungen und Arbeiten des Fahrzeugs (nur Texte, keine Beträge), damit die App ähnliche frühere Fälle zeigen kann. Keine neue SQL-Zeile.
 * 13f-4 (seit 2.0.79, Bau 3 Planung): Zwei Zeiträume je Freigabe. Ab „plan_ab“ sieht der Gast das Fahrzeug, plant und macht Reisechecks (sie zählen zum Kontingent des Besitzers),
 *      trägt aber nichts im Fahrzeug ein. Erst ab „ab_am“ gelten seine Rechte (13f-2). Eine neue Spalte in „freigabe“ (13f-4.sql).
 * 13f-8 (seit 2.0.83, Bau 2 Gutscheincodes): Codes beim Bezahlen (PayPal und Überweisung). Rabatt 1 bis 25 % nur für Neukunden beim ersten Kauf (Code für viele mit Obergrenze oder persönlich),
 *      oder genau 100 % als persönlicher Code (Grenze 1): schaltet Mittel oder Voll für 1 bis 12 Monate ohne Zahlung frei, PayPal wird dann nicht aufgerufen. Jeder Code hat ein Ablaufdatum.
 *      Nur Admins legen Codes an (POST /gutschein/anlegen, GET /gutschein/liste, POST /gutschein/loeschen). Kunden: POST /gutschein/pruefen, POST /gutschein/einloesen.
 *      Zwei neue Tabellen und vier neue Spalten (13f-8.sql). Der Beleg weist den Rabatt als eigene Zeile aus.
 * 13f-9 (seit 2.0.84): Beim Anlegen eines Codes kann der Admin eine E-Mail-Adresse des Empfängers eintragen (Feld „empfaenger“, freiwillig). Persönlicher Code (Grenze 1): Mail an die Person,
 *      die ihn einlösen soll. Code für viele (Grenze über 1): Mail an den, der ihn verteilt. Die Adresse wird nicht gespeichert. Die Antwort meldet „mail“ (true oder false);
 *      der Code ist auch ohne Mail angelegt. Keine neue SQL-Zeile.
 * 13f-10 (seit 2.0.88, Routenplanung): POST /route/planen. Der Dienst prüft Anmeldung und Stufe, zählt die Route (eigene Zahl, getrennt von den Online-Checks: Testwoche 50, Mittel 500, Voll 5000 im Jahr,
 *      Nachkauf 100 Routen für 9,99 €), ruft HERE Routing v8 (Truck) mit den Maßen und Gewichten des Fahrzeugs auf und gibt Punkte, Länge, Dauer und Warnungen zurück. Der HERE-Schlüssel
 *      (Secret HERE_SCHLUESSEL) bleibt im Dienst. Schlägt HERE fehl oder findet keine Route, wird nicht gezählt. Zwei neue Tabellen (13f-10.sql: route_nutzung, route_extra).
 * 13f-11 (seit 2.0.94, Verwaltung): GET /verwaltung/statistik (Konten insgesamt, davon Test, Mittel, Voll; Admin und Entwickler) und Zahlungseingänge buchen und freischalten in der App
 *      (/verwaltung/bestellungen, /bestaetigen, /direkt, /loeschen; nur Admins, mit der Anmeldung der App). Die Seite /freischalten mit Passwort bleibt. Keine neue SQL-Zeile.
 * 13e-5 (seit 2.0.73): Rollen-Tabelle „rolle“ (E-Mail, Name, Funktion Admin oder Entwickler). Die App erkennt daran den Bereich „Nur für Entwickler“;
 *      die Tabelle ändern nur Admins (GET /rolle/liste, POST /rolle/setzen, POST /rolle/entfernen). Eine SQL-Zeile (13e-5.sql), dazu der erste Admin von Hand.
 * 13e-4 (seit 2.0.72): Bezahlung. Zwei Wege: PayPal (der Dienst legt die Bestellung bei PayPal an, nach dem Bezahlen schließt er sie ab und schaltet sofort frei)
 *      und Überweisung (Bestellung mit Verwendungszweck, der Betreiber schaltet nach Geldeingang auf der Seite /freischalten frei). Nur Jahreszahlung
 *      (Mittel, Voll), kein Abo, dazu Blöcke zu 5 zusätzlichen Online-Recherchen. Je Zahlung ein Beleg per Mail. Erinnerung 30 und 7 Tage vor dem Ablauf.
 *      Sechs weitere Tabellen (schema.sql, 13e-4.sql). Variablen und Geheimnisse siehe server/EINRICHTUNG.md (PAYPAL_*, UEBERWEISUNG_*, FREISCHALT_TOKEN, BELEG_*).
 * 14y (seit 2.0.218): GET /verwaltung/nutzer: Liste der Anmelde-E-Mail-Adressen, nur für Administratoren. Keine neue SQL-Zeile.
 * 14z (seit 2.0.219): Länderdaten (GET /laender/stand, /laender/teil), Meldungen zur Karte (/karten/…) und Schleusenzeiten ohne Konto-Bezug.
 *      Zwei neue Tabellen „karten_meldung“ und „schleusen_zeit“ (schema.sql, 14z.sql).
 * 15c (seit 2.0.224): POST /route/planen nimmt „tempo“, „verkehr“ und „alternativen“. POST /route/verkehr und /route/verkehr/nehmen (Live-Verkehr, nur Admin und Entwickler).
 *      POST /wache/ort und GET /wache/orte (Standort bei laufender Wache, verschlüsselt). Kein neues SQL.
 * 15b (seit 2.0.223): Routen mal 5 (Testwoche 50, Mittel 500, Voll 5000, Leiher und Chartertarif 500), Kaufpaket 500 Routen (Kennung bleibt „route100“),
 *      „meiden.schotter“ (unbefestigte Wege), Bremse 20 Routen je 10 Minuten. Kein neues SQL.
 * 15a (seit 2.0.222): POST /route/planen nimmt zusätzlich „modus: pkw“ (PKW-Rechnung mit den Maßen, bis 4250 kg), „meiden“ (ohne Maut, Autobahn, Fähre, Umweltzonen)
 *      und „hinweise“ (Abbiegehinweise, „sprache“ de oder en). Kein neues SQL, kein zusätzliches Kontingent.
 * 14x (seit 2.0.214): Kartenabfrage mit fünf Servern (lz4 und z von overpass-api.de zuerst).
 * 14w (seit 2.0.213): Bei einer Fehlerseite des Kartenservers steht der Fehlersatz (Feld „remark“ oder Fehlerabsatz) in der Meldung, nicht mehr der Kopf der Seite.
 * 14v (seit 2.0.212): Kommt vom Kartenserver eine Fehlerseite statt Daten, steht ihr Text in der Fehlermeldung.
 * 14u (seit 2.0.211): Die Fehlermeldung der Kartenabfrage nennt, warum die Kartenserver nicht antworteten.
 * 14t (seit 2.0.210): Kartenabfrage gibt schneller auf (je Server 15 Sekunden, insgesamt etwa 50).
 * 14s (seit 2.0.209): Kartenabfrage mit drittem Ausweich-Server und zweiter Runde nach 3 Sekunden Pause; sonst unverändert gegenüber 14r.
 * 14r (seit 2.0.208, Törnplanung Bau 4): Die Kartenabfrage lässt zusätzlich Bootstankstellen zu (neue Form der 500-m-Abfrage; die alte Form von 14q gilt weiter). Quellenliste:
 *      Nutzer melden Dienste (POST /quellen/melden), alle sehen die freigegebenen (GET /quellen/liste), nur Administratoren geben frei oder lehnen ab (POST /quellen/entscheiden).
 *      Eine neue Tabelle „quelle_meldung“ (schema.sql, 14r.sql).
 */

export const DIENST = 'mobimory-konto';
export const VERSION = '15c';

/* Die Laufzeit von Cloudflare lehnt mehr als 100 000 Runden ab. Die Zahl steht im gespeicherten Wert, sie lässt sich später erhöhen. */
export const PBKDF2_RUNDEN = 100000;
const SITZUNG_TAGE = 90;
const SITZUNG_ERNEUERN_TAGE = 30;
const CODE_MINUTEN = 10;
const CODE_VERSUCHE = 5;
const MAX_BODY = 4096;
const MIN_PASSWORT = 10;
const MAX_PASSWORT_BYTES = 200;
const MAX_ABGLEICH_BODY = 2 * 1024 * 1024;
const MAX_ABGLEICH_NUTZLAST = 256 * 1024;
const MAX_PAKET = 40;
const MAX_DATEI_BYTES = 20 * 1024 * 1024;
const MAX_VIDEO_BYTES = 90 * 1024 * 1024; /* 14c: Videos zu Störungsmeldungen, unter der Grenze von Cloudflare je Anfrage (100 MB) */
const MAX_MELDUNG_FOTOS = 5;
const MAX_KONTO_DATEI_BYTES = 1024 * 1024 * 1024;
const DATEI_SEITE = 500;
const HOL_SEITE = 60;
const TEIL_BYTES = 256 * 1024;
const MAX_SICHERUNG_BYTES = 8 * 1024 * 1024;
const MAX_BASE64_TEIL = Math.ceil(TEIL_BYTES / 3) * 4;
const SICHERUNGEN_BEHALTEN = 2;
const MINUTE = 60 * 1000;
const TAG = 24 * 60 * MINUTE;

const kodieren = new TextEncoder();

class HttpFehler extends Error {
  constructor(status, text, extra) { super(text); this.status = status; this.extra = extra || {}; }
}

/* ---------- Versionsverträglichkeit App und Dienst (seit 2.0.101) ----------
 * Eine App kann nach langer Pause auf einen neuen Dienst treffen (Beispiel: von 2.0.67 nach 2.1.25 in 11 Monaten). Die Regel:
 *  - Die App hängt ihre Versionsnummer an jede Anfrage an (Parameter „app“, zum Beispiel ?app=2.0.101). Ein Parameter braucht keine neue
 *    CORS-Kopfzeile, deshalb stört er auch einen Dienst nicht, der ihn noch nicht kennt.
 *  - Der Dienst versteht jede App-Version ab der Mindestversion (Variable APP_MINDESTVERSION im Worker, sonst der Standard unten).
 *    Er hebt sie nur an, wenn eine Änderung im Dienst alte Apps nicht mehr versteht, und nie ohne dass vorher die neue App ausgeliefert ist.
 *  - Eine ältere App bekommt Antwort 426 mit „Bitte zuerst aktualisieren“ und die Mindestversion. Ohne Parameter gilt die App als 2.0.100
 *    (die letzte Version vor dieser Regel), damit ältere Apps weiterlaufen, solange die Mindestversion nicht höher liegt.
 *  - Geprüft werden nur Anfragen aus der App (mit Origin). /gesundheit, die Freischalt-Seite und die Verwaltung bleiben frei.
 */
export const APP_MINDESTVERSION_STANDARD = '2.0.100';
export const APP_OHNE_ANGABE = '2.0.100';

export function appVersionTeile(t) {
  const m = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})$/.exec(String(t === undefined || t === null ? '' : t).trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
/* -1 kleiner, 0 gleich, 1 größer. Ungültige Angaben gelten als „keine Angabe“. */
export function appVersionVergleich(a, b) {
  const x = appVersionTeile(a) || appVersionTeile(APP_OHNE_ANGABE), y = appVersionTeile(b) || appVersionTeile(APP_OHNE_ANGABE);
  for (let i = 0; i < 3; i++) { if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1; }
  return 0;
}
export function appMindestversion(env) {
  const v = env && typeof env.APP_MINDESTVERSION === 'string' ? env.APP_MINDESTVERSION.trim() : '';
  return appVersionTeile(v) ? v : APP_MINDESTVERSION_STANDARD;
}
function appPruefen(url, env) {
  const min = appMindestversion(env);
  const gesendet = url.searchParams.get('app');
  if (appVersionVergleich(appVersionTeile(gesendet) ? gesendet : APP_OHNE_ANGABE, min) < 0) {
    throw new HttpFehler(426, 'Bitte zuerst aktualisieren. Diese Version von MobiMory ist für den Dienst zu alt.', { appZuAlt: true, mindestversion: min });
  }
}

/* ---------- kleine Werkzeuge ---------- */

function zuBase64Url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function ausBase64Url(text) {
  const b = atob(String(text).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}

function zuHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function zufall(n) { return crypto.getRandomValues(new Uint8Array(n)); }

async function sha256Hex(text) {
  return zuHex(new Uint8Array(await crypto.subtle.digest('SHA-256', kodieren.encode(text))));
}

async function hmac(geheimnis, text) {
  const key = await crypto.subtle.importKey('raw', kodieren.encode(geheimnis), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, kodieren.encode(text)));
}

/* Vergleich ohne Abkürzung bei der ersten Abweichung. */
function gleich(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a[i] ^ b[i];
  return r === 0;
}

/* Sechs Ziffern, gleichmäßig verteilt (Werte oberhalb der Grenze werden verworfen). */
function sechsZiffern() {
  const grenze = Math.floor(0x100000000 / 1000000) * 1000000;
  for (;;) {
    const z = crypto.getRandomValues(new Uint32Array(1))[0];
    if (z < grenze) return String(z % 1000000).padStart(6, '0');
  }
}

function pepper(env) {
  const p = env && env.PASSWORT_PEPPER;
  if (typeof p !== 'string' || p.length < 32) {
    throw new HttpFehler(503, 'Der Dienst ist noch nicht fertig eingerichtet: Das Geheimnis PASSWORT_PEPPER fehlt oder ist zu kurz.');
  }
  return p;
}

function datenbank(env) {
  if (!env || !env.DB) throw new HttpFehler(503, 'Der Dienst ist noch nicht fertig eingerichtet: Die Datenbank (Bindung DB) fehlt.');
  return env.DB;
}

/* ---------- Passwort ---------- */

async function ableiten(passwort, salt, runden, geheimnis) {
  const vor = await hmac(geheimnis, passwort);
  const key = await crypto.subtle.importKey('raw', vor, 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: runden }, key, 256));
}

export async function passwortHashen(passwort, geheimnis) {
  const salt = zufall(16);
  const h = await ableiten(passwort, salt, PBKDF2_RUNDEN, geheimnis);
  return 'pbkdf2-sha256-hmac$' + PBKDF2_RUNDEN + '$' + zuBase64Url(salt) + '$' + zuBase64Url(h);
}

/* Liefert { ok, veraltet }. „veraltet“ heißt: richtig, aber mit weniger Runden gespeichert als heute. */
export async function passwortPruefen(passwort, gespeichert, geheimnis) {
  const t = String(gespeichert || '').split('$');
  if (t.length !== 4 || t[0] !== 'pbkdf2-sha256-hmac') return { ok: false, veraltet: false };
  const runden = parseInt(t[1], 10);
  if (!(runden >= 1000 && runden <= 100000)) return { ok: false, veraltet: false };
  let salt, soll;
  try { salt = ausBase64Url(t[2]); soll = ausBase64Url(t[3]); } catch (e) { return { ok: false, veraltet: false }; }
  const ist = await ableiten(passwort, salt, runden, geheimnis);
  return { ok: gleich(ist, soll), veraltet: runden < PBKDF2_RUNDEN };
}

/* Gleiche Rechenzeit für unbekannte Adressen, damit man an der Antwortzeit nicht erkennt, ob es ein Konto gibt. */
async function blindPruefen(passwort, geheimnis) {
  await ableiten(passwort, new Uint8Array(16), PBKDF2_RUNDEN, geheimnis);
}

/* ---------- Eingaben prüfen ---------- */

function emailNormal(roh) {
  const t = typeof roh === 'string' ? roh.trim().toLowerCase() : '';
  if (!t || t.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(t)) {
    throw new HttpFehler(400, 'Die E-Mail-Adresse ist ungültig.', { feld: 'email' });
  }
  return t;
}

function passwortRegeln(p) {
  if (typeof p !== 'string' || p.length < MIN_PASSWORT) {
    throw new HttpFehler(400, 'Das Passwort ist zu kurz. Es braucht mindestens ' + MIN_PASSWORT + ' Zeichen.', { feld: 'passwort' });
  }
  if (kodieren.encode(p).length > MAX_PASSWORT_BYTES) {
    throw new HttpFehler(400, 'Das Passwort ist zu lang.', { feld: 'passwort' });
  }
  return p;
}

async function bodyLesen(request, max) {
  const text = await request.text();
  if (text.length > (max || MAX_BODY)) throw new HttpFehler(413, 'Die Anfrage ist zu groß.');
  if (!text) return {};
  try {
    const j = JSON.parse(text);
    if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('kein Objekt');
    return j;
  } catch (e) { throw new HttpFehler(400, 'Die Anfrage ist kein gültiges JSON.'); }
}

/* ---------- Bremse gegen Durchprobieren ---------- */

async function bremsen(db, schluessel, max, fensterMs, jetzt, text) {
  const z = await db.prepare('SELECT anzahl, fenster_bis FROM drossel WHERE schluessel = ?').bind(schluessel).first();
  if (!z || z.fenster_bis <= jetzt) {
    await db.prepare('INSERT INTO drossel (schluessel, anzahl, fenster_bis) VALUES (?, 1, ?) ON CONFLICT(schluessel) DO UPDATE SET anzahl = 1, fenster_bis = excluded.fenster_bis')
      .bind(schluessel, jetzt + fensterMs).run();
    return;
  }
  if (z.anzahl >= max) {
    const sek = Math.ceil((z.fenster_bis - jetzt) / 1000);
    throw new HttpFehler(429, text + ' Bitte warte etwa ' + Math.max(1, Math.ceil(sek / 60)) + ' Minute(n).', { wartenSekunden: sek });
  }
  await db.prepare('UPDATE drossel SET anzahl = anzahl + 1 WHERE schluessel = ?').bind(schluessel).run();
}

async function schluesselFuer(praefix, wert) {
  return praefix + ':' + (await sha256Hex(wert)).slice(0, 32);
}

async function aufraeumen(db, jetzt, env) {
  await db.batch([
    db.prepare('DELETE FROM drossel WHERE fenster_bis <= ?').bind(jetzt),
    db.prepare('DELETE FROM sitzung WHERE laeuft_ab <= ?').bind(jetzt),
    db.prepare('DELETE FROM code WHERE laeuft_ab <= ?').bind(jetzt),
    /* Adressen, die nie bestätigt wurden, verschwinden nach sieben Tagen. */
    db.prepare('DELETE FROM nutzer WHERE bestaetigt_am IS NULL AND erstellt_am <= ?').bind(jetzt - 7 * TAG)
  ]);
  await freigabenAufraeumen(db, jetzt, env);
  await checksAufraeumen(db, jetzt);
  await lesenAufraeumen(db, jetzt);
  await bestellungenAufraeumen(db, jetzt);
  try { await lageAufraeumen(db, jetzt); } catch (e) { if (!fehltTabelle(e)) throw e; }
  try { await db.prepare('DELETE FROM crew_sitzung WHERE laeuft_ab <= ? OR code_hash NOT IN (SELECT code_hash FROM crew_code WHERE entfernt_am IS NULL)').bind(jetzt).run(); } catch (e) { if (!fehltTabelle(e)) throw e; }
}

/* ---------- E-Mail ---------- */

function htmlSauber(t) { return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

/* 2.0.173: In welcher Sprache die App des Empfängers zuletzt lief (Spalte nutzer.sprache, 13w.sql). Ohne Spalte oder Angabe Deutsch. */
async function spracheVon(env, an) {
  if (!env.DB) return 'de';
  try {
    const z = await env.DB.prepare('SELECT sprache FROM nutzer WHERE email = ?').bind(an).first();
    return z && z.sprache === 'en' ? 'en' : 'de';
  } catch (e) { return 'de'; }
}

/* en = { betreff, text }: englische Fassung für Konten, deren App auf Englisch steht. */
/* 14b: Absendername „MobiMory“, bei Charter „<Basis> über MobiMory“. Die Adresse bleibt. */
export function absenderName(basis, sprache) {
  const b = String(basis || '').replace(/[\u0000-\u001f\u007f"<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  return b ? b + (sprache === 'en' ? ' via MobiMory' : ' über MobiMory') : 'MobiMory';
}

/* 14d: Adressen in der Mail anklickbar; „Meine Charter öffnen: https://…“ wird zu einem Link mit diesem Text. */
export function mailLinks(html) {
  return String(html).replace(/(Meine Charter öffnen|Meine Miete öffnen|Open my charter|Open my rental): (https:\/\/[^\s<]+)/g, '<a href="$2">$1</a>')
    .replace(/(^|[\s>])(https:\/\/[^\s<]+)/g, '$1<a href="$2">$2</a>');
}

async function mailSenden(env, an, betreff, text, en, absender) {
  if (en && await spracheVon(env, an) === 'en') { betreff = en.betreff; text = en.text; }
  if (env.EMAIL && env.ABSENDER) {
    try {
      await env.EMAIL.send({ to: an, from: { email: env.ABSENDER, name: absender || 'MobiMory' }, subject: betreff, text, html: '<p>' + mailLinks(htmlSauber(text)).replace(/\n\n/g, '</p><p>').replace(/\n/g, '<br>') + '</p>' });
    } catch (e) {
      throw new HttpFehler(502, 'Die E-Mail konnte nicht gesendet werden. Bitte später noch einmal versuchen.');
    }
    return { gesendet: true };
  }
  if (env.ENTWICKLUNG === '1') return { gesendet: false, entwicklung: true };
  throw new HttpFehler(503, 'Der Dienst kann noch keine E-Mails senden: Der Versand ist nicht eingerichtet.');
}

/* Legt einen neuen Code an (ein alter für dieselbe Adresse verfällt) und schickt ihn. */
async function codeSenden(env, db, email, zweck, jetzt, sprache) {
  const code = sechsZiffern();
  const hash = zuHex(await hmac(pepper(env), email + ':' + code));
  await db.prepare('INSERT INTO code (email, zweck, code_hash, laeuft_ab, versuche) VALUES (?, ?, ?, ?, 0) ON CONFLICT(email) DO UPDATE SET zweck = excluded.zweck, code_hash = excluded.code_hash, laeuft_ab = excluded.laeuft_ab, versuche = 0')
    .bind(email, zweck, hash, jetzt + CODE_MINUTEN * MINUTE).run();
  let r;
  try {
    /* 2.0.172: in der Sprache der App (ohne Angabe Deutsch). */
    r = sprache === 'en' ? await mailSenden(env, email, 'Your MobiMory code: ' + code,
      'Your code for MobiMory is ' + code + '.\n\nIt is valid for ' + CODE_MINUTEN + ' minutes and only once.\n\nIf you did not request it, ignore this email. Nothing will happen.')
    : await mailSenden(env, email, 'Dein MobiMory-Code: ' + code,
      'Dein Code für MobiMory lautet ' + code + '.\n\nEr gilt ' + CODE_MINUTEN + ' Minuten und nur einmal.\n\nWenn du ihn nicht angefordert hast, ignoriere diese E-Mail. Es passiert nichts.');
  } catch (e) {
    await db.prepare('DELETE FROM code WHERE email = ?').bind(email).run();
    throw e;
  }
  return r.entwicklung ? code : null;
}

/* ---------- Sitzung ---------- */

/* Geräte-Lage eines Kontos (seit 2.0.117): Ist die Grenze der Stufe erreicht, und welches ist das älteste angemeldete Gerät? */
async function geraeteLage(db, nutzerId, jetzt, geraet) {
  const st = await stufeVon(db, nutzerId, jetzt, true);
  if (!st || !st.grenzen || st.grenzen.geraete === null) return { voll: false, st: st };
  /* Meldet sich ein Gerät noch einmal an, das schon angemeldet ist (gleiche Kennung), ersetzt es seine alte Sitzung und braucht keinen neuen Platz. */
  const km = /#([a-f0-9]{8,16})$/.exec(geraet || '');
  const z = km
    ? await db.prepare('SELECT COUNT(*) AS n FROM sitzung WHERE nutzer_id = ? AND laeuft_ab > ? AND (geraet IS NULL OR geraet NOT LIKE ?)').bind(nutzerId, jetzt, '%#' + km[1]).first()
    : await db.prepare('SELECT COUNT(*) AS n FROM sitzung WHERE nutzer_id = ? AND laeuft_ab > ?').bind(nutzerId, jetzt).first();
  const voll = !!z && z.n >= st.grenzen.geraete;
  let aeltestes = null;
  if (voll) {
    const a = await db.prepare('SELECT geraet, erstellt_am FROM sitzung WHERE nutzer_id = ? AND laeuft_ab > ? ORDER BY erstellt_am ASC LIMIT 1').bind(nutzerId, jetzt).first();
    if (a) aeltestes = { name: a.geraet || 'Unbekanntes Gerät', erstelltAm: a.erstellt_am };
  }
  return { voll, st, anzahl: z ? z.n : 0, aeltestes };
}

function geraeteVollFehler(lage) {
  const st = lage.st;
  return new HttpFehler(403, 'Mit der Stufe ' + st.name + ' sind höchstens ' + st.grenzen.geraete + ' Geräte erlaubt. Melde zuerst ein anderes Gerät ab.',
    { stufe: st.id, geraeteGrenze: st.grenzen.geraete, geraeteVoll: true, aeltestes: lage.aeltestes });
}

async function sitzungAnlegen(db, nutzerId, geraet, jetzt, aeltestesAbmelden) {
  /* 13e: Die App hängt eine Kennung des Geräts an den Namen („… #ab12cd34“). Meldet sich dasselbe Gerät noch einmal an, ersetzt die neue Sitzung die alte.
     Der Name allein genügt nicht, er ist bei allen Geräten gleich. Danach gilt die Geräte-Grenze der Stufe. */
  const km = /#([a-f0-9]{8,16})$/.exec(geraet || '');
  if (km) await db.prepare('DELETE FROM sitzung WHERE nutzer_id = ? AND geraet LIKE ?').bind(nutzerId, '%#' + km[1]).run();
  const lage = await geraeteLage(db, nutzerId, jetzt);
  if (lage.voll) {
    /* Seit 2.0.117: Mit dem Wunsch „ältestes Gerät abmelden“ macht der Dienst Platz, sonst meldet er die volle Grenze (mit dem ältesten Gerät, damit die App es anbieten kann). */
    if (aeltestesAbmelden !== true) throw geraeteVollFehler(lage);
    const frei = lage.anzahl - lage.st.grenzen.geraete + 1;
    await db.prepare('DELETE FROM sitzung WHERE token_hash IN (SELECT token_hash FROM sitzung WHERE nutzer_id = ? AND laeuft_ab > ? ORDER BY erstellt_am ASC LIMIT ?)').bind(nutzerId, jetzt, frei).run();
  }
  const token = zuBase64Url(zufall(32));
  const laeuftAb = jetzt + SITZUNG_TAGE * TAG;
  await db.prepare('INSERT INTO sitzung (token_hash, nutzer_id, erstellt_am, laeuft_ab, geraet) VALUES (?, ?, ?, ?, ?)')
    .bind(await sha256Hex(token), nutzerId, jetzt, laeuftAb, geraet || null).run();
  return { token, laeuftAb };
}

function geraetName(roh) { return typeof roh === 'string' ? roh.trim().slice(0, 60) : ''; }

async function sitzungAnwort(db, nutzerId, geraet, jetzt, aeltestesAbmelden) {
  const n = await db.prepare('SELECT n.email AS email, n.passwort_hash AS passwort_hash, d.id AS dr_id, d.name AS dr_name FROM nutzer n LEFT JOIN datenraum d ON d.nutzer_id = n.id WHERE n.id = ?').bind(nutzerId).first();
  const s = await sitzungAnlegen(db, nutzerId, geraet, jetzt, aeltestesAbmelden);
  return { ok: true, token: s.token, laeuftAb: s.laeuftAb, email: n.email, datenraum: { id: n.dr_id, name: n.dr_name }, passwortGesetzt: !!n.passwort_hash };
}

/* 14e: Eine Crew-Sitzung (Crew im Konto des Mieters) gilt nur dort, wo ein Weg „crewErlaubt“ sagt (true). Überall sonst wird sie abgelehnt. */
async function crewSitzungLesen(db, hash, jetzt, crewErlaubt) {
  let c = null;
  try {
    c = await db.prepare('SELECT s.laeuft_ab AS laeuft_ab, s.datenraum_id AS dr_id, c.code_hash AS code_hash, c.gruppe AS gruppe, c.funktionen AS funktionen, c.name AS name, c.geraet AS geraet, c.zuletzt_am AS zuletzt_am FROM crew_sitzung s JOIN crew_code c ON c.code_hash = s.code_hash WHERE s.token_hash = ? AND s.laeuft_ab > ? AND c.entfernt_am IS NULL').bind(hash, jetzt).first();
  } catch (e) { if (!/no such (table|column)/i.test(String(e && e.message || e))) throw e; }
  if (!c) throw new HttpFehler(401, 'Die Anmeldung ist abgelaufen. Bitte melde dich neu an.');
  if (crewErlaubt !== true) throw new HttpFehler(403, 'Das ist für die Crew nicht freigegeben.', { crewGesperrt: true });
  const f = await db.prepare('SELECT gast_nutzer_id FROM freigabe WHERE code_hash = ? AND angenommen_am IS NOT NULL AND widerrufen_am IS NULL AND laeuft_ab > ? LIMIT 1').bind(c.gruppe, jetzt).first();
  if (!f) throw new HttpFehler(401, 'Die Buchung ist beendet. Damit endet auch der Zugang der Crew.', { crewEnde: true });
  const n = await db.prepare('SELECT id, email FROM nutzer WHERE id = ?').bind(f.gast_nutzer_id).first();
  if (!n) throw new HttpFehler(401, 'Die Anmeldung ist abgelaufen. Bitte melde dich neu an.');
  let laeuftAb = c.laeuft_ab;
  if (laeuftAb - jetzt < SITZUNG_ERNEUERN_TAGE * TAG) {
    laeuftAb = jetzt + SITZUNG_TAGE * TAG;
    await db.prepare('UPDATE crew_sitzung SET laeuft_ab = ? WHERE token_hash = ?').bind(laeuftAb, hash).run();
  }
  if (!c.zuletzt_am || jetzt - c.zuletzt_am > 5 * MINUTE) await db.prepare('UPDATE crew_code SET zuletzt_am = ? WHERE code_hash = ?').bind(jetzt, c.code_hash).run();
  return { id: n.id, email: n.email, passwortGesetzt: true, hash, laeuftAb, datenraumId: c.dr_id,
    crew: { code: c.code_hash, gruppe: c.gruppe, name: c.name || '', geraet: c.geraet || '', funktionen: crewFunktionenLesen(c.funktionen) } };
}

async function authentifizieren(request, db, jetzt, crewErlaubt) {
  const kopf = request.headers.get('Authorization') || '';
  const m = /^Bearer\s+([A-Za-z0-9_-]{20,100})$/.exec(kopf);
  if (!m) throw new HttpFehler(401, 'Du bist nicht angemeldet.');
  const hash = await sha256Hex(m[1]);
  const z = await db.prepare('SELECT s.laeuft_ab AS laeuft_ab, n.id AS id, n.email AS email, n.passwort_hash AS passwort_hash, d.id AS dr_id FROM sitzung s JOIN nutzer n ON n.id = s.nutzer_id LEFT JOIN datenraum d ON d.nutzer_id = n.id WHERE s.token_hash = ? AND s.laeuft_ab > ?').bind(hash, jetzt).first();
  if (!z) return crewSitzungLesen(db, hash, jetzt, crewErlaubt);
  let laeuftAb = z.laeuft_ab;
  if (laeuftAb - jetzt < SITZUNG_ERNEUERN_TAGE * TAG) {
    laeuftAb = jetzt + SITZUNG_TAGE * TAG;
    await db.prepare('UPDATE sitzung SET laeuft_ab = ? WHERE token_hash = ?').bind(laeuftAb, hash).run();
  }
  await spracheMerken(request, db, z.id);
  return { id: z.id, email: z.email, passwortGesetzt: !!z.passwort_hash, hash, laeuftAb, datenraumId: z.dr_id || null };
}

/* ---------- die Wege ---------- */

/* 2.0.173: Die App nennt ihre Sprache (Parameter „sprache“), damit E-Mails in dieser Sprache kommen. Fehlt die Spalte noch, geschieht nichts. */
async function spracheMerken(request, db, nutzerId) {
  const sp = new URL(request.url).searchParams.get('sprache');
  if (sp !== 'de' && sp !== 'en') return;
  try { await db.prepare('UPDATE nutzer SET sprache = ? WHERE id = ? AND (sprache IS NULL OR sprache <> ?)').bind(sp, nutzerId, sp).run(); } catch (e) { /* 13w.sql noch nicht ausgeführt */ }
}

const ANTWORT_CODE = { ok: true, codeGesendet: true, gueltigMinuten: CODE_MINUTEN };

async function registrieren(request, env, db, jetzt) {
  const b = await bodyLesen(request);
  const email = emailNormal(b.email);
  const pw = passwortRegeln(b.passwort);
  const ip = request.headers.get('CF-Connecting-IP') || 'unbekannt';
  await bremsen(db, await schluesselFuer('cod-e', email), 5, 60 * MINUTE, jetzt, 'Für diese Adresse wurden zu viele Codes angefordert.');
  await bremsen(db, await schluesselFuer('cod-i', ip), 20, 60 * MINUTE, jetzt, 'Von hier wurden zu viele Codes angefordert.');
  const g = pepper(env);
  const n = await db.prepare('SELECT id, bestaetigt_am FROM nutzer WHERE email = ?').bind(email).first();
  let zweck = 'anmelden';
  if (!n || !n.bestaetigt_am) {
    /* Das Passwort wird erst wirksam, wenn der Code aus der E-Mail stimmt. So kann niemand ein fremdes Konto vorbelegen. */
    const hash = await passwortHashen(pw, g);
    if (!n) await db.prepare('INSERT INTO nutzer (id, email, passwort_wartend, erstellt_am) VALUES (?, ?, ?, ?)').bind(crypto.randomUUID(), email, hash, jetzt).run();
    else await db.prepare('UPDATE nutzer SET passwort_wartend = ? WHERE id = ?').bind(hash, n.id).run();
    zweck = 'registrieren';
  } else {
    await blindPruefen(pw, g);
  }
  /* Gleiche Antwort, ob die Adresse neu ist oder nicht. Ein bestätigtes Konto bekommt einen Anmelde-Code. */
  const dev = await codeSenden(env, db, email, zweck, jetzt, b.sprache);
  return Object.assign({}, ANTWORT_CODE, dev ? { entwicklungsCode: dev } : {});
}

async function codeAnfordern(request, env, db, jetzt) {
  const b = await bodyLesen(request);
  const email = emailNormal(b.email);
  const ip = request.headers.get('CF-Connecting-IP') || 'unbekannt';
  await bremsen(db, await schluesselFuer('cod-e', email), 5, 60 * MINUTE, jetzt, 'Für diese Adresse wurden zu viele Codes angefordert.');
  await bremsen(db, await schluesselFuer('cod-i', ip), 20, 60 * MINUTE, jetzt, 'Von hier wurden zu viele Codes angefordert.');
  pepper(env);
  const dev = await codeSenden(env, db, email, 'anmelden', jetzt, b.sprache);
  return Object.assign({}, ANTWORT_CODE, dev ? { entwicklungsCode: dev } : {});
}

async function codePruefen(request, env, db, jetzt) {
  const b = await bodyLesen(request);
  const email = emailNormal(b.email);
  const code = typeof b.code === 'string' ? b.code.replace(/\s+/g, '') : '';
  if (!/^\d{6}$/.test(code)) throw new HttpFehler(400, 'Der Code besteht aus sechs Ziffern.', { feld: 'code' });
  const ip = request.headers.get('CF-Connecting-IP') || 'unbekannt';
  await bremsen(db, await schluesselFuer('pru-i', ip), 40, 15 * MINUTE, jetzt, 'Von hier wurden zu viele Codes geprüft.');
  const g = pepper(env);
  const z = await db.prepare('SELECT zweck, code_hash, laeuft_ab, versuche FROM code WHERE email = ?').bind(email).first();
  const falsch = 'Der Code ist falsch oder abgelaufen. Fordere bei Bedarf einen neuen an.';
  if (!z || z.laeuft_ab <= jetzt) throw new HttpFehler(400, falsch, { feld: 'code' });
  if (z.versuche >= CODE_VERSUCHE) {
    await db.prepare('DELETE FROM code WHERE email = ?').bind(email).run();
    throw new HttpFehler(400, 'Zu viele falsche Eingaben. Fordere einen neuen Code an.', { feld: 'code' });
  }
  const ist = new Uint8Array(await hmac(g, email + ':' + code));
  let soll;
  try { soll = Uint8Array.from(z.code_hash.match(/../g).map((x) => parseInt(x, 16))); } catch (e) { soll = new Uint8Array(0); }
  if (!gleich(ist, soll)) {
    await db.prepare('UPDATE code SET versuche = versuche + 1 WHERE email = ?').bind(email).run();
    throw new HttpFehler(400, falsch, { feld: 'code' });
  }
  /* Seit 2.0.117: Ist die Geräte-Grenze erreicht und hat die App nicht „ältestes Gerät abmelden“ gewünscht, bleibt der richtige Code gültig. Sonst wäre er verbraucht, bevor die App fragen kann. */
  if (b.aeltestesAbmelden !== true) {
    const vorhanden = await db.prepare('SELECT id FROM nutzer WHERE email = ?').bind(email).first();
    if (vorhanden) { const lage = await geraeteLage(db, vorhanden.id, jetzt, geraetName(b.geraet)); if (lage.voll) throw geraeteVollFehler(lage); }
  }
  /* Der Code gilt nur einmal. */
  await db.prepare('DELETE FROM code WHERE email = ?').bind(email).run();

  let n = await db.prepare('SELECT id, passwort_wartend, bestaetigt_am FROM nutzer WHERE email = ?').bind(email).first();
  const neuBestaetigt = !n || !n.bestaetigt_am;
  const stmts = [];
  let id;
  if (!n) {
    id = crypto.randomUUID();
    stmts.push(db.prepare('INSERT INTO nutzer (id, email, erstellt_am, bestaetigt_am, letzte_anmeldung) VALUES (?, ?, ?, ?, ?)').bind(id, email, jetzt, jetzt, jetzt));
  } else {
    id = n.id;
    if (z.zweck === 'registrieren' && n.passwort_wartend) {
      stmts.push(db.prepare('UPDATE nutzer SET passwort_hash = passwort_wartend, passwort_wartend = NULL, bestaetigt_am = COALESCE(bestaetigt_am, ?), letzte_anmeldung = ? WHERE id = ?').bind(jetzt, jetzt, id));
    } else {
      /* Ein Code zum Anmelden macht ein vorgemerktes Passwort ungültig. */
      stmts.push(db.prepare('UPDATE nutzer SET passwort_wartend = NULL, bestaetigt_am = COALESCE(bestaetigt_am, ?), letzte_anmeldung = ? WHERE id = ?').bind(jetzt, jetzt, id));
    }
  }
  stmts.push(db.prepare('INSERT OR IGNORE INTO datenraum (id, nutzer_id, name, erstellt_am) VALUES (?, ?, ?, ?)').bind(crypto.randomUUID(), id, 'Mein Datenraum', jetzt));
  await db.batch(stmts);
  /* 13e: Die Testwoche gibt es einmal je bestätigter E-Mail-Adresse, nur beim ersten Bestätigen. */
  if (neuBestaetigt) {
    await testwocheStarten(db, env, id, email, jetzt);
    try { await db.prepare('UPDATE leihtarif SET nutzer_id = ? WHERE email_hash = ?').bind(id, await leihMail(env, email)).run(); } catch (e) { if (!fehltTabelle(e)) throw e; }
  }
  return sitzungAnwort(db, id, geraetName(b.geraet), jetzt, b.aeltestesAbmelden === true);
}

async function anmelden(request, env, db, jetzt) {
  const b = await bodyLesen(request);
  const email = emailNormal(b.email);
  const pw = typeof b.passwort === 'string' ? b.passwort : '';
  if (!pw || kodieren.encode(pw).length > MAX_PASSWORT_BYTES) throw new HttpFehler(401, 'E-Mail oder Passwort passen nicht.');
  const ip = request.headers.get('CF-Connecting-IP') || 'unbekannt';
  await bremsen(db, await schluesselFuer('anm-e', email), 10, 15 * MINUTE, jetzt, 'Zu viele Versuche für diese Adresse.');
  await bremsen(db, await schluesselFuer('anm-i', ip), 40, 15 * MINUTE, jetzt, 'Zu viele Versuche von hier.');
  const g = pepper(env);
  const n = await db.prepare('SELECT id, passwort_hash, bestaetigt_am FROM nutzer WHERE email = ?').bind(email).first();
  const abgewiesen = new HttpFehler(401, 'E-Mail oder Passwort passen nicht.');
  if (!n || !n.passwort_hash || !n.bestaetigt_am) { await blindPruefen(pw, g); throw abgewiesen; }
  const r = await passwortPruefen(pw, n.passwort_hash, g);
  if (!r.ok) throw abgewiesen;
  if (r.veraltet) await db.prepare('UPDATE nutzer SET passwort_hash = ? WHERE id = ?').bind(await passwortHashen(pw, g), n.id).run();
  await db.prepare('UPDATE nutzer SET letzte_anmeldung = ? WHERE id = ?').bind(jetzt, n.id).run();
  return sitzungAnwort(db, n.id, geraetName(b.geraet), jetzt, b.aeltestesAbmelden === true);
}

async function ich(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt, true);
  if (a.crew) return { ok: true, crew: { name: a.crew.name, geraet: a.crew.geraet, funktionen: a.crew.funktionen }, datenraum: { id: a.datenraumId }, laeuftAb: a.laeuftAb };
  const d = await db.prepare('SELECT id, name FROM datenraum WHERE nutzer_id = ?').bind(a.id).first();
  return { ok: true, email: a.email, datenraum: d ? { id: d.id, name: d.name } : null, passwortGesetzt: a.passwortGesetzt, laeuftAb: a.laeuftAb };
}

async function passwortSetzen(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const b = await bodyLesen(request);
  const pw = passwortRegeln(b.passwort);
  const hash = await passwortHashen(pw, pepper(env));
  await db.batch([
    db.prepare('UPDATE nutzer SET passwort_hash = ?, passwort_wartend = NULL WHERE id = ?').bind(hash, a.id),
    db.prepare('DELETE FROM sitzung WHERE nutzer_id = ? AND token_hash <> ?').bind(a.id, a.hash)
  ]);
  return { ok: true };
}

async function abmelden(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt, true);
  if (a.crew) await db.prepare('DELETE FROM crew_sitzung WHERE token_hash = ?').bind(a.hash).run();
  else await db.prepare('DELETE FROM sitzung WHERE token_hash = ?').bind(a.hash).run();
  return { ok: true };
}

/* Geräteverwaltung (seit 2.0.117): Liste der gültigen Sitzungen dieses Kontos. Die Kennung ist der Anfang des Abdrucks, nicht der Schlüssel selbst. */
async function geraeteListe(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const r = await db.prepare('SELECT token_hash, geraet, erstellt_am, laeuft_ab FROM sitzung WHERE nutzer_id = ? AND laeuft_ab > ? ORDER BY erstellt_am ASC').bind(a.id, jetzt).all();
  const zeilen = (r && r.results) || [];
  return { ok: true, geraete: zeilen.map((z) => ({ kennung: z.token_hash.slice(0, 16), name: z.geraet || 'Unbekanntes Gerät', erstelltAm: z.erstellt_am, laeuftAb: z.laeuft_ab, eigenes: z.token_hash === a.hash })) };
}

/* Beendet die Sitzung eines anderen Geräts des eigenen Kontos. Das eigene Gerät meldet sich mit „abmelden“ ab. */
async function geraetAbmelden(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const b = await bodyLesen(request);
  const k = typeof b.kennung === 'string' ? b.kennung : '';
  if (!/^[a-f0-9]{16}$/.test(k)) throw new HttpFehler(400, 'Dieses Gerät ist nicht bekannt.', { feld: 'kennung' });
  if (a.hash.slice(0, 16) === k) throw new HttpFehler(400, 'Dieses Gerät meldest du mit „Abmelden“ ab.', { feld: 'kennung' });
  const z = await db.prepare('SELECT token_hash FROM sitzung WHERE nutzer_id = ? AND substr(token_hash, 1, 16) = ?').bind(a.id, k).first();
  if (!z) throw new HttpFehler(404, 'Dieses Gerät ist nicht mehr angemeldet.', { feld: 'kennung' });
  await db.prepare('DELETE FROM sitzung WHERE token_hash = ? AND nutzer_id = ?').bind(z.token_hash, a.id).run();
  return { ok: true };
}

/* Löscht das Konto samt Datenraum und allen Sitzungen. Die Dateien in R2 werden mit gelöscht (13d). */
async function loeschen(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const b = await bodyLesen(request);
  if (b.bestaetigung !== 'LÖSCHEN') throw new HttpFehler(400, 'Zum Löschen muss das Wort LÖSCHEN eingegeben werden.', { feld: 'bestaetigung' });
  if (a.datenraumId) { try { await datenraumLeeren(db, a.datenraumId, true, env); } catch (e) { /* Tabellen von 13b noch nicht angelegt: nichts zu löschen */ } }
  await papiereWeg(env, db, 'datenraum_id = ? OR freigabe_id IN (SELECT id FROM freigabe WHERE gast_nutzer_id = ?)', a.datenraumId || '', a.id);
  await zurueckWeg(env, db, 'datenraum_id = ?', a.datenraumId || '');
  try { await db.prepare('DELETE FROM leih_schluessel WHERE nutzer_id = ?').bind(a.id).run(); } catch (e) { if (!fehltTabelle(e)) throw e; }
  await db.batch([
    db.prepare('DELETE FROM sitzung WHERE nutzer_id = ?').bind(a.id),
    db.prepare('DELETE FROM datenraum WHERE nutzer_id = ?').bind(a.id),
    db.prepare('DELETE FROM code WHERE email = ?').bind(a.email),
    db.prepare('DELETE FROM nutzer WHERE id = ?').bind(a.id)
  ]);
  try { await db.prepare('DELETE FROM charter_konto WHERE email = ?').bind(a.email).run(); } catch (e) { if (!fehltTabelle(e)) throw e; }
  try { await db.prepare('DELETE FROM vermieter_antrag WHERE nutzer_id = ?').bind(a.id).run(); } catch (e) { if (!fehltTabelle(e)) throw e; }
  try { await db.prepare("UPDATE quelle_meldung SET nutzer_id = '' WHERE nutzer_id = ?").bind(a.id).run(); } catch (e) { if (!fehltTabelle(e)) throw e; }
  try { await db.prepare("UPDATE karten_meldung SET nutzer_id = '' WHERE nutzer_id = ?").bind(a.id).run(); } catch (e) { if (!fehltTabelle(e)) throw e; }
  return { ok: true };
}

/* ---------- 13b: Abgleich zwischen Geräten ---------- */

/* Nur diese Datenarten nimmt der Dienst an. Die gleichen Listen stehen in js/abgleich.js (ein Test vergleicht sie). */
export const ABGLEICH_TABELLEN = ['fahrzeuge', 'eintraege', 'komponenten', 'komponenteneintraege', 'zaehler', 'zaehlerstaende', 'fristen', 'durchfuehrungen',
  'vorgaenge', 'vorgangsentscheidungen', 'aktivitaeten', 'aktivitaetsarten', 'besatzung', 'verantwortung', 'tagesabschnitte', 'ereignisse', 'ereignisarten',
  'tagespruefungen', 'personen', 'tiere', 'adressen', 'orte', 'gebiete', 'regeln', 'verlaeufe',
  'dokumente', 'dateien', 'ereignisdateien', 'nachweisarten', 'nachweise', 'nachweisdateien',
  'kosten', 'kostenstamm', 'kostenarten', 'zahlungsmittel', 'kassen', 'kassenbuchungen', 'routen', 'besuche', 'reisechecks',
  /* seit 2.0.119 (synchron auf allen Geräten): Anforderungen, Standorte und einige Einstellungs-Dokumente */
  'anforderungen', 'standorte', 'einstellungen'];
/* Von den Einstellungen gehen nur diese Dokumente mit (Wechselpunkte, Tagesrouten, Cockpit-Wechsel, Kreuzen, Fahrtarten, Kartenauswahl, Prüfung des Schlüsselworts). */
export const EINSTELLUNG_ID = /^(wechselpunkte-|tagroute-|wechsel-|wache-|kreuzen-|fahrtart-|kartenwahl|bootsvorlage-|geraet-|uebvorlage-|uebprot-|uebregeln-|uebcrew-|tour-|fahrgeraet$|wortpruefung$)/;
export const ABGLEICH_VERLAUF_TYPEN = ['zaehler', 'frist', 'vorgang', 'aktivitaet', 'besatzung', 'verantwortung', 'tagesabschnitt', 'ereignis', 'aktivitaetsart',
  'ereignisart', 'ort', 'gebiet', 'regel', 'person', 'tier', 'adresse',
  'dokument', 'kosten', 'kostenstamm', 'kostenart', 'zahlungsmittel', 'kassenbuchung', 'besuch', 'route', 'nachweisart', 'nachweis'];
/* Vom Nachweis gehen nur diese Angaben hinaus (Nummer, Aussteller, Klassen und Notiz bleiben auf dem Gerät). */
export const NACHWEIS_FELDER = ['ausgestelltAm', 'gueltigBis', 'dateiName', 'dateiTyp', 'dateiGroesse'];
/* Das Feld „namen“ des Reisechecks (Namen hinter den Decknamen) bleibt auf dem Gerät. */
export const EXTRA_LOKAL = { reisechecks: ['namen'] };
/* „gpsdaten“ (seit 2.0.119): die GPS-Spur einer Aktivität als eine verschlüsselte Datei. */
export const DATEI_TABELLEN = ['dateien', 'nachweisdateien', 'ereignisdateien', 'gpsdaten'];
/* Diese Angaben gehen nie im Klartext hinaus. Taucht einer dieser Schlüssel in einem Datensatz auf, lehnt der Dienst ihn ab.
   Seit 2.0.119 kommen die empfindlichen Angaben als Block „@geheim“, verschlüsselt mit dem Schlüsselwort des Nutzers; der Dienst kann ihn nicht lesen. */
export const LOKALE_SCHLUESSEL = ['notiz', 'abschlussNotiz', 'erledigtNotiz', 'email', 'telefon', 'chipnummer', 'adresse', 'ansprechpartner',
  'geburtsdatum', 'wohnort', 'inhalt', 'spur', 'geheim', 'wachepos'];

function raumVon(a) {
  if (!a.datenraumId) throw new HttpFehler(409, 'Zu diesem Konto gibt es keinen Datenraum.');
  return a.datenraumId;
}

function verbotenerSchluessel(o) {
  if (Array.isArray(o)) { for (const x of o) { const r = verbotenerSchluessel(x); if (r) return r; } return null; }
  if (o && typeof o === 'object') {
    for (const k of Object.keys(o)) { if (LOKALE_SCHLUESSEL.includes(k)) return k; const r = verbotenerSchluessel(o[k]); if (r) return r; }
  }
  return null;
}

/* Prüft einen Datensatz aus der App. Gibt die Werte für die Datenbank zurück. */
function satzPruefen(d) {
  if (!d || typeof d !== 'object') throw new HttpFehler(400, 'Ein Datensatz ist ungültig.');
  if (typeof d.tabelle !== 'string' || !ABGLEICH_TABELLEN.includes(d.tabelle)) throw new HttpFehler(400, 'Diese Datenart nimmt der Dienst nicht an.', { feld: 'tabelle' });
  if (typeof d.id !== 'string' || !/^[A-Za-z0-9_.:-]{1,100}$/.test(d.id)) throw new HttpFehler(400, 'Eine Kennung ist ungültig.', { feld: 'id' });
  const basis = Number.isInteger(d.basis) && d.basis >= 0 ? d.basis : -1;
  if (basis < 0) throw new HttpFehler(400, 'Eine Angabe zum Stand fehlt.', { feld: 'basis' });
  if (d.geloescht === true) return { tabelle: d.tabelle, id: d.id, basis, geloescht: true, nutzlast: null, fahrzeugId: null };
  if (typeof d.nutzlast !== 'string' || !d.nutzlast || d.nutzlast.length > MAX_ABGLEICH_NUTZLAST) throw new HttpFehler(400, 'Ein Datensatz ist leer oder zu groß.', { feld: 'nutzlast' });
  let o;
  try { o = JSON.parse(d.nutzlast); } catch (e) { throw new HttpFehler(400, 'Ein Datensatz ist kein gültiger Text.', { feld: 'nutzlast' }); }
  if (!o || typeof o !== 'object' || Array.isArray(o) || o.id !== d.id) throw new HttpFehler(400, 'Ein Datensatz passt nicht zu seiner Kennung.', { feld: 'nutzlast' });
  if (d.tabelle === 'verlaeufe' && !ABGLEICH_VERLAUF_TYPEN.includes(o.objektTyp)) throw new HttpFehler(400, 'Diese Art von Änderung nimmt der Dienst nicht an.', { feld: 'nutzlast' });
  if (d.tabelle === 'einstellungen' && !EINSTELLUNG_ID.test(d.id)) throw new HttpFehler(400, 'Diese Einstellung nimmt der Dienst nicht an.', { feld: 'id' });
  if (Object.prototype.hasOwnProperty.call(o, '@geheim') && (typeof o['@geheim'] !== 'string' || !/^v1\.[A-Za-z0-9+/]+={0,2}$/.test(o['@geheim']))) throw new HttpFehler(400, 'Der verschlüsselte Teil eines Datensatzes ist ungültig.', { feld: 'nutzlast' });
  const v = verbotenerSchluessel(o);
  if (v) throw new HttpFehler(400, 'Die Angabe „' + v + '“ bleibt auf dem Gerät und wird nicht angenommen.', { feld: 'nutzlast' });
  for (const n of (EXTRA_LOKAL[d.tabelle] || [])) { if (Object.prototype.hasOwnProperty.call(o, n)) throw new HttpFehler(400, 'Die Angabe „' + n + '“ bleibt auf dem Gerät und wird nicht angenommen.', { feld: 'nutzlast' }); }
  if (d.tabelle === 'verlaeufe' && o.objektTyp === 'nachweis' && o.werte && typeof o.werte === 'object') {
    for (const n of Object.keys(o.werte)) { if (!NACHWEIS_FELDER.includes(n)) throw new HttpFehler(400, 'Die Angabe „' + n + '“ zum Nachweis bleibt auf dem Gerät und wird nicht angenommen.', { feld: 'nutzlast' }); }
  }
  let fz = d.tabelle === 'fahrzeuge' ? d.id : (typeof o.fahrzeugId === 'string' ? o.fahrzeugId : null);
  if (fz && fz.length > 100) fz = null;
  return { tabelle: d.tabelle, id: d.id, basis, geloescht: false, nutzlast: d.nutzlast, fahrzeugId: fz };
}

/* 14e: Die Crew darf nur schreiben, was ihre Rechte erlauben und was zu ihrem Boot gehört. Sonst lehnt der Dienst das ganze Paket ab. */
async function crewSendenPruefen(db, a, liste, jetzt) {
  const f = a.crew.funktionen, u = await crewUmfang(db, a, jetzt), imPaket = new Set(liste.map((x) => x.id));
  for (const x of liste) {
    const o = x.nutzlast ? objektAus(x.nutzlast) : null;
    if (!crewDarf(f, { tabelle: x.tabelle, id: x.id, objektTyp: o && o.objektTyp }, 'schreiben')) throw new HttpFehler(403, 'Das darfst du als Crew nicht ändern. Der Mieter hat es für dich auf „lesen“ oder „gesperrt“ gestellt.', { crewRecht: true, tabelle: x.tabelle });
    if (!o || x.tabelle === 'einstellungen') continue;
    if (typeof o.fahrzeugId === 'string' && o.fahrzeugId && !u.boote.has(o.fahrzeugId)) throw new HttpFehler(403, 'Das gehört nicht zum Boot dieser Buchung.', { crewRecht: true, tabelle: x.tabelle });
    if (typeof o.aktivitaetId === 'string' && o.aktivitaetId && !u.drin.has(o.aktivitaetId) && !imPaket.has(o.aktivitaetId)) throw new HttpFehler(403, 'Das gehört nicht zum Törn dieser Buchung.', { crewRecht: true, tabelle: x.tabelle });
    if (x.tabelle === 'verlaeufe' && !(CREW_OHNE_BOOT_VERLAEUFE.includes(o.objektTyp)) && !u.drin.has(o.objektId) && !imPaket.has(o.objektId)) throw new HttpFehler(403, 'Das gehört nicht zum Boot dieser Buchung.', { crewRecht: true, tabelle: x.tabelle });
  }
}

async function abgleichStand(db, dr) {
  await db.prepare('INSERT OR IGNORE INTO abgleich_stand (datenraum_id, seq, epoche) VALUES (?, 0, ?)').bind(dr, crypto.randomUUID()).run();
  return db.prepare('SELECT seq, epoche FROM abgleich_stand WHERE datenraum_id = ?').bind(dr).first();
}

async function abgleichStandWeg(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt, true), dr = raumVon(a);
  const z = await abgleichStand(db, dr);
  const n = await db.prepare('SELECT COUNT(*) AS n FROM abgleich WHERE datenraum_id = ? AND geloescht = 0').bind(dr).first();
  /* Seit 2.0.119: Testwoche, Mittel und Voll gleichen von allein ab, Basic nur von Hand. Die App fragt das bei jeder kleinen Abfrage mit. */
  const st = await stufeVon(db, a.id, jetzt, true);
  const antwort = { ok: true, seq: z.seq, epoche: z.epoche, anzahl: n ? n.n : 0, automatisch: !!(st && st.grenzen && st.grenzen.online), stufe: st ? st.id : null };
  if (st && st.lizenz && st.lizenz.abgelaufen) antwort.nurAnsehen = true;
  /* 14e: Der Crew gehört der Abgleich immer, solange die Buchung läuft. Sie erfährt dabei ihre aktuellen Rechte. */
  if (a.crew) { antwort.automatisch = true; antwort.crew = { funktionen: a.crew.funktionen }; }
  return antwort;
}

async function abgleichAenderungen(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt, true), dr = raumVon(a);
  const seit = Math.max(0, parseInt(new URL(request.url).searchParams.get('seit') || '0', 10) || 0);
  const z = await abgleichStand(db, dr);
  const r = await db.prepare('SELECT tabelle, objekt_id, seq, geloescht, nutzlast FROM abgleich WHERE datenraum_id = ? AND seq > ? ORDER BY seq LIMIT ?').bind(dr, seit, HOL_SEITE + 1).all();
  const alle = r.results || [], weiter = alle.length > HOL_SEITE, seite = alle.slice(0, HOL_SEITE);
  let eintraege = seite.map((x) => ({ tabelle: x.tabelle, id: x.objekt_id, seq: x.seq, geloescht: !!x.geloescht, nutzlast: x.geloescht ? null : x.nutzlast }));
  const antwort = { ok: true, epoche: z.epoche, seq: z.seq, weiter, bis: seite.length ? seite[seite.length - 1].seq : seit };
  if (a.crew) {
    /* 14e: Die Crew bekommt nur das Boot der Buchung und nur das, was ihre Rechte erlauben. Gelöschtes meldet der Dienst ihr nur, wenn sie es sehen durfte (Tabelle erlaubt). */
    const u = await crewUmfang(db, a, jetzt), f = a.crew.funktionen;
    eintraege = eintraege.filter((x) => {
      const o = x.nutzlast ? objektAus(x.nutzlast) : null, typ = o && o.objektTyp;
      if (x.tabelle === 'verlaeufe' && !x.geloescht && !typ) return false;
      if (x.geloescht) return x.tabelle === 'verlaeufe' || crewDarf(f, { tabelle: x.tabelle, id: x.id }, 'lesen');
      return crewDarf(f, { tabelle: x.tabelle, id: x.id, objektTyp: typ }, 'lesen') && crewImUmfang(u, x.tabelle, x.tabelle === 'verlaeufe' ? o.objektId : x.id, typ);
    });
    antwort.crew = { funktionen: f };
  }
  antwort.eintraege = eintraege;
  return antwort;
}

/* Schreibt ein Paket. „basis“ ist der Stand, den die App von diesem Datensatz kennt (0 = neu). Stimmt er nicht mehr, wird nichts überschrieben,
   der Datensatz kommt als Konflikt mit dem Stand des Dienstes zurück. */
async function abgleichSenden(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt, true), dr = raumVon(a);
  const b = await bodyLesen(request, MAX_ABGLEICH_BODY);
  const roh = Array.isArray(b.eintraege) ? b.eintraege : [];
  if (!roh.length || roh.length > MAX_PAKET) throw new HttpFehler(400, 'Ein Paket enthält 1 bis ' + MAX_PAKET + ' Datensätze.');
  const sauber = roh.map(satzPruefen), doppelt = {};
  if (a.crew) await crewSendenPruefen(db, a, sauber, jetzt);
  else await nichtAbgelaufen(db, a, jetzt);
  sauber.forEach((x) => { const k = x.tabelle + '/' + x.id; if (doppelt[k]) throw new HttpFehler(400, 'Ein Datensatz steht zweimal im Paket.'); doppelt[k] = true; });
  await abgleichStand(db, dr);
  const z = await db.prepare('UPDATE abgleich_stand SET seq = seq + ? WHERE datenraum_id = ? RETURNING seq, epoche').bind(sauber.length, dr).first();
  const erste = z.seq - sauber.length;
  const res = await db.batch(sauber.map((x, i) => db.prepare('INSERT INTO abgleich (datenraum_id, tabelle, objekt_id, seq, geloescht, fahrzeug_id, nutzlast, geaendert_am) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(datenraum_id, tabelle, objekt_id) DO UPDATE SET seq = excluded.seq, geloescht = excluded.geloescht, fahrzeug_id = excluded.fahrzeug_id, nutzlast = excluded.nutzlast, geaendert_am = excluded.geaendert_am WHERE abgleich.seq = ?')
    .bind(dr, x.tabelle, x.id, erste + i + 1, x.geloescht ? 1 : 0, x.fahrzeugId, x.nutzlast, jetzt, x.basis)));
  const angenommen = [], streit = [];
  sauber.forEach((x, i) => {
    const ch = res[i] && res[i].meta ? res[i].meta.changes : 0;
    if (ch > 0) angenommen.push({ tabelle: x.tabelle, id: x.id, seq: erste + i + 1 }); else streit.push(x);
  });
  let konflikte = [];
  if (streit.length) {
    const bed = streit.map(() => '(tabelle = ? AND objekt_id = ?)').join(' OR ');
    const werte = [dr]; streit.forEach((x) => { werte.push(x.tabelle, x.id); });
    const r = await db.prepare('SELECT tabelle, objekt_id, seq, geloescht, nutzlast FROM abgleich WHERE datenraum_id = ? AND (' + bed + ')').bind(...werte).all();
    konflikte = (r.results || []).map((x) => ({ tabelle: x.tabelle, id: x.objekt_id, seq: x.seq, geloescht: !!x.geloescht, nutzlast: x.geloescht ? null : x.nutzlast }));
  }
  return { ok: true, epoche: z.epoche, seq: z.seq, angenommen, konflikte };
}

/* Leert den Datenraum beim Dienst. ganz = auch die Sicherungen (beim Löschen des Kontos). */
async function datenraumLeeren(db, dr, ganz, env) {
  await dateienLoeschen(env, db, dr);
  await beilagenWeg(env, db, 'datenraum_id = ?', dr);
  await papiereWeg(env, db, 'datenraum_id = ?', dr);
  await zurueckWeg(env, db, 'datenraum_id = ?', dr);
  const l = [];
  if (ganz) {
    l.push(db.prepare('DELETE FROM sicherungsteil WHERE sicherung_id IN (SELECT id FROM sicherung WHERE datenraum_id = ?)').bind(dr));
    l.push(db.prepare('DELETE FROM sicherung WHERE datenraum_id = ?').bind(dr));
  }
  l.push(db.prepare('DELETE FROM abgleich WHERE datenraum_id = ?').bind(dr));
  /* Die Kennung des Standes ändert sich beim nächsten Zugriff, andere Geräte merken das und gleichen von vorn ab. */
  l.push(db.prepare('DELETE FROM abgleich_stand WHERE datenraum_id = ?').bind(dr));
  await db.batch(l);
}

async function abgleichLeeren(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt), dr = raumVon(a);
  const b = await bodyLesen(request);
  if (b.bestaetigung !== 'LÖSCHEN') throw new HttpFehler(400, 'Zum Löschen muss das Wort LÖSCHEN eingegeben werden.', { feld: 'bestaetigung' });
  await datenraumLeeren(db, dr, false, env);
  return { ok: true };
}

/* ---------- 13d: Dateien (Fotos, Scans, Dokumente) in R2 ---------- */

function dateiSpeicher(env) {
  if (!env || !env.DATEN) throw new HttpFehler(503, 'Der Dateispeicher (R2) ist beim Dienst noch nicht eingerichtet. Siehe EINRICHTUNG.md, Abschnitt „Update auf 13d“.');
  return env.DATEN;
}

function dateiZiel(url) {
  const tabelle = url.searchParams.get('tabelle') || '', id = url.searchParams.get('id') || '';
  if (!DATEI_TABELLEN.includes(tabelle)) throw new HttpFehler(400, 'Diese Art von Datei nimmt der Dienst nicht an.', { feld: 'tabelle' });
  if (!/^[A-Za-z0-9_.:-]{1,100}$/.test(id)) throw new HttpFehler(400, 'Eine Kennung ist ungültig.', { feld: 'id' });
  return { tabelle, id };
}

function dateiPfad(dr, tabelle, id) { return dr + '/' + tabelle + '/' + id; }

/* 13z (2.0.176): Speicher je Charterkonto, in der Verwaltung einstellbar. Ohne Eintrag oder ohne die SQL-Zeile 13z gilt 1 GB. */
const GB = 1024 * 1024 * 1024;
const MAX_SPEICHER_GB = 1000;
async function kontoGrenze(db, email) {
  /* 14j: Mit Basislizenz 10 GB je 20er-Stufe plus Zugekauftes. */
  const lz = await lizenzVon(db, email, 0);
  if (lz && lz.da) return lz.speicherGb * GB;
  try {
    const z = await db.prepare('SELECT speicher_gb AS n FROM charter_konto WHERE email = ?').bind(String(email || '').toLowerCase()).first();
    return z && z.n > 0 ? z.n * GB : MAX_KONTO_DATEI_BYTES;
  } catch (e) {
    if (fehltTabelle(e) || /no such column/i.test(String(e && e.message || e))) return MAX_KONTO_DATEI_BYTES;
    throw e;
  }
}

/* Nimmt eine Datei an. Der Inhalt kommt als Bytes im Körper der Anfrage (Content-Length nötig), er wird nicht in den Arbeitsspeicher gelesen. */
/* 14e: Dateien der Crew: Fotos zu Ereignissen (Cockpit), Dokumente und Nachweise (Papiere). Hochladen nur mit „nutzen“, Lesen ab „lesen“. */
const CREW_DATEI_FUNKTION = { ereignisdateien: 'cockpit', gpsdaten: 'cockpit', dateien: 'papiere', nachweisdateien: 'papiere' };
function crewDateiRecht(a, tabelle, art) {
  const r = a.crew.funktionen[CREW_DATEI_FUNKTION[tabelle]];
  if (!(art === 'schreiben' ? r === 'nutzen' : r === 'nutzen' || r === 'lesen')) throw new HttpFehler(403, 'Das darfst du als Crew nicht. Der Mieter hat es für dich eingeschränkt.', { crewRecht: true });
}
async function dateiHochladen(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt, true), dr = raumVon(a);
  const r2 = dateiSpeicher(env);
  const z = dateiZiel(new URL(request.url));
  if (a.crew) crewDateiRecht(a, z.tabelle, 'schreiben');
  await nichtAbgelaufen(db, a, jetzt);
  const laenge = parseInt(request.headers.get('Content-Length') || '', 10);
  if (!Number.isInteger(laenge) || laenge < 1 || !request.body) throw new HttpFehler(411, 'Die Datei ist leer oder ihre Größe fehlt.');
  if (laenge > MAX_DATEI_BYTES) throw new HttpFehler(413, 'Die Datei ist zu groß (höchstens ' + (MAX_DATEI_BYTES / 1048576) + ' MB).', { feld: 'groesse' });
  const verschluesselt = new URL(request.url).searchParams.get('verschluesselt') === '1' ? 1 : 0;
  const belegt = await db.prepare('SELECT COALESCE(SUM(groesse), 0) AS n FROM datei WHERE datenraum_id = ? AND NOT (tabelle = ? AND objekt_id = ?)').bind(dr, z.tabelle, z.id).first();
  const grenze = await kontoGrenze(db, a.email);
  if ((belegt ? belegt.n : 0) + laenge > grenze) throw new HttpFehler(413, 'Der Speicherplatz dieses Kontos ist voll (' + (grenze / GB) + ' GB).', { feld: 'groesse' });
  const pfad = dateiPfad(dr, z.tabelle, z.id);
  const o = await r2.put(pfad, request.body);
  if (!o || o.size !== laenge) {
    try { await r2.delete(pfad); } catch (e) { /* nichts zu tun */ }
    throw new HttpFehler(400, 'Die Datei ist nicht vollständig angekommen. Bitte noch einmal versuchen.');
  }
  await db.prepare('INSERT INTO datei (datenraum_id, tabelle, objekt_id, groesse, verschluesselt, erstellt_am) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(datenraum_id, tabelle, objekt_id) DO UPDATE SET groesse = excluded.groesse, verschluesselt = excluded.verschluesselt, erstellt_am = excluded.erstellt_am')
    .bind(dr, z.tabelle, z.id, laenge, verschluesselt, jetzt).run();
  return { ok: true, groesse: laenge, verschluesselt: !!verschluesselt, am: jetzt };
}

/* Gibt die Bytes einer Datei zurück (kein JSON). */
async function dateiHolen(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt, true), dr = raumVon(a);
  const r2 = dateiSpeicher(env);
  const z = dateiZiel(new URL(request.url));
  if (a.crew) crewDateiRecht(a, z.tabelle, 'lesen');
  const m = await db.prepare('SELECT groesse, verschluesselt FROM datei WHERE datenraum_id = ? AND tabelle = ? AND objekt_id = ?').bind(dr, z.tabelle, z.id).first();
  if (!m) throw new HttpFehler(404, 'Diese Datei liegt nicht beim Dienst.');
  const o = await r2.get(dateiPfad(dr, z.tabelle, z.id));
  if (!o) throw new HttpFehler(404, 'Diese Datei liegt nicht beim Dienst.');
  return new Response(o.body, { status: 200, headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(m.groesse), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Verschluesselt': m.verschluesselt ? '1' : '0' } });
}

async function dateiListe(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt, true), dr = raumVon(a);
  const nach = new URL(request.url).searchParams.get('nach') || '';
  const r = await db.prepare("SELECT tabelle, objekt_id, groesse, verschluesselt, erstellt_am FROM datei WHERE datenraum_id = ? AND (tabelle || '/' || objekt_id) > ? ORDER BY (tabelle || '/' || objekt_id) LIMIT ?").bind(dr, nach, DATEI_SEITE + 1).all();
  const alle = r.results || [], weiter = alle.length > DATEI_SEITE;
  let seite = alle.slice(0, DATEI_SEITE);
  const rest = seite;
  if (a.crew) {
    /* 14e: Die Crew sieht nur Dateien zu ihrem Boot und zu den Funktionen, die sie lesen darf. */
    const u = await crewUmfang(db, a, jetzt);
    seite = seite.filter((x) => CREW_DATEI_FUNKTION[x.tabelle] && a.crew.funktionen[CREW_DATEI_FUNKTION[x.tabelle]] !== 'gesperrt' && (u.drin.has(x.objekt_id) || u.akt.has(x.objekt_id)));
  }
  const sum = await db.prepare('SELECT COALESCE(SUM(groesse), 0) AS n FROM datei WHERE datenraum_id = ?').bind(dr).first();
  return { ok: true, weiter, nach: rest.length ? rest[rest.length - 1].tabelle + '/' + rest[rest.length - 1].objekt_id : nach, belegt: sum ? sum.n : 0, grenze: await kontoGrenze(db, a.email),
    dateien: seite.map((x) => ({ tabelle: x.tabelle, id: x.objekt_id, groesse: x.groesse, verschluesselt: !!x.verschluesselt, am: x.erstellt_am === undefined ? null : x.erstellt_am })) };
}

async function dateiLoeschenWeg(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt), dr = raumVon(a);
  await nichtAbgelaufen(db, a, jetzt);
  const r2 = dateiSpeicher(env);
  const b = await bodyLesen(request);
  const z = dateiZiel(new URL('https://x/?tabelle=' + encodeURIComponent(String(b.tabelle || '')) + '&id=' + encodeURIComponent(String(b.id || ''))));
  await r2.delete(dateiPfad(dr, z.tabelle, z.id));
  await db.prepare('DELETE FROM datei WHERE datenraum_id = ? AND tabelle = ? AND objekt_id = ?').bind(dr, z.tabelle, z.id).run();
  return { ok: true };
}

/* Löscht alle Dateien eines Datenraums (beim Leeren und beim Löschen des Kontos). Fehlt R2 oder die Tabelle, ist nichts zu löschen. */
async function dateienLoeschen(env, db, dr) {
  if (env && env.DATEN) {
    let weiter = true;
    while (weiter) {
      const l = await env.DATEN.list({ prefix: dr + '/', limit: 1000 });
      const keys = (l.objects || []).map((x) => x.key);
      if (keys.length) await env.DATEN.delete(keys);
      weiter = !!l.truncated && keys.length > 0;
    }
  }
  try { await db.prepare('DELETE FROM datei WHERE datenraum_id = ?').bind(dr).run(); } catch (e) { if (!/no such table/i.test(String(e && e.message || e))) throw e; }
}

/* ---------- 13b: verschlüsselte Sicherung (der Dienst sieht nur Bytes) ---------- */

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

async function sicherungAnfangen(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt), dr = raumVon(a);
  const b = await bodyLesen(request);
  const groesse = Number.isInteger(b.groesse) ? b.groesse : -1;
  if (groesse < 1 || groesse > MAX_SICHERUNG_BYTES) throw new HttpFehler(400, 'Die Sicherung ist zu groß für den Dienst (höchstens ' + (MAX_SICHERUNG_BYTES / 1048576) + ' MB). Sichere ohne Dateien.', { feld: 'groesse' });
  if (typeof b.summe !== 'string' || !/^[0-9a-f]{64}$/.test(b.summe)) throw new HttpFehler(400, 'Die Prüfsumme fehlt.', { feld: 'summe' });
  const id = crypto.randomUUID(), teile = Math.ceil(groesse / TEIL_BYTES);
  await db.batch([
    db.prepare('DELETE FROM sicherungsteil WHERE sicherung_id IN (SELECT id FROM sicherung WHERE datenraum_id = ? AND fertig = 0)').bind(dr),
    db.prepare('DELETE FROM sicherung WHERE datenraum_id = ? AND fertig = 0').bind(dr),
    db.prepare('INSERT INTO sicherung (id, datenraum_id, erstellt_am, app, groesse, teile, summe, fertig) VALUES (?, ?, ?, ?, ?, ?, ?, 0)').bind(id, dr, jetzt, typeof b.app === 'string' ? b.app.slice(0, 40) : null, groesse, teile, b.summe)
  ]);
  return { ok: true, id, teile, teilBytes: TEIL_BYTES };
}

async function sicherungTeil(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt), dr = raumVon(a);
  const b = await bodyLesen(request, MAX_BASE64_TEIL + 1024);
  const s = await db.prepare('SELECT teile, fertig FROM sicherung WHERE id = ? AND datenraum_id = ?').bind(String(b.id || ''), dr).first();
  if (!s || s.fertig) throw new HttpFehler(404, 'Diese Sicherung gibt es nicht oder sie ist schon fertig.');
  if (!Number.isInteger(b.nr) || b.nr < 0 || b.nr >= s.teile) throw new HttpFehler(400, 'Die Nummer des Teils passt nicht.', { feld: 'nr' });
  if (typeof b.daten !== 'string' || !b.daten || b.daten.length > MAX_BASE64_TEIL || !BASE64.test(b.daten)) throw new HttpFehler(400, 'Der Teil ist ungültig oder zu groß.', { feld: 'daten' });
  await db.prepare('INSERT OR REPLACE INTO sicherungsteil (sicherung_id, nr, daten) VALUES (?, ?, ?)').bind(b.id, b.nr, b.daten).run();
  return { ok: true };
}

async function sicherungFertig(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt), dr = raumVon(a);
  const b = await bodyLesen(request);
  const s = await db.prepare('SELECT teile, fertig FROM sicherung WHERE id = ? AND datenraum_id = ?').bind(String(b.id || ''), dr).first();
  if (!s || s.fertig) throw new HttpFehler(404, 'Diese Sicherung gibt es nicht oder sie ist schon fertig.');
  const n = await db.prepare('SELECT COUNT(*) AS n FROM sicherungsteil WHERE sicherung_id = ?').bind(b.id).first();
  if (!n || n.n !== s.teile) throw new HttpFehler(400, 'Es fehlen Teile der Sicherung. Bitte noch einmal sichern.');
  const alte = await db.prepare('SELECT id FROM sicherung WHERE datenraum_id = ? AND fertig = 1 ORDER BY erstellt_am DESC, id DESC LIMIT -1 OFFSET ?').bind(dr, SICHERUNGEN_BEHALTEN - 1).all();
  const weg = (alte.results || []).map((x) => x.id);
  const l = [db.prepare('UPDATE sicherung SET fertig = 1 WHERE id = ?').bind(b.id)];
  weg.forEach((id) => { l.push(db.prepare('DELETE FROM sicherungsteil WHERE sicherung_id = ?').bind(id), db.prepare('DELETE FROM sicherung WHERE id = ?').bind(id)); });
  await db.batch(l);
  return { ok: true, entfernt: weg.length };
}

async function sicherungListe(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt), dr = raumVon(a);
  const r = await db.prepare('SELECT id, erstellt_am, app, groesse, teile, summe FROM sicherung WHERE datenraum_id = ? AND fertig = 1 ORDER BY erstellt_am DESC, id DESC').bind(dr).all();
  return { ok: true, sicherungen: (r.results || []).map((x) => ({ id: x.id, erstelltAm: x.erstellt_am, app: x.app, groesse: x.groesse, teile: x.teile, summe: x.summe })) };
}

async function sicherungHolen(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt), dr = raumVon(a);
  const u = new URL(request.url), id = u.searchParams.get('id') || '', nr = parseInt(u.searchParams.get('nr') || '', 10);
  const t = await db.prepare('SELECT t.daten AS daten FROM sicherungsteil t JOIN sicherung s ON s.id = t.sicherung_id WHERE s.id = ? AND s.datenraum_id = ? AND s.fertig = 1 AND t.nr = ?').bind(id, dr, Number.isInteger(nr) ? nr : -1).first();
  if (!t) throw new HttpFehler(404, 'Dieser Teil der Sicherung wurde nicht gefunden.');
  return { ok: true, daten: t.daten };
}

async function sicherungLoeschen(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt), dr = raumVon(a);
  const b = await bodyLesen(request);
  const id = String(b.id || '');
  await db.batch([
    db.prepare('DELETE FROM sicherungsteil WHERE sicherung_id IN (SELECT id FROM sicherung WHERE id = ? AND datenraum_id = ?)').bind(id, dr),
    db.prepare('DELETE FROM sicherung WHERE id = ? AND datenraum_id = ?').bind(id, dr)
  ]);
  return { ok: true };
}

/* ---------- 13c: Freigaben (je Fahrzeug und Zeitraum) und Kontroll-Freigabe per Code ---------- */

/* Ein Gast liest nur über die Wege „/geteilt/…“, nie über die Wege des Abgleichs (die gelten immer nur für den eigenen Datenraum).
   Schreiben darf ein Gast nirgends. Die Rechte werden bei jeder Anfrage neu geprüft: Konto, Annahme, Zeitraum, Widerruf. */
const CODE_ZEICHEN = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const EINLADUNG_CODE_LAENGE = 10;
const KONTROLLE_CODE_LAENGE = 8;
const MAX_FREIGABEN = 5000;
/* Einladungen je Stunde (2.0.174). Ein Charterkonto verschickt beim Sammel-Import viele auf einmal. */
const EINLADUNGEN_JE_STUNDE = 100;
const EINLADUNGEN_JE_STUNDE_CHARTER = 1000;
const MAX_KONTROLLEN = 10;
const KONTROLLE_MAX_STUNDEN = 168;
const KONTROLLE_STANDARD_STUNDEN = 24;
const FREIGABE_MONATE = 12;
const SICHT_DURCHFUEHRUNGEN = 500;
const SICHT_STAENDE = 200;

function zufallCode(laenge) {
  const grenze = 256 - (256 % CODE_ZEICHEN.length);
  let s = '';
  while (s.length < laenge) {
    for (const b of crypto.getRandomValues(new Uint8Array(laenge * 2))) {
      if (b < grenze && s.length < laenge) s += CODE_ZEICHEN[b % CODE_ZEICHEN.length];
    }
  }
  return s;
}

/* Code aus der Eingabe: Groß, ohne Leerzeichen und Striche. Gibt null zurück, wenn er nicht passt. */
function codeSauber(roh, laenge) {
  const t = typeof roh === 'string' ? roh.toUpperCase().replace(/[\s-]+/g, '') : '';
  if (t.length !== laenge) return null;
  for (const c of t) { if (CODE_ZEICHEN.indexOf(c) < 0) return null; }
  return t;
}

async function codeAbdruck(env, zweck, code) { return zuHex(await hmac(pepper(env), zweck + ':' + code)); }

function datumTeile(t) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(typeof t === 'string' ? t : '');
  if (!m) return null;
  const y = +m[1], mo = +m[2], d = +m[3];
  const x = new Date(Date.UTC(y, mo - 1, d));
  return x.getUTCFullYear() === y && x.getUTCMonth() === mo - 1 && x.getUTCDate() === d ? { y, mo, d } : null;
}
function datumText(ms) { return new Date(ms).toISOString().slice(0, 10); }
function tagAnfang(text) { const t = datumTeile(text); return Date.UTC(t.y, t.mo - 1, t.d, 0, 0, 0, 0); }
function tagEnde(text) { const t = datumTeile(text); return Date.UTC(t.y, t.mo - 1, t.d, 23, 59, 59, 999); }
/* Datum plus Monate, Monatsende bleibt Monatsende. */
function plusMonate(text, n) {
  const t = datumTeile(text), gesamt = t.y * 12 + (t.mo - 1) + n, y = Math.floor(gesamt / 12), mo = (gesamt % 12) + 1;
  const tage = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return datumText(Date.UTC(y, mo - 1, Math.min(t.d, tage)));
}

function kennung(roh, name) {
  if (typeof roh !== 'string' || !/^[A-Za-z0-9_.:-]{1,100}$/.test(roh)) throw new HttpFehler(400, 'Eine Kennung ist ungültig.', { feld: name || 'id' });
  return roh;
}

/* Das Fahrzeug muss im Datenraum des Besitzers liegen und darf nicht gelöscht sein. */
async function fahrzeugDa(db, dr, fz) {
  const r = await db.prepare("SELECT 1 AS da FROM abgleich WHERE datenraum_id = ? AND tabelle = 'fahrzeuge' AND objekt_id = ? AND geloescht = 0").bind(dr, fz).first();
  return !!r;
}

function freigabeStatus(f, jetzt) {
  if (f.widerrufen_am) return 'widerrufen';
  if (!f.angenommen_am) return f.einladung_bis <= jetzt || f.laeuft_ab <= jetzt ? 'abgelaufen' : 'eingeladen';
  if (f.laeuft_ab <= jetzt) return 'abgelaufen';
  if (f.ab_am > jetzt) return f.plan_ab !== null && f.plan_ab !== undefined && f.plan_ab <= jetzt ? 'planung' : 'wartet';
  return 'aktiv';
}

const NAME_VON_FAHRZEUG = "(SELECT json_extract(e.nutzlast, '$.werte.bezeichnung') FROM abgleich e WHERE e.datenraum_id = f.datenraum_id AND e.tabelle = 'eintraege' AND e.fahrzeug_id = f.fahrzeug_id AND e.geloescht = 0 ORDER BY json_extract(e.nutzlast, '$.nr') DESC LIMIT 1)";

/* Gäste (Bau B, 2.0.74): Gäste gibt es nur mit Online-Stufe (Testwoche, Mittel, Voll, Entwickler), Basic hat keine. Die Zahl der Gäste ist die Zahl der Geräte der Stufe
   minus die eigenen Geräte (angemeldete Geräte des Besitzers). Es gibt keinen eigenen Deckel. Ein Gast zählt einmal, auch bei mehreren Fahrzeugen. */
/* 14d: Crew-Freigaben des Charterers sieht die Basis nirgends. Ohne die SQL-Zeilen 14d gibt es keine. */
const crewDa = new WeakMap();
async function ohneCrew(db, vor) {
  if (!crewDa.has(db)) {
    try { await db.prepare('SELECT crew_von FROM freigabe LIMIT 1').first(); crewDa.set(db, true); } catch (e) {
      if (!/no such column/i.test(String(e && e.message || e))) throw e;
      return '';
    }
  }
  return ' AND ' + (vor || '') + 'crew_von IS NULL';
}
async function gaesteStand(db, a, dr, jetzt, ohneEmail) {
  const st = await stufeVon(db, a.id, jetzt, true);
  if (!st) return { st: null, erlaubt: true, grenze: null, eigene: 0, belegt: 0, frei: null };
  const eigene = await db.prepare('SELECT COUNT(*) AS n FROM sitzung WHERE nutzer_id = ? AND laeuft_ab > ?').bind(a.id, jetzt).first();
  const belegt = await db.prepare('SELECT COUNT(DISTINCT email) AS n FROM freigabe WHERE datenraum_id = ? AND widerrufen_am IS NULL AND laeuft_ab > ? AND (angenommen_am IS NOT NULL OR einladung_bis > ?) AND email <> ?' + await ohneCrew(db))
    .bind(dr, jetzt, jetzt, ohneEmail || '').first();
  const e = eigene ? eigene.n : 0, b = belegt ? belegt.n : 0;
  const grenze = st.grenzen.geraete === null || st.grenzen.geraete === undefined ? null : Math.max(0, st.grenzen.geraete - e);
  return { st, erlaubt: st.basis ? !!STUFEN[st.basis].online : !!st.grenzen.online, grenze, eigene: e, belegt: b, frei: grenze === null ? null : Math.max(0, grenze - b) };
}

/* Der Halter bestätigt, dass er den Nachweis gesehen hat (Art und „gültig bis“). Es wird kein Scan und keine Nummer gespeichert. */
function befaehigungPruefen(b, bis) {
  const art = typeof b.nachweisArt === 'string' ? b.nachweisArt.trim() : '';
  if (!art) throw new HttpFehler(400, 'Bitte angeben, welchen Nachweis du gesehen hast (zum Beispiel Führerschein).', { feld: 'nachweisArt' });
  if (art.length > 60) throw new HttpFehler(400, 'Die Bezeichnung des Nachweises ist zu lang (höchstens 60 Zeichen).', { feld: 'nachweisArt' });
  let nachweisBis = null;
  if (b.nachweisBis !== undefined && b.nachweisBis !== null && b.nachweisBis !== '') {
    if (!datumTeile(b.nachweisBis)) throw new HttpFehler(400, 'Das Datum „Nachweis gültig bis“ ist ungültig.', { feld: 'nachweisBis' });
    if (b.nachweisBis < bis) throw new HttpFehler(400, 'Der Nachweis läuft am ' + b.nachweisBis + ' ab, die Freigabe endet am ' + bis + '. Kürze die Freigabe oder lass den Nachweis erneuern.', { feld: 'nachweisBis' });
    nachweisBis = b.nachweisBis;
  }
  if (b.bestaetigt !== true) throw new HttpFehler(400, 'Bitte bestätige, dass du den Nachweis der Person gesehen hast. Ohne diese Bestätigung gibt es keinen Verleih.', { feld: 'bestaetigt' });
  return { art, bis: nachweisBis };
}

/* Rechte der Freigabe (13f-2). „lesen“ = nur ansehen (wie bisher), „mitnutzen“ = der Gast erfasst Kilometer, Fahrzeugkosten und Störungen und erzeugt Kontroll-Codes.
   Mit „mitnutzen“ braucht der Gast einen Namen, der an seinen Einträgen steht. Dokumente lassen sich je Freigabe ausnehmen (zum Beispiel der Kaufvertrag). */
const RECHTE = ['lesen', 'mitnutzen'];
const MAX_AUSNAHMEN = 50;
function mitnutzungPruefen(b) {
  /* 13o: Leihen heißt nutzen. „Nur ansehen“ gibt es bei neuen Verleihen nicht mehr (ältere Freigaben behalten ihre Rechte bis zum Ende). */
  const rechte = 'mitnutzen';
  const gastName = typeof b.gastName === 'string' ? b.gastName.trim() : '';
  if (gastName.length > 40) throw new HttpFehler(400, 'Der Name ist zu lang (höchstens 40 Zeichen).', { feld: 'gastName' });
  let ausnahmen = [];
  if (b.ausnahmen !== undefined && b.ausnahmen !== null) {
    if (!Array.isArray(b.ausnahmen) || b.ausnahmen.length > MAX_AUSNAHMEN) throw new HttpFehler(400, 'Die Liste der ausgenommenen Dokumente ist ungültig (höchstens ' + MAX_AUSNAHMEN + ').', { feld: 'ausnahmen' });
    ausnahmen = [...new Set(b.ausnahmen.map((x) => kennung(x, 'ausnahmen')))];
  }
  return { rechte, gastName: gastName || null, ausnahmen: ausnahmen.filter((x) => !x.startsWith('opt:')), fixAnteil: b.fixAnteil === true };
}
/* 13m: Der Schalter „anteilige Fixkosten“ steht als Marke in derselben Spalte wie die ausgenommenen Dokumente (keine neue SQL-Zeile). */
const FIX_MARKE = 'opt:fixanteil';
function spalteLesen(roh) {
  if (!roh) return [];
  try { const l = JSON.parse(roh); return Array.isArray(l) ? l.filter((x) => typeof x === 'string') : []; } catch (e) { return []; }
}
function ausnahmenLesen(roh) { return spalteLesen(roh).filter((x) => !x.startsWith('opt:')); }
function fixAnteilLesen(roh) { return spalteLesen(roh).includes(FIX_MARKE); }
function spalteSchreiben(mn) {
  const l = mn.ausnahmen.concat(mn.fixAnteil ? [FIX_MARKE] : [], mn.charter ? [CHARTER_MARKE] : [], mn.zeit ? [ZEIT_MARKE + mn.zeit.ab + '|' + mn.zeit.bis + '|' + mn.zeit.zone] : [], mn.hinweis ? [HINWEIS_MARKE + mn.hinweis] : [], mn.storniert ? [STORNO_MARKE] : []);
  return l.length ? JSON.stringify(l) : null;
}

/* ---------- 13x (2.0.174): Charter ----------
   Marken in derselben Spalte: „opt:charter“ kennzeichnet die Buchung, „opt:zeit|HH:MM|HH:MM|Zone“ hält Übernahme und Rückgabe in Ortszeit der Basis.
   „ab_am“ und „laeuft_ab“ sind die genauen Zeitpunkte. */
const CHARTER_MARKE = 'opt:charter';
const ZEIT_MARKE = 'opt:zeit|';
/* 14h: Hinweis zur Buchung (Kundenwünsche, nur für die Basis) und „storniert“. */
const HINWEIS_MARKE = 'opt:hinweis|', STORNO_MARKE = 'opt:storniert';
const HINWEIS_MAX = 200;
function hinweisSauber(t) { return typeof t === 'string' ? t.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/ {2,}/g, ' ').trim().slice(0, HINWEIS_MAX) : ''; }
function hinweisLesen(roh) { const m = spalteLesen(roh).find((x) => x.startsWith(HINWEIS_MARKE)); return m ? m.slice(HINWEIS_MARKE.length) : ''; }
const ZONE_STANDARD = 'Europe/Berlin';
function charterLesen(roh) { return spalteLesen(roh).includes(CHARTER_MARKE); }
function zeitLesen(roh) {
  const m = spalteLesen(roh).find((x) => x.startsWith(ZEIT_MARKE));
  if (!m) return null;
  const [, ab, bis, zone] = m.split('|');
  return { ab, bis, zone: zoneSauber(zone) || ZONE_STANDARD };
}
function uhrzeitSauber(t) { return typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t) ? t : null; }
function zoneSauber(z) {
  if (typeof z !== 'string' || !/^[A-Za-z0-9_+\-/]{1,60}$/.test(z)) return null;
  try { new Intl.DateTimeFormat('en-US', { timeZone: z }); return z; } catch (e) { return null; }
}
/* Datum und Uhrzeit, wie sie in der Zone auf der Uhr stehen, als Zahl wie bei UTC. */
function wandUhr(ms, zone) {
  const t = {};
  for (const x of new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(ms))) t[x.type] = +x.value;
  return Date.UTC(t.year, t.month - 1, t.day, t.hour, t.minute, t.second);
}
function ortsZeit(datum, uhr, zone) {
  const d = datumTeile(datum), soll = Date.UTC(d.y, d.mo - 1, d.d, +uhr.slice(0, 2), +uhr.slice(3));
  let ms = soll;
  for (let i = 0; i < 2; i++) ms -= wandUhr(ms, zone) - soll;
  return ms;
}
/* Tag einer Grenze der Freigabe, in der Zeit der Basis. Ohne Uhrzeit wie bisher. */
function tagVon(f, ms) { const z = zeitLesen(f.ausnahmen); return z ? datumText(wandUhr(ms, z.zone)) : datumText(ms); }
function abText(f) { const z = zeitLesen(f.ausnahmen); return tagVon(f, f.ab_am) + (z ? ' ' + z.ab : ''); }
function bisText(f) { const z = zeitLesen(f.ausnahmen); return tagVon(f, f.laeuft_ab) + (z ? ' ' + z.bis : ''); }
/* Ohne „Nachweis gesehen“ bei der Einladung (Nr. 5) bleibt es beim Ansehen und Planen, bis der Verleiher bei der Übergabe bestätigt.
   Fehlt die Spalte (alter Datenbankstand), gilt der Nachweis als bestätigt. */
function unbestaetigt(f) { return f.bestaetigt_am === null; }

async function charterKonto(db, email) {
  const wer = String(email || '').toLowerCase(), sql = (extra) => 'SELECT email, basis, uebernahme, rueckgabe, zone' + extra + ' FROM charter_konto WHERE email = ?';
  try {
    try { return await db.prepare(sql(', vorgabe, profil, mail')).bind(wer).first() || null; } catch (e) {
      if (!/no such column/i.test(String(e && e.message || e))) throw e;
    }
    try { return await db.prepare(sql(', vorgabe, profil')).bind(wer).first() || null; } catch (e) {
      /* Ohne die SQL-Zeile 13y gibt es noch keine Profile: Dann gilt die Vorbelegung (das Gesperrte bleibt gesperrt). */
      if (!/no such column/i.test(String(e && e.message || e))) throw e;
      return await db.prepare(sql('')).bind(wer).first() || null;
    }
  } catch (e) { if (fehltTabelle(e)) return null; throw e; }
}
function basisAntwort(c) { return c ? { basis: c.basis || '', uebernahme: c.uebernahme || '', rueckgabe: c.rueckgabe || '', zone: c.zone || '', vorgabe: !!c.vorgabe, profil: profilLesen(c.profil), mail: mailLesen(c.mail), hotline: hotlineLesen(c.mail) } : null; }

/* ---------- 13y (2.0.175): Was der Charterkunde sieht und darf ----------
   Ein Profil je Unternehmen, bei Bedarf abweichend je Bootsart. „f“ sind die Häkchen für Funktionen, „dokAus“ die Namen der Dokumente und Nachweise,
   die der Kunde nicht sieht, „fristAn“ die Namen der Fristen, die er sieht. Teile ändern, Reparatur und Wartung bleiben immer bei der Basis. */
const SICHT_VORGABE = Object.freeze({ logbuch: true, toern: true, wetter: true, notfunk: true, stoerung: true, zaehler: true, frueher: false, wartung: false, pruefung: false, kosten: false });
const BOOTSARTEN = ['motorboot', 'segelboot', 'hausboot', 'wohnmobil', 'wohnwagen']; /* 14a: auch Wohnmobilvermieter */
const MAX_NAMEN = 200;
function namenListe(x) {
  const da = new Set(), aus = [];
  for (const n of (Array.isArray(x) ? x : [])) {
    const t = typeof n === 'string' ? n.trim().slice(0, 120) : '';
    if (t && !da.has(t.toLowerCase()) && aus.length < MAX_NAMEN) { da.add(t.toLowerCase()); aus.push(t); }
  }
  return aus;
}
function sichtSauber(x) {
  const f = {};
  for (const k of Object.keys(SICHT_VORGABE)) f[k] = x && x.f && typeof x.f[k] === 'boolean' ? x.f[k] : SICHT_VORGABE[k];
  return { f, dokAus: namenListe(x && x.dokAus), fristAn: namenListe(x && x.fristAn) };
}
function profilSauber(x) {
  const p = sichtSauber(x);
  p.arten = {};
  for (const a of BOOTSARTEN) if (x && x.arten && x.arten[a]) p.arten[a] = sichtSauber(x.arten[a]);
  return p;
}
function profilLesen(roh) { let x = null; try { x = roh ? JSON.parse(roh) : null; } catch (e) { x = null; } return profilSauber(x); }
function bootsArt(art) { return BOOTSARTEN.find((a) => String(art || '') === a || String(art || '').startsWith(a + '-')) || null; }
/* Die Sicht, die für dieses Boot gilt. */
async function sichtFuer(db, dr, fz, c) {
  const p = profilLesen(c && c.profil);
  let art = null;
  const r = await db.prepare("SELECT nutzlast FROM abgleich WHERE datenraum_id = ? AND tabelle = 'fahrzeuge' AND objekt_id = ? AND geloescht = 0").bind(dr, fz).first();
  const o = (r && objektAus(r.nutzlast)) || {};
  if (r) art = bootsArt(o.art);
  const s = (art && p.arten[art]) || p;
  /* 14l: Ab wann der Kunde die Unterlagen sieht, steht am Fahrzeug. Vorbelegt ist „ab Übernahme“. */
  return { f: s.f, dokAus: s.dokAus, fristAn: s.fristAn, unterlagenVorher: !!o.unterlagenVorher };
}
async function kontoVonRaum(db, dr) {
  const o = await db.prepare('SELECT n.email AS email FROM datenraum d JOIN nutzer n ON n.id = d.nutzer_id WHERE d.id = ?').bind(dr).first();
  return o ? charterKonto(db, o.email) : null;
}
const klein = (t) => String(t || '').trim().toLowerCase();
/* Namen der Dokumente oder Fristen eines Fahrzeugs (aus dem neuesten Verlauf): Kennung -> Name. */
async function namenVon(db, dr, fz, typ, tabelle) {
  const r = await db.prepare("SELECT v.nutzlast AS v FROM abgleich v WHERE v.datenraum_id = ? AND v.tabelle = 'verlaeufe' AND v.geloescht = 0 AND json_extract(v.nutzlast, '$.objektTyp') = ? AND json_extract(v.nutzlast, '$.objektId') IN (SELECT objekt_id FROM abgleich WHERE datenraum_id = ? AND tabelle = ? AND fahrzeug_id = ? AND geloescht = 0)")
    .bind(dr, typ, dr, tabelle, fz).all();
  const neu = new Map();
  for (const z of (r.results || [])) {
    const v = objektAus(z.v);
    if (!v || !v.werte) continue;
    const alt = neu.get(v.objektId);
    if (!alt || (v.nr || 0) > alt.nr) neu.set(v.objektId, { nr: v.nr || 0, name: v.werte.bezeichnung || '', nein: v.werte.mieter === 'nein' });
  }
  return neu;
}
/* Dokumente, die das Profil ausschließt. Sie wirken wie die bei der Buchung ausgenommenen: Liste, Datei, Kontroll-Code. */
async function dokumenteAusProfil(db, dr, fz, dokAus) {
  const aus = new Set(dokAus.map(klein));
  /* 14k: In der Fahrzeugmappe abgewählte Unterlagen („mieter: nein“) wirken genauso. */
  return [...(await namenVon(db, dr, fz, 'dokument', 'dokumente'))].filter(([, v]) => v.nein || aus.has(klein(v.name || 'Dokument'))).map(([id]) => id);
}
/* 14k: Beim Charter bleiben Fotos an Vorgängen der Basis (auch von früheren Kunden) immer weg. Vor der Übernahme, wenn die Basis
   nichts anderes wählt, alle Unterlagen. */
async function charterDokSperren(db, dr, fz, erst) {
  const r = await db.prepare("SELECT objekt_id AS id FROM abgleich WHERE datenraum_id = ? AND tabelle = 'dokumente' AND fahrzeug_id = ?" + (erst ? '' : " AND json_extract(nutzlast, '$.vorgangId') IS NOT NULL")).bind(dr, fz).all();
  return (r.results || []).map((x) => x.id);
}

/* Von gesperrten Teilen gehen nur Name und Art hinaus (Entscheidung B): keine Wartungsdaten, Nummern, Hersteller oder Preise.
   „Art“ heißt auch: Inhalt und Fassungsvermögen eines Tanks, Verbraucher ja oder nein, Reffstufen eines Segels, sonst gehen Tanken und Segeln nicht. */
const TEIL_NAME_ART = ['bezeichnung', 'kurzname', 'anzahl', 'ausgebautAm', 'verbraucher', 'stromRolle', 'stoff', 'quellen'];
const TEIL_MERKMALE = /^(tankinhalt|kapazität|reff)/i;
function teileNurNameArt(k) {
  const neueste = new Map();
  for (const x of k) {
    if (x.tabelle !== 'komponenteneintraege') continue;
    const o = objektAus(x.nutzlast);
    if (!o || o.sichtbarkeit) continue;
    const alt = neueste.get(o.komponenteId);
    if (!alt || (o.nr || 0) > (alt.o.nr || 0)) neueste.set(o.komponenteId, { o, x });
  }
  const bleibt = new Map();
  for (const { o, x } of neueste.values()) {
    const werte = {};
    for (const n of TEIL_NAME_ART) if (o.werte && o.werte[n] !== undefined) werte[n] = o.werte[n];
    const m = (o.werte && Array.isArray(o.werte.merkmale) ? o.werte.merkmale : []).filter((e) => e && TEIL_MERKMALE.test(String(e.name || '')));
    if (m.length) werte.merkmale = m;
    bleibt.set(x, JSON.stringify({ id: o.id, komponenteId: o.komponenteId, nr: o.nr, werte, quelle: 'hand', korrekturZu: null, erstelltAm: o.erstelltAm }));
  }
  return k.filter((x) => x.tabelle !== 'komponenteneintraege' || bleibt.has(x)).map((x) => {
    if (x.tabelle === 'komponenteneintraege') return { tabelle: x.tabelle, id: x.id, nutzlast: bleibt.get(x) };
    if (x.tabelle !== 'komponenten') return x;
    const o = objektAus(x.nutzlast) || {};
    return { tabelle: x.tabelle, id: x.id, nutzlast: JSON.stringify({ id: o.id, fahrzeugId: o.fahrzeugId, parentId: o.parentId || null, art: o.art || null, erstelltAm: o.erstelltAm }) };
  });
}

/* Die Basis wählt selbst, solange MobiMory keine feste Vorgabe für das Unternehmen eingestellt hat. */
async function charterProfilSetzen(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const b = await bodyLesen(request, 64 * 1024);
  const c = await charterKonto(db, a.email);
  if (!c) throw new HttpFehler(403, 'Das ist kein Charterkonto.');
  if (c.vorgabe) throw new HttpFehler(403, 'Was deine Kunden sehen, ist fest vorgegeben. Änderungen gehen über MobiMory.');
  try { await db.prepare('UPDATE charter_konto SET profil = ?, am = ? WHERE email = ?').bind(JSON.stringify(profilSauber(b.profil)), jetzt, a.email).run(); } catch (e) { throw profilFehler(e); }
  return { ok: true };
}
function profilFehler(e) { if (/no such column|has no column/i.test(String(e && e.message || e))) return new HttpFehler(503, 'Im Dienst fehlt die SQL-Zeile 13y (Charter-Ansicht). Siehe server/EINRICHTUNG.md, „Update 2.0.175“.'); return charterFehlt(e); }

/* Die Basis stellt Name, „Übernahme ab“ und „Rückgabe bis“ einmal ein (Nr. 1a). */
async function charterBasisSetzen(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const b = await bodyLesen(request);
  const konto = await charterKonto(db, a.email);
  if (!konto) throw new HttpFehler(403, 'Das ist kein Charterkonto.');
  await nichtAbgelaufen(db, a, jetzt);
  const basis = typeof b.basis === 'string' ? b.basis.trim() : '';
  if (!basis || basis.length > 60) throw new HttpFehler(400, 'Bitte den Namen der Basis angeben (höchstens 60 Zeichen).', { feld: 'basis' });
  const uebernahme = uhrzeitSauber(b.uebernahme), rueckgabe = uhrzeitSauber(b.rueckgabe);
  if (!uebernahme) throw new HttpFehler(400, 'Bitte die Uhrzeit für „Übernahme ab“ angeben.', { feld: 'uebernahme' });
  if (!rueckgabe) throw new HttpFehler(400, 'Bitte die Uhrzeit für „Rückgabe bis“ angeben.', { feld: 'rueckgabe' });
  await db.prepare('UPDATE charter_konto SET basis = ?, uebernahme = ?, rueckgabe = ?, zone = ?, am = ? WHERE email = ?').bind(basis, uebernahme, rueckgabe, zoneSauber(b.zone) || ZONE_STANDARD, jetzt, a.email).run();
  if (b.hotline !== undefined) {
    const hotline = hotlineSauber(b.hotline);
    try { await db.prepare('UPDATE charter_konto SET mail = ? WHERE email = ?').bind(JSON.stringify({ ...mailLesen(konto.mail), ...(hotline ? { hotline } : {}) }), a.email).run(); } catch (e) {
      if (/no such column|has no column/i.test(String(e && e.message || e))) { if (hotline) throw new HttpFehler(503, 'Im Dienst fehlt die SQL-Zeile 14b (Mailtext). Siehe server/EINRICHTUNG.md, „Update 2.0.178“.'); } else throw e;
    }
  }
  return { ok: true };
}

function charterFehlt(e) { if (fehltTabelle(e)) return new HttpFehler(503, 'Im Dienst fehlt die SQL-Zeile 13x (Charter). Siehe server/EINRICHTUNG.md, „Update 2.0.174“.'); return e; }
/* Charterkonten schaltet ein Admin frei (Nr. 10), auch schon vor der Registrierung. */
async function verwaltungCharterListe(request, env, db, jetzt) {
  await verwaltungPruefen(request, db, jetzt, true);
  try {
    /* „SELECT *“: Fehlende Spalten eines alten Datenbankstands bleiben einfach leer. */
    const r = await db.prepare('SELECT * FROM charter_konto ORDER BY email LIMIT 500').all();
    const guthaben = new Map();
    for (const x of (r.results || [])) { const g = await guthabenVon(db, x.email, monatText(jetzt)); if (g) guthaben.set(x.email, g.restCent); }
    return { ok: true, konten: (r.results || []).map((x) => {
      const l = lizenzAus(x, jetzt);
      const weg = l.abgelaufen ? new Date(l.bis) : null;
      if (weg) weg.setUTCFullYear(weg.getUTCFullYear() + 1);
      return { email: x.email, basis: x.basis || '', guthabenCent: guthaben.get(x.email) || 0, vorgabe: !!x.vorgabe, profil: profilLesen(x.profil), speicherGb: x.speicher_gb || null,
        lizenzBis: l.da ? lizenzDatum(l.bis) : null, abgelaufen: l.abgelaufen, pilot: l.pilot, sperre: l.sperre, boote: l.fahrzeuge, zusatzGb: l.zusatzGb, lizenzSpeicherGb: l.da ? l.speicherGb : null,
        loeschenAb: weg ? lizenzDatum(weg.getTime()) : null };
    }) };
  } catch (e) { throw charterFehlt(e); }
}
async function verwaltungCharterSetzen(request, env, db, jetzt) {
  await verwaltungPruefen(request, db, jetzt, true);
  const b = await bodyLesen(request);
  const email = emailNormal(b.email);
  let speicher;
  if (b.speicherGb !== undefined) {
    speicher = b.speicherGb === null || b.speicherGb === '' ? null : Number(b.speicherGb);
    if (speicher !== null && !(Number.isInteger(speicher) && speicher >= 1 && speicher <= MAX_SPEICHER_GB)) throw new HttpFehler(400, 'Bitte eine ganze Zahl von 1 bis ' + MAX_SPEICHER_GB + ' eingeben.', { feld: 'speicherGb' });
  }
  /* 14j: Basislizenz. Nur was mitkommt, wird geändert. */
  const lizenz = {};
  if (b.lizenzBis !== undefined) {
    if (b.lizenzBis === null || b.lizenzBis === '') lizenz.lizenz_bis = null;
    else if (datumTeile(b.lizenzBis)) lizenz.lizenz_bis = ortsZeit(b.lizenzBis, '23:59', ZONE_STANDARD) + 59999;
    else throw new HttpFehler(400, 'Das Datum „Lizenz bis“ ist ungültig.', { feld: 'lizenzBis' });
  }
  if (b.pilot !== undefined) lizenz.pilot = b.pilot === true ? 1 : 0;
  if (b.sperre !== undefined) lizenz.sperre = b.sperre === true ? 1 : 0;
  if (b.boote !== undefined) {
    const n = b.boote === null || b.boote === '' ? LIZENZ_STUFE : Number(b.boote);
    if (!(Number.isInteger(n) && n >= LIZENZ_STUFE && n <= MAX_LIZENZ_FAHRZEUGE && n % LIZENZ_STUFE === 0)) throw new HttpFehler(400, 'Fahrzeuge gibt es in 20er-Schritten (20, 40, 60 …).', { feld: 'boote' });
    lizenz.boote = n;
  }
  if (b.zusatzGb !== undefined) {
    const n = b.zusatzGb === null || b.zusatzGb === '' ? 0 : Number(b.zusatzGb);
    if (!(Number.isInteger(n) && n >= 0 && n <= MAX_SPEICHER_GB && n % LIZENZ_GB === 0)) throw new HttpFehler(400, 'Zusatzspeicher gibt es in 10-GB-Schritten (0, 10, 20 …).', { feld: 'zusatzGb' });
    lizenz.zusatz_gb = n;
  }
  try {
    if (b.aktiv === false) await db.prepare('DELETE FROM charter_konto WHERE email = ?').bind(email).run();
    else {
      await db.prepare('INSERT INTO charter_konto (email, am) VALUES (?, ?) ON CONFLICT(email) DO NOTHING').bind(email, jetzt).run();
      /* 2.0.175: feste Vorgabe oder „keine Einschränkungen“, samt Profil, wenn MobiMory es für das Unternehmen einstellt. */
      if (typeof b.vorgabe === 'boolean') await db.prepare('UPDATE charter_konto SET vorgabe = ?, am = ? WHERE email = ?').bind(b.vorgabe ? 1 : 0, jetzt, email).run();
      if (b.profil) await db.prepare('UPDATE charter_konto SET profil = ?, am = ? WHERE email = ?').bind(JSON.stringify(profilSauber(b.profil)), jetzt, email).run();
      const spalten = Object.keys(lizenz);
      if (spalten.length) {
        try { await db.prepare('UPDATE charter_konto SET ' + spalten.map((k) => k + ' = ?').join(', ') + ', am = ? WHERE email = ?').bind(...spalten.map((k) => lizenz[k]), jetzt, email).run(); } catch (e) {
          if (/no such column|has no column/i.test(String(e && e.message || e))) throw new HttpFehler(503, 'Im Dienst fehlt die SQL-Zeile 14j (Basislizenz). Siehe server/EINRICHTUNG.md, „Update 2.0.188“.');
          throw e;
        }
      }
      if (speicher !== undefined) {
        try { await db.prepare('UPDATE charter_konto SET speicher_gb = ?, am = ? WHERE email = ?').bind(speicher, jetzt, email).run(); } catch (e) {
          if (/no such column|has no column/i.test(String(e && e.message || e))) throw new HttpFehler(503, 'Im Dienst fehlt die SQL-Zeile 13z (Speicher je Charterkonto). Siehe server/EINRICHTUNG.md, „Update 2.0.176“.');
          throw e;
        }
      }
    }
  } catch (e) { if (e instanceof HttpFehler) throw e; throw profilFehler(e); }
  return { ok: true };
}

/* Bei der Übergabe: Der Verleiher bestätigt den Nachweis. Gilt für alle Fahrzeuge desselben Codes. */
async function freigabeNachweis(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt), dr = raumVon(a);
  const b = await bodyLesen(request);
  const f = await db.prepare('SELECT * FROM freigabe WHERE id = ? AND datenraum_id = ? AND widerrufen_am IS NULL AND laeuft_ab > ?').bind(kennung(b.id), dr, jetzt).first();
  if (!f) throw new HttpFehler(404, 'Diese Freigabe gibt es nicht (mehr).');
  const bf = befaehigungPruefen(b, tagVon(f, f.laeuft_ab));
  await db.prepare('UPDATE freigabe SET nachweis_art = ?, nachweis_bis = ?, bestaetigt_am = ? WHERE datenraum_id = ? AND code_hash = ? AND widerrufen_am IS NULL').bind(bf.art, bf.bis, jetzt, dr, f.code_hash).run();
  if (await ohneCrew(db)) await db.prepare('UPDATE freigabe SET bestaetigt_am = ? WHERE datenraum_id = ? AND crew_von = ? AND widerrufen_am IS NULL').bind(jetzt, dr, f.code_hash).run();
  return { ok: true };
}

/* Der Besitzer lädt ein: Fahrzeug, E-Mail-Adresse des Gastes, Zeitraum (höchstens 12 Monate). Der Gast bekommt einen Code. */
/* 13o: Ein Verleihvorgang sind alle Freigaben mit demselben Code (gleicher Abdruck). Ein Code gilt für alle Fahrzeuge darin.
   Nutzen darf ein Fahrzeug zur selben Zeit nur eine Person. Gesperrt ist nur die Nutzungszeit (ab_am bis laeuft_ab), nicht die Planung. */
const MAX_FAHRZEUGE_JE_CODE = 20;
async function nutzungFrei(db, dr, fz, email, abAm, laeuftAb, jetzt, charter, ohne) {
  /* 2.0.174: nach Uhrzeit. Rückgabe und neue Übernahme am selben Tag gehen, aneinanderstoßen zählt nicht. */
  /* 14b: Auch dieselbe Person bekommt denselben Zeitraum nicht ein zweites Mal. Wer ändern will, nimmt zuerst zurück. */
  const r = await db.prepare('SELECT * FROM freigabe WHERE datenraum_id = ? AND fahrzeug_id = ? AND widerrufen_am IS NULL AND laeuft_ab > ? AND ab_am < ? AND laeuft_ab > ? AND (angenommen_am IS NOT NULL OR einladung_bis > ?) AND code_hash <> ?' + await ohneCrew(db) + ' LIMIT 1')
    .bind(dr, fz, jetzt, laeuftAb, abAm, jetzt, ohne || '').first();
  if (r) throw new HttpFehler(409, 'Das Fahrzeug ist vom ' + abText(r) + ' bis ' + bisText(r) + ' schon an ' + r.email + (charter ? ' vergeben.' : ' verliehen.') + (r.email === email ? ' Willst du etwas ändern, nimm diese Einladung zuerst zurück.' : ' Ändere den Zeitraum oder nimm die andere Einladung zuerst zurück.'), { feld: 'ab' });
}
function freigabeSpaltenFehler(e, planAb) {
  if (/no such column|has no column/i.test(String(e && e.message || e))) return new HttpFehler(503, planAb ? 'Im Dienst fehlt die SQL-Zeile 13f-4 (Planung vor dem Verleih). Siehe server/EINRICHTUNG.md, „Update auf 13f-4“.' : 'Im Dienst fehlt eine SQL-Zeile (13f-1 Verleih oder 13f-2 Mitnutzung). Siehe server/EINRICHTUNG.md, „Update auf 13f-2“.');
  return e;
}
async function onlineStufeNoetig(db, a, dr, jetzt) {
  const gs = await gaesteStand(db, a, dr, jetzt, '');
  if (!gs.erlaubt) throw new HttpFehler(403, 'Verleihen geht ab der Stufe Mittel. Mit Basic ist das nicht möglich.', { stufe: gs.st.id });
}

/* ---------- 14b (2.0.178): Eigene Anrede und eigener Text der Basis in den Mails an den Kunden ----------
   Je Sprache eine Anrede und ein Text. „{name}“ wird zum Namen des Kunden. Code, Link und Zeiten stehen darunter und bleiben fest. */
const MAIL_ANREDE_MAX = 100, MAIL_TEXT_MAX = 1000, MAIL_SPRACHEN = ['de', 'en'];
export function mailSauber(x) {
  const aus = {};
  for (const s of MAIL_SPRACHEN) {
    const v = x && typeof x[s] === 'object' && x[s] ? x[s] : {};
    const anrede = typeof v.anrede === 'string' ? v.anrede.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, MAIL_ANREDE_MAX) : '';
    const text = typeof v.text === 'string' ? v.text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, MAIL_TEXT_MAX) : '';
    aus[s] = { anrede, text };
  }
  return aus;
}
/* 14c: Hotline der Basis. Sie liegt im selben Feld wie der Mailtext, dafür ist keine neue SQL-Zeile nötig. */
export function hotlineSauber(t) { return typeof t === 'string' ? t.replace(/[^0-9+()\/ .-]/g, '').replace(/ {2,}/g, ' ').trim().slice(0, 40) : ''; }
function hotlineLesen(roh) { let x = null; try { x = roh ? JSON.parse(roh) : null; } catch (e) { x = null; } return hotlineSauber(x && x.hotline); }
function mailLesen(roh) { let x = null; try { x = roh ? JSON.parse(roh) : null; } catch (e) { x = null; } return mailSauber(x); }
/* Der Vorspann vor dem festen Text, in der Sprache der Mail. Ohne eigene Angaben leer. */
export function mailEigen(mail, sprache, name) {
  const v = mailSauber(mail)[sprache === 'en' ? 'en' : 'de'];
  const mit = (t) => t.split('{name}').join(String(name || '').trim()).replace(/ +([,!.])/g, '$1');
  const teile = [v.anrede, v.text].filter(Boolean).map(mit);
  return teile.length ? teile.join('\n\n') + '\n\n' : '';
}
async function istLandFahrzeug(db, dr, fz) {
  const r = await db.prepare("SELECT nutzlast FROM abgleich WHERE datenraum_id = ? AND tabelle = 'fahrzeuge' AND objekt_id = ? AND geloescht = 0").bind(dr, fz).first();
  const art = String((r && objektAus(r.nutzlast) || {}).art || '');
  return art.startsWith('wohnmobil') || art.startsWith('wohnwagen');
}
async function charterMailSetzen(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const b = await bodyLesen(request, 16 * 1024);
  const konto = await charterKonto(db, a.email);
  if (!konto) throw new HttpFehler(403, 'Das ist kein Charterkonto.');
  await nichtAbgelaufen(db, a, jetzt);
  const hotline = hotlineLesen(konto.mail);
  try { await db.prepare('UPDATE charter_konto SET mail = ?, am = ? WHERE email = ?').bind(JSON.stringify({ ...mailSauber(b.mail), ...(hotline ? { hotline } : {}) }), jetzt, a.email).run(); } catch (e) {
    if (/no such column|has no column/i.test(String(e && e.message || e))) throw new HttpFehler(503, 'Im Dienst fehlt die SQL-Zeile 14b (Mailtext). Siehe server/EINRICHTUNG.md, „Update 2.0.178“.');
    throw e;
  }
  return { ok: true };
}

/* ---------- 14j (2.0.188): Basislizenz, Chartertarif und Abrechnung ----------
 * Festlegungen (Ralph, 14.12.2026). Die Basislizenz steht am Charterkonto: „Lizenz bis“, Pilot, Fahrzeuge (in 20er-Stufen), Zusatzspeicher, Einlade-Sperre.
 * Ein Charterkonto ohne „Lizenz bis“ läuft wie bisher mit seiner privaten Stufe. Der Buchungseintrag enthält keine Angaben zum Mieter. */
const LIZENZ_STUFE = 20;                 /* Fahrzeuge je Stufe */
const LIZENZ_GB = 10;                    /* GB je Stufe, auch Schritt beim Zukauf */
const LIZENZ_SCANS = 500;                /* Scans im Monat je Stufe */
const LIZENZ_BASIS_GERAETE = 10;         /* dazu 1 je vermietetem Fahrzeug */
const LIZENZ_ROUTEN = 100;
const MAX_LIZENZ_FAHRZEUGE = 2000;
const LIZENZ_ERINNERUNG_TAGE = [30, 7];
export const CHARTER_CENT = 750, CHARTER_CENT_PILOT = 500;
export const CHARTER_ROUTEN = 500, CHARTER_CHECKS = 1;
const LIZENZ_TEXT_ABGELAUFEN = 'Deine Basislizenz ist abgelaufen. Du kannst deine Daten ansehen, aber nichts mehr ändern oder neu einladen. Zum Verlängern melde dich bei MobiMory.';
const LIZENZ_TEXT_SPERRE = 'Neue Einladungen sind für deine Basis gerade gesperrt. Bitte melde dich bei MobiMory. Schon eingeladene Kunden sind nicht betroffen.';

function lizenzAus(z, jetzt) {
  if (!z) return null;
  const bis = typeof z.lizenz_bis === 'number' ? z.lizenz_bis : null;
  const fahrzeuge = z.boote > 0 ? z.boote : LIZENZ_STUFE, stufen = Math.ceil(fahrzeuge / LIZENZ_STUFE), zusatzGb = z.zusatz_gb > 0 ? z.zusatz_gb : 0;
  return { da: bis !== null, bis, aktiv: bis !== null && bis > jetzt, abgelaufen: bis !== null && bis <= jetzt, pilot: !!z.pilot, sperre: !!z.sperre, fahrzeuge, stufen, zusatzGb, speicherGb: stufen * LIZENZ_GB + zusatzGb };
}
export async function lizenzVon(db, email, jetzt) {
  try { return lizenzAus(await db.prepare('SELECT * FROM charter_konto WHERE email = ?').bind(String(email || '').toLowerCase()).first(), jetzt); } catch (e) { if (fehltTabelle(e)) return null; throw e; }
}
async function lizenzVonNutzer(db, nutzerId, jetzt) {
  try { return lizenzAus(await db.prepare('SELECT c.* FROM charter_konto c JOIN nutzer n ON n.email = c.email WHERE n.id = ?').bind(nutzerId).first(), jetzt); } catch (e) { if (fehltTabelle(e)) return null; throw e; }
}
function lizenzDatum(ms) { return datumText(wandUhr(ms, ZONE_STANDARD)); }
async function nurAnsehen(db, a, jetzt) { if (a.crew) return false; const l = await lizenzVon(db, a.email, jetzt); return !!(l && l.abgelaufen); }
async function nichtAbgelaufen(db, a, jetzt) { if (await nurAnsehen(db, a, jetzt)) throw new HttpFehler(403, LIZENZ_TEXT_ABGELAUFEN, { nurAnsehen: true }); }
async function eigeneFahrzeuge(db, nutzerId) {
  try {
    const z = await db.prepare("SELECT COUNT(*) AS n FROM abgleich a JOIN datenraum d ON d.id = a.datenraum_id WHERE d.nutzer_id = ? AND a.tabelle = 'fahrzeuge' AND a.geloescht = 0 AND json_extract(a.nutzlast, '$.geliehen') IS NULL AND json_extract(a.nutzlast, '$.abgabe') IS NULL").bind(nutzerId).first();
    return z ? z.n : 0;
  } catch (e) { if (fehltTabelle(e)) return 0; throw e; }
}
/* Die Stufe mit Basislizenz: Was privat bezahlt ist, bleibt, die Lizenz kommt obendrauf. Abgelaufen: nur noch ansehen. */
async function lizenzStufe(db, p, lz, nutzerId) {
  const privat = p.basis || p.id, bezahlt = privat === 'mittel' || privat === 'voll' || privat === 'leiher', g = p.grenzen;
  const geraete = LIZENZ_BASIS_GERAETE + Math.min(await eigeneFahrzeuge(db, nutzerId), lz.fahrzeuge);
  const max = (x, y) => (x === null || y === null ? null : Math.max(x || 0, y));
  const grenzen = {
    geraete: max(g.geraete, geraete), fahrzeuge: null, online: true,
    checks: bezahlt ? g.checks : 0,
    routen: lz.aktiv ? max(bezahlt ? g.routen : 0, LIZENZ_ROUTEN) : (bezahlt ? g.routen : 0),
    scans: lz.aktiv ? max(bezahlt ? g.scans : 0, LIZENZ_SCANS * lz.stufen) : (bezahlt ? g.scans : 0)
  };
  return { id: 'charter', name: 'Basislizenz', grenzen, bis: lz.bis, leihBis: p.leihBis, privat, zaehlt: bezahlt ? privat : 'charter', lizenz: lz };
}

/* Neue Einladungen: nicht bei Sperre, nicht nach Ablauf, und nicht über die Zahl der Fahrzeuge der Lizenz hinaus. */
async function einladenErlaubt(db, a, dr, fahrzeuge, jetzt) {
  const lz = await lizenzVon(db, a.email, jetzt);
  if (!lz) return;
  if (lz.abgelaufen) throw new HttpFehler(403, LIZENZ_TEXT_ABGELAUFEN, { nurAnsehen: true });
  if (lz.sperre) throw new HttpFehler(403, LIZENZ_TEXT_SPERRE, { gesperrt: true });
  if (!lz.aktiv) return;
  const r = await db.prepare('SELECT DISTINCT fahrzeug_id FROM freigabe WHERE datenraum_id = ? AND widerrufen_am IS NULL AND laeuft_ab > ?' + await ohneCrew(db)).bind(dr, jetzt).all();
  const alle = new Set((r.results || []).map((x) => x.fahrzeug_id));
  fahrzeuge.forEach((x) => alle.add(x));
  if (alle.size > lz.fahrzeuge) throw new HttpFehler(403, 'Deine Basislizenz gilt bis ' + lz.fahrzeuge + ' vermietete Fahrzeuge. Für mehr melde dich bei MobiMory.', { fahrzeugGrenze: lz.fahrzeuge });
}

/* Buchungseintrag (Abrechnung und Auslastung): Vermieter, Zeitraum, Fahrzeuge. Keine Mieterdaten. Er bleibt, auch wenn Konten oder Freigaben gelöscht werden.
 * Fehlt die SQL-Zeile 14j noch, geschieht nichts (der Zustand steht unter /gesundheit, „abrechnung“). */
async function buchungsSicher(fn) { try { return await fn(); } catch (e) { if (fehltTabelle(e)) return null; throw e; } }
async function buchungMerken(db, vermieter, f, jetzt) {
  await buchungsSicher(async () => {
    const fz = ((await db.prepare('SELECT DISTINCT fahrzeug_id FROM freigabe WHERE datenraum_id = ? AND code_hash = ? AND widerrufen_am IS NULL' + await ohneCrew(db)).bind(f.datenraum_id, f.code_hash).all()).results || []).map((x) => x.fahrzeug_id);
    await db.prepare('INSERT INTO charter_buchung (code_hash, email, erstellt_am, ab_am, bis_am, fahrzeuge) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(code_hash) DO UPDATE SET ab_am = excluded.ab_am, bis_am = excluded.bis_am, fahrzeuge = excluded.fahrzeuge')
      .bind(f.code_hash, vermieter, jetzt, f.ab_am, f.laeuft_ab, JSON.stringify(fz)).run();
  });
}
/* Gezählt wird beim ersten Einlösen des Codes, einmal je Buchungscode. */
async function buchungEingeloest(db, f, jetzt) {
  const o = await db.prepare('SELECT n.email AS email FROM datenraum d JOIN nutzer n ON n.id = d.nutzer_id WHERE d.id = ?').bind(f.datenraum_id).first();
  if (!o) return;
  await buchungMerken(db, o.email, f, jetzt);
  const lz = await lizenzVon(db, o.email, jetzt);
  await buchungsSicher(() => db.prepare('UPDATE charter_buchung SET eingeloest_am = ?, cent = ? WHERE code_hash = ? AND eingeloest_am IS NULL').bind(jetzt, lz && lz.pilot ? CHARTER_CENT_PILOT : CHARTER_CENT, f.code_hash).run());
}
/* Nach Zurücknehmen oder Stornieren durch den Vermieter: Storno ist es nur, wenn kein Fahrzeug der Buchung übrig ist und die Übernahme noch nicht war. */
async function buchungZurueck(db, vermieter, f, jetzt) {
  const rest = await db.prepare('SELECT 1 AS ja FROM freigabe WHERE datenraum_id = ? AND code_hash = ? AND widerrufen_am IS NULL' + await ohneCrew(db) + ' LIMIT 1').bind(f.datenraum_id, f.code_hash).first();
  if (rest) return buchungMerken(db, vermieter, f, jetzt);
  if (jetzt < f.ab_am) await buchungsSicher(() => db.prepare('UPDATE charter_buchung SET storniert_am = ? WHERE code_hash = ? AND storniert_am IS NULL').bind(jetzt, f.code_hash).run());
}

/* Die Buchungen des eigenen Charterkontos (Auswertung für die Zentrale). */
async function charterBuchungen(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  if (!(await charterKonto(db, a.email))) throw new HttpFehler(403, 'Das ist kein Charterkonto.');
  const r = await buchungsSicher(() => db.prepare('SELECT ab_am, bis_am, fahrzeuge, eingeloest_am, storniert_am FROM charter_buchung WHERE email = ? ORDER BY ab_am LIMIT 20000').bind(a.email).all());
  if (!r) throw new HttpFehler(503, 'Im Dienst fehlt die SQL-Zeile 14j (Abrechnung). Siehe server/EINRICHTUNG.md, „Update 2.0.188“.');
  return { ok: true, buchungen: (r.results || []).map((x) => ({ ab: lizenzDatum(x.ab_am), bis: lizenzDatum(x.bis_am), fahrzeuge: objektAus(x.fahrzeuge) || [], eingeloest: !!x.eingeloest_am, storniert: !!x.storniert_am })) };
}

/* Verwaltung: Abrechnung eines Monats je Vermieter. Eingelöst im Monat zählt; im selben Monat storniert zählt nicht; später storniert gibt eine Gutschrift. */
function monatText(ms) { return lizenzDatum(ms).slice(0, 7); }
export function abrechnungRechnen(zeilen, monat) {
  const aus = new Map();
  const je = (z) => {
    if (!aus.has(z.email)) aus.set(z.email, { email: z.email, anzahl: 0, cent: 0, gutschriften: 0, gutschriftCent: 0, buchungen: [] });
    return aus.get(z.email);
  };
  for (const z of zeilen) {
    if (!z.eingeloest_am) continue;
    const ein = monatText(z.eingeloest_am), st = z.storniert_am ? monatText(z.storniert_am) : null;
    let art = null;
    if (ein === monat && st !== monat) art = 'vermietung';
    else if (st === monat && ein < monat) art = 'gutschrift';
    if (!art) continue;
    const v = je(z), cent = z.cent || CHARTER_CENT;
    if (art === 'vermietung') { v.anzahl += 1; v.cent += cent; } else { v.gutschriften += 1; v.gutschriftCent += cent; }
    v.buchungen.push({ art, eingeloest: lizenzDatum(z.eingeloest_am), ab: lizenzDatum(z.ab_am), bis: lizenzDatum(z.bis_am), storniert: z.storniert_am ? lizenzDatum(z.storniert_am) : null, cent: art === 'gutschrift' ? -cent : cent });
  }
  return [...aus.values()].map((v) => Object.assign(v, { summeCent: v.cent - v.gutschriftCent })).sort((a, b) => a.email.localeCompare(b.email));
}
async function verwaltungAbrechnung(request, env, db, jetzt) {
  await verwaltungPruefen(request, db, jetzt, true);
  const u = new URL(request.url);
  const monat = u.searchParams.get('monat') || monatText(jetzt);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monat)) throw new HttpFehler(400, 'Bitte den Monat als JJJJ-MM angeben.', { feld: 'monat' });
  /* Grenzen großzügig (ein Tag Rand), die genaue Zuordnung macht abrechnungRechnen nach deutscher Zeit. */
  const [j, m] = monat.split('-').map(Number), von = Date.UTC(j, m - 1, 1) - TAG, bis = Date.UTC(j, m, 1) + TAG;
  const r = await buchungsSicher(() => db.prepare('SELECT email, ab_am, bis_am, eingeloest_am, storniert_am, cent FROM charter_buchung WHERE eingeloest_am IS NOT NULL AND ((eingeloest_am >= ? AND eingeloest_am < ?) OR (storniert_am >= ? AND storniert_am < ?)) ORDER BY eingeloest_am LIMIT 20000').bind(von, bis, von, bis).all());
  if (!r) throw new HttpFehler(503, 'Im Dienst fehlt die SQL-Zeile 14j (Abrechnung). Siehe server/EINRICHTUNG.md, „Update 2.0.188“.');
  const namen = new Map((((await db.prepare('SELECT email, basis FROM charter_konto').all()).results) || []).map((x) => [x.email, x.basis || '']));
  const vermieter = abrechnungRechnen(r.results || [], monat);
  /* 14l: zuerst vom Guthaben. */
  for (const v of vermieter) {
    const g = await guthabenVon(db, v.email, monat);
    Object.assign(v, { basis: namen.get(v.email) || '', guthabenCent: g ? g.vorherCent : 0, ausGuthabenCent: g ? g.ausCent : 0, restGuthabenCent: g ? g.restCent : 0, zahlCent: g ? g.zahlCent : v.summeCent });
  }
  return { ok: true, monat, vermieter };
}

/* ---------- Chartertarif (Mieter): je Vermietung 1 Reisecheck und 100 Routen für das gemietete Fahrzeug, bis 4 Wochen nach Reiseende ---------- */
async function charterTarif(db, a, freigabeId, jetzt) {
  if (typeof freigabeId !== 'string' || !freigabeId) return null;
  let f;
  try { f = await db.prepare('SELECT * FROM freigabe WHERE id = ?').bind(kennung(freigabeId, 'freigabe')).first(); } catch (e) { if (fehltTabelle(e)) return null; throw e; }
  if (!f || f.gast_nutzer_id !== a.id || !f.angenommen_am || f.widerrufen_am || f.crew_von || !charterLesen(f.ausnahmen) || f.laeuft_ab + CHARTER_NACHFRIST <= jetzt) return null;
  return { schluessel: 'charter:' + String(f.code_hash).slice(0, 24), bis: f.laeuft_ab + CHARTER_NACHFRIST, freigabe: f.id };
}
async function sonderGenutzt(db, tabelle, dr, schluessel, seit) {
  const z = await db.prepare('SELECT COUNT(*) AS n FROM ' + (tabelle === 'route' ? 'route_nutzung' : 'check_nutzung') + ' WHERE datenraum_id = ? AND stufe = ? AND am > ? AND status IN (?, ?)').bind(dr, schluessel, seit, 'laeuft', 'ok').first();
  return z ? z.n : 0;
}
async function charterTarife(db, a, jetzt) {
  let r;
  try { r = await db.prepare('SELECT * FROM freigabe WHERE gast_nutzer_id = ? AND angenommen_am IS NOT NULL AND widerrufen_am IS NULL AND laeuft_ab > ? ORDER BY ab_am LIMIT 50').bind(a.id, jetzt - CHARTER_NACHFRIST).all(); } catch (e) { if (fehltTabelle(e)) return []; throw e; }
  const aus = [], da = new Set();
  for (const f of (r.results || [])) {
    if (f.crew_von || !charterLesen(f.ausnahmen) || da.has(f.code_hash) || !a.datenraumId) continue;
    da.add(f.code_hash);
    const s = 'charter:' + String(f.code_hash).slice(0, 24);
    aus.push({ freigabe: f.id, bis: lizenzDatum(f.laeuft_ab + CHARTER_NACHFRIST), checks: CHARTER_CHECKS, checksFrei: Math.max(0, CHARTER_CHECKS - await sonderGenutzt(db, 'check', a.datenraumId, s, 0)),
      routen: CHARTER_ROUTEN, routenFrei: Math.max(0, CHARTER_ROUTEN - await sonderGenutzt(db, 'route', a.datenraumId, s, 0)) });
  }
  return aus;
}
/* Grundcheck der Basislizenz: 1 je Bootstyp (Fahrzeug-Vorlage, sonst Fahrzeugart) in 12 Monaten. */
async function typSchluessel(db, dr, fahrzeugId) {
  if (typeof fahrzeugId !== 'string' || !fahrzeugId) return null;
  const r = await db.prepare("SELECT nutzlast FROM abgleich WHERE datenraum_id = ? AND tabelle = 'fahrzeuge' AND objekt_id = ? AND geloescht = 0").bind(dr, fahrzeugId).first();
  const fz = r && objektAus(r.nutzlast);
  return fz ? 'typ:' + (await sha256Hex(String(fz.vorlage || fz.art || ''))).slice(0, 24) : null;
}

/* ---------- 14l (2.0.190): Vermieter-Anmeldung und Guthaben ----------
 * Festlegungen (Ralph, 14.12.2026): Die Vermieter-Lizenz wählt man unter „Konto“. Bezahlt wird nur per Überweisung. Die Administratoren bekommen eine Mail,
 * geben die Zahlung in der Verwaltung frei und schalten damit das Charterkonto für ein Jahr frei. Was mehr überwiesen wurde, ist Guthaben für die Mieterlizenzen.
 * Pilot: Er überweist den normalen Preis, die Lizenz kostet im ersten Jahr 50 € weniger, die 50 € sind sein Guthaben. */
export const VERMIETER_CENT = 25000, VERMIETER_CENT_STUFE = 2500, VERMIETER_PILOT_CENT = 5000;
export function vermieterPreisCent(fahrzeuge) { return VERMIETER_CENT + VERMIETER_CENT_STUFE * (Math.max(1, Math.ceil(fahrzeuge / LIZENZ_STUFE)) - 1); }
const VERMIETER_BASIS_MAX = 80;
const SQL_14L = 'Im Dienst fehlt die SQL-Zeile 14l (Vermieter-Anmeldung). Siehe server/EINRICHTUNG.md, „Update 2.0.190“.';
async function mit14l(fn) { try { return await fn(); } catch (e) { if (fehltTabelle(e)) throw new HttpFehler(503, SQL_14L); throw e; } }

function naechsterMonat(m) { const [j, mo] = m.split('-').map(Number); return mo === 12 ? (j + 1) + '-01' : j + '-' + String(mo + 1).padStart(2, '0'); }
/* Das Guthaben wird Monat für Monat aus den Einträgen gerechnet, es gibt keinen gespeicherten Stand, der abweichen könnte.
   Jeder Monat zieht zuerst vom Guthaben ab. Eine Gutschrift (Storno nach der Abrechnung) geht zurück ins Guthaben. */
export function guthabenRechnen(zeilen, eingaenge, monat) {
  if (!eingaenge.length) return null;
  let m = eingaenge.map((x) => monatText(x.am)).sort()[0], rest = 0;
  if (monat < m) return null;
  for (let i = 0; i < 1200; i++) {
    const zugang = eingaenge.filter((x) => monatText(x.am) === m).reduce((n, x) => n + x.cent, 0);
    const vorher = rest + zugang;
    const summe = abrechnungRechnen(zeilen, m).reduce((n, v) => n + v.summeCent, 0);
    const aus = summe > 0 ? Math.min(vorher, summe) : 0;
    rest = summe < 0 ? vorher - summe : vorher - aus;
    if (m === monat) return { vorherCent: vorher, ausCent: aus, restCent: rest, zahlCent: Math.max(0, summe - aus) };
    m = naechsterMonat(m);
  }
  return null;
}
async function guthabenVon(db, email, monat) {
  let e;
  try { e = (await db.prepare('SELECT am, cent FROM charter_guthaben WHERE email = ?').bind(email).all()).results || []; } catch (x) { if (fehltTabelle(x)) return null; throw x; }
  if (!e.length) return null;
  const z = await buchungsSicher(() => db.prepare('SELECT email, ab_am, bis_am, eingeloest_am, storniert_am, cent FROM charter_buchung WHERE email = ? AND eingeloest_am IS NOT NULL LIMIT 20000').bind(email).all());
  return guthabenRechnen((z && z.results) || [], e, monat);
}

function antragAntwort(z, bank) {
  return z ? { referenz: z.ref, basis: z.basis, fahrzeuge: z.fahrzeuge, cent: z.cent, betrag: centText(z.cent), datum: datumDe(z.erstellt_am),
    empfaenger: bank ? bank.inhaber : '', iban: bank ? bank.iban : '', bic: bank ? bank.bic : '' } : null;
}
async function vermieterStand(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const z = await mit14l(() => db.prepare('SELECT * FROM vermieter_antrag WHERE nutzer_id = ?').bind(a.id).first());
  const lz = await lizenzVon(db, a.email, jetzt), k = await charterKonto(db, a.email);
  const g = await guthabenVon(db, a.email, monatText(jetzt));
  return { ok: true, antrag: antragAntwort(z, ueberweisungDaten(env)),
    konto: k ? { basis: k.basis || '', lizenzBis: lz && lz.da ? lizenzDatum(lz.bis) : null, abgelaufen: !!(lz && lz.abgelaufen), fahrzeuge: lz ? lz.fahrzeuge : LIZENZ_STUFE, pilot: !!(lz && lz.pilot), guthabenCent: g ? g.restCent : 0 } : null };
}
async function vermieterAnmelden(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  if (a.crew) throw new HttpFehler(403, 'Die Anmeldung als Vermieter geht nur mit eigenem Konto.');
  const b = await bodyLesen(request);
  const basis = typeof b.basis === 'string' ? b.basis.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/ {2,}/g, ' ').trim() : '';
  if (!basis || basis.length > VERMIETER_BASIS_MAX) throw new HttpFehler(400, 'Bitte den Namen deiner Basis eingeben (höchstens ' + VERMIETER_BASIS_MAX + ' Zeichen).', { feld: 'basis' });
  const n = Number(b.fahrzeuge);
  if (!(Number.isInteger(n) && n >= 1 && n <= MAX_LIZENZ_FAHRZEUGE)) throw new HttpFehler(400, 'Bitte die Zahl der Fahrzeuge eingeben (1 bis ' + MAX_LIZENZ_FAHRZEUGE + ').', { feld: 'fahrzeuge' });
  const bank = ueberweisungDaten(env);
  if (!bank) throw new HttpFehler(503, 'Die Überweisung ist im Dienst noch nicht eingerichtet.');
  await mit14l(() => db.prepare('SELECT 1 FROM vermieter_antrag LIMIT 1').first());
  await bremsen(db, await schluesselFuer('verm', a.id), 6, 60 * MINUTE, jetzt, 'Es wurden zu viele Anmeldungen hintereinander geschickt.');
  const cent = vermieterPreisCent(n), ref = 'MV-' + zufallCode(8);
  /* Eine offene Anmeldung je Konto: Eine neue ersetzt die alte. */
  await db.batch([db.prepare('DELETE FROM vermieter_antrag WHERE nutzer_id = ?').bind(a.id),
    db.prepare('INSERT INTO vermieter_antrag (ref, nutzer_id, email, basis, fahrzeuge, cent, erstellt_am) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(ref, a.id, a.email, basis, n, cent, jetzt)]);
  const daten = 'Empfänger: ' + bank.inhaber + '\nIBAN: ' + bank.iban + (bank.bic ? '\nBIC: ' + bank.bic : '') + '\nBetrag: ' + centText(cent) + '\nVerwendungszweck: ' + ref;
  let mail = false;
  try {
    await mailSenden(env, a.email, 'MobiMory: Deine Anmeldung als Vermieter (' + ref + ')',
      'Hallo,\n\ndu hast dich mit der Basis „' + basis + '“ und ' + n + ' Fahrzeugen als Vermieter angemeldet. Die Vermieter-Lizenz kostet ' + centText(cent) + ' im Jahr. Bitte überweise den Betrag:\n\n' + daten
      + '\n\nBitte genau diesen Verwendungszweck angeben. Nach Geldeingang wird dein Konto freigeschaltet. Überweist du mehr, wird der Rest dein Guthaben für die Mieterlizenzen. Es ist kein Abo, es wird nichts abgebucht.',
      { betreff: 'MobiMory: your registration as a rental company (' + ref + ')', text: 'Hello,\n\nyou registered the base “' + basis + '” with ' + n + ' vehicles as a rental company. The rental licence costs ' + euroEn(cent) + ' per year. Please transfer the amount:\n\n'
        + 'Recipient: ' + bank.inhaber + '\nIBAN: ' + bank.iban + (bank.bic ? '\nBIC: ' + bank.bic : '') + '\nAmount: ' + euroEn(cent) + '\nPayment reference: ' + ref
        + '\n\nPlease give exactly this payment reference. Your account is activated after the money arrives. If you transfer more, the rest becomes your credit for renter licences. It is not a subscription, nothing is debited.' });
    mail = true;
  } catch (e) { mail = false; }
  /* An alle Administratoren: wer sich angemeldet hat. Scheitert die Mail, steht der Antrag trotzdem in der Verwaltung. */
  try {
    const admins = (await db.prepare("SELECT email FROM rolle WHERE funktion = 'admin'").all()).results || [];
    for (const x of admins) {
      try { await mailSenden(env, x.email, 'MobiMory: neuer Vermieter angemeldet (' + basis + ')', 'Neue Anmeldung als Vermieter:\n\nBasis: ' + basis + '\nKonto: ' + a.email + '\nFahrzeuge: ' + n + '\nBetrag: ' + centText(cent) + '\nVerwendungszweck: ' + ref + '\n\nWenn das Geld da ist: in der App unter „Nur für Entwickler › Verwaltung › Vermieter-Anmeldungen“ freigeben.'); } catch (e) { console.log('Admin-Mail nicht gesendet: ' + String(e && e.message || e)); }
    }
  } catch (e) { if (!fehltTabelle(e)) throw e; }
  const z = await db.prepare('SELECT * FROM vermieter_antrag WHERE ref = ?').bind(ref).first();
  return { ok: true, antrag: antragAntwort(z, bank), mail };
}
async function vermieterZurueck(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  await mit14l(() => db.prepare('DELETE FROM vermieter_antrag WHERE nutzer_id = ?').bind(a.id).run());
  return { ok: true };
}
async function verwaltungVermieterListe(request, env, db, jetzt) {
  await verwaltungPruefen(request, db, jetzt, true);
  const r = await mit14l(() => db.prepare('SELECT * FROM vermieter_antrag ORDER BY erstellt_am LIMIT 200').all());
  const aus = [];
  for (const z of (r.results || [])) {
    const lz = await lizenzVon(db, z.email, jetzt);
    aus.push({ referenz: z.ref, email: z.email, basis: z.basis, fahrzeuge: z.fahrzeuge, cent: z.cent, betrag: centText(z.cent), datum: datumDe(z.erstellt_am), verlaengerung: !!(lz && lz.da) });
  }
  return { ok: true, antraege: aus };
}
/* Freigabe durch den Administrator. „eingegangenCent“ ist, was wirklich auf dem Konto ist. */
async function verwaltungVermieterFreigeben(request, env, db, jetzt) {
  await verwaltungPruefen(request, db, jetzt, true);
  const b = await bodyLesen(request);
  const ref = typeof b.referenz === 'string' ? b.referenz.toUpperCase().trim() : '';
  const z = /^MV-[A-Z0-9]{8}$/.test(ref) ? await mit14l(() => db.prepare('SELECT * FROM vermieter_antrag WHERE ref = ?').bind(ref).first()) : null;
  if (!z) throw new HttpFehler(404, 'Diese Anmeldung gibt es nicht (mehr).');
  if (b.loeschen === true) { await db.prepare('DELETE FROM vermieter_antrag WHERE ref = ?').bind(ref).run(); return { ok: true, geloescht: true }; }
  const alt = await lizenzVon(db, z.email, jetzt);
  const erstesJahr = !(alt && alt.da), pilot = b.pilot === true && erstesJahr;
  const preis = vermieterPreisCent(z.fahrzeuge) - (pilot ? VERMIETER_PILOT_CENT : 0);
  const eingegangen = b.eingegangenCent === undefined ? z.cent : Number(b.eingegangenCent);
  if (!(Number.isInteger(eingegangen) && eingegangen >= 0 && eingegangen <= 10000000)) throw new HttpFehler(400, 'Bitte den eingegangenen Betrag angeben.', { feld: 'eingegangen' });
  if (eingegangen < preis) throw new HttpFehler(400, 'Zu wenig: Die Lizenz kostet ' + centText(preis) + '.', { feld: 'eingegangen' });
  const guthaben = eingegangen - preis;
  const bis = plusJahr(alt && alt.aktiv ? alt.bis : jetzt);
  const bisTag = ortsZeit(lizenzDatum(bis), '23:59', ZONE_STANDARD) + 59999;
  const stufen = Math.ceil(z.fahrzeuge / LIZENZ_STUFE) * LIZENZ_STUFE;
  const jahr = new Date(jetzt).getUTCFullYear();
  const nr = await db.prepare('INSERT INTO zaehler (schluessel, wert) VALUES (?, 1) ON CONFLICT(schluessel) DO UPDATE SET wert = wert + 1 RETURNING wert').bind('beleg:' + jahr).first();
  const nummer = 'MM-' + jahr + '-' + String(nr.wert).padStart(4, '0');
  const liste = [
    db.prepare('INSERT INTO charter_konto (email, am) VALUES (?, ?) ON CONFLICT(email) DO NOTHING').bind(z.email, jetzt),
    db.prepare("UPDATE charter_konto SET basis = CASE WHEN basis IS NULL OR basis = '' THEN ? ELSE basis END, lizenz_bis = ?, boote = ?, am = ? WHERE email = ?").bind(z.basis, bisTag, stufen, jetzt, z.email),
    db.prepare('INSERT INTO beleg (nummer, am, email, produkt, cent, weg, referenz) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(nummer, jetzt, z.email, 'vermieter', eingegangen, 'ueberweisung', ref),
    db.prepare('DELETE FROM vermieter_antrag WHERE ref = ?').bind(ref)
  ];
  if (erstesJahr) liste.push(db.prepare('UPDATE charter_konto SET pilot = ? WHERE email = ?').bind(pilot ? 1 : 0, z.email));
  if (guthaben > 0) liste.push(db.prepare('INSERT INTO charter_guthaben (ref, email, am, cent) VALUES (?, ?, ?, ?)').bind(ref, z.email, jetzt, guthaben));
  try { await db.batch(liste); } catch (e) {
    if (fehltTabelle(e) || /no such column|has no column/i.test(String(e && e.message || e))) throw new HttpFehler(503, 'Im Dienst fehlen SQL-Zeilen (14j oder 14l). Siehe server/EINRICHTUNG.md.');
    throw e;
  }
  const bisText = datumDe(wandUhr(bisTag, ZONE_STANDARD));
  const anschrift = belegAnschrift(env) || 'Ralph Hasslacher, 74372 Sersheim';
  const teile = (en) => (en
    ? 'Receipt (invoice) no. ' + nummer + '\nDate: ' + datumDe(jetzt) + '\n\nSupplier:\n' + anschrift + '\n\nRecipient: ' + z.email + ' (' + z.basis + ')\n\nService: MobiMory rental licence for up to ' + stufen + ' vehicles, until ' + bisText + (pilot ? ' (pilot price)' : '') + '\nAmount: ' + euroEn(preis)
      + (guthaben ? '\nCredit for renter licences (prepayment): ' + euroEn(guthaben) : '') + '\nPaid by bank transfer: ' + euroEn(eingegangen) + ', payment reference ' + ref + '\n\nNo VAT is charged under § 19 UStG (German small business rule).\n\nYour account is now activated as a rental company. It is not a subscription: nothing is debited automatically. Please keep this email as your receipt.'
    : 'Beleg (Rechnung) Nr. ' + nummer + '\nDatum: ' + datumDe(jetzt) + '\n\nLeistender:\n' + anschrift + '\n\nEmpfänger: ' + z.email + ' (' + z.basis + ')\n\nLeistung: MobiMory Vermieter-Lizenz bis ' + stufen + ' Fahrzeuge, gültig bis ' + bisText + (pilot ? ' (Pilotpreis)' : '') + '\nBetrag: ' + centText(preis)
      + (guthaben ? '\nGuthaben für Mieterlizenzen (Vorauszahlung): ' + centText(guthaben) : '') + '\nBezahlt per Überweisung: ' + centText(eingegangen) + ', Zahlungsreferenz ' + ref + '\n\nGemäß § 19 UStG wird keine Umsatzsteuer berechnet.\n\nDein Konto ist jetzt als Vermieterkonto freigeschaltet. Es ist kein Abo: Es wird nichts automatisch abgebucht. Bitte hebe diese Mail als Beleg auf.');
  let mail = false;
  try {
    await mailSenden(env, z.email, 'Dein Beleg Nr. ' + nummer + ' – MobiMory', teile(false), { betreff: 'Your receipt no. ' + nummer + ' – MobiMory', text: teile(true) });
    mail = true;
  } catch (e) { console.log('Beleg-Mail nicht gesendet: ' + String(e && e.message || e)); }
  const kopie = env && typeof env.BELEG_KOPIE === 'string' ? env.BELEG_KOPIE.trim() : '';
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(kopie)) { try { await mailSenden(env, kopie, 'Kopie Beleg ' + nummer, teile(false)); } catch (e) { /* die Kopie ist nur eine Hilfe */ } }
  return { ok: true, nummer, bis: lizenzDatum(bisTag), guthabenCent: guthaben, pilot, mail };
}

/* Mail 30 und 7 Tage vor dem Ablauf der Basislizenz. Gemerkt wird im Zähler des Wächters, so geht jede Mail nur einmal hinaus. */
async function lizenzErinnerungen(env, db, jetzt, ergebnis) {
  let zeilen;
  try { zeilen = await db.prepare('SELECT email, lizenz_bis FROM charter_konto WHERE lizenz_bis > ? AND lizenz_bis <= ? LIMIT 100').bind(jetzt, jetzt + LIZENZ_ERINNERUNG_TAGE[0] * TAG).all(); } catch (e) {
    if (fehltTabelle(e) || /no such column/i.test(String(e && e.message || e))) return;
    throw e;
  }
  for (const z of (zeilen.results || [])) {
    const tage = z.lizenz_bis - jetzt <= LIZENZ_ERINNERUNG_TAGE[1] * TAG ? LIZENZ_ERINNERUNG_TAGE[1] : LIZENZ_ERINNERUNG_TAGE[0];
    const schluessel = 'lizenz:' + z.email + ':' + z.lizenz_bis + ':' + tage;
    if (await db.prepare('SELECT 1 AS x FROM waechter_stand WHERE schluessel = ?').bind(schluessel).first()) continue;
    await db.prepare('INSERT OR IGNORE INTO waechter_stand (schluessel, wert) VALUES (?, ?)').bind(schluessel, jetzt).run();
    const am = datumDe(wandUhr(z.lizenz_bis, ZONE_STANDARD));
    try {
      await mailSenden(env, z.email, 'MobiMory: Deine Basislizenz läuft bald ab',
        'Hallo,\n\ndeine MobiMory Basislizenz läuft am ' + am + ' ab.\n\nZum Verlängern antworte bitte an info@mobimory.com. Es wird nichts automatisch abgebucht.\n\nOhne Verlängerung kannst du danach keine neuen Kunden einladen und deine Daten nur noch ansehen. Schon eingeladene Kunden nutzen alles bis zum Ende ihrer Reise. Nach 12 Monaten ohne Verlängerung werden die Daten gelöscht.',
        { betreff: 'MobiMory: your base licence ends soon', text: 'Hello,\n\nyour MobiMory base licence ends on ' + am + '.\n\nTo renew, please write to info@mobimory.com. Nothing is debited automatically.\n\nWithout renewal you cannot invite new customers after that date and can only view your data. Customers already invited keep everything until the end of their trip. After 12 months without renewal the data is deleted.' });
      ergebnis.gesendet += 1;
    } catch (e) {
      ergebnis.fehler += 1;
      await db.prepare('DELETE FROM waechter_stand WHERE schluessel = ?').bind(schluessel).run();
    }
  }
}

/* 2.0.171: Einladungs-Mail in der Sprache des Absenders. Die App schickt „sprache“ mit; ohne Angabe (ältere App) Deutsch. */
/* 14d: Mail der Basis. Boot-Code oben, ein Link öffnet MobiMory im Browser mit ausgefüllter E-Mail-Adresse. */
function charterEinladungsMail(sprache, m) {
  const en = sprache === 'en', land = !!m.land, eins = m.anzahl === 1;
  const tag = (t) => String(t).replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$3.$2.$1');
  const zeit = (d, z) => tag(d) + (z ? ', ' + z + (en ? '' : ' Uhr') : '');
  const ab = zeit(m.ab, m.abZeit), bis = zeit(m.bis, m.bisZeit);
  const wer = m.basis ? m.basis + ' (' + m.von + ')' : m.von;
  const link = m.app ? m.app + '/?charter=' + m.code + '&mail=' + encodeURIComponent(m.an || '') + (land ? '&art=land' : '') + (en ? '&lang=en' : '') : '';
  if (en) {
    const code = land ? 'vehicle code' : 'boat code', was = eins ? (land ? 'a vehicle' : 'a boat') : m.anzahl + (land ? ' vehicles' : ' boats');
    return {
      betreff: (land ? 'Rental' : 'Charter') + ': your ' + code + ' for MobiMory',
      text: 'Your ' + code + ': ' + m.code + '\n(the ' + (land ? 'vehicle' : 'boat') + ' may still be changed)\n\n' + wer + (land ? ' rents you ' : ' charters you ') + was + ' from ' + ab + ' to ' + bis + '.' +
        '\n\nMobiMory is the app for your ' + (land ? 'trip: your vehicle, weather, travel check, routes and reporting faults.' : 'cruise: your boat, weather, travel check, routes and reporting faults.') +
        (link ? '\n\nOpen my ' + (land ? 'rental' : 'charter') + ': ' + link + '\n\nYour email address is already filled in. You get a 6-digit code by email, enter it, done. You do not need to type your ' + code + '.' : '\n\nSign in to MobiMory and enter the code under Functions › Redeem a code.') +
        (m.offen ? '\n\nYour licence or proof is confirmed at handover. Until then you can view and plan.' : '') +
        '\n\nAccepting is free.\n\nIf you are not expecting this invitation, ignore this email. Nothing will happen.'
    };
  }
  const code = land ? 'Fahrzeug-Code' : 'Boot-Code', was = eins ? (land ? 'ein Fahrzeug' : 'ein Boot') : m.anzahl + (land ? ' Fahrzeuge' : ' Boote');
  return {
    betreff: (land ? 'Vermietung' : 'Charter') + ': dein ' + code + ' für MobiMory',
    text: 'Dein ' + code + ': ' + m.code + '\n(Änderung des ' + (land ? 'Fahrzeugs' : 'Bootes') + ' vorbehalten)\n\n' + wer + (land ? ' vermietet dir ' : ' verchartert dir ') + was + ' von ' + ab + ' bis ' + bis + '.' +
      '\n\nMobiMory ist die App für ' + (land ? 'deine Reise: dein Fahrzeug, Wetter, Reisecheck, Routen und Störung melden.' : 'deinen Törn: dein Boot, Wetter, Reisecheck, Routen und Störung melden.') +
      (link ? '\n\nMeine ' + (land ? 'Miete' : 'Charter') + ' öffnen: ' + link + '\n\nDeine E-Mail-Adresse ist dort schon eingetragen. Du bekommst einen 6-stelligen Code per E-Mail, gibst ihn ein, fertig. Den ' + code + ' musst du nicht abtippen.' : '\n\nMelde dich in MobiMory an und trage den Code unter „Funktionen“ › „Code einlösen“ ein.') +
      (m.offen ? '\n\nDein Nachweis (zum Beispiel Führerschein) wird bei der Übergabe bestätigt. Bis dahin kannst du ansehen und planen.' : '') +
      '\n\nDie Annahme ist kostenlos.\n\nWenn du die Einladung nicht erwartest, ignoriere diese E-Mail. Es passiert nichts.'
  };
}

export function einladungsMail(sprache, m) {
  if (m.charter) {
    const mail = charterEinladungsMail(sprache, m);
    if (m.logbuch) mail.text = mail.text.replace(sprache === 'en' ? '\n\nAccepting is free.' : '\n\nDie Annahme ist kostenlos.', (x) => '\n\n' + logbuchSatz(sprache, m.land) + x);
    return mail;
  }
  const eins = m.anzahl === 1;
  const tag = (t) => String(t).replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$3.$2.$1');
  /* 2.0.203: Auch beim privaten Verleih ein Link „Fahrzeug annehmen“ wie beim Charter. Der Code steht nur noch klein dabei. */
  const link = m.app ? m.app + '/?charter=' + m.code + '&mail=' + encodeURIComponent(m.an || '') + '&art=leihe' + (sprache === 'en' ? '&lang=en' : '') : '';
  if (sprache === 'en') {
    const ab = tag(m.ab) + (m.abZeit ? ', ' + m.abZeit : ''), bis = tag(m.bis) + (m.bisZeit ? ', ' + m.bisZeit : '');
    return {
      betreff: (m.charter ? (m.land ? 'Rental: ' : 'Charter: ') : '') + (eins ? 'A vehicle has been shared with you in MobiMory' : 'Vehicles have been shared with you in MobiMory'),
      text: (m.charter && m.basis ? m.basis + ' (' + m.von + ')' : m.von) + (m.charter ? (m.land ? ' rents you ' : ' charters you ') : ' lends you ') + (eins ? 'a vehicle' : m.anzahl + ' vehicles') + ' from ' + ab + ' to ' + bis + '.' + (m.planAb ? ' View and plan from ' + tag(m.planAb) + '.' : '') +
        (m.offen ? ' Your licence or proof is confirmed at handover. Until then you can view and plan.' : '') +
        (link ? '\n\nAccept the vehicle' + (m.fzName ? ' (' + m.fzName + ')' : '') + ': ' + link + '\n\nYour email address is already filled in. You get a 6-digit code by email, enter it, done.' : '') +
        '\n\n' + (link ? 'If the link does not open, your invitation code: ' : 'Your code: ') + m.code + (link ? '\n(Enter it in MobiMory under More › Accept an invitation. ' : '\n\nSign in with this email address. ') + (m.charter ? 'Under Functions, open the tile with “Redeem a code” and enter the code. The code is valid until the end of the ' + (m.land ? 'rental.' : 'charter.') : (link ? 'The code is valid until the end of the loan.)' : 'Enter the code under Functions › Lending. The code is valid until the end of the loan.')) +
        (m.charter ? (m.land ? ' Accepting a booking is free.' : ' Accepting a charter booking is free.') : '') + '\n\nIf you are not expecting this invitation, ignore this email. Nothing will happen.'
    };
  }
  const ab = tag(m.ab) + (m.abZeit ? ', ' + m.abZeit + ' Uhr' : ''), bis = tag(m.bis) + (m.bisZeit ? ', ' + m.bisZeit + ' Uhr' : '');
  return {
    betreff: (m.charter ? (m.land ? 'Vermietung: ' : 'Charter: ') : '') + (eins ? 'Ein Fahrzeug wurde für dich in MobiMory freigegeben' : 'Fahrzeuge wurden für dich in MobiMory freigegeben'),
    text: (m.charter && m.basis ? m.basis + ' (' + m.von + ')' : m.von) + (m.charter ? (m.land ? ' vermietet dir ' : ' verchartert dir ') : ' verleiht dir ') + (eins ? 'ein Fahrzeug' : m.anzahl + ' Fahrzeuge') + ' von ' + ab + ' bis ' + bis + '.' + (m.planAb ? ' Ansehen und planen ab ' + tag(m.planAb) + '.' : '') +
      (m.offen ? ' Dein Nachweis (zum Beispiel Führerschein) wird bei der Übergabe bestätigt. Bis dahin kannst du ansehen und planen.' : '') +
      (link ? '\n\nFahrzeug annehmen' + (m.fzName ? ' (' + m.fzName + ')' : '') + ': ' + link + '\n\nDeine E-Mail-Adresse ist dort schon eingetragen. Du bekommst einen 6-stelligen Code per E-Mail, gibst ihn ein, fertig.' : '') +
      '\n\n' + (link ? 'Falls der Link nicht aufgeht, dein Einladungs-Code: ' : 'Dein Code: ') + m.code + (link ? '\n(Eintragen in MobiMory unter Mehr › Einladung annehmen. ' : '\n\nMelde dich mit dieser E-Mail-Adresse an. ') + (m.charter ? 'Öffne unter „Funktionen“ die Kachel mit „Code einlösen“ und trage den Code ein. Der Code gilt bis zum Ende ' + (m.land ? 'der Miete.' : 'des Charters.') : (link ? 'Der Code gilt bis zum Ende des Verleihs.)' : 'Code eintragen unter Funktionen › Verleih. Der Code gilt bis zum Ende des Verleihs.')) +
      (m.charter ? (m.land ? ' Die Annahme einer Buchung ist kostenlos.' : ' Die Annahme einer Charter-Buchung ist kostenlos.') : '') + '\n\nWenn du die Einladung nicht erwartest, ignoriere diese E-Mail. Es passiert nichts.'
  };
}

async function freigabeEinladen(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt), dr = raumVon(a);
  const b = await bodyLesen(request);
  const roh = Array.isArray(b.fahrzeugIds) && b.fahrzeugIds.length ? b.fahrzeugIds : [b.fahrzeugId];
  if (roh.length > MAX_FAHRZEUGE_JE_CODE) throw new HttpFehler(400, 'Höchstens ' + MAX_FAHRZEUGE_JE_CODE + ' Fahrzeuge je Code.', { feld: 'fahrzeugId' });
  const fahrzeuge = [...new Set(roh.map((x) => kennung(x, 'fahrzeugId')))];
  const email = emailNormal(b.email);
  if (email === a.email) throw new HttpFehler(400, 'Das ist deine eigene Adresse. Eine Freigabe an dich selbst gibt es nicht.', { feld: 'email' });
  const heute = datumText(jetzt);
  const ab = b.ab === undefined || b.ab === null || b.ab === '' ? heute : b.ab;
  if (!datumTeile(ab)) throw new HttpFehler(400, 'Das Datum „von“ ist ungültig.', { feld: 'ab' });
  if (!datumTeile(b.bis)) throw new HttpFehler(400, 'Das Datum „bis“ ist ungültig.', { feld: 'bis' });
  if (ab < heute) throw new HttpFehler(400, 'Das Datum „von“ liegt in der Vergangenheit.', { feld: 'ab' });
  if (b.bis < ab) throw new HttpFehler(400, 'Das Datum „bis“ liegt vor dem Datum „von“.', { feld: 'bis' });
  if (b.bis > plusMonate(ab, FREIGABE_MONATE)) throw new HttpFehler(400, 'Eine Freigabe gilt höchstens ' + FREIGABE_MONATE + ' Monate.', { feld: 'bis' });
  /* 2.0.174: Beim Charterkonto kommen die Uhrzeiten der Basis von selbst, je Buchung änderbar (Nr. 1c). */
  const charter = await charterKonto(db, a.email);
  let zeit = null;
  if (charter) {
    for (const [feld, name] of [['abZeit', 'Übernahme ab'], ['bisZeit', 'Rückgabe bis']]) {
      if (b[feld] && !uhrzeitSauber(b[feld])) throw new HttpFehler(400, 'Die Uhrzeit „' + name + '“ ist ungültig.', { feld });
    }
    const zAb = b.abZeit || charter.uebernahme, zBis = b.bisZeit || charter.rueckgabe;
    if (zAb || zBis) zeit = { ab: zAb || '00:00', bis: zBis || '23:59', zone: zoneSauber(charter.zone) || zoneSauber(b.zone) || ZONE_STANDARD };
  }
  const abAm = zeit ? ortsZeit(ab, zeit.ab, zeit.zone) : tagAnfang(ab), laeuftAb = zeit ? ortsZeit(b.bis, zeit.bis, zeit.zone) : tagEnde(b.bis);
  if (laeuftAb <= abAm) throw new HttpFehler(400, 'Die Rückgabe muss nach der Übernahme liegen.', { feld: 'bis' });
  if (laeuftAb <= jetzt) throw new HttpFehler(400, 'Die Rückgabe liegt in der Vergangenheit.', { feld: 'bis' });
  /* Zwei Zeiträume (13f-4): „planAb“ ist der Beginn der Planung. Ab dann sieht der Gast das Fahrzeug, plant und macht Reisechecks. Eintragen darf er erst ab „ab“. */
  let planAb = null;
  if (b.planAb !== undefined && b.planAb !== null && b.planAb !== '') {
    if (!datumTeile(b.planAb)) throw new HttpFehler(400, 'Das Datum „Planung ab“ ist ungültig.', { feld: 'planAb' });
    if (b.planAb < heute) throw new HttpFehler(400, 'Das Datum „Planung ab“ liegt in der Vergangenheit.', { feld: 'planAb' });
    if (b.planAb > ab) throw new HttpFehler(400, 'Die Planung muss vor oder am Tag des Verleihs beginnen.', { feld: 'planAb' });
    if (ab > plusMonate(b.planAb, FREIGABE_MONATE)) throw new HttpFehler(400, 'Die Planung darf höchstens ' + FREIGABE_MONATE + ' Monate vor dem Verleih beginnen.', { feld: 'planAb' });
    if (b.planAb < ab) planAb = b.planAb;
  }
  /* Charter: ansehen und planen geht sofort, der Zugriff mit allen Rechten genau von Übernahme bis Rückgabe (Nr. 1d). */
  if (charter && !planAb && abAm > jetzt) planAb = ab > plusMonate(heute, FREIGABE_MONATE) ? plusMonate(ab, -FREIGABE_MONATE) : heute;
  for (const fz of fahrzeuge) { if (!(await fahrzeugDa(db, dr, fz))) throw new HttpFehler(404, 'Dieses Fahrzeug liegt nicht beim Dienst. Bitte zuerst unter Funktionen › Konto abgleichen.', { feld: 'fahrzeugId' }); }
  await einladenErlaubt(db, a, dr, fahrzeuge, jetzt);
  await onlineStufeNoetig(db, a, dr, jetzt);
  /* Nr. 5: Einladen geht auch ohne „Nachweis gesehen“. Dann wird bei der Übergabe bestätigt. */
  const bf = b.bestaetigt === true ? befaehigungPruefen(b, b.bis) : { art: null, bis: null };
  const bestaetigtAm = b.bestaetigt === true ? jetzt : null;
  const mn = Object.assign(mitnutzungPruefen(b), { charter: !!charter, zeit, hinweis: charter ? hinweisSauber(b.hinweis) : '' });
  await bremsen(db, await schluesselFuer('fre-e', a.id), charter ? EINLADUNGEN_JE_STUNDE_CHARTER : EINLADUNGEN_JE_STUNDE, 60 * MINUTE, jetzt, 'Du hast in kurzer Zeit zu viele Einladungen verschickt.');
  const offen = await db.prepare('SELECT COUNT(*) AS n FROM freigabe WHERE datenraum_id = ? AND widerrufen_am IS NULL AND laeuft_ab > ?' + await ohneCrew(db)).bind(dr, jetzt).first();
  if (offen && offen.n + fahrzeuge.length > MAX_FREIGABEN) throw new HttpFehler(409, 'Es gibt höchstens ' + MAX_FREIGABEN + ' gültige Freigaben. Bitte widerrufe zuerst eine.');
  const code = zufallCode(EINLADUNG_CODE_LAENGE);
  const abdruck = await codeAbdruck(env, 'freigabe', code);
  const einladungBis = laeuftAb;
  for (const fz of fahrzeuge) await nutzungFrei(db, dr, fz, email, abAm, laeuftAb, jetzt, !!charter);
  const spalten = 'id, datenraum_id, fahrzeug_id, email, code_hash, erstellt_am, ab_am, laeuft_ab, einladung_bis, nachweis_art, nachweis_bis, bestaetigt_am, rechte, gast_name, ausnahmen' + (planAb ? ', plan_ab' : '');
  const ids = [], anweisungen = [];
  for (const fz of fahrzeuge) {
    const id = crypto.randomUUID();
    ids.push(id);
    const werte = [id, dr, fz, email, abdruck, jetzt, abAm, laeuftAb, einladungBis, bf.art, bf.bis, bestaetigtAm, mn.rechte, mn.gastName, spalteSchreiben(mn)];
    if (planAb) werte.push(tagAnfang(planAb));
    /* Eine nie angenommene, verfallene Einladung im selben Zeitraum wird aufgeräumt. Gültige sind oben schon abgelehnt. */
    anweisungen.push(db.prepare('UPDATE freigabe SET widerrufen_am = ? WHERE datenraum_id = ? AND fahrzeug_id = ? AND email = ? AND widerrufen_am IS NULL AND angenommen_am IS NULL AND einladung_bis <= ? AND ab_am < ? AND laeuft_ab > ?').bind(jetzt, dr, fz, email, jetzt, laeuftAb, abAm));
    anweisungen.push(db.prepare('INSERT INTO freigabe (' + spalten + ') VALUES (' + werte.map(() => '?').join(', ') + ')').bind(...werte));
  }
  try { await db.batch(anweisungen); } catch (e) { throw freigabeSpaltenFehler(e, planAb); }
  let r;
  try {
    const mail = einladungsMail(b.sprache, { von: a.email, anzahl: fahrzeuge.length, ab, bis: b.bis, planAb: planAb && planAb < ab ? planAb : null, code,
      abZeit: zeit && zeit.ab, bisZeit: zeit && zeit.bis, charter: !!charter, basis: charter && charter.basis, offen: !bestaetigtAm, land: b.land === true, an: email, app: appUrl(env), fzName: typeof b.fahrzeugName === 'string' ? b.fahrzeugName.replace(/[\r\n]+/g, ' ').trim().slice(0, 64) : '',
      logbuch: !!charter && await einLogbuchAnEigner(db, dr, fahrzeuge) });
    const eigen = charter ? mailEigen(mailLesen(charter.mail), b.sprache, mn.gastName) : '';
    r = await mailSenden(env, email, mail.betreff, eigen + mail.text, null, absenderName(charter && charter.basis, b.sprache));
  } catch (e) {
    for (const id of ids) await db.prepare('DELETE FROM freigabe WHERE id = ?').bind(id).run();
    throw e;
  }
  if (charter) await buchungMerken(db, a.email, { datenraum_id: dr, code_hash: abdruck, ab_am: abAm, laeuft_ab: laeuftAb }, jetzt);
  return { ok: true, id: ids[0], ids, anzahl: ids.length, ab, planAb, bis: b.bis, abZeit: zeit ? zeit.ab : null, bisZeit: zeit ? zeit.bis : null, charter: !!charter, offen: !bestaetigtAm, einladungBis, codeGesendet: !!r.gesendet, entwicklungsCode: r.entwicklung ? code : undefined };
}

/* 13o: Ein weiteres Fahrzeug in einen bestehenden Verleihvorgang. Zeitraum, Person und Nachweis wie dort. Ist der Code noch offen, gilt er auch für
   das neue Fahrzeug. Ist er schon eingelöst, erscheint das Fahrzeug von selbst, ohne neuen Code, und die Person bekommt eine E-Mail. */
async function freigabeDazu(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt), dr = raumVon(a);
  const b = await bodyLesen(request);
  const fz = kennung(b.fahrzeugId, 'fahrzeugId');
  const v = await db.prepare('SELECT * FROM freigabe WHERE id = ? AND datenraum_id = ? AND widerrufen_am IS NULL AND laeuft_ab > ?').bind(kennung(b.freigabe, 'freigabe'), dr, jetzt).first();
  if (!v) throw new HttpFehler(404, 'Diesen Verleih gibt es nicht (mehr).');
  if (!v.angenommen_am && v.einladung_bis <= jetzt) throw new HttpFehler(409, 'Der Code dieses Verleihs ist verfallen. Bitte verleihe neu.');
  if (!(await fahrzeugDa(db, dr, fz))) throw new HttpFehler(404, 'Dieses Fahrzeug liegt nicht beim Dienst. Bitte zuerst unter Funktionen › Konto abgleichen.', { feld: 'fahrzeugId' });
  await einladenErlaubt(db, a, dr, [fz], jetzt);
  await onlineStufeNoetig(db, a, dr, jetzt);
  const schon = await db.prepare('SELECT 1 AS ja FROM freigabe WHERE datenraum_id = ? AND fahrzeug_id = ? AND email = ? AND widerrufen_am IS NULL AND laeuft_ab > ? AND ab_am < ? AND laeuft_ab > ?').bind(dr, fz, v.email, jetzt, v.laeuft_ab, v.ab_am).first();
  if (schon) throw new HttpFehler(409, 'Dieses Fahrzeug ist an diese Person schon verliehen.', { feld: 'fahrzeugId' });
  await nutzungFrei(db, dr, fz, v.email, v.ab_am, v.laeuft_ab, jetzt, charterLesen(v.ausnahmen));
  const offen = await db.prepare('SELECT COUNT(*) AS n FROM freigabe WHERE datenraum_id = ? AND widerrufen_am IS NULL AND laeuft_ab > ?' + await ohneCrew(db)).bind(dr, jetzt).first();
  if (offen && offen.n >= MAX_FREIGABEN) throw new HttpFehler(409, 'Es gibt höchstens ' + MAX_FREIGABEN + ' gültige Freigaben. Bitte widerrufe zuerst eine.');
  const charter = charterLesen(v.ausnahmen);
  await bremsen(db, await schluesselFuer('fre-e', a.id), charter ? EINLADUNGEN_JE_STUNDE_CHARTER : EINLADUNGEN_JE_STUNDE, 60 * MINUTE, jetzt, 'Du hast in kurzer Zeit zu viele Einladungen verschickt.');
  const mn = Object.assign(mitnutzungPruefen({ gastName: v.gast_name || '', ausnahmen: b.ausnahmen, fixAnteil: b.fixAnteil === undefined ? fixAnteilLesen(v.ausnahmen) : b.fixAnteil }), { charter, zeit: zeitLesen(v.ausnahmen), hinweis: hinweisLesen(v.ausnahmen) });
  const id = crypto.randomUUID();
  const neu = Object.assign({}, v, { id, fahrzeug_id: fz, erstellt_am: jetzt, rechte: mn.rechte, ausnahmen: spalteSchreiben(mn) });
  let wartet = false;
  if (v.angenommen_am && v.gast_nutzer_id && !charter) {
    const raum = await db.prepare('SELECT id FROM datenraum WHERE nutzer_id = ?').bind(v.gast_nutzer_id).first();
    const p = await leihPlaetze(db, v.gast_nutzer_id, raum && raum.id, jetzt);
    wartet = !p.recht || (p.frei !== null && p.frei < 1);
    if (wartet) Object.assign(neu, { gast_nutzer_id: null, angenommen_am: null, einladung_bis: v.laeuft_ab });
  }
  const spalten = Object.keys(neu).filter((k) => neu[k] !== null && neu[k] !== undefined);
  try { await db.prepare('INSERT INTO freigabe (' + spalten.join(', ') + ') VALUES (' + spalten.map(() => '?').join(', ') + ')').bind(...spalten.map((k) => neu[k])).run(); } catch (e) { throw freigabeSpaltenFehler(e, v.plan_ab); }
  if (charter) await buchungMerken(db, a.email, neu, jetzt);
  if (v.angenommen_am) {
    try {
      const c = charter ? await charterKonto(db, a.email) : null, spr = await spracheVon(env, v.email), von = (c && c.basis) || a.email;
      const land = charter && await istLandFahrzeug(db, dr, fz);
      let betreff, text;
      if (!charter) {
        betreff = spr === 'en' ? 'Another vehicle in MobiMory' : 'Ein weiteres Fahrzeug in MobiMory';
        text = spr === 'en' ? a.email + ' has lent you another vehicle, use from ' + abText(v) + ' to ' + bisText(v) + '. You do not need a new code. ' + (wartet ? 'You still lack a space for borrowed vehicles: with Full or the loan tariff it appears by itself.' : 'Open MobiMory, it appears under “Borrowed”.')
          : a.email + ' hat dir ein weiteres Fahrzeug geliehen, Nutzung von ' + abText(v) + ' bis ' + bisText(v) + '. Du brauchst keinen neuen Code. ' + (wartet ? 'Dir fehlt noch ein Platz für geliehene Fahrzeuge: Mit Voll oder dem Leihtarif erscheint es von selbst.' : 'Öffne MobiMory, es erscheint unter „Geliehen“.');
      } else {
        betreff = spr === 'en' ? (land ? 'Rental: another vehicle in MobiMory' : 'Charter: another boat in MobiMory') : (land ? 'Vermietung: ein weiteres Fahrzeug in MobiMory' : 'Charter: ein weiteres Boot in MobiMory');
        text = mailEigen(mailLesen(c && c.mail), spr, v.gast_name) + (spr === 'en' ? von + ' has added another ' + (land ? 'vehicle' : 'boat') + ' for you, use from ' + abText(v) + ' to ' + bisText(v) + '. You do not need a new code. Open MobiMory, it appears under “' + (land ? 'Rented' : 'Chartered') + '”.'
          : von + ' hat dir ' + (land ? 'ein weiteres Fahrzeug vermietet' : 'ein weiteres Boot verchartert') + ', Nutzung von ' + abText(v) + ' bis ' + bisText(v) + '. Du brauchst keinen neuen Code. Öffne MobiMory, es erscheint unter „' + (land ? 'Gemietet' : 'Gechartert') + '“.');
      }
      await mailSenden(env, v.email, betreff, text, null, absenderName(c && c.basis, spr));
    } catch (e) { /* Der Verleih gilt auch ohne E-Mail. */ }
  }
  return { ok: true, id, eingeloest: !!v.angenommen_am, wartet };
}

/* ---------- 14d (2.0.182): Einstieg des Kunden und Crew ---------- */

/* Info an die Adresse der Buchung, sobald die Charter angenommen ist (auch wenn das Konto eine andere Adresse hat). Ein Fehler verhindert nichts. */
async function angenommenMail(env, db, f, a) {
  try {
    const o = await db.prepare('SELECT n.email AS email FROM datenraum d JOIN nutzer n ON n.id = d.nutzer_id WHERE d.id = ?').bind(f.datenraum_id).first();
    const c = o ? await charterKonto(db, o.email) : null, basis = (c && c.basis) || (o && o.email) || 'MobiMory';
    const spr = await spracheVon(env, a.email), land = await istLandFahrzeug(db, f.datenraum_id, f.fahrzeug_id);
    const betreff = spr === 'en' ? (land ? 'Rental accepted in MobiMory' : 'Charter accepted in MobiMory') : (land ? 'Miete in MobiMory angenommen' : 'Charter in MobiMory angenommen');
    const text = spr === 'en' ? 'Your booking with ' + basis + ' has been accepted in MobiMory with the account ' + a.email + '.\n\nWas that not you? Then please tell ' + basis + ', so the access can be withdrawn.'
      : 'Deine Buchung bei ' + basis + ' wurde in MobiMory mit dem Konto ' + a.email + ' angenommen.\n\nWarst du das nicht? Dann sag bitte ' + basis + ' Bescheid, damit der Zugang zurückgenommen wird.';
    await mailSenden(env, f.email, betreff, text, null, absenderName(c && c.basis, spr));
  } catch (e) { /* Die Annahme gilt auch ohne diese E-Mail. */ }
}

const CREW_HOECHSTENS = 20;
function crewSpaltenFehler(e) {
  if (/no such (column|table)|has no column/i.test(String(e && e.message || e))) return new HttpFehler(503, 'Im Dienst fehlen die SQL-Zeilen 14e (Crew). Siehe server/EINRICHTUNG.md, „Update 2.0.183“.');
  return e;
}

/* ---------- 14e (2.0.183): Die Crew läuft im Konto des Mieters ----------
 * Die Crew hat kein eigenes Konto, kein eigenes Boot, keinen eigenen Törn und kein eigenes Kontingent. Wer den Link öffnet, trägt seinen Namen ein und
 * bekommt eine eigene Sitzung im Datenraum des Mieters. Der Mieter stellt je Person und Funktion ein: gesperrt, lesen oder nutzen.
 * Der Dienst gibt der Crew nur das Boot der Buchung und nur die Funktionen, die der Mieter erlaubt hat. Checks und Routen der Crew zählen beim Mieter.
 * Die gleichen Listen stehen in js/crew.js (ein Test vergleicht beide). */
export const CREW_STUFEN = ['gesperrt', 'lesen', 'nutzen'];
export const CREW_FUNKTIONEN = {
  cockpit: { tabellen: ['tagesabschnitte', 'ereignisse', 'tagespruefungen', 'ereignisdateien'], verlaeufe: ['tagesabschnitt', 'ereignis'] },
  toern: { tabellen: ['aktivitaeten', 'besatzung', 'verantwortung', 'anforderungen', 'personen', 'tiere', 'adressen'], verlaeufe: ['aktivitaet', 'besatzung', 'verantwortung', 'person', 'tier', 'adresse'] },
  stoerung: { tabellen: ['vorgaenge', 'vorgangsentscheidungen'], verlaeufe: ['vorgang'] },
  reise: { tabellen: ['routen', 'besuche', 'reisechecks', 'orte', 'standorte', 'gebiete', 'regeln'], verlaeufe: ['route', 'besuch', 'ort', 'gebiet', 'regel'] },
  fahrzeug: { tabellen: ['fahrzeuge', 'eintraege', 'komponenten', 'komponenteneintraege', 'zaehler', 'zaehlerstaende', 'fristen', 'durchfuehrungen'], verlaeufe: ['zaehler', 'frist'] },
  kosten: { tabellen: ['kosten', 'kostenstamm', 'kassen', 'kassenbuchungen'], verlaeufe: ['kosten', 'kostenstamm', 'kassenbuchung'] },
  papiere: { tabellen: ['dokumente', 'dateien', 'nachweise', 'nachweisdateien'], verlaeufe: ['dokument', 'nachweis'] }
};
export const CREW_VORGABE = { cockpit: 'nutzen', toern: 'lesen', stoerung: 'nutzen', reise: 'nutzen', fahrzeug: 'lesen', kosten: 'gesperrt', papiere: 'gesperrt' };
/* Kataloge (Arten): die Crew liest sie immer, ändert sie nie. */
export const CREW_KATALOG = ['ereignisarten', 'aktivitaetsarten', 'kostenarten', 'zahlungsmittel', 'nachweisarten'];
export const CREW_KATALOG_VERLAEUFE = ['ereignisart', 'aktivitaetsart', 'kostenart', 'zahlungsmittel', 'nachweisart'];
export const CREW_EINSTELLUNG_LESEN = /^(fahrgeraet$|geraet-)/;
export const CREW_EINSTELLUNG_SCHREIBEN = /^geraet-/;

export function crewFunktionenLesen(roh) {
  let o = roh;
  if (typeof roh === 'string') { try { o = JSON.parse(roh); } catch (e) { o = null; } }
  const f = {};
  for (const k of Object.keys(CREW_FUNKTIONEN)) f[k] = o && typeof o === 'object' && CREW_STUFEN.includes(o[k]) ? o[k] : CREW_VORGABE[k];
  return f;
}
function crewFunktionenPruefen(roh) {
  if (!roh || typeof roh !== 'object' || Array.isArray(roh)) throw new HttpFehler(400, 'Die Angaben zu den Funktionen fehlen.', { feld: 'funktionen' });
  for (const k of Object.keys(roh)) {
    if (!CREW_FUNKTIONEN[k]) throw new HttpFehler(400, 'Diese Funktion gibt es nicht.', { feld: 'funktionen' });
    if (!CREW_STUFEN.includes(roh[k])) throw new HttpFehler(400, 'Erlaubt sind gesperrt, lesen und nutzen.', { feld: 'funktionen' });
  }
  return crewFunktionenLesen(roh);
}
export function crewFunktionVon(tabelle, objektTyp) {
  for (const k of Object.keys(CREW_FUNKTIONEN)) {
    const d = CREW_FUNKTIONEN[k];
    if (tabelle === 'verlaeufe' ? d.verlaeufe.includes(objektTyp) : d.tabellen.includes(tabelle)) return k;
  }
  return null;
}
/* Darf die Crew diesen Datensatz lesen (art 'lesen') oder schreiben (art 'schreiben')? satz = { tabelle, id, objektTyp? } */
export function crewDarf(funktionen, satz, art) {
  const t = satz.tabelle;
  if (t === 'einstellungen') return (art === 'schreiben' ? CREW_EINSTELLUNG_SCHREIBEN : CREW_EINSTELLUNG_LESEN).test(String(satz.id || ''));
  if (CREW_KATALOG.includes(t) || (t === 'verlaeufe' && CREW_KATALOG_VERLAEUFE.includes(satz.objektTyp))) return art !== 'schreiben';
  const f = crewFunktionVon(t, satz.objektTyp);
  if (!f) return false;
  const r = funktionen[f];
  return art === 'schreiben' ? r === 'nutzen' : r !== 'gesperrt';
}
/* Stammdaten gehören nicht zu einem Boot: sie gehen ohne Boot-Prüfung hinaus (die Funktion prüft das Recht). */
const CREW_OHNE_BOOT = ['orte', 'standorte', 'gebiete', 'regeln', 'personen', 'tiere', 'adressen', 'einstellungen'].concat(CREW_KATALOG);
const CREW_OHNE_BOOT_VERLAEUFE = ['ort', 'gebiet', 'regel', 'person', 'tier', 'adresse'].concat(CREW_KATALOG_VERLAEUFE);

function crewFahrzeugIds(w) {
  w = w || {};
  let ids = [w.fahrzeugId].concat(Array.isArray(w.weitereFahrzeugIds) ? w.weitereFahrzeugIds : []);
  (Array.isArray(w.reiseEtappen) ? w.reiseEtappen : []).forEach((e) => { ids = ids.concat(e && Array.isArray(e.fahrzeugIds) ? e.fahrzeugIds : []); });
  return ids.filter((x) => typeof x === 'string' && x);
}

/* Was gehört zur Buchung? { boote, akt, drin }: die Boote des Mieters (sein Eintrag „geliehen“ zur Freigabe), seine Törns darauf und alles, was daran hängt. */
async function crewUmfang(db, a, jetzt) {
  const dr = a.datenraumId;
  const fr = new Set(((await db.prepare('SELECT id FROM freigabe WHERE code_hash = ? AND angenommen_am IS NOT NULL AND widerrufen_am IS NULL AND laeuft_ab > ?').bind(a.crew.gruppe, jetzt).all()).results || []).map((x) => x.id));
  const boote = new Set();
  for (const x of ((await db.prepare("SELECT objekt_id AS id, json_extract(nutzlast, '$.geliehen.freigabeId') AS fr FROM abgleich WHERE datenraum_id = ? AND tabelle = 'fahrzeuge' AND geloescht = 0").bind(dr).all()).results || [])) {
    if (x.fr && fr.has(x.fr)) boote.add(x.id);
  }
  const akt = new Set(), nr = new Map();
  for (const x of ((await db.prepare("SELECT nutzlast FROM abgleich WHERE datenraum_id = ? AND tabelle = 'verlaeufe' AND geloescht = 0 AND json_extract(nutzlast, '$.objektTyp') = 'aktivitaet'").bind(dr).all()).results || [])) {
    const o = objektAus(x.nutzlast);
    if (!o || typeof o.objektId !== 'string') continue;
    if (nr.has(o.objektId) && nr.get(o.objektId).nr >= (o.nr || 0)) continue;
    nr.set(o.objektId, { nr: o.nr || 0, ok: crewFahrzeugIds(o.werte).some((id) => boote.has(id)) });
  }
  for (const [id, v] of nr) if (v.ok) akt.add(id);
  const drin = new Set([...boote, ...akt]), zeilen = new Map();
  if (boote.size || akt.size) {
    const r = (await db.prepare("SELECT x.tabelle AS t, x.objekt_id AS id, x.fahrzeug_id AS fz, j.value AS v FROM abgleich x LEFT JOIN json_each(x.nutzlast) j ON j.key LIKE '%Id' AND j.type = 'text' WHERE x.datenraum_id = ? AND x.geloescht = 0").bind(dr).all()).results || [];
    for (const x of r) {
      let z = zeilen.get(x.id);
      if (!z) { z = { fz: x.fz, refs: [] }; zeilen.set(x.id, z); }
      if (x.v && x.v !== dr) z.refs.push(x.v);
    }
    let neu = true;
    for (let runde = 0; neu && runde < 6; runde++) {
      neu = false;
      for (const [id, z] of zeilen) {
        if (drin.has(id)) continue;
        if ((z.fz && boote.has(z.fz)) || z.refs.some((v) => drin.has(v))) { drin.add(id); neu = true; }
      }
    }
  }
  return { boote, akt, drin };
}
function crewImUmfang(u, tabelle, id, objektTyp) {
  if (CREW_OHNE_BOOT.includes(tabelle)) return true;
  if (tabelle === 'verlaeufe' && CREW_OHNE_BOOT_VERLAEUFE.includes(objektTyp)) return true;
  return u.drin.has(id);
}

/* Die eigene Buchung des Charterers (nie die Crew). */
async function eigeneBuchung(db, a, id, jetzt) {
  if (a.crew) throw new HttpFehler(403, 'Die Crew lädt nur der Charterer ein.');
  let f;
  try { f = await db.prepare('SELECT * FROM freigabe WHERE id = ? AND gast_nutzer_id = ? AND angenommen_am IS NOT NULL AND widerrufen_am IS NULL AND laeuft_ab > ?').bind(kennung(id, 'freigabe'), a.id, jetzt).first(); } catch (e) { throw crewSpaltenFehler(e); }
  if (!f || !charterLesen(f.ausnahmen)) throw new HttpFehler(403, 'Die Crew lädt nur der Charterer ein.');
  return f;
}
/* Wie viele Personen außer dem Charterer: feste und zusätzliche Schlafplätze aller Boote der Buchung, minus eins. Ohne Eintrag keine Grenze. */
async function crewGrenze(db, f, jetzt) {
  const boote = (await db.prepare('SELECT fahrzeug_id FROM freigabe WHERE code_hash = ? AND widerrufen_am IS NULL AND laeuft_ab > ?').bind(f.code_hash, jetzt).all()).results || [];
  let plaetze = 0;
  for (const b of boote) {
    const r = await db.prepare("SELECT nutzlast FROM abgleich e WHERE e.datenraum_id = ? AND e.tabelle = 'eintraege' AND e.fahrzeug_id = ? AND e.geloescht = 0 ORDER BY json_extract(e.nutzlast, '$.nr') DESC LIMIT 1").bind(f.datenraum_id, b.fahrzeug_id).first();
    const w = (r && objektAus(r.nutzlast) || {}).werte || {};
    plaetze += (Number(w.kojen) > 0 ? Number(w.kojen) : 0) + (Number(w.zusatzkojen) > 0 ? Number(w.zusatzkojen) : 0);
  }
  return plaetze > 0 ? Math.max(0, plaetze - 1) : null;
}
async function crewZeilen(db, gruppe) {
  return (await db.prepare('SELECT code_hash, funktionen, erstellt_am, angenommen_am, name, geraet, zuletzt_am FROM crew_code WHERE gruppe = ? AND entfernt_am IS NULL ORDER BY erstellt_am').bind(gruppe).all()).results || [];
}
function crewName(roh) { return typeof roh === 'string' ? roh.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 40) : ''; }

async function crewEinladen(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const b = await bodyLesen(request);
  const f = await eigeneBuchung(db, a, b.freigabe, jetzt);
  const funktionen = b.funktionen === undefined ? crewFunktionenLesen(null) : crewFunktionenPruefen(b.funktionen);
  await bremsen(db, await schluesselFuer('crew-e', a.id), 40, 60 * MINUTE, jetzt, 'Du hast in kurzer Zeit zu viele Einladungen erzeugt.');
  try {
    const grenze = await crewGrenze(db, f, jetzt), da = (await crewZeilen(db, f.code_hash)).length;
    if (grenze !== null && da >= grenze) throw new HttpFehler(409, 'Alle Plätze sind vergeben (' + grenze + ' außer dir). Entferne zuerst jemanden.');
    if (da >= CREW_HOECHSTENS) throw new HttpFehler(409, 'Es sind höchstens ' + CREW_HOECHSTENS + ' Einladungen möglich.');
    const code = zufallCode(EINLADUNG_CODE_LAENGE), abdruck = await codeAbdruck(env, 'freigabe', code);
    await db.prepare("INSERT INTO crew_code (code_hash, gruppe, rechte, funktionen, erstellt_am) VALUES (?, ?, 'crew', ?, ?)").bind(abdruck, f.code_hash, JSON.stringify(funktionen), jetzt).run();
    const app = appUrl(env);
    return { ok: true, id: abdruck.slice(0, 16), code, funktionen, link: app ? app + '/?crew=' + code : null };
  } catch (e) { throw crewSpaltenFehler(e); }
}

async function crewListe(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const f = await eigeneBuchung(db, a, new URL(request.url).searchParams.get('freigabe'), jetzt);
  try {
    return { ok: true, grenze: await crewGrenze(db, f, jetzt), funktionen: Object.keys(CREW_FUNKTIONEN), crew: (await crewZeilen(db, f.code_hash)).map((x) => ({ id: x.code_hash.slice(0, 16), funktionen: crewFunktionenLesen(x.funktionen), angenommen: !!x.angenommen_am, name: x.name || null, geraet: x.geraet || null, zuletzt: x.zuletzt_am || null })) };
  } catch (e) { throw crewSpaltenFehler(e); }
}

async function crewRechteSetzen(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const b = await bodyLesen(request);
  const f = await eigeneBuchung(db, a, b.freigabe, jetzt);
  const funktionen = crewFunktionenPruefen(b.funktionen);
  try {
    const x = (await crewZeilen(db, f.code_hash)).find((z) => z.code_hash.slice(0, 16) === b.id);
    if (!x) throw new HttpFehler(404, 'Diese Person ist nicht (mehr) in der Crew.');
    await db.prepare('UPDATE crew_code SET funktionen = ? WHERE code_hash = ?').bind(JSON.stringify(funktionen), x.code_hash).run();
    return { ok: true, funktionen };
  } catch (e) { throw crewSpaltenFehler(e); }
}

async function crewEntfernen(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const b = await bodyLesen(request);
  const f = await eigeneBuchung(db, a, b.freigabe, jetzt);
  try {
    const x = (await crewZeilen(db, f.code_hash)).find((z) => z.code_hash.slice(0, 16) === b.id);
    if (!x) throw new HttpFehler(404, 'Diese Person ist nicht (mehr) in der Crew.');
    await db.batch([
      db.prepare('UPDATE crew_code SET entfernt_am = ? WHERE code_hash = ?').bind(jetzt, x.code_hash),
      db.prepare('DELETE FROM crew_sitzung WHERE code_hash = ?').bind(x.code_hash)
    ]);
    return { ok: true };
  } catch (e) { throw crewSpaltenFehler(e); }
}

/* Die Crew tritt bei: ohne Konto, nur mit Code und Namen. Antwort: eine Sitzung im Datenraum des Mieters. */
async function crewBeitreten(request, env, db, jetzt) {
  const b = await bodyLesen(request);
  const ip = request.headers.get('CF-Connecting-IP') || 'unbekannt';
  await bremsen(db, await schluesselFuer('crew-i', ip), 30, 60 * MINUTE, jetzt, 'Von hier wurden zu viele Versuche gemacht.');
  const code = codeSauber(b.code, EINLADUNG_CODE_LAENGE);
  const fehler = new HttpFehler(400, 'Code ungültig oder schon benutzt. Bitte frage den Mieter nach einem neuen Link.', { feld: 'code' });
  if (!code) throw fehler;
  const name = crewName(b.name);
  if (!name) throw new HttpFehler(400, 'Bitte deinen Namen eintragen.', { feld: 'name' });
  const abdruck = await codeAbdruck(env, 'freigabe', code);
  let c;
  try { c = await db.prepare('SELECT * FROM crew_code WHERE code_hash = ? AND entfernt_am IS NULL').bind(abdruck).first(); } catch (e) { throw crewSpaltenFehler(e); }
  if (!c) throw fehler;
  const f = await db.prepare('SELECT gast_nutzer_id FROM freigabe WHERE code_hash = ? AND angenommen_am IS NOT NULL AND widerrufen_am IS NULL AND laeuft_ab > ? LIMIT 1').bind(c.gruppe, jetzt).first();
  if (!f) throw new HttpFehler(400, 'Diese Buchung gilt nicht mehr.', { feld: 'code' });
  const d = await db.prepare('SELECT id FROM datenraum WHERE nutzer_id = ?').bind(f.gast_nutzer_id).first();
  if (!d) throw new HttpFehler(409, 'Der Mieter hat sein Konto noch nicht eingerichtet.', { feld: 'code' });
  /* Ein Link gilt für eine Person. Meldet sich dasselbe Gerät noch einmal an (gleiche Gerätekennung), ersetzt die neue Sitzung die alte. */
  const kennungGeraet = typeof b.geraet === 'string' && /^[A-Za-z0-9_-]{4,40}$/.test(b.geraet) ? b.geraet : '';
  if (c.angenommen_am && !(kennungGeraet && c.geraet === kennungGeraet)) throw new HttpFehler(409, 'Dieser Link ist schon benutzt. Jede Person braucht einen eigenen Link.', { feld: 'code' });
  const r = await db.prepare('UPDATE crew_code SET angenommen_am = COALESCE(angenommen_am, ?), name = ?, geraet = ?, zuletzt_am = ? WHERE code_hash = ?').bind(jetzt, name, kennungGeraet || null, jetzt, abdruck).run();
  if (!r.meta || r.meta.changes < 1) throw fehler;
  await db.prepare('DELETE FROM crew_sitzung WHERE code_hash = ?').bind(abdruck).run();
  const token = zuBase64Url(zufall(32)), laeuftAb = jetzt + SITZUNG_TAGE * TAG;
  await db.prepare('INSERT INTO crew_sitzung (token_hash, code_hash, datenraum_id, erstellt_am, laeuft_ab) VALUES (?, ?, ?, ?, ?)').bind(await sha256Hex(token), abdruck, d.id, jetzt, laeuftAb).run();
  return { ok: true, token, laeuftAb, name, funktionen: crewFunktionenLesen(c.funktionen), datenraum: { id: d.id } };
}

/* Die Crew fragt nach ihren Rechten (nach einer Änderung durch den Mieter). */
async function crewIch(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt, true);
  if (!a.crew) throw new HttpFehler(403, 'Das gilt nur für die Crew.');
  const u = await crewUmfang(db, a, jetzt);
  return { ok: true, name: a.crew.name, funktionen: a.crew.funktionen, boote: u.boote.size, datenraum: { id: a.datenraumId } };
}

/* Gehört der Crew-Code einer offenen Einladung? (Wer ihn im falschen Feld eintippt, bekommt einen Hinweis.) */
async function crewCodeOffen(env, db, code) {
  try { return !!(await db.prepare('SELECT 1 AS ja FROM crew_code WHERE code_hash = ? AND entfernt_am IS NULL').bind(await codeAbdruck(env, 'freigabe', code)).first()); } catch (e) { if (fehltTabelle(e) || /no such column/i.test(String(e && e.message || e))) return false; throw e; }
}


/* Der Gast nimmt mit dem Code an. Beim privaten Verleih gilt der Code nur für die eingeladene E-Mail-Adresse,
   beim Charter (14d) für das angemeldete Konto. Er gilt nur einmal. Ein Crew-Code läuft über denselben Weg. */
async function freigabeAnnehmen(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const b = await bodyLesen(request);
  await bremsen(db, await schluesselFuer('fre-a', a.id), 10, 60 * MINUTE, jetzt, 'Zu viele Versuche mit dem Code.');
  const code = codeSauber(b.code, EINLADUNG_CODE_LAENGE);
  const fehler = new HttpFehler(400, 'Code ungültig. Bist du mit der eingeladenen E-Mail angemeldet?', { feld: 'code' });
  if (!code) throw fehler;
  const f = await db.prepare('SELECT * FROM freigabe WHERE code_hash = ? AND angenommen_am IS NULL AND widerrufen_am IS NULL AND einladung_bis > ? AND laeuft_ab > ?')
    .bind(await codeAbdruck(env, 'freigabe', code), jetzt, jetzt).first();
  if (!f) { if (await crewCodeOffen(env, db, code)) throw new HttpFehler(400, 'Das ist ein Crew-Code. Die Crew braucht kein Konto: Öffne den Link der Einladung und trag deinen Namen ein.', { feld: 'code', crewCode: true }); throw fehler; }
  if (!charterLesen(f.ausnahmen) && f.email !== a.email) throw fehler;
  if (f.datenraum_id === a.datenraumId) throw new HttpFehler(400, 'Das ist deine eigene Einladung. Der Kunde löst sie in seinem Konto ein.', { feld: 'code' });
  /* 13p: Leihen nur mit Mittel, Voll oder Leihtarif, und alle Fahrzeuge des Codes müssen Platz haben. Sonst bleibt der Code gültig. */
  /* Nr. 11: Eine Charter-Buchung nimmt der Kunde kostenlos an, ohne Stufe oder Leihtarif und ohne Platz. */
  const charter = charterLesen(f.ausnahmen);
  const p = charter ? { recht: true, frei: null } : await leihPlaetze(db, a.id, a.datenraumId, jetzt);
  if (!p.recht) throw new HttpFehler(402, 'Leihen geht mit Mittel, Voll oder dem Leihtarif (10 € für 3 Monate, unter Konto). Der Code bleibt gültig. Charter und Miete sind für dich kostenlos.', { feld: 'code' });
  if (p.frei !== null) {
    const n = await db.prepare('SELECT COUNT(*) AS n FROM freigabe WHERE code_hash = (SELECT code_hash FROM freigabe WHERE id = ?) AND email = ? AND angenommen_am IS NULL AND widerrufen_am IS NULL AND laeuft_ab > ?').bind(f.id, f.email, jetzt).first();
    if (n.n > p.frei) throw new HttpFehler(402, 'Dir ' + (n.n - p.frei === 1 ? 'fehlt 1 Platz' : 'fehlen ' + (n.n - p.frei) + ' Plätze') + ' für geliehene Fahrzeuge (' + n.n + ' kommen, ' + p.frei + ' frei). Mit Voll oder dem Leihtarif geht es. Dann kommen alle zusammen. Der Code bleibt gültig.', { feld: 'code', fehlen: n.n - p.frei });
  }
  const r = await db.prepare('UPDATE freigabe SET gast_nutzer_id = ?, angenommen_am = ? WHERE code_hash = (SELECT code_hash FROM freigabe WHERE id = ?) AND email = ? AND angenommen_am IS NULL AND widerrufen_am IS NULL AND laeuft_ab > ?').bind(a.id, jetzt, f.id, f.email, jetzt).run();
  if (!r.meta || r.meta.changes < 1) throw fehler;
  if (charter) {
    await buchungEingeloest(db, f, jetzt);
    await angenommenMail(env, db, f, a);
  }
  return { ok: true, id: f.id, anzahl: r.meta.changes, charter };
}

/* Widerruf durch den Besitzer oder Zurückgeben durch den Gast. Der Zugriff endet sofort. */
/* ---------- 14h (2.0.186): Buchung ändern (Zeit, Ersatzboot, Hinweis) und stornieren. Der Code, die Annahme und die Crew bleiben. ---------- */
async function buchungHolen(db, a, dr, id, jetzt) {
  const f = await db.prepare('SELECT * FROM freigabe WHERE id = ? AND datenraum_id = ? AND widerrufen_am IS NULL AND laeuft_ab > ?' + await ohneCrew(db)).bind(kennung(id), dr, jetzt).first();
  if (!f) throw new HttpFehler(404, 'Diese Buchung gibt es nicht (mehr).');
  if (!charterLesen(f.ausnahmen) || !(await charterKonto(db, a.email))) throw new HttpFehler(403, 'Ändern und Stornieren gibt es nur für Charterbuchungen.');
  return f;
}
async function bootName(db, dr, fz) {
  const r = await db.prepare("SELECT json_extract(nutzlast, '$.werte.bezeichnung') AS n FROM abgleich WHERE datenraum_id = ? AND tabelle = 'eintraege' AND fahrzeug_id = ? AND geloescht = 0 ORDER BY json_extract(nutzlast, '$.nr') DESC LIMIT 1").bind(dr, fz).first();
  return (r && r.n) || '';
}
async function buchungMail(env, db, a, f, art, angaben) {
  try {
    const c = await charterKonto(db, a.email), spr = await spracheVon(env, f.email), von = (c && c.basis) || a.email;
    const en = spr === 'en', land = await istLandFahrzeug(db, f.datenraum_id, angaben.fz), boot = await bootName(db, f.datenraum_id, angaben.fz);
    const ding = en ? (land ? 'vehicle' : 'boat') : (land ? 'Fahrzeug' : 'Boot');
    let betreff, text;
    if (art === 'storniert') {
      betreff = en ? 'Booking cancelled' : 'Buchung storniert';
      text = en ? von + ' has cancelled your booking' + (boot ? ' for “' + boot + '”' : '') + ' (' + angaben.ab + ' to ' + angaben.bis + '). The access in MobiMory has ended.'
        : von + ' hat deine Buchung' + (boot ? ' für „' + boot + '“' : '') + ' storniert (' + angaben.ab + ' bis ' + angaben.bis + '). Der Zugang in MobiMory ist beendet.';
    } else {
      betreff = en ? 'Booking changed' : 'Buchung geändert';
      text = (en ? von + ' has changed your booking. ' : von + ' hat deine Buchung geändert. ')
        + (angaben.bootNeu ? (en ? 'Your new ' + ding + ' is “' + boot + '”. Please check your routes for dimensions and draught. ' : (land ? 'Dein neues Fahrzeug ist „' : 'Dein neues Boot ist „') + boot + '“. Prüfe deine Routen wegen Maßen' + (land ? ' und Gewicht. ' : ' und Tiefgang. ')) : '')
        + (en ? 'Use from ' + angaben.ab + ' to ' + angaben.bis + '. You do not need a new code.' : 'Nutzung von ' + angaben.ab + ' bis ' + angaben.bis + '. Du brauchst keinen neuen Code.');
    }
    await mailSenden(env, f.email, betreff, mailEigen(mailLesen(c && c.mail), spr, f.gast_name) + text, null, absenderName(c && c.basis, spr));
    return true;
  } catch (e) { return false; /* Die Änderung gilt auch ohne E-Mail. */ }
}
async function freigabeAendern(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt), dr = raumVon(a);
  const b = await bodyLesen(request);
  await nichtAbgelaufen(db, a, jetzt);
  const f = await buchungHolen(db, a, dr, b.id, jetzt);
  const charter = await charterKonto(db, a.email);
  const alt = zeitLesen(f.ausnahmen), heute = datumText(jetzt);
  const altAb = tagVon(f, f.ab_am), altBis = tagVon(f, f.laeuft_ab);
  const ab = b.ab || altAb, bis = b.bis || altBis;
  if (!datumTeile(ab)) throw new HttpFehler(400, 'Das Datum „von“ ist ungültig.', { feld: 'ab' });
  if (!datumTeile(bis)) throw new HttpFehler(400, 'Das Datum „bis“ ist ungültig.', { feld: 'bis' });
  if (ab < heute && ab !== altAb) throw new HttpFehler(400, 'Das Datum „von“ liegt in der Vergangenheit.', { feld: 'ab' });
  if (bis < ab) throw new HttpFehler(400, 'Das Datum „bis“ liegt vor dem Datum „von“.', { feld: 'bis' });
  if (bis > plusMonate(ab, FREIGABE_MONATE)) throw new HttpFehler(400, 'Eine Freigabe gilt höchstens ' + FREIGABE_MONATE + ' Monate.', { feld: 'bis' });
  for (const [feld, name] of [['abZeit', 'Übernahme ab'], ['bisZeit', 'Rückgabe bis']]) {
    if (b[feld] && !uhrzeitSauber(b[feld])) throw new HttpFehler(400, 'Die Uhrzeit „' + name + '“ ist ungültig.', { feld });
  }
  const zAb = b.abZeit || (alt && alt.ab), zBis = b.bisZeit || (alt && alt.bis);
  const zeit = zAb || zBis ? { ab: zAb || '00:00', bis: zBis || '23:59', zone: (alt && alt.zone) || zoneSauber(charter.zone) || ZONE_STANDARD } : null;
  const abAm = zeit ? ortsZeit(ab, zeit.ab, zeit.zone) : tagAnfang(ab), laeuftAb = zeit ? ortsZeit(bis, zeit.bis, zeit.zone) : tagEnde(bis);
  if (laeuftAb <= abAm) throw new HttpFehler(400, 'Die Rückgabe muss nach der Übernahme liegen.', { feld: 'bis' });
  if (laeuftAb <= jetzt) throw new HttpFehler(400, 'Die Rückgabe liegt in der Vergangenheit.', { feld: 'bis' });
  const fz = b.fahrzeugId ? kennung(b.fahrzeugId, 'fahrzeugId') : f.fahrzeug_id;
  const bootNeu = fz !== f.fahrzeug_id;
  if (bootNeu) {
    if (!(await fahrzeugDa(db, dr, fz))) throw new HttpFehler(404, 'Dieses Fahrzeug liegt nicht beim Dienst. Bitte zuerst unter Funktionen › Konto abgleichen.', { feld: 'fahrzeugId' });
    const schon = await db.prepare('SELECT 1 AS ja FROM freigabe WHERE datenraum_id = ? AND code_hash = ? AND fahrzeug_id = ? AND widerrufen_am IS NULL' + await ohneCrew(db)).bind(dr, f.code_hash, fz).first();
    if (schon) throw new HttpFehler(409, 'Dieses Fahrzeug gehört schon zu dieser Buchung.', { feld: 'fahrzeugId' });
  }
  /* Alle Boote dieser Buchung haben dieselbe Zeit. */
  const alle = ((await db.prepare('SELECT * FROM freigabe WHERE datenraum_id = ? AND code_hash = ? AND widerrufen_am IS NULL' + await ohneCrew(db)).bind(dr, f.code_hash).all()).results || []);
  const zeitNeu = abAm !== f.ab_am || laeuftAb !== f.laeuft_ab;
  for (const z of alle) {
    if (z.id === f.id || zeitNeu) await nutzungFrei(db, dr, z.id === f.id ? fz : z.fahrzeug_id, z.email, abAm, laeuftAb, jetzt, true, f.code_hash);
  }
  const hinweis = b.hinweis === undefined ? hinweisLesen(f.ausnahmen) : hinweisSauber(b.hinweis);
  const gastName = typeof b.gastName === 'string' && b.gastName.trim() ? b.gastName.trim().slice(0, 40) : f.gast_name;
  const anweisungen = [];
  let planAb;
  for (const z of alle) {
    if (z.id !== f.id && !zeitNeu) continue;
    const eigen = z.id === f.id;
    /* Beim Ersatzboot gelten die ausgenommenen Dokumente des alten Bootes nicht mehr. */
    let docs = ausnahmenLesen(z.ausnahmen);
    if (eigen && (bootNeu || Array.isArray(b.ausnahmen))) docs = mitnutzungPruefen({ ausnahmen: b.ausnahmen }).ausnahmen;
    const roh = spalteSchreiben({ ausnahmen: docs, fixAnteil: fixAnteilLesen(z.ausnahmen), charter: true, zeit, hinweis: eigen ? hinweis : hinweisLesen(z.ausnahmen) });
    const spalten = { fahrzeug_id: eigen ? fz : z.fahrzeug_id, ab_am: abAm, laeuft_ab: laeuftAb, gast_name: gastName, ausnahmen: roh };
    if (!z.angenommen_am) spalten.einladung_bis = laeuftAb;
    if (z.plan_ab !== null && z.plan_ab !== undefined ? z.plan_ab >= abAm : abAm > jetzt && zeitNeu) {
      planAb = abAm > jetzt ? Math.min(tagAnfang(heute), abAm) : null;
      spalten.plan_ab = planAb;
    }
    const n = Object.keys(spalten);
    anweisungen.push(db.prepare('UPDATE freigabe SET ' + n.map((k) => k + ' = ?').join(', ') + ' WHERE id = ?').bind(...n.map((k) => spalten[k]), z.id));
    /* Die Crew hängt an der Buchung: Sie wandert mit Boot und Zeit mit. */
    if (await ohneCrew(db)) anweisungen.push(db.prepare('UPDATE freigabe SET fahrzeug_id = ?, ab_am = ?, laeuft_ab = ? WHERE datenraum_id = ? AND crew_von = ? AND fahrzeug_id = ? AND widerrufen_am IS NULL').bind(spalten.fahrzeug_id, abAm, laeuftAb, dr, f.code_hash, z.fahrzeug_id));
  }
  try { await db.batch(anweisungen); } catch (e) { throw freigabeSpaltenFehler(e, planAb); }
  await buchungMerken(db, a.email, { datenraum_id: dr, code_hash: f.code_hash, ab_am: abAm, laeuft_ab: laeuftAb }, jetzt);
  if (bootNeu) await papiereWeg(env, db, 'freigabe_id = ?', f.id);
  const neu = { ausnahmen: spalteSchreiben({ ausnahmen: [], charter: true, zeit }), ab_am: abAm, laeuft_ab: laeuftAb };
  let gesendet = null;
  if (bootNeu || zeitNeu) gesendet = await buchungMail(env, db, a, Object.assign({}, f, { gast_name: gastName }), 'geaendert', { fz, ab: abText(neu), bis: bisText(neu), bootNeu });
  return { ok: true, id: f.id, fahrzeugId: fz, ab, bis, abZeit: zeit ? zeit.ab : null, bisZeit: zeit ? zeit.bis : null, bootNeu, zeitNeu, mail: gesendet };
}
async function freigabeStornieren(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt), dr = raumVon(a);
  const b = await bodyLesen(request);
  const f = await buchungHolen(db, a, dr, b.id, jetzt);
  const roh = JSON.stringify([...new Set([...spalteLesen(f.ausnahmen), STORNO_MARKE])]);
  await db.prepare('UPDATE freigabe SET widerrufen_am = ?, ausnahmen = ? WHERE id = ?').bind(jetzt, roh, f.id).run();
  if (await ohneCrew(db)) await db.prepare('UPDATE freigabe SET widerrufen_am = ? WHERE datenraum_id = ? AND crew_von = ? AND fahrzeug_id = ? AND widerrufen_am IS NULL').bind(jetzt, dr, f.code_hash, f.fahrzeug_id).run();
  await papiereWeg(env, db, 'freigabe_id = ?', f.id);
  await buchungZurueck(db, a.email, f, jetzt);
  const mail = await buchungMail(env, db, a, f, 'storniert', { fz: f.fahrzeug_id, ab: abText(f), bis: bisText(f) });
  return { ok: true, id: f.id, mail };
}

/* ---------- 14h: Logbuch an den Eigner, Tourvorschläge und Orte der Basis ---------- */
async function logbuchGewaehlt(db, dr, fz) {
  const r = await db.prepare("SELECT json_extract(nutzlast, '$.logbuchAnEigner') AS an FROM abgleich WHERE datenraum_id = ? AND tabelle = 'fahrzeuge' AND objekt_id = ? AND geloescht = 0").bind(dr, fz).first();
  return !!(r && r.an);
}
async function einLogbuchAnEigner(db, dr, fahrzeuge) {
  for (const fz of fahrzeuge) if (await logbuchGewaehlt(db, dr, fz)) return true;
  return false;
}
function logbuchSatz(sprache, land) {
  return sprache === 'en' ? 'Please note: for this ' + (land ? 'vehicle' : 'boat') + ' the logbook goes to the owner for review (trips, crew and guests with names, fuel, faults, notes, maps and pictures chosen for the logbook). Your travel diary, travel book, cash book and pictures marked “private only” stay with you.'
    : 'Wichtig: Bei diesem ' + (land ? 'Fahrzeug' : 'Boot') + ' geht das Logbuch zur Durchsicht an den Eigner (Fahrten, Crew und Gäste mit Namen, Tanken, Störungen, Notizen, Karten und die fürs Logbuch gewählten Bilder). Reisetagebuch, Reisebuch, Kassenbuch und Bilder „Nur privat“ bleiben bei dir.';
}
const MAX_LOGBUCH_BYTES = 20 * 1024 * 1024;
/* Der Kunde schickt sein Logbuch als PDF. Es liegt als Dokument beim Boot der Basis; jede neue Fassung ersetzt die alte. */
async function geteiltLogbuch(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const r2 = dateiSpeicher(env);
  const u = new URL(request.url);
  const f = await rueckgabeFreigabe(db, a, u.searchParams.get('freigabe'), jetzt, true);
  if (!f.charter || f.crew_von) throw new HttpFehler(403, 'Ein Logbuch sendet nur, wer das Boot gebucht hat.');
  const dr = f.datenraum_id;
  if (!(await logbuchGewaehlt(db, dr, f.fahrzeug_id))) throw new HttpFehler(403, 'Die Basis möchte für dieses Boot kein Logbuch.');
  const laenge = parseInt(request.headers.get('Content-Length') || '', 10);
  if (!Number.isInteger(laenge) || laenge < 1 || !request.body) throw new HttpFehler(411, 'Die Datei ist leer oder ihre Größe fehlt.');
  if (laenge > MAX_LOGBUCH_BYTES) throw new HttpFehler(413, 'Das Logbuch ist zu groß (höchstens ' + (MAX_LOGBUCH_BYTES / 1048576) + ' MB).', { feld: 'groesse' });
  const dokId = 'dok-lb-' + f.id;
  const dok = await satzHolen(db, dr, 'dokumente', dokId);
  /* Hat die Basis das Dokument gelöscht, legt ein neues Senden es nicht wieder an. */
  if (dok && dok.geloescht) return { ok: true, geloescht: true };
  const alte = ((await db.prepare("SELECT objekt_id AS id FROM abgleich WHERE datenraum_id = ? AND tabelle = 'dateien' AND geloescht = 0 AND json_extract(nutzlast, '$.dokumentId') = ?").bind(dr, dokId).all()).results || []).map((x) => x.id);
  const chef = await kontoVonRaum(db, dr);
  const belegt = await db.prepare("SELECT COALESCE(SUM(groesse), 0) AS n FROM datei WHERE datenraum_id = ? AND NOT (tabelle = 'dateien' AND objekt_id IN (SELECT objekt_id FROM abgleich WHERE datenraum_id = ? AND tabelle = 'dateien' AND geloescht = 0 AND json_extract(nutzlast, '$.dokumentId') = ?))").bind(dr, dr, dokId).first();
  if ((belegt ? belegt.n : 0) + laenge > (await kontoGrenze(db, chef && chef.email))) throw new HttpFehler(413, 'Der Speicherplatz der Basis ist voll. Das Logbuch wurde nicht gesendet.', { feld: 'speicher' });
  const dateiId = 'dat-lb-' + crypto.randomUUID();
  const pfad = dateiPfad(dr, 'dateien', dateiId);
  const o = await r2.put(pfad, request.body);
  if (!o || o.size !== laenge) {
    try { await r2.delete(pfad); } catch (e) { /* nichts zu tun */ }
    throw new HttpFehler(400, 'Die Datei ist nicht vollständig angekommen. Bitte noch einmal versuchen.');
  }
  await db.prepare("INSERT INTO datei (datenraum_id, tabelle, objekt_id, groesse, verschluesselt, erstellt_am) VALUES (?, 'dateien', ?, ?, 0, ?)").bind(dr, dateiId, laenge, jetzt).run();
  const zeit = jsonZeit(jetzt), marke = gastMarke(f);
  const boot = await bootName(db, dr, f.fahrzeug_id);
  const bezeichnung = ('Logbuch ' + marke.name + ' ' + tagVon(f, f.ab_am) + ' bis ' + tagVon(f, f.laeuft_ab)).slice(0, 120);
  const name = ('Logbuch_' + (boot || 'Boot') + '_' + tagVon(f, f.ab_am) + '.pdf').replace(/[^A-Za-z0-9ÄÖÜäöüß_.-]+/g, '_');
  const werte = { art: 'sonstiges', notiz: null, bezeichnung, quelle: 'datei', link: null, dateiName: name, dateiTyp: 'application/pdf', dateiGroesse: laenge };
  const letzter = dok ? await hoechsteNr(db, dr, 'verlaeufe', 'objektId', dokId) : null;
  const vid = 'vl-g-' + crypto.randomUUID();
  const neu = [
    { tabelle: 'verlaeufe', id: vid, fahrzeugId: null, objekt: { id: vid, objektTyp: 'dokument', objektId: dokId, nr: (letzter ? letzter.nr || 0 : 0) + 1, werte, quelle: 'hand', korrekturZu: letzter ? letzter.id : null, erstelltAm: zeit, gast: marke } },
    { tabelle: 'dateien', id: dateiId, fahrzeugId: null, objekt: { id: dateiId, dokumentId: dokId, name, mime: 'application/pdf', groesse: laenge, erstelltAm: zeit, gast: marke } }
  ];
  if (!dok) neu.unshift({ tabelle: 'dokumente', id: dokId, fahrzeugId: f.fahrzeug_id, objekt: { id: dokId, fahrzeugId: f.fahrzeug_id, komponenteId: null, vorgangId: null, kostenId: null, logbuchFreigabe: f.id, erstelltAm: zeit, gast: marke } });
  await abgleichNeu(db, dr, neu, jetzt);
  if (alte.length) {
    await loeschMarke(db, dr, 'dateien', alte, jetzt);
    for (const id of alte) {
      try { await r2.delete(dateiPfad(dr, 'dateien', id)); } catch (e) { /* nichts zu tun */ }
      await db.prepare("DELETE FROM datei WHERE datenraum_id = ? AND tabelle = 'dateien' AND objekt_id = ?").bind(dr, id).run();
    }
  }
  return { ok: true, groesse: laenge };
}

/* Tourvorschläge der Basis: allgemein oder für bestimmte Boote. Sie sind keine Navigation. */
const MAX_TOUREN = 30;
async function tourVorschlaege(db, dr, fz) {
  const r = await db.prepare("SELECT nutzlast FROM abgleich WHERE datenraum_id = ? AND tabelle = 'einstellungen' AND objekt_id LIKE 'tour-%' AND geloescht = 0 ORDER BY objekt_id LIMIT 100").bind(dr).all();
  return (r.results || []).map((x) => objektAus(x.nutzlast)).filter((o) => o && o.name && !o.ausgeblendet && (!Array.isArray(o.fahrzeugIds) || !o.fahrzeugIds.length || o.fahrzeugIds.includes(fz)))
    .slice(0, MAX_TOUREN).map((o) => ({ id: o.id, name: o.name, etappen: o.etappen || '', gpx: o.gpx || '', dateiName: o.dateiName || '',
      art: ['hinrueck', 'rund', 'oneway'].includes(o.art) ? o.art : null, tageMin: Number(o.tageMin) || null, tageGemuetlich: Number(o.tageGemuetlich) || null }));
}

/* Orte der Basis mit ihren Gebieten. Liegt der Heimathafen in einem Revier oder Land, nur die Orte dort, sonst alle. */
const MAX_ORTE = 300;
const ORT_WERTE = ['bezeichnung', 'ortart', 'land', 'gewaesserart', 'adresse', 'positionBreite', 'positionLaenge', 'ausstattung', 'notiz'];
async function basisOrte(db, dr, fz) {
  const lesen = async (tabelle, typ) => {
    const r = await db.prepare("SELECT x.objekt_id AS id, v.nutzlast AS verlauf FROM abgleich x JOIN abgleich v ON v.datenraum_id = x.datenraum_id AND v.tabelle = 'verlaeufe' AND v.geloescht = 0 AND json_extract(v.nutzlast, '$.objektTyp') = ? AND json_extract(v.nutzlast, '$.objektId') = x.objekt_id WHERE x.datenraum_id = ? AND x.tabelle = ? AND x.geloescht = 0").bind(typ, dr, tabelle).all();
    const m = new Map();
    for (const z of (r.results || [])) {
      const v = objektAus(z.verlauf);
      if (!v || !v.werte) continue;
      const alt = m.get(z.id);
      if (!alt || (v.nr || 0) > (alt.nr || 0)) m.set(z.id, v);
    }
    return m;
  };
  const orte = [...(await lesen('orte', 'ort')).values()].map((v) => v.werte).filter((w) => w.bezeichnung && w.ausgeblendet !== 'ja');
  if (!orte.length) return [];
  const gebiete = await lesen('gebiete', 'gebiet');
  const kette = (id) => {
    const k = [], da = new Set();
    while (id && gebiete.has(id) && !da.has(id)) {
      da.add(id);
      const w = gebiete.get(id).werte;
      if (w.ebene && w.ebene !== 'ort') k.unshift({ id, ebene: w.ebene, name: w.bezeichnung, code: w.ebene === 'land' && String(w.schluessel || '').startsWith('land:') ? w.schluessel.slice(5) : undefined });
      id = w.elternId;
    }
    return k;
  };
  const eintrag = await db.prepare("SELECT nutzlast FROM abgleich WHERE datenraum_id = ? AND tabelle = 'eintraege' AND fahrzeug_id = ? AND geloescht = 0 ORDER BY json_extract(nutzlast, '$.nr') DESC LIMIT 1").bind(dr, fz).first();
  const eo = eintrag && objektAus(eintrag.nutzlast);
  const hafen = String((eo && eo.werte && eo.werte.heimathafen) || '').trim().toLowerCase();
  const zuhause = hafen ? orte.find((w) => String(w.bezeichnung).trim().toLowerCase() === hafen) : null;
  const landVon = (w) => { const k = kette(w.gebietId); return k.length ? k[0].id : null; };
  let liste = orte;
  if (zuhause && zuhause.revierId) liste = orte.filter((w) => w === zuhause || w.revierId === zuhause.revierId);
  else if (zuhause && landVon(zuhause)) liste = orte.filter((w) => landVon(w) === landVon(zuhause));
  return liste.slice(0, MAX_ORTE).map((w) => {
    const o = {};
    ORT_WERTE.forEach((n) => { if (w[n] !== undefined && w[n] !== null && w[n] !== '') o[n] = w[n]; });
    const revier = w.revierId && gebiete.get(w.revierId);
    return { werte: o, gebiete: kette(w.gebietId).map((g) => ({ ebene: g.ebene, name: g.name, code: g.code })), revier: revier ? revier.werte.bezeichnung : null };
  });
}
async function freigabeWiderrufen(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const b = await bodyLesen(request);
  const id = kennung(b.id);
  const f = await db.prepare('SELECT * FROM freigabe WHERE id = ?').bind(id).first();
  const r = await db.prepare('UPDATE freigabe SET widerrufen_am = ? WHERE id = ? AND widerrufen_am IS NULL AND (datenraum_id = ? OR gast_nutzer_id = ?)').bind(jetzt, id, a.datenraumId || '', a.id).run();
  if (!r.meta || r.meta.changes < 1) throw new HttpFehler(404, 'Diese Freigabe gibt es nicht (mehr).');
  await papiereWeg(env, db, 'freigabe_id = ?', id);
  /* 14j: Nimmt die Basis eine Charterbuchung vor der Übernahme zurück, ist es ein Storno. Gibt der Kunde zurück, ändert das nichts an der Abrechnung. */
  if (f && !f.crew_von && f.datenraum_id === a.datenraumId && charterLesen(f.ausnahmen)) await buchungZurueck(db, a.email, f, jetzt);
  return { ok: true };
}

async function freigabeListe(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt), dr = a.datenraumId || '';
  await wartendeNachholen(db, a, jetzt);
  const meine = await leihPlaetze(db, a.id, a.datenraumId, jetzt);
  const leihStatus = (f) => {
    let s = freigabeStatus(f, jetzt);
    if (s === 'aktiv' && unbestaetigt(f)) s = 'planung';
    return !meine.recht && !charterLesen(f.ausnahmen) && (s === 'aktiv' || s === 'planung' || s === 'wartet') ? 'ohneTarif' : s;
  };
  const kopf = 'SELECT f.id, f.code_hash, f.fahrzeug_id, f.email, f.ab_am, f.laeuft_ab, f.einladung_bis, f.angenommen_am, f.widerrufen_am, ';
  const nurHaupt = await ohneCrew(db, 'f.');
  const fuss = NAME_VON_FAHRZEUG + ' AS name FROM freigabe f WHERE f.datenraum_id = ?' + nurHaupt + ' ORDER BY f.erstellt_am DESC LIMIT 6000';
  let g, verleihSpalten = true, mitnutzungSpalten = true, planungSpalte = true;
  try { g = await db.prepare(kopf + 'f.nachweis_art, f.nachweis_bis, f.bestaetigt_am, f.rechte, f.gast_name, f.ausnahmen, f.plan_ab, ' + fuss).bind(dr).all(); } catch (e0) {
    if (!/no such column/i.test(String(e0 && e0.message || e0))) throw e0;
    planungSpalte = false;
  }
  if (!g) try { g = await db.prepare(kopf + 'f.nachweis_art, f.nachweis_bis, f.bestaetigt_am, f.rechte, f.gast_name, f.ausnahmen, ' + fuss).bind(dr).all(); } catch (e) {
    if (!/no such column/i.test(String(e && e.message || e))) throw e;
    mitnutzungSpalten = false;
    try { g = await db.prepare(kopf + 'f.nachweis_art, f.nachweis_bis, f.bestaetigt_am, ' + fuss).bind(dr).all(); } catch (e2) {
      if (!/no such column/i.test(String(e2 && e2.message || e2))) throw e2;
      verleihSpalten = false;
      g = await db.prepare(kopf + fuss).bind(dr).all();
    }
  }
  const gs = await gaesteStand(db, a, dr, jetzt, '');
  const erhaltenSql = (rechteSpalte) => 'SELECT f.id, f.fahrzeug_id, n.email AS von, f.ab_am, f.laeuft_ab, f.einladung_bis, f.angenommen_am, f.widerrufen_am, ' + rechteSpalte + NAME_VON_FAHRZEUG + ' AS name FROM freigabe f JOIN datenraum d ON d.id = f.datenraum_id JOIN nutzer n ON n.id = d.nutzer_id WHERE f.gast_nutzer_id = ? ORDER BY f.erstellt_am DESC LIMIT 200';
  let e;
  try { e = await db.prepare(erhaltenSql('f.rechte, f.plan_ab, f.ausnahmen, f.bestaetigt_am, f.gast_name, ')).bind(a.id).all(); } catch (x) {
    if (!/no such column/i.test(String(x && x.message || x))) throw x;
    try { e = await db.prepare(erhaltenSql('f.rechte, ')).bind(a.id).all(); } catch (x2) {
      if (!/no such column/i.test(String(x2 && x2.message || x2))) throw x2;
      e = await db.prepare(erhaltenSql('')).bind(a.id).all();
    }
  }
  const k = await db.prepare('SELECT f.id, f.fahrzeug_id, f.laeuft_ab, f.widerrufen_am, ' + NAME_VON_FAHRZEUG + ' AS name FROM kontrolle f WHERE f.datenraum_id = ? ORDER BY f.erstellt_am DESC LIMIT 200').bind(dr).all();
  const tag = (ms) => datumText(ms);
  const basen = new Map(), hotlines = new Map();
  for (const f of e.results || []) {
    if (!charterLesen(f.ausnahmen) || basen.has(f.von)) continue;
    const c = await charterKonto(db, f.von);
    basen.set(f.von, (c && c.basis) || '');
    hotlines.set(f.von, hotlineLesen(c && c.mail));
  }
  /* 2.0.175: Häkchen je erhaltener Charter-Buchung. „sichtStand“ ändert sich, wenn die Basis etwas ändert; dann holt das Gerät das Boot neu. */
  const sichten = new Map(), logbuecher = new Set();
  for (const f of e.results || []) {
    if (!charterLesen(f.ausnahmen) || f.widerrufen_am) continue;
    const raum = await db.prepare('SELECT datenraum_id FROM freigabe WHERE id = ?').bind(f.id).first();
    if (raum) {
      const s = await sichtFuer(db, raum.datenraum_id, f.fahrzeug_id, await kontoVonRaum(db, raum.datenraum_id));
      /* 14k: Ändert sich zur Übernahme, damit die App die Unterlagen dann holt. */
      s.dokErst = !s.unterlagenVorher && f.ab_am > jetzt;
      sichten.set(f.id, s);
    }
    /* 14h: Möchte die Basis für dieses Boot das Logbuch? Die Crew sendet keines. */
    if (raum && sichten.get(f.id).f.logbuch && await logbuchGewaehlt(db, raum.datenraum_id, f.fahrzeug_id)) logbuecher.add(f.id);
  }
  /* Übernahme und Rückgabe mit Uhrzeit, Charter-Kennzeichnung (13x). */
  const zeiten = (f) => { const z = zeitLesen(f.ausnahmen); return { ab: tagVon(f, f.ab_am), bis: tagVon(f, f.laeuft_ab), abZeit: z ? z.ab : null, bisZeit: z ? z.bis : null, charter: charterLesen(f.ausnahmen), bestaetigungOffen: unbestaetigt(f) }; };
  const crewIds = new Set(await ohneCrew(db) ? ((await db.prepare('SELECT id FROM freigabe WHERE gast_nutzer_id = ? AND crew_von IS NOT NULL').bind(a.id).all()).results || []).map((x) => x.id) : []);
  const papGeg = await papierStaende(db, 'datenraum_id', dr), papErh = await papierStaende(db, 'gast_nutzer_id', a.id);
  /* null = noch nicht übertragen; fehlt das Feld, kennt der Dienst die Papiere nicht. */
  const papiere = (m, f) => (m && f.angenommen_am ? { papiere: m.get(f.id) || null } : {});
  return {
    ok: true,
    verleih: {
      spalten: verleihSpalten, mitnutzung: mitnutzungSpalten, planung: planungSpalte, erlaubt: gs.erlaubt, stufe: gs.st ? gs.st.id : null, stufeName: gs.st ? gs.st.name : null,
      gaeste: { grenze: gs.grenze, eigene: gs.eigene, belegt: gs.belegt, frei: gs.frei }
    },
    gegeben: (g.results || []).map((f) => ({ id: f.id, vorgang: String(f.code_hash || '').slice(0, 16), fahrzeugId: f.fahrzeug_id, name: f.name || null, email: f.email, ...zeiten(f), status: freigabeStatus(f, jetzt),
      planAb: f.plan_ab ? tag(f.plan_ab) : null, nachweisArt: f.nachweis_art || null, nachweisBis: f.nachweis_bis || null, bestaetigtAm: f.bestaetigt_am ? datumText(f.bestaetigt_am) : null,
      rechte: f.rechte || 'lesen', gastName: f.gast_name || null, ausnahmen: ausnahmenLesen(f.ausnahmen).length, fixAnteil: fixAnteilLesen(f.ausnahmen), hinweis: hinweisLesen(f.ausnahmen) || null, storniert: spalteLesen(f.ausnahmen).includes(STORNO_MARKE), ...papiere(papGeg, f) })),
    erhalten: (e.results || []).filter((f) => !f.widerrufen_am).map((f) => ({ id: f.id, ...(crewIds.has(f.id) ? { crew: true } : {}), ...(logbuecher.has(f.id) ? { logbuchAnEigner: true } : {}), fahrzeugId: f.fahrzeug_id, name: f.name || null, von: f.von, ...zeiten(f), basis: basen.get(f.von) || null, hotline: hotlines.get(f.von) || null, sicht: sichten.has(f.id) ? sichten.get(f.id).f : null, ...(sichten.has(f.id) ? { unterlagenVorher: sichten.get(f.id).unterlagenVorher, ...(f.gast_name && !crewIds.has(f.id) ? { gastName: f.gast_name } : {}) } : {}), sichtStand: sichten.has(f.id) ? JSON.stringify(sichten.get(f.id)) : null, planAb: f.plan_ab ? tag(f.plan_ab) : null, status: leihStatus(f), rechte: f.rechte || 'lesen', ...papiere(papErh, f) })),
    charter: basisAntwort(await charterKonto(db, a.email)),
    leihtarif: { bis: meine.st && meine.st.leihBis ? tag(meine.st.leihBis) : null, grenze: meine.grenze, belegt: meine.belegt, frei: meine.frei },
    kontrollen: (k.results || []).map((f) => ({ id: f.id, fahrzeugId: f.fahrzeug_id, name: f.name || null, laeuftAb: f.laeuft_ab, status: f.widerrufen_am ? 'widerrufen' : (f.laeuft_ab <= jetzt ? 'abgelaufen' : 'aktiv') }))
  };
}

/* Die Freigabe, die dieses Konto gerade zum Lesen berechtigt. Alles andere ist 403, nie mehr Auskunft als nötig. */
async function gastFreigabe(db, a, id, jetzt, schreiben, stoerung) {
  const sql = (extra) => 'SELECT id, datenraum_id, fahrzeug_id, gast_nutzer_id, ab_am, laeuft_ab, angenommen_am, widerrufen_am' + extra + ' FROM freigabe WHERE id = ?';
  let f = null;
  /* Neueste Spalten zuerst (13f-4: plan_ab), dann 13f-2 (Rechte), dann ohne. */
  for (const extra of [', rechte, gast_name, ausnahmen, plan_ab, bestaetigt_am, email, code_hash, crew_von', ', rechte, gast_name, ausnahmen, plan_ab, bestaetigt_am, email, code_hash', ', rechte, gast_name, ausnahmen, plan_ab, bestaetigt_am', ', rechte, gast_name, ausnahmen, plan_ab', ', rechte, gast_name, ausnahmen', '']) {
    try { f = await db.prepare(sql(extra)).bind(kennung(id, 'freigabe')).first(); break; } catch (e) {
      if (!/no such column/i.test(String(e && e.message || e))) throw e;
    }
  }
  if (!f || f.gast_nutzer_id !== a.id || !f.angenommen_am || f.widerrufen_am || f.laeuft_ab <= jetzt) throw new HttpFehler(403, 'Diese Freigabe gilt nicht (mehr).');
  /* Zwei Zeiträume (13f-4): Ab „plan_ab“ sieht der Gast das Fahrzeug und darf planen und prüfen (Phase „planung“), ab „ab_am“ gelten seine Rechte (Phase „nutzung“). */
  const planAb = f.plan_ab === null || f.plan_ab === undefined ? null : f.plan_ab;
  f.offen = unbestaetigt(f);
  if (f.ab_am <= jetzt) f.phase = f.offen ? 'planung' : 'nutzung';
  else if (planAb !== null && planAb <= jetzt) f.phase = 'planung';
  else throw new HttpFehler(403, 'Diese Freigabe gilt nicht (mehr).');
  /* 14k: Eine Störung darf der Charterkunde ab der Übernahme melden, auch wenn die Basis den Nachweis noch nicht bestätigt hat. */
  if (schreiben && f.phase !== 'nutzung' && !(stoerung && f.ab_am <= jetzt && charterLesen(f.ausnahmen))) throw new HttpFehler(403, f.offen && f.ab_am <= jetzt ? 'Eintragen geht erst, wenn der Verleiher bei der Übergabe deinen Nachweis bestätigt hat.' : 'Eintragen im Fahrzeug geht erst ab ' + abText(f) + '. Bis dahin kannst du planen und Reisechecks machen.', { phase: 'planung', ab: tagVon(f, f.ab_am) });
  f.charter = charterLesen(f.ausnahmen);
  if (!f.charter && !leihRecht(await stufeVon(db, a.id, jetzt, true))) throw new HttpFehler(402, 'Dein Leihtarif ist abgelaufen. Mit Mittel, Voll oder einem neuen Leihtarif geht es weiter (unter Konto).');
  f.planAb = planAb;
  f.rechte = f.rechte === 'mitnutzen' ? 'mitnutzen' : 'lesen';
  f.ausnahmenListe = ausnahmenLesen(f.ausnahmen);
  f.fixAnteil = fixAnteilLesen(f.ausnahmen);
  if (f.charter) {
    f.sicht = await sichtFuer(db, f.datenraum_id, f.fahrzeug_id, await kontoVonRaum(db, f.datenraum_id));
    f.ausnahmenListe = f.ausnahmenListe.concat(await dokumenteAusProfil(db, f.datenraum_id, f.fahrzeug_id, f.sicht.dokAus),
      await charterDokSperren(db, f.datenraum_id, f.fahrzeug_id, !f.sicht.unterlagenVorher && f.ab_am > jetzt));
    if (!f.sicht.f.kosten) f.fixAnteil = false;
  }
  if (f.crew_von) {
    /* 14d: Die Crew hängt an der Buchung des Charterers. Die Basis sieht nur ihn. */
    f.haupt = await db.prepare('SELECT id, gast_name, email FROM freigabe WHERE code_hash = ? AND fahrzeug_id = ? AND datenraum_id = ? AND crew_von IS NULL AND widerrufen_am IS NULL AND laeuft_ab > ? LIMIT 1').bind(f.crew_von, f.fahrzeug_id, f.datenraum_id, jetzt).first();
    if (!f.haupt) throw new HttpFehler(403, 'Diese Freigabe gilt nicht (mehr).');
    f.fixAnteil = false;
    if (f.sicht) f.sicht = Object.assign({}, f.sicht, { f: Object.assign({}, f.sicht.f, { zaehler: false }) });
  }
  return f;
}

const SICHT_VORGAENGE = 200;
const J = (feld) => "json_extract(x.nutzlast, '" + feld + "')";

/* Die Datensätze, die ein Gast zu einem Fahrzeug sieht. Der Dienst liefert sie in der Form des Abgleichs, die App baut daraus die Ansicht.
   gast: Fahrzeug, aktuelle Angaben, Fristen samt Erledigungen, Zähler, Dokumente samt Dateien, letztes Prüfergebnis.
   kontrolle: nur Fahrzeug, Dokumente samt Dateien und das letzte Prüfergebnis.
   13m: Der Gast bekommt auch alle Komponenten (Motoren, Verbraucher, Tanks, Teile) samt Angaben.
   Nie dabei: Belege zu Kosten, Kosten (außer Ersatzteile bei „mitnutzen“), Notizen, Nachweise, Reisechecks, Routen, Besuche, Ereignisse und Aktivitäten, Personen, Orte, GPS. */
async function fahrzeugSicht(db, dr, fz, umfang, ausnahmen, mitVorgaenge, sicht) {
  /* „sicht“ (nur Charter): Was das Profil sperrt, wird gar nicht erst geholt oder vor dem Senden entfernt. */
  const darf = (n) => !sicht || sicht.f[n];
  const k = [];
  const holen = async (sql, ...w) => { const r = await db.prepare(sql).bind(...w).all(); (r.results || []).forEach((x) => k.push({ tabelle: x.tabelle, id: x.objekt_id, nutzlast: x.nutzlast })); };
  const AUS = 'SELECT x.tabelle, x.objekt_id, x.nutzlast FROM abgleich x WHERE x.datenraum_id = ? AND x.geloescht = 0 AND ';
  const objekte = (tabelle) => "(SELECT objekt_id FROM abgleich WHERE datenraum_id = ? AND tabelle = '" + tabelle + "' AND fahrzeug_id = ? AND geloescht = 0)";
  const verlaufVon = (typ, tabelle) => AUS + "x.tabelle = 'verlaeufe' AND " + J('$.objektTyp') + " = '" + typ + "' AND " + J('$.objektId') + ' IN ' + objekte(tabelle);
  await holen(AUS + "x.tabelle = 'fahrzeuge' AND x.objekt_id = ?", dr, fz);
  if (!k.length) return null;
  await holen(AUS + "x.tabelle = 'eintraege' AND x.fahrzeug_id = ? ORDER BY " + J('$.nr') + ' DESC LIMIT 1', dr, fz);
  /* Dokumente und ihre Dateien (ohne den Inhalt, der liegt in R2) */
  await holen(AUS + "x.tabelle = 'dokumente' AND x.fahrzeug_id = ?", dr, fz);
  await holen(verlaufVon('dokument', 'dokumente'), dr, dr, fz);
  await holen(AUS + "x.tabelle = 'dateien' AND " + J('$.dokumentId') + ' IN ' + objekte('dokumente'), dr, dr, fz);
  /* Letztes Prüfergebnis: über die Aktivitäten dieses Fahrzeugs. */
  await holen(AUS + "x.tabelle = 'tagespruefungen' AND " + J('$.aktivitaetId') + " IN (SELECT json_extract(v.nutzlast, '$.objektId') FROM abgleich v WHERE v.datenraum_id = ? AND v.tabelle = 'verlaeufe' AND v.geloescht = 0 AND json_extract(v.nutzlast, '$.objektTyp') = 'aktivitaet' AND json_extract(v.nutzlast, '$.werte.fahrzeugId') = ?) ORDER BY " + J('$.erstelltAm') + ' DESC LIMIT 1', dr, dr, fz);
  if (umfang === 'gast') {
    await holen(AUS + "x.tabelle = 'komponenten' AND x.fahrzeug_id = ?", dr, fz);
    await holen(AUS + "x.tabelle = 'komponenteneintraege' AND " + J('$.komponenteId') + ' IN ' + objekte('komponenten'), dr, dr, fz);
    await holen(AUS + "x.tabelle = 'fristen' AND x.fahrzeug_id = ?", dr, fz);
    await holen(verlaufVon('frist', 'fristen'), dr, dr, fz);
    await holen(AUS + "x.tabelle = 'durchfuehrungen' AND " + J('$.fristId') + ' IN ' + objekte('fristen') + ' ORDER BY ' + J('$.datum') + ' DESC LIMIT ' + SICHT_DURCHFUEHRUNGEN, dr, dr, fz);
    await holen(AUS + "x.tabelle = 'zaehler' AND x.fahrzeug_id = ?", dr, fz);
    await holen(verlaufVon('zaehler', 'zaehler'), dr, dr, fz);
    await holen(AUS + "x.tabelle = 'zaehlerstaende' AND " + J('$.zaehlerId') + ' IN ' + objekte('zaehler') + ' ORDER BY ' + J('$.datum') + ' DESC LIMIT ' + SICHT_STAENDE, dr, dr, fz);
    /* 13f-3: Mit dem Recht „mitnutzen“ sieht der Gast auch die früheren Störungen und Arbeiten (nur Texte), damit MobiMory ähnliche frühere Fälle zeigen kann. Nie Beträge, nie Dokumente daran. */
    if (mitVorgaenge && darf('frueher')) {
      await holen(AUS + "x.tabelle = 'vorgaenge' AND x.fahrzeug_id = ? ORDER BY x.seq DESC LIMIT " + SICHT_VORGAENGE, dr, fz);
      await holen(verlaufVon('vorgang', 'vorgaenge'), dr, dr, fz);
    }
    if (mitVorgaenge && darf('kosten')) k.push(...(await ersatzteilKosten(db, dr, fz)));
  }
  /* Ausgenommene Dokumente (13f-2): weder das Dokument noch sein Verlauf noch seine Dateien gehen hinaus. 13m: Belege zu Kosten gehen nie hinaus. */
  const weg = new Set(ausnahmen || []);
  /* 2.0.184: Fotos und Belege zu Übergabeprotokollen zeigen den Zustand bei früheren Kunden, sie gehen ebenfalls nie hinaus. */
  k.forEach((x) => { if (x.tabelle === 'dokumente') { const o = objektAus(x.nutzlast); if (o && (o.kostenId || o.protokollId || o.logbuchFreigabe)) weg.add(x.id); } });
  let liste = k;
  if (sicht) {
    if (!sicht.f.pruefung) liste = liste.filter((x) => x.tabelle !== 'tagespruefungen');
    if (!sicht.f.wartung) liste = teileNurNameArt(liste);
    const an = new Set(sicht.fristAn.map(klein)), namen = await namenVon(db, dr, fz, 'frist', 'fristen');
    const frei = new Set([...namen].filter(([, v]) => an.has(klein(v.name))).map(([id]) => id));
    liste = liste.filter((x) => {
      if (x.tabelle === 'fristen') return frei.has(x.id);
      if (x.tabelle !== 'durchfuehrungen' && x.tabelle !== 'verlaeufe') return true;
      const o = objektAus(x.nutzlast) || {};
      if (x.tabelle === 'durchfuehrungen') return frei.has(o.fristId);
      return o.objektTyp !== 'frist' || frei.has(o.objektId);
    });
  }
  if (!weg.size) return liste;
  return liste.filter((x) => {
    if (x.tabelle === 'dokumente') return !weg.has(x.id);
    if (x.tabelle !== 'verlaeufe' && x.tabelle !== 'dateien') return true;
    const o = objektAus(x.nutzlast);
    if (x.tabelle === 'verlaeufe' && o && o.objektTyp === 'dokument') return !weg.has(o.objektId);
    if (x.tabelle === 'dateien' && o) return !weg.has(o.dokumentId);
    return true;
  });
}
function objektAus(t) { try { return JSON.parse(t); } catch (e) { return null; } }

/* Die Kosten eines Fahrzeugs mit den Werten aus dem neuesten Verlauf. */
async function kostenWerte(db, dr, fz) {
  const r = await db.prepare("SELECT x.objekt_id AS id, v.nutzlast AS verlauf FROM abgleich x JOIN abgleich v ON v.datenraum_id = x.datenraum_id AND v.tabelle = 'verlaeufe' AND v.geloescht = 0 AND json_extract(v.nutzlast, '$.objektTyp') = 'kosten' AND json_extract(v.nutzlast, '$.objektId') = x.objekt_id WHERE x.datenraum_id = ? AND x.tabelle = 'kosten' AND x.fahrzeug_id = ? AND x.geloescht = 0").bind(dr, fz).all();
  const neu = new Map();
  for (const z of (r.results || [])) {
    const v = objektAus(z.verlauf);
    if (!v || !v.werte) continue;
    const alt = neu.get(z.id);
    if (!alt || (v.nr || 0) > (alt.nr || 0)) neu.set(z.id, v);
  }
  return neu;
}

/* 13m: Ersatzteilkosten (Reparatur und Wartung, Art „Ersatzteile“) darf der Leiher sehen. Nur Name, Betrag und Datum, sonst nichts. */
async function ersatzteilKosten(db, dr, fz) {
  const liste = [];
  for (const [id, v] of await kostenWerte(db, dr, fz)) {
    const w = v.werte;
    if (w.gruppe !== 'instandhaltung' || w.kostenart !== 'teile' || w.ausgeblendet === 'ja') continue;
    liste.push({ tabelle: 'ersatzteilkosten', id, nutzlast: JSON.stringify({ id, bezeichnung: w.bezeichnung || 'Ersatzteil', betrag: w.betrag, datum: w.datum || null }) });
  }
  return liste;
}

/* 13m: Fixkosten je Jahr, nur die Summe (nie die einzelnen Posten). Gleiche Rechnung wie in der App (js/kosten.js, imJahr). */
const FIX_MONATE = { monatlich: 1, vierteljaehrlich: 3, halbjaehrlich: 6, jaehrlich: 12, zweijaehrlich: 24 };
export function fixImJahr(w, jahr) {
  const b = Number(w && w.betrag);
  if (!w || !Number.isFinite(b) || b <= 0 || !w.datum) return 0;
  const r = FIX_MONATE[w.rhythmus] || 0;
  if (!r) return Number(String(w.datum).slice(0, 4)) === jahr ? Math.round(b * 100) / 100 : 0;
  const mi = (d) => Number(String(d).slice(0, 4)) * 12 + Number(String(d).slice(5, 7)) - 1;
  const start = mi(w.datum), ende = w.bis ? mi(w.bis) : Infinity;
  let aktiv = 0;
  for (let m = 0; m < 12; m++) { const i = jahr * 12 + m; if (i >= start && i <= ende) aktiv++; }
  return Math.round((b / r) * aktiv * 100) / 100;
}
async function fixJahre(db, dr, fz, jetzt) {
  const werte = [...(await kostenWerte(db, dr, fz)).values()].map((v) => v.werte).filter((w) => w.gruppe === 'fix' && w.ausgeblendet !== 'ja');
  const jahr = Number(datumText(jetzt).slice(0, 4)), o = {};
  for (let j = jahr - 1; j <= jahr + 2; j++) o[j] = Math.round(werte.reduce((s, w) => s + fixImJahr(w, j), 0) * 100) / 100;
  return o;
}

/* 14m: Eigner aus der Adressliste des Besitzers: die am Fahrzeug gewählte Adresse, sonst seine eigenen Angaben (selbst = ja). */
async function eignerDaten(db, datenraumId, fahrzeugId) {
  const fz = await db.prepare("SELECT json_extract(nutzlast, '$.eignerId') AS eigner FROM abgleich WHERE datenraum_id = ? AND tabelle = 'fahrzeuge' AND objekt_id = ? AND geloescht = 0").bind(datenraumId, fahrzeugId).first();
  if (!fz) return null;
  const neuester = "SELECT objekt, json_extract(nutzlast, '$.werte') AS werte FROM (SELECT json_extract(nutzlast, '$.objektId') AS objekt, nutzlast, ROW_NUMBER() OVER (PARTITION BY json_extract(nutzlast, '$.objektId') ORDER BY json_extract(nutzlast, '$.nr') DESC) AS rang FROM abgleich WHERE datenraum_id = ? AND tabelle = 'verlaeufe' AND geloescht = 0 AND json_extract(nutzlast, '$.objektTyp') = 'adresse') WHERE rang = 1 AND ";
  const z = fz.eigner
    ? await db.prepare(neuester + 'objekt = ?').bind(datenraumId, fz.eigner).first()
    : await db.prepare(neuester + "json_extract(nutzlast, '$.werte.selbst') = 'ja' LIMIT 1").bind(datenraumId).first();
  const w = z ? objektAus(z.werte) : null;
  if (!w || w.art !== 'eigner' || !w.bezeichnung) return null;
  const t = (v) => String(v || '').slice(0, 120);
  return { name: t(w.bezeichnung), strasse: t(w.strasse), plz: t(w.plz), ort: t(w.ort), telefon: t(w.telefon) };
}

async function geteiltFahrzeug(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const f = await gastFreigabe(db, a, new URL(request.url).searchParams.get('freigabe'), jetzt);
  const s = await fahrzeugSicht(db, f.datenraum_id, f.fahrzeug_id, 'gast', f.ausnahmenListe, f.rechte === 'mitnutzen', f.sicht);
  if (!s) throw new HttpFehler(404, 'Dieses Fahrzeug wird nicht mehr geteilt.');
  /* 2.0.184 (Festlegung vom 14.12.2026): Der Charterkunde bekommt von der Ausrüstung nur, was im Übergabeprotokoll steht. */
  if (f.charter) s.forEach((x) => { if (x.tabelle === 'fahrzeuge') { const o = objektAus(x.nutzlast); if (o && o.ausruestung) { delete o.ausruestung; x.nutzlast = JSON.stringify(o); } } });
  const antw = { ok: true, inhalt: 3, fahrzeugId: f.fahrzeug_id, bis: tagVon(f, f.laeuft_ab), abZeit: (zeitLesen(f.ausnahmen) || {}).ab || null, bisZeit: (zeitLesen(f.ausnahmen) || {}).bis || null, charter: f.charter, bestaetigungOffen: f.offen, rechte: f.rechte, phase: f.phase, nutzungAb: tagVon(f, f.ab_am), planAb: f.planAb === null ? null : datumText(f.planAb), datensaetze: s };
  if (f.sicht) antw.sicht = f.sicht.f;
  if (f.crew_von) antw.crew = true;
  /* 14m (2.0.191): Der Leiher sieht Name, Anschrift und Telefon des Eigners. Beim Charter nennt die Buchung die Basis. */
  if (!f.charter && !f.crew_von) {
    const eigner = await eignerDaten(db, f.datenraum_id, f.fahrzeug_id);
    if (eigner) antw.eigner = eigner;
  }
  if (f.charter) {
    antw.logbuchAnEigner = !!f.sicht.f.logbuch && await logbuchGewaehlt(db, f.datenraum_id, f.fahrzeug_id);
    antw.touren = await tourVorschlaege(db, f.datenraum_id, f.fahrzeug_id);
    antw.basisOrte = await basisOrte(db, f.datenraum_id, f.fahrzeug_id);
  }
  antw.fixJahre = f.fixAnteil ? await fixJahre(db, f.datenraum_id, f.fahrzeug_id, jetzt) : null;
  if (f.rechte === 'mitnutzen' && f.phase === 'nutzung') antw.eigene = await gastEintraege(db, f);
  return antw;
}

/* 2.0.184: Die bestätigten Übergabe- und Rückgabeprotokolle zu genau dieser Buchung. Der Charterkunde behält sie auf seinem Gerät. */
async function geteiltProtokolle(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const f = await gastFreigabe(db, a, new URL(request.url).searchParams.get('freigabe'), jetzt);
  const buchung = f.haupt ? f.haupt.id : f.id;
  const r = await db.prepare("SELECT nutzlast FROM abgleich WHERE datenraum_id = ? AND tabelle = 'einstellungen' AND geloescht = 0 AND objekt_id LIKE 'uebprot-%' AND json_extract(nutzlast, '$.freigabeId') = ? AND json_extract(nutzlast, '$.status') = 'bestaetigt' LIMIT 20")
    .bind(f.datenraum_id, buchung).all();
  const protokolle = (r.results || []).map((x) => objektAus(x.nutzlast)).filter((p) => p && typeof p.id === 'string').map((p) => { delete p.belegDokumentId; delete p.mail; return p; });
  /* 14g: Die Zustands-Fotos zum Protokoll (nicht der Papier-Beleg). Nur, was schon beim Dienst liegt. */
  for (const p of protokolle) p.fotos = (await protokollFotoZeilen(db, f, p.id)).map((x) => ({ dateiId: x.dateiId, zeilenId: x.zeilenId || null, mime: x.mime || 'image/jpeg' }));
  return { ok: true, protokolle };
}

async function protokollFotoZeilen(db, f, protokollId) {
  const r = await db.prepare("SELECT d.objekt_id AS dateiId, json_extract(d.nutzlast, '$.mime') AS mime, json_extract(x.nutzlast, '$.zeilenId') AS zeilenId FROM abgleich x " +
    "JOIN abgleich d ON d.datenraum_id = x.datenraum_id AND d.tabelle = 'dateien' AND d.geloescht = 0 AND json_extract(d.nutzlast, '$.dokumentId') = x.objekt_id " +
    "JOIN datei m ON m.datenraum_id = d.datenraum_id AND m.tabelle = 'dateien' AND m.objekt_id = d.objekt_id AND m.verschluesselt = 0 " +
    "WHERE x.datenraum_id = ? AND x.tabelle = 'dokumente' AND x.fahrzeug_id = ? AND x.geloescht = 0 AND json_extract(x.nutzlast, '$.protokollId') = ? " +
    "AND EXISTS (SELECT 1 FROM abgleich v WHERE v.datenraum_id = x.datenraum_id AND v.tabelle = 'verlaeufe' AND v.geloescht = 0 AND json_extract(v.nutzlast, '$.objektId') = x.objekt_id AND json_extract(v.nutzlast, '$.werte.protokollArt') = 'foto') " +
    "ORDER BY json_extract(x.nutzlast, '$.erstelltAm') LIMIT 60").bind(f.datenraum_id, f.fahrzeug_id, protokollId).all();
  return r.results || [];
}

/* 14g: Ein Foto aus einem bestätigten Protokoll der eigenen Buchung. */
async function geteiltProtokollFoto(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const u = new URL(request.url);
  const f = await gastFreigabe(db, a, u.searchParams.get('freigabe'), jetzt);
  const buchung = f.haupt ? f.haupt.id : f.id;
  const protokollId = String(u.searchParams.get('protokoll') || ''), dateiId = kennung(u.searchParams.get('id'), 'id');
  const p = await db.prepare("SELECT 1 AS ja FROM abgleich WHERE datenraum_id = ? AND tabelle = 'einstellungen' AND geloescht = 0 AND objekt_id = ? AND objekt_id LIKE 'uebprot-%' AND json_extract(nutzlast, '$.freigabeId') = ? AND json_extract(nutzlast, '$.status') = 'bestaetigt'").bind(f.datenraum_id, protokollId, buchung).first();
  if (!p || !(await protokollFotoZeilen(db, f, protokollId)).some((x) => x.dateiId === dateiId)) throw new HttpFehler(404, 'Diese Datei gibt es hier nicht.');
  return dokumentDatei(env, db, f.datenraum_id, f.fahrzeug_id, dateiId, null);
}

/* 2.0.184: Protokoll als Text per Mail ans Büro. An eine andere Adresse als die eigene nur mit Charterkonto. Fotos bleiben in MobiMory. */
const PROTOKOLL_MAILS = 60;
async function protokollMail(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const b = await bodyLesen(request, 64 * 1024);
  const betreff = String(b.betreff || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 160), text = String(b.text || '').slice(0, 30000);
  if (!betreff || !text.trim()) throw new HttpFehler(400, 'Das Protokoll ist leer.');
  const an = b.an ? String(b.an).trim().toLowerCase() : a.email;
  if (!/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]{2,}$/.test(an) || an.length > 254) throw new HttpFehler(400, 'Die Büro-Adresse ist keine gültige E-Mail-Adresse.', { feld: 'an' });
  if (an !== a.email && !(await charterKonto(db, a.email))) throw new HttpFehler(403, 'An eine andere Adresse als deine eigene geht das nur mit Charterkonto.', { feld: 'an' });
  await bremsen(db, await schluesselFuer('prot-m', a.id), PROTOKOLL_MAILS, 60 * MINUTE, jetzt, 'Du hast in kurzer Zeit zu viele Protokolle verschickt.');
  await mailSenden(env, an, betreff, text);
  return { ok: true };
}

/* Datei zu einem Dokument des freigegebenen Fahrzeugs. Nachweis-Scans und Fotos sind nie erreichbar. */
async function dokumentDatei(env, db, dr, fz, dateiId, ausnahmen) {
  const r2 = dateiSpeicher(env);
  const id = kennung(dateiId, 'id');
  const d = await db.prepare("SELECT x.nutzlast AS nutzlast FROM abgleich x WHERE x.datenraum_id = ? AND x.tabelle = 'dateien' AND x.objekt_id = ? AND x.geloescht = 0 AND json_extract(x.nutzlast, '$.dokumentId') IN (SELECT objekt_id FROM abgleich WHERE datenraum_id = ? AND tabelle = 'dokumente' AND fahrzeug_id = ? AND geloescht = 0)").bind(dr, id, dr, fz).first();
  if (!d) throw new HttpFehler(404, 'Diese Datei gibt es hier nicht.');
  const beleg = await db.prepare("SELECT 1 AS ja FROM abgleich WHERE datenraum_id = ? AND tabelle = 'dokumente' AND objekt_id = ? AND geloescht = 0 AND json_extract(nutzlast, '$.kostenId') IS NOT NULL").bind(dr, (objektAus(d.nutzlast) || {}).dokumentId || '').first();
  if (beleg) throw new HttpFehler(404, 'Diese Datei gibt es hier nicht.');
  if (ausnahmen && ausnahmen.length) {
    let dok = null;
    try { dok = JSON.parse(d.nutzlast).dokumentId; } catch (e) { dok = null; }
    if (ausnahmen.includes(dok)) throw new HttpFehler(404, 'Diese Datei gibt es hier nicht.');
  }
  /* 13z: Gemeinsame Dateien liegen nur einmal. Der Satz des Bootes verweist darauf; geprüft ist oben der Satz des Bootes. */
  const verweis = (objektAus(d.nutzlast) || {}).verweis;
  let ablage = id;
  if (verweis) {
    const g = await db.prepare("SELECT 1 AS ja FROM abgleich WHERE datenraum_id = ? AND tabelle = 'dateien' AND objekt_id = ? AND geloescht = 0 AND json_extract(nutzlast, '$.gemeinsam') = 1").bind(dr, String(verweis)).first();
    if (!g) throw new HttpFehler(404, 'Diese Datei gibt es hier nicht.');
    ablage = String(verweis);
  }
  const m = await db.prepare("SELECT groesse, verschluesselt FROM datei WHERE datenraum_id = ? AND tabelle = 'dateien' AND objekt_id = ?").bind(dr, ablage).first();
  if (!m || m.verschluesselt) throw new HttpFehler(404, 'Diese Datei liegt nicht beim Dienst.');
  const o = await r2.get(dateiPfad(dr, 'dateien', ablage));
  if (!o) throw new HttpFehler(404, 'Diese Datei liegt nicht beim Dienst.');
  return new Response(o.body, { status: 200, headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(m.groesse), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Verschluesselt': '0' } });
}

async function geteiltDatei(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const u = new URL(request.url);
  const f = await gastFreigabe(db, a, u.searchParams.get('freigabe'), jetzt);
  return dokumentDatei(env, db, f.datenraum_id, f.fahrzeug_id, u.searchParams.get('id'), f.ausnahmenListe);
}

/* ---------- 13q (2.0.145): Fahrzeug-Papiere für den Leiher ----------
   Der Dienst kann die Papiere nicht lesen. Der Leiher hat ein Schlüsselpaar: Der öffentliche Teil liegt offen beim Dienst, der private nur verschlüsselt
   mit dem Schlüsselwort des Leihers (oder gar nicht). Die App des Besitzers verschlüsselt je Freigabe eine eigene Kopie für diesen Schlüssel.
   Nur der Leiher bekommt sie, und nur solange die Freigabe gilt. Zurückgenommen oder abgelaufen: Die Kopie beim Dienst wird gelöscht. */
const MAX_PAPIERE = 50;
const MAX_PAPIER_TEXT = 200000;
function b64Pruefen(roh, name, max) {
  if (typeof roh !== 'string' || !roh || roh.length > max || !/^[A-Za-z0-9+/=_.-]+$/.test(roh)) throw new HttpFehler(400, 'Die Angaben zu den Papieren sind ungültig.', { feld: name });
  return roh;
}
function papierFehler(e) {
  if (fehltTabelle(e)) return new HttpFehler(503, 'Im Dienst fehlt die SQL-Zeile 13q (Fahrzeug-Papiere). Siehe server/EINRICHTUNG.md, „Update auf 13q“.');
  return e;
}
function papierPfad(freigabe, stand, nr) { return 'leih/' + freigabe + '/' + stand + '/' + nr; }

/* Löscht Papier-Kopien samt Dateien. „wo“ ist eine Bedingung auf leih_papier. */
async function papiereWeg(env, db, wo, ...werte) {
  try {
    const r = await db.prepare('SELECT freigabe_id FROM leih_papier WHERE ' + wo).bind(...werte).all();
    for (const z of r.results || []) {
      await papierDateienWeg(env, 'leih/' + z.freigabe_id + '/');
      await db.prepare('DELETE FROM leih_papier WHERE freigabe_id = ?').bind(z.freigabe_id).run();
    }
  } catch (e) { if (!fehltTabelle(e)) throw e; }
}
async function papierDateienWeg(env, praefix, behalten) {
  if (!env || !env.DATEN) return;
  const l = await env.DATEN.list({ prefix: praefix, limit: 1000 });
  const keys = (l.objects || []).map((x) => x.key).filter((k) => !behalten || !k.startsWith(behalten));
  if (keys.length) await env.DATEN.delete(keys);
}

async function leihSchluesselHolen(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  try {
    const z = await db.prepare('SELECT oeffentlich, privat, fingerabdruck FROM leih_schluessel WHERE nutzer_id = ?').bind(a.id).first();
    return { ok: true, schluessel: z ? { oeffentlich: z.oeffentlich, privat: z.privat || null, fingerabdruck: z.fingerabdruck } : null };
  } catch (e) { throw papierFehler(e); }
}

async function leihSchluesselSetzen(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const b = await bodyLesen(request);
  const oeffentlich = b64Pruefen(b.oeffentlich, 'oeffentlich', 1000);
  const fp = b64Pruefen(b.fingerabdruck, 'fingerabdruck', 80);
  const privat = b.privat === null || b.privat === undefined ? null : b64Pruefen(b.privat, 'privat', 8000);
  await bremsen(db, await schluesselFuer('lei-s', a.id), 30, 60 * MINUTE, jetzt, 'Zu viele Änderungen am Schlüssel.');
  try {
    const alt = await db.prepare('SELECT fingerabdruck, privat FROM leih_schluessel WHERE nutzer_id = ?').bind(a.id).first();
    /* Ein anderes Gerät war schneller: Nur wer den bisherigen Schlüssel kennt, ersetzt ihn. */
    if (alt && alt.fingerabdruck !== fp && b.ersetzt !== alt.fingerabdruck) throw new HttpFehler(409, 'Es gibt inzwischen einen anderen Schlüssel.');
    const gleich = !!alt && alt.fingerabdruck === fp;
    await db.prepare('INSERT INTO leih_schluessel (nutzer_id, oeffentlich, privat, fingerabdruck, erstellt_am) VALUES (?, ?, ?, ?, ?) ON CONFLICT(nutzer_id) DO UPDATE SET oeffentlich = excluded.oeffentlich, privat = excluded.privat, fingerabdruck = excluded.fingerabdruck, erstellt_am = excluded.erstellt_am')
      .bind(a.id, oeffentlich, privat === null && gleich ? alt.privat : privat, fp, jetzt).run();
    /* Mit einem neuen Schlüssel sind die alten Kopien nicht mehr zu öffnen. Die App des Besitzers erzeugt neue. */
    if (alt && !gleich) await papiereWeg(env, db, 'freigabe_id IN (SELECT id FROM freigabe WHERE gast_nutzer_id = ?)', a.id);
    return { ok: true };
  } catch (e) { throw papierFehler(e); }
}

/* Was die App des Besitzers zu tun hat: je angenommener, gültiger Freigabe der Schlüssel des Leihers und der Stand der vorhandenen Kopie. */
async function leihPapierAuftraege(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt), dr = a.datenraumId || '';
  try {
    const r = await db.prepare('SELECT f.id, f.fahrzeug_id, f.ausnahmen, s.oeffentlich, s.fingerabdruck, p.stand, p.schluessel AS p_schluessel, p.vollstaendig FROM freigabe f JOIN leih_schluessel s ON s.nutzer_id = f.gast_nutzer_id LEFT JOIN leih_papier p ON p.freigabe_id = f.id WHERE f.datenraum_id = ? AND f.angenommen_am IS NOT NULL AND f.widerrufen_am IS NULL' + await ohneCrew(db, 'f.') + ' AND f.laeuft_ab > ? ORDER BY p.freigabe_id IS NOT NULL, f.ab_am LIMIT 5000').bind(dr, jetzt).all();
    const charter = await charterKonto(db, a.email), namenAus = new Map();
    for (const f of (r.results || [])) { if (charter && charterLesen(f.ausnahmen)) namenAus.set(f.id, (await sichtFuer(db, dr, f.fahrzeug_id, charter)).dokAus); }
    return { ok: true, speicher: !!(env && env.DATEN), auftraege: (r.results || []).map((f) => ({ freigabe: f.id, fahrzeugId: f.fahrzeug_id, ausnahmen: ausnahmenLesen(f.ausnahmen), namenAus: namenAus.get(f.id) || [], oeffentlich: f.oeffentlich, fingerabdruck: f.fingerabdruck,
      stand: f.p_schluessel === f.fingerabdruck ? f.stand : null, vollstaendig: f.p_schluessel === f.fingerabdruck ? !!f.vollstaendig : false })) };
  } catch (e) { throw papierFehler(e); }
}

/* Die eigene, angenommene und gültige Freigabe des Besitzers samt Schlüssel des Leihers. */
async function besitzerFreigabe(db, a, id, jetzt) {
  const f = await db.prepare('SELECT f.id, f.datenraum_id, s.fingerabdruck FROM freigabe f LEFT JOIN leih_schluessel s ON s.nutzer_id = f.gast_nutzer_id WHERE f.id = ? AND f.datenraum_id = ? AND f.angenommen_am IS NOT NULL AND f.widerrufen_am IS NULL AND f.laeuft_ab > ?')
    .bind(kennung(id, 'freigabe'), a.datenraumId || '', jetzt).first();
  if (!f) throw new HttpFehler(404, 'Diese Freigabe gibt es nicht (mehr).');
  return f;
}
function standPruefen(roh) {
  if (typeof roh !== 'string' || !/^[a-f0-9]{16,64}$/.test(roh)) throw new HttpFehler(400, 'Die Angaben zu den Papieren sind ungültig.', { feld: 'stand' });
  return roh;
}
function nrPruefen(roh) {
  const n = Number(roh);
  if (!Number.isInteger(n) || n < 0 || n >= MAX_PAPIERE) throw new HttpFehler(400, 'Die Angaben zu den Papieren sind ungültig.', { feld: 'nr' });
  return n;
}

async function leihPapierDateiHoch(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const r2 = dateiSpeicher(env);
  const u = new URL(request.url);
  let f;
  try { f = await besitzerFreigabe(db, a, u.searchParams.get('freigabe'), jetzt); } catch (e) { throw papierFehler(e); }
  const pfad = papierPfad(f.id, standPruefen(u.searchParams.get('stand')), nrPruefen(u.searchParams.get('nr')));
  const laenge = parseInt(request.headers.get('Content-Length') || '', 10);
  if (!Number.isInteger(laenge) || laenge < 1 || !request.body) throw new HttpFehler(411, 'Die Datei ist leer oder ihre Größe fehlt.');
  if (laenge > MAX_DATEI_BYTES + 64) throw new HttpFehler(413, 'Die Datei ist zu groß (höchstens ' + (MAX_DATEI_BYTES / 1048576) + ' MB).', { feld: 'groesse' });
  await bremsen(db, await schluesselFuer('lei-d', a.id), 300, 60 * MINUTE, jetzt, 'Zu viele Dateien in kurzer Zeit.');
  const o = await r2.put(pfad, request.body);
  if (!o || o.size !== laenge) {
    try { await r2.delete(pfad); } catch (e) { /* nichts zu tun */ }
    throw new HttpFehler(400, 'Die Datei ist nicht vollständig angekommen. Bitte noch einmal versuchen.');
  }
  return { ok: true };
}

async function leihPapierSetzen(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const b = await bodyLesen(request, MAX_PAPIER_TEXT + 5000);
  try {
    const f = await besitzerFreigabe(db, a, b.freigabe, jetzt);
    const fp = b64Pruefen(b.fingerabdruck, 'fingerabdruck', 80);
    if (f.fingerabdruck !== fp) throw new HttpFehler(409, 'Der Schlüssel des Leihers hat sich geändert.');
    const stand = standPruefen(b.stand);
    const anzahl = Number(b.anzahl), dateien = Number(b.dateien);
    if (!Number.isInteger(anzahl) || anzahl < 0 || anzahl > MAX_PAPIERE || !Number.isInteger(dateien) || dateien < 0 || dateien > anzahl) throw new HttpFehler(400, 'Die Angaben zu den Papieren sind ungültig.', { feld: 'anzahl' });
    const huelle = b64Pruefen(b.huelle, 'huelle', 1000), inhalt = b64Pruefen(b.inhalt, 'inhalt', MAX_PAPIER_TEXT);
    await db.prepare('INSERT INTO leih_papier (freigabe_id, datenraum_id, schluessel, stand, huelle, inhalt, anzahl, dateien, vollstaendig, am) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(freigabe_id) DO UPDATE SET schluessel = excluded.schluessel, stand = excluded.stand, huelle = excluded.huelle, inhalt = excluded.inhalt, anzahl = excluded.anzahl, dateien = excluded.dateien, vollstaendig = excluded.vollstaendig, am = excluded.am')
      .bind(f.id, f.datenraum_id, fp, stand, huelle, inhalt, anzahl, dateien, b.vollstaendig === false ? 0 : 1, jetzt).run();
    await papierDateienWeg(env, 'leih/' + f.id + '/', 'leih/' + f.id + '/' + stand + '/');
    return { ok: true };
  } catch (e) { throw papierFehler(e); }
}

async function geteiltPapiere(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const u = new URL(request.url);
  const f = await gastFreigabe(db, a, u.searchParams.get('freigabe'), jetzt);
  if (f.crew_von) return { ok: true, vorhanden: false };
  try {
    const p = await db.prepare('SELECT schluessel, stand, huelle, inhalt, anzahl, dateien, vollstaendig, am FROM leih_papier WHERE freigabe_id = ?').bind(f.id).first();
    if (!p) return { ok: true, vorhanden: false };
    return { ok: true, vorhanden: true, fingerabdruck: p.schluessel, stand: p.stand, huelle: p.huelle, inhalt: p.inhalt, anzahl: p.anzahl, dateien: p.dateien, vollstaendig: !!p.vollstaendig, am: datumText(p.am) };
  } catch (e) { throw papierFehler(e); }
}

async function geteiltPapierDatei(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const u = new URL(request.url);
  const f = await gastFreigabe(db, a, u.searchParams.get('freigabe'), jetzt);
  const r2 = dateiSpeicher(env);
  const nr = nrPruefen(u.searchParams.get('nr'));
  let p;
  try { p = await db.prepare('SELECT stand FROM leih_papier WHERE freigabe_id = ?').bind(f.id).first(); } catch (e) { throw papierFehler(e); }
  const o = p ? await r2.get(papierPfad(f.id, p.stand, nr)) : null;
  if (!o) throw new HttpFehler(404, 'Diese Datei liegt nicht beim Dienst.');
  return new Response(o.body, { status: 200, headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(o.size), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Verschluesselt': '1' } });
}

/* Für die Anzeige bei beiden: Welche Freigaben haben eine Kopie? Fehlt die Tabelle, gibt es keine Angabe. */
async function papierStaende(db, spalte, wert) {
  try {
    const r = await db.prepare('SELECT p.freigabe_id, p.anzahl, p.vollstaendig, p.am FROM freigabe f JOIN leih_papier p ON p.freigabe_id = f.id JOIN leih_schluessel s ON s.nutzer_id = f.gast_nutzer_id AND s.fingerabdruck = p.schluessel WHERE f.' + spalte + ' = ?').bind(wert).all();
    const m = new Map();
    for (const z of r.results || []) m.set(z.freigabe_id, { anzahl: z.anzahl, vollstaendig: !!z.vollstaendig, am: datumText(z.am) });
    return m;
  } catch (e) { if (!fehltTabelle(e)) throw e; return null; }
}

/* ---------- 13f-2: Mitnutzung durch den Gast (Bau 1) ----------
   Mit dem Recht „mitnutzen“ erfasst ein Gast im Fahrzeug des Besitzers: Kilometer, Reparatur- und Ersatzteilkosten (nie Fixkosten, nie Reisekosten) und Störungen.
   Der Dienst baut die Datensätze selbst (der Gast schickt nur seine Eingaben), setzt das Fahrzeug aus der Freigabe und schreibt sie in den Datenraum des Besitzers.
   Sie tragen den Namen des Gastes (Feld „gast“) und erscheinen beim Besitzer nach dem nächsten Abgleich. Der Gast kann keinen Datensatz des Besitzers ändern:
   Es gibt nur neue Einträge. Reisekosten (Campingplatz, Essen, Souvenirs) gehören nicht hierher, sie bleiben beim Gast. */
export const GAST_KOSTENARTEN = {
  instandhaltung: ['teile', 'arbeit', 'fremd', 'instsonst']
};
export const GAST_AUSWIRKUNGEN = ['keine', 'bedingt', 'nicht'];
const MAX_GAST_EINTRAEGE = 500;
const MAX_BEZEICHNUNG = 80;
const MAX_BESCHREIBUNG = 500;

function gastZahl(roh, feld, min, max, text) {
  const n = typeof roh === 'string' ? Number(roh.replace(',', '.')) : roh;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < min || n > max) throw new HttpFehler(400, text, { feld });
  return n;
}
function gastText(roh, feld, max, pflicht, text) {
  const t = typeof roh === 'string' ? roh.trim() : '';
  if (!t && pflicht) throw new HttpFehler(400, text, { feld });
  if (t.length > max) throw new HttpFehler(400, 'Der Text ist zu lang (höchstens ' + max + ' Zeichen).', { feld });
  return t || null;
}
function gastDatum(roh, jetzt) {
  const heute = datumText(jetzt);
  const d = roh === undefined || roh === null || roh === '' ? heute : roh;
  if (!datumTeile(d)) throw new HttpFehler(400, 'Das Datum ist ungültig.', { feld: 'datum' });
  if (d > datumText(jetzt + TAG)) throw new HttpFehler(400, 'Das Datum liegt in der Zukunft.', { feld: 'datum' });
  return d;
}
function gastMarke(f) { const h = f.haupt || f; return { freigabe: h.id, name: h.gast_name || 'Leiher' }; }
function jsonZeit(jetzt) { return new Date(jetzt).toISOString(); }

/* Schreibt neue Datensätze in den Datenraum des Besitzers (nur neue Kennungen, nie ein Überschreiben). */
/* Gleiche Schreibweise wie die App (Schlüssel sortiert): Sonst hält das Gerät des Besitzers den Datensatz für geändert und schickt ihn zurück. */
function sortiertText(o) {
  if (Array.isArray(o)) return '[' + o.map((x) => (x === undefined ? 'null' : sortiertText(x))).join(',') + ']';
  if (o !== null && typeof o === 'object') return '{' + Object.keys(o).sort().filter((n) => o[n] !== undefined).map((n) => JSON.stringify(n) + ':' + sortiertText(o[n])).join(',') + '}';
  return JSON.stringify(o);
}

async function abgleichNeu(db, dr, liste, jetzt) {
  await abgleichStand(db, dr);
  const z = await db.prepare('UPDATE abgleich_stand SET seq = seq + ? WHERE datenraum_id = ? RETURNING seq, epoche').bind(liste.length, dr).first();
  const erste = z.seq - liste.length;
  await db.batch(liste.map((x, i) => db.prepare('INSERT INTO abgleich (datenraum_id, tabelle, objekt_id, seq, geloescht, fahrzeug_id, nutzlast, geaendert_am) VALUES (?, ?, ?, ?, 0, ?, ?, ?)')
    .bind(dr, x.tabelle, x.id, erste + i + 1, x.fahrzeugId || null, sortiertText(x.objekt), jetzt)));
}

async function gastAnzahl(db, f) {
  const r = await db.prepare("SELECT COUNT(*) AS n FROM abgleich x WHERE x.datenraum_id = ? AND x.geloescht = 0 AND x.tabelle <> 'verlaeufe' AND " + J('$.auto') + ' IS NULL AND ' + J('$.gast.freigabe') + ' = ?').bind(f.datenraum_id, (f.haupt || f).id).first();
  return r ? r.n : 0;
}

/* Die Einträge, die dieser Gast gemacht hat (für seine Seite). Der Stand einer Störung kommt aus ihrem neuesten Verlauf. */
async function gastEintraege(db, f) {
  const r = await db.prepare("SELECT x.tabelle, x.objekt_id, x.nutzlast FROM abgleich x WHERE x.datenraum_id = ? AND x.geloescht = 0 AND x.tabelle IN ('kosten', 'vorgaenge', 'zaehlerstaende') AND " + J('$.auto') + ' IS NULL AND ' + J('$.gast.freigabe') + ' = ? ORDER BY x.seq DESC LIMIT 100')
    .bind(f.datenraum_id, (f.haupt || f).id).all();
  const liste = [];
  for (const x of (r.results || [])) {
    let o; try { o = JSON.parse(x.nutzlast); } catch (e) { continue; }
    if (x.tabelle === 'zaehlerstaende') { liste.push({ art: 'kilometer', id: x.objekt_id, datum: o.datum || null, wert: o.wert, zaehlerId: o.zaehlerId }); continue; }
    const typ = x.tabelle === 'kosten' ? 'kosten' : 'vorgang';
    const v = await db.prepare("SELECT x.nutzlast FROM abgleich x WHERE x.datenraum_id = ? AND x.tabelle = 'verlaeufe' AND x.geloescht = 0 AND " + J('$.objektTyp') + ' = ? AND ' + J('$.objektId') + ' = ? ORDER BY ' + J('$.nr') + ' DESC LIMIT 1')
      .bind(f.datenraum_id, typ, x.objekt_id).first();
    let w = {}; try { w = (JSON.parse(v.nutzlast).werte) || {}; } catch (e) { w = {}; }
    if (x.tabelle === 'kosten') liste.push({ art: 'kosten', id: x.objekt_id, datum: w.datum || null, titel: w.bezeichnung || 'Kosten', betrag: w.betrag, gruppe: w.gruppe, ausgeblendet: w.ausgeblendet === 'ja' });
    else liste.push({ art: 'stoerung', id: x.objekt_id, datum: w.gemeldetAm || null, titel: w.bezeichnung || 'Störung', auswirkung: w.auswirkung || null, status: w.status || 'offen',
      bearbeitung: w.status !== 'erledigt' && (w.bearbeitung === 'ja' || w.art === 'arbeit'), erledigtAm: w.erledigtAm || null });
  }
  return liste;
}

async function gastFahrzeugRecord(db, f) {
  const r = await db.prepare("SELECT nutzlast FROM abgleich WHERE datenraum_id = ? AND tabelle = 'fahrzeuge' AND objekt_id = ? AND geloescht = 0").bind(f.datenraum_id, f.fahrzeug_id).first();
  if (!r) throw new HttpFehler(404, 'Dieses Fahrzeug wird nicht mehr geteilt.');
  try { return JSON.parse(r.nutzlast); } catch (e) { throw new HttpFehler(404, 'Dieses Fahrzeug wird nicht mehr geteilt.'); }
}

/* 13n: Betriebsstunden und Kilometer, die beim Leiher entstehen, gehören zum Fahrzeug des Besitzers, auch bei „Nur ansehen“.
   Die Kennung des Stands kommt vom Gerät des Leihers; ein zweites Senden ändert nichts. „plus“ ist der Zuwachs (Motorlauf, GPS, Korrektur) und wird auf den Stand
   des Besitzers gerechnet; ohne „plus“ (von Hand abgelesen) gilt der abgelesene Wert. Fehlt der Zähler, wird er angelegt. Nachliefern geht bis 30 Tage nach dem Ende. */
const MAX_STAENDE_JE_SENDUNG = 100;
const STAENDE_NACHFRIST = 30 * TAG;
/* 14h: Beim Charter 4 Wochen Nachbereitung, danach nimmt der Dienst vom Kunden nichts mehr an. */
const CHARTER_NACHFRIST = 28 * TAG;
const nachfrist = (f) => (charterLesen(f.ausnahmen) ? CHARTER_NACHFRIST : STAENDE_NACHFRIST);
async function geteiltStaende(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const b = await bodyLesen(request, 64 * 1024);
  const f = await db.prepare('SELECT * FROM freigabe WHERE id = ?').bind(kennung(b.freigabe, 'freigabe')).first();
  const ende = f ? Math.min(f.laeuft_ab, f.widerrufen_am || f.laeuft_ab) : 0;
  if (!f || f.gast_nutzer_id !== a.id || !f.angenommen_am || ende + nachfrist(f) <= jetzt || unbestaetigt(f)) throw new HttpFehler(403, 'Diese Freigabe gilt nicht (mehr).');
  const liste = Array.isArray(b.staende) ? b.staende.slice(0, MAX_STAENDE_JE_SENDUNG) : [];
  if (f.crew_von) return { ok: true, staende: liste.map((x) => ({ id: kennung(x && x.id, 'id'), ok: false })) };
  await bremsen(db, await schluesselFuer('gast-z', a.id), 120, 60 * MINUTE, jetzt, 'Zu viele Zählerstände in kurzer Zeit.');
  const dr = f.datenraum_id, fzId = f.fahrzeug_id, marke = gastMarke(f), zeit = jsonZeit(jetzt);
  const zeilen = async (sql, ...w) => ((await db.prepare(sql).bind(...w).all()).results || []);
  const zaehler = (await zeilen("SELECT nutzlast FROM abgleich WHERE datenraum_id = ? AND tabelle = 'zaehler' AND fahrzeug_id = ? AND geloescht = 0", dr, fzId)).map((x) => objektAus(x.nutzlast)).filter(Boolean);
  const komponenten = new Set((await zeilen("SELECT objekt_id FROM abgleich WHERE datenraum_id = ? AND tabelle = 'komponenten' AND fahrzeug_id = ? AND geloescht = 0", dr, fzId)).map((x) => x.objekt_id));
  const antwort = [];
  for (const s of liste) {
    const id = kennung(s && s.id, 'id'), art = s.art, komp = s.komponenteId || null;
    const wert = Number(s.wert), plus = s.plus === null || s.plus === undefined ? null : Number(s.plus), datum = String(s.datum || '');
    const nein = () => antwort.push({ id, ok: false });
    if ((art !== 'stunden' && art !== 'strecke') || !(wert >= 0 && wert <= 10000000) || (plus !== null && !Number.isFinite(plus)) || !datumTeile(datum)
      || datum < tagVon(f, f.ab_am) || datum > tagVon(f, Math.min(ende, jetzt + TAG)) || (komp ? !komponenten.has(komp) : art !== 'strecke')) { nein(); continue; }
    const da = await db.prepare("SELECT nutzlast FROM abgleich WHERE datenraum_id = ? AND tabelle = 'zaehlerstaende' AND objekt_id = ?").bind(dr, id).first();
    if (da) { const o = objektAus(da.nutzlast) || {}; antwort.push({ id, ok: true, zaehlerId: o.zaehlerId, nr: o.nr, wert: o.wert }); continue; }
    let z = zaehler.find((x) => x.art === art && (x.komponenteId || null) === komp);
    const neu = [];
    if (!z) {
      const zid = kennung(s.zaehlerId, 'zaehlerId');
      if (await db.prepare("SELECT 1 AS ja FROM abgleich WHERE datenraum_id = ? AND tabelle = 'zaehler' AND objekt_id = ?").bind(dr, zid).first()) { nein(); continue; }
      z = { id: zid, fahrzeugId: fzId, komponenteId: komp, art, erstelltAm: zeit };
      zaehler.push(z);
      const vid = 've-g-' + crypto.randomUUID();
      neu.push({ tabelle: 'zaehler', id: zid, fahrzeugId: fzId, objekt: z },
        { tabelle: 'verlaeufe', id: vid, fahrzeugId: null, objekt: { id: vid, objektTyp: 'zaehler', objektId: zid, nr: 1, werte: { bezeichnung: art === 'stunden' ? 'Betriebsstunden' : 'Kilometerstand' }, quelle: 'hand', korrekturZu: null, erstelltAm: zeit } });
    }
    let letzter = null;
    for (const x of await zeilen("SELECT nutzlast FROM abgleich x WHERE x.datenraum_id = ? AND x.tabelle = 'zaehlerstaende' AND x.geloescht = 0 AND " + J('$.zaehlerId') + ' = ?', dr, z.id)) {
      const o = objektAus(x.nutzlast);
      if (o && (!letzter || (o.nr || 0) > (letzter.nr || 0))) letzter = o;
    }
    const neuWert = letzter && plus !== null ? Math.max(0, Math.round((letzter.wert + plus) * 100) / 100) : wert;
    if (letzter && plus === null && neuWert < letzter.wert) { nein(); continue; }
    const stand = { id, zaehlerId: z.id, nr: letzter ? letzter.nr + 1 : 1, wert: neuWert, datum, notiz: (String(s.notiz || '').slice(0, 200) + ' (Leiher: ' + marke.name + ')').trim(),
      quelle: ['schalter', 'korrektur', 'gps', 'hand'].includes(s.quelle) ? s.quelle : 'hand', erstelltAm: zeit, gast: marke, auto: true };
    neu.push({ tabelle: 'zaehlerstaende', id, fahrzeugId: null, objekt: stand });
    await abgleichNeu(db, dr, neu, jetzt);
    antwort.push({ id, ok: true, zaehlerId: z.id, nr: stand.nr, wert: stand.wert });
  }
  return { ok: true, staende: antwort };
}

/* ---------- 13r (2.0.146): Rückgabe an den Besitzer ----------
   Was der Leiher am Fahrzeug verändert, kommt in den Datenraum des Besitzers: neue Teile, die am Fahrzeug bleiben, geänderte Teile (der alte Stand bleibt
   im Verlauf), Erledigungen zu Fristen, Störungen und Reparaturen und Ersatzteilkosten. Jeder Eintrag trägt den Namen des Leihers.
   Die Kennungen kommen vom Gerät des Leihers, ein zweites Senden ändert nichts. Vorhandene Einträge des Besitzers werden nie überschrieben oder gelöscht.
   Nachliefern geht bis 30 Tage nach dem Ende. */
const MAX_ZURUECK_JE_SENDUNG = 60;
const MAX_WERTE_TEXT = 20000;

function ohneLokale(o, tiefe) {
  if (tiefe > 6) return null;
  if (Array.isArray(o)) return o.slice(0, 100).map((x) => ohneLokale(x, tiefe + 1));
  if (o && typeof o === 'object') {
    const k = {};
    for (const n of Object.keys(o)) if (!LOKALE_SCHLUESSEL.includes(n) && n !== '@geheim' && n !== '__proto__') k[n] = ohneLokale(o[n], tiefe + 1);
    return k;
  }
  return o;
}
function teilWerte(roh) {
  if (!roh || typeof roh !== 'object' || Array.isArray(roh)) return null;
  const w = ohneLokale(roh, 0);
  if (typeof w.bezeichnung !== 'string' || !w.bezeichnung.trim() || JSON.stringify(w).length > MAX_WERTE_TEXT) return null;
  return w;
}
const kurzText = (t, max) => (typeof t === 'string' && t.trim() ? t.trim().slice(0, max) : null);
const tagOderNull = (t) => (typeof t === 'string' && datumTeile(t) ? t : null);
function vorgangWerte(roh) {
  const w = roh || {};
  const bez = kurzText(w.bezeichnung, 120);
  if (!bez || (w.art !== 'stoerung' && w.art !== 'arbeit') || (w.status !== 'offen' && w.status !== 'erledigt')) return null;
  return { bezeichnung: bez, beschreibung: kurzText(w.beschreibung, 2000), auswirkung: GAST_AUSWIRKUNGEN.includes(w.auswirkung) ? w.auswirkung : 'keine', gemeldetAm: tagOderNull(w.gemeldetAm),
    ausfuehrung: kurzText(w.ausfuehrung, 40), arbeit: kurzText(w.arbeit, 2000), adresseId: null, reparierenBis: tagOderNull(w.reparierenBis), art: w.art, status: w.status, erledigtAm: tagOderNull(w.erledigtAm),
    ...(meldungSauber(w.meldung) ? { meldung: meldungSauber(w.meldung) } : {}) };
}
/* 14c: Die Antworten der geführten Störungsmeldung. Nur Kennungen; die Texte entstehen in der App in der Sprache dessen, der liest. */
function meldungSauber(m) {
  if (!m || typeof m !== 'object') return null;
  const kurz = (t) => (typeof t === 'string' && /^[a-z]{1,20}$/.test(t) ? t : null);
  const art = kurz(m.art), teil = kurzText(m.teil, 80);
  if (!art || !teil) return null;
  const a = {};
  for (const [k, v] of Object.entries(m.a && typeof m.a === 'object' ? m.a : {}).slice(0, 6)) if (kurz(k) && kurz(v)) a[k] = v;
  const zahl = (n, max) => (Number.isInteger(n) && n > 0 ? Math.min(n, max) : 0);
  return { art, teil, eigen: m.eigen === true, a, fotos: zahl(m.fotos, MAX_MELDUNG_FOTOS), videos: zahl(m.videos, 1) };
}
/* Die fertigen Zeilen für die Mail, deutsch und englisch. Sie gehen nur in die Mail und werden nicht gespeichert. */
function mailZeilenSauber(m) {
  const x = m && typeof m === 'object' && m.mail && typeof m.mail === 'object' ? m.mail : null;
  if (!x) return null;
  const zeilen = (l) => (Array.isArray(l) ? l.slice(0, 6).map((t) => (typeof t === 'string' ? t.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 200) : '')).filter(Boolean) : []);
  const de = zeilen(x.de), en = zeilen(x.en);
  return de.length && en.length ? { de, en } : null;
}
function kostenZurueckWerte(roh) {
  const w = roh || {};
  const bez = kurzText(w.bezeichnung, MAX_BEZEICHNUNG), betrag = Number(w.betrag);
  if (!bez || w.gruppe !== 'instandhaltung' || !(betrag > 0 && betrag <= 10000000)) return null;
  return { bezeichnung: bez, kostenart: GAST_KOSTENARTEN.instandhaltung.includes(w.kostenart) ? w.kostenart : null, betrag: Math.round(betrag * 100) / 100, datum: tagOderNull(w.datum), gruppe: 'instandhaltung',
    rhythmus: 'einmalig', bis: null, grundlage: 'eingegeben', waehrung: null, betragWaehrung: null, ortText: kurzText(w.ortText, 120), komponenteId: kurzText(w.komponenteId, 100),
    aktivitaetId: null, ortId: null, abschnittId: null, besuchId: null, vorgangId: kurzText(w.vorgangId, 100), ausgeblendet: w.ausgeblendet === 'ja' ? 'ja' : 'nein' };
}
async function satzHolen(db, dr, tabelle, id) {
  const r = await db.prepare('SELECT geloescht, fahrzeug_id, nutzlast FROM abgleich WHERE datenraum_id = ? AND tabelle = ? AND objekt_id = ?').bind(dr, tabelle, id).first();
  return r ? { geloescht: !!r.geloescht, fahrzeugId: r.fahrzeug_id, o: r.geloescht ? null : objektAus(r.nutzlast) } : null;
}
async function hoechsteNr(db, dr, tabelle, feld, id) {
  const r = await db.prepare("SELECT nutzlast FROM abgleich x WHERE x.datenraum_id = ? AND x.tabelle = ? AND x.geloescht = 0 AND " + J('$.' + feld) + ' = ?').bind(dr, tabelle, id).all();
  let letzter = null;
  for (const x of (r.results || [])) { const o = objektAus(x.nutzlast); if (o && (!letzter || (o.nr || 0) > (letzter.nr || 0))) letzter = o; }
  return letzter;
}
async function loeschMarke(db, dr, tabelle, ids, jetzt) {
  await abgleichStand(db, dr);
  for (const id of ids) {
    const z = await db.prepare('UPDATE abgleich_stand SET seq = seq + 1 WHERE datenraum_id = ? RETURNING seq').bind(dr).first();
    await db.prepare('UPDATE abgleich SET geloescht = 1, nutzlast = NULL, seq = ?, geaendert_am = ? WHERE datenraum_id = ? AND tabelle = ? AND objekt_id = ?').bind(z.seq, jetzt, dr, tabelle, id).run();
  }
}

/* Ein Eintrag der Rückgabe. true = angekommen (auch schon früher), false = nicht angenommen. */
async function zurueckEintrag(db, f, e, umfeld, jetzt) {
  const { dr, fzId, fzSatz, marke, ende } = umfeld;
  const zeit = jsonZeit(jetzt);
  const zeitVon = (roh) => {
    const t = typeof roh === 'string' && !Number.isNaN(Date.parse(roh)) ? new Date(roh).toISOString() : null;
    if (!t) return null;
    const tag = datumText(Date.parse(t));
    return tag >= tagVon(f, f.ab_am) && tag <= tagVon(f, Math.min(ende + TAG, jetzt + TAG)) ? t : null;
  };
  const teilVonMir = (s) => !!(s && s.o && s.o.gast && s.o.gast.freigabe === (f.haupt || f).id);
  /* Ein Teil dieses Fahrzeugs, das beim Besitzer liegt. */
  const teil = async (id) => { const s = await satzHolen(db, dr, 'komponenten', kennung(id, 'komponenteId')); return s && !s.geloescht && s.fahrzeugId === fzId ? s : null; };
  const neu = [];
  let neueStoerung = null;

  if (e.typ === 'komponente' || e.typ === 'komponentenstand') {
    const id = kennung(e.id, 'id'), erstellt = zeitVon(e.erstelltAm), werte = teilWerte(e.werte);
    if (!erstellt || !werte) return false;
    const komponenteId = kennung(e.komponenteId, 'komponenteId');
    let da = await satzHolen(db, dr, 'komponenten', komponenteId);
    if (da && (da.geloescht || da.fahrzeugId !== fzId)) return false;
    if (!da) {
      if (e.typ !== 'komponente') return false;
      const parentId = e.parentId ? kennung(e.parentId, 'parentId') : null;
      if (parentId && !(await teil(parentId))) return false;
      neu.push({ tabelle: 'komponenten', id: komponenteId, fahrzeugId: fzId, objekt: { id: komponenteId, fahrzeugId: fzId, parentId, art: parentId ? null : (kurzText(e.art, 60) || 'sonstiges'), erstelltAm: zeitVon(e.teilErstelltAm) || erstellt, gast: marke } });
    }
    const vorhanden = await satzHolen(db, dr, 'komponenteneintraege', id);
    if (!vorhanden) {
      const letzter = await hoechsteNr(db, dr, 'komponenteneintraege', 'komponenteId', komponenteId);
      neu.push({ tabelle: 'komponenteneintraege', id, fahrzeugId: null, objekt: { id, komponenteId, nr: letzter ? (letzter.nr || 0) + 1 : 1, werte, quelle: 'hand', korrekturZu: letzter ? letzter.id : null, erstelltAm: erstellt, gast: marke } });
    }
  } else if (e.typ === 'erledigung') {
    const id = kennung(e.id, 'id'), erstellt = zeitVon(e.erstelltAm), datum = tagOderNull(e.datum);
    if (!erstellt || !datum || datum > datumText(jetzt + TAG)) return false;
    if (await satzHolen(db, dr, 'durchfuehrungen', id)) return true;
    const frist = await satzHolen(db, dr, 'fristen', kennung(e.fristId, 'fristId'));
    if (!frist || frist.geloescht || frist.fahrzeugId !== fzId) return false;
    const stand = e.zaehlerstand === null || e.zaehlerstand === undefined ? null : Number(e.zaehlerstand);
    if (stand !== null && !(stand >= 0 && stand <= 10000000)) return false;
    neu.push({ tabelle: 'durchfuehrungen', id, fahrzeugId: null, objekt: { id, fristId: e.fristId, datum, zaehlerstand: stand, art: 'erledigt', quelle: 'hand', erstelltAm: erstellt, gast: marke } });
  } else if (e.typ === 'vorgang' || e.typ === 'kosten') {
    const tabelle = e.typ === 'vorgang' ? 'vorgaenge' : 'kosten';
    const id = kennung(e.id, 'id'), vid = kennung(e.versionId, 'versionId'), erstellt = zeitVon(e.erstelltAm);
    const werte = e.typ === 'vorgang' ? vorgangWerte(e.werte) : kostenZurueckWerte(e.werte);
    if (!erstellt || !werte) return false;
    const da = await satzHolen(db, dr, tabelle, id);
    if (da && (da.geloescht || !teilVonMir(da) || da.fahrzeugId !== fzId)) return false;
    /* 14c: Beim Charter führt nach dem ersten Ankommen nur noch die Basis den Stand (gemeldet, in Bearbeitung, behoben). Nochmal Gesendetes ändert nichts. */
    if (da && f.charter && e.typ === 'vorgang') return true;
    const komp = e.typ === 'vorgang' ? kurzText(e.komponenteId, 100) : werte.komponenteId;
    const kompDa = komp ? !!(await teil(komp)) : false;
    if (e.typ === 'kosten') {
      if (!kompDa) werte.komponenteId = null;
      if (werte.vorgangId) { const v = await satzHolen(db, dr, 'vorgaenge', kennung(werte.vorgangId, 'vorgangId')); if (!v || v.geloescht || v.fahrzeugId !== fzId) werte.vorgangId = null; }
    }
    if (!da) {
      const objekt = e.typ === 'vorgang' ? { id, fahrzeugId: fzId, komponenteId: kompDa ? komp : null, erstelltAm: erstellt, gast: marke }
        : { id, datenraumId: fzSatz.datenraumId || null, fahrzeugId: fzId, erstelltAm: erstellt, gast: marke };
      neu.push({ tabelle, id, fahrzeugId: fzId, objekt });
      /* 13s: Wie bei „Beim Besitzer eintragen“ bekommt der Besitzer zu einer neuen Störung eine Info-Mail, nur beim ersten Ankommen. */
      if (e.typ === 'vorgang' && werte.art === 'stoerung') neueStoerung = { werte, zeilen: mailZeilenSauber(e.werte.meldung) };
    }
    if (!(await satzHolen(db, dr, 'verlaeufe', vid))) {
      const typ = e.typ === 'vorgang' ? 'vorgang' : 'kosten';
      const r = await db.prepare("SELECT nutzlast FROM abgleich x WHERE x.datenraum_id = ? AND x.tabelle = 'verlaeufe' AND x.geloescht = 0 AND " + J('$.objektTyp') + ' = ? AND ' + J('$.objektId') + ' = ?').bind(dr, typ, id).all();
      let letzter = null;
      for (const x of (r.results || [])) { const o = objektAus(x.nutzlast); if (o && (!letzter || (o.nr || 0) > (letzter.nr || 0))) letzter = o; }
      neu.push({ tabelle: 'verlaeufe', id: vid, fahrzeugId: null, objekt: { id: vid, objektTyp: typ, objektId: id, nr: letzter ? (letzter.nr || 0) + 1 : 1, werte, quelle: 'hand', korrekturZu: letzter ? letzter.id : null, erstelltAm: zeit, gast: marke } });
    }
  } else if (e.typ === 'loeschen') {
    /* Löschen kann der Leiher nur, was er selbst in dieser Leihe angelegt hat. */
    if (e.tabelle !== 'komponenten' && e.tabelle !== 'kosten') return false;
    const id = kennung(e.id, 'id');
    const da = await satzHolen(db, dr, e.tabelle, id);
    if (!da || da.geloescht) return true;
    if (!teilVonMir(da) || da.fahrzeugId !== fzId) return false;
    if (e.tabelle === 'komponenten') {
      const kinder = await db.prepare("SELECT 1 AS ja FROM abgleich x WHERE x.datenraum_id = ? AND x.tabelle = 'komponenten' AND x.geloescht = 0 AND " + J('$.parentId') + ' = ? LIMIT 1').bind(dr, id).first();
      if (kinder) return false;
    }
    const dazu = await db.prepare(e.tabelle === 'komponenten' ? "SELECT x.tabelle AS tabelle, x.objekt_id AS id FROM abgleich x WHERE x.datenraum_id = ? AND x.geloescht = 0 AND x.tabelle = 'komponenteneintraege' AND " + J('$.komponenteId') + ' = ?'
      : "SELECT x.tabelle AS tabelle, x.objekt_id AS id FROM abgleich x WHERE x.datenraum_id = ? AND x.geloescht = 0 AND x.tabelle = 'verlaeufe' AND " + J('$.objektId') + ' = ?').bind(dr, id).all();
    for (const x of (dazu.results || [])) await loeschMarke(db, dr, x.tabelle, [x.id], jetzt);
    await loeschMarke(db, dr, e.tabelle, [id], jetzt);
    return true;
  } else return false;
  if (!neu.length) return true;
  if ((await gastAnzahl(db, f)) >= MAX_GAST_EINTRAEGE) return false;
  await abgleichNeu(db, dr, neu, jetzt);
  if (neueStoerung) await stoerungMailen(umfeld.env, db, f, umfeld.gast, neueStoerung.werte, jetzt, neueStoerung.zeilen);
  return true;
}

/* Die Freigabe für die Rückgabe: angenommen, mit Mitnutzung, bis 30 Tage nach dem Ende (Nachliefern). */
async function rueckgabeFreigabe(db, a, id, jetzt, charterErlaubt) {
  const f = await db.prepare('SELECT * FROM freigabe WHERE id = ?').bind(kennung(id, 'freigabe')).first();
  const ende = f ? Math.min(f.laeuft_ab, f.widerrufen_am || f.laeuft_ab) : 0;
  if (!f || f.gast_nutzer_id !== a.id || !f.angenommen_am || ende + nachfrist(f) <= jetzt || f.ab_am > jetzt || (unbestaetigt(f) && !charterLesen(f.ausnahmen))) throw new HttpFehler(403, 'Diese Freigabe gilt nicht (mehr).');
  if (f.rechte !== 'mitnutzen') throw new HttpFehler(403, 'Diese Freigabe erlaubt nur das Ansehen.');
  f.charter = !!charterLesen(f.ausnahmen);
  if (f.charter && !charterErlaubt) throw new HttpFehler(403, 'Teile, Reparaturen und Wartung bleiben bei der Basis.');
  if (f.crew_von) {
    f.haupt = await db.prepare('SELECT id, gast_name, email FROM freigabe WHERE code_hash = ? AND fahrzeug_id = ? AND datenraum_id = ? AND crew_von IS NULL ORDER BY widerrufen_am IS NOT NULL LIMIT 1').bind(f.crew_von, f.fahrzeug_id, f.datenraum_id).first();
    if (!f.haupt) throw new HttpFehler(403, 'Diese Freigabe gilt nicht (mehr).');
  }
  f.ende = ende;
  return f;
}

async function geteiltZurueck(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const b = await bodyLesen(request, 256 * 1024);
  const f = await rueckgabeFreigabe(db, a, b.freigabe, jetzt, true);
  let liste = Array.isArray(b.eintraege) ? b.eintraege.slice(0, MAX_ZURUECK_JE_SENDUNG) : [];
  /* 2.0.175: Vom Charterboot kommen nur Störungsmeldungen an, und nur, wenn das Häkchen gesetzt ist. */
  if (f.charter) {
    const sicht = await sichtFuer(db, f.datenraum_id, f.fahrzeug_id, await kontoVonRaum(db, f.datenraum_id));
    if (!sicht.f.stoerung || !liste.every((e) => e && e.typ === 'vorgang' && e.werte && e.werte.art === 'stoerung' && e.werte.status !== 'erledigt')) throw new HttpFehler(403, 'Teile, Reparaturen und Wartung bleiben bei der Basis.');
  }
  await bremsen(db, await schluesselFuer('gast-r', a.id), 120, 60 * MINUTE, jetzt, 'Zu viele Einträge in kurzer Zeit.');
  const umfeld = { env, gast: a, dr: f.datenraum_id, fzId: f.fahrzeug_id, fzSatz: await gastFahrzeugRecord(db, f), marke: gastMarke(f), ende: f.ende };
  const ergebnisse = [];
  for (const e of liste) {
    let ok = false;
    try { ok = !!e && (await zurueckEintrag(db, f, e, umfeld, jetzt)); } catch (x) { if (!(x instanceof HttpFehler)) throw x; ok = false; }
    ergebnisse.push({ schluessel: e && typeof e.schluessel === 'string' ? e.schluessel.slice(0, 200) : '', ok });
  }
  return { ok: true, ergebnisse };
}

/* 14c: Der Stand der eigenen Störungsmeldungen (gemeldet, in Bearbeitung, behoben), auch noch 30 Tage nach dem Ende. */
async function geteiltMeldungen(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const f = await rueckgabeFreigabe(db, a, new URL(request.url).searchParams.get('freigabe'), jetzt, true);
  return { ok: true, meldungen: (await gastEintraege(db, f)).filter((x) => x.art === 'stoerung') };
}

/* 14c: Foto oder Video zu einer eigenen Störungsmeldung. Die Datei landet beim Boot der Basis und zählt zu ihrem Speicher.
   Nochmal Gesendetes überschreibt dieselbe Datei, es entsteht nichts doppelt. */
async function geteiltMeldungDatei(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const r2 = dateiSpeicher(env);
  const u = new URL(request.url), q = (n) => u.searchParams.get(n);
  const f = await rueckgabeFreigabe(db, a, q('freigabe'), jetzt, true);
  const dr = f.datenraum_id;
  const chef = await db.prepare('SELECT n.email AS email FROM datenraum d JOIN nutzer n ON n.id = d.nutzer_id WHERE d.id = ?').bind(dr).first();
  if (f.charter && !(await sichtFuer(db, dr, f.fahrzeug_id, await kontoVonRaum(db, dr))).f.stoerung) throw new HttpFehler(403, 'Störungen meldest du bei dieser Basis nicht über MobiMory.');
  const dokId = kennung(q('dok'), 'dok'), dateiId = kennung(q('id'), 'id'), vorgangId = kennung(q('vorgang'), 'vorgang');
  const mime = String(q('mime') || '').toLowerCase(), video = /^video\/[a-z0-9.+-]{1,40}$/.test(mime);
  if (!video && !/^image\/[a-z0-9.+-]{1,40}$/.test(mime)) throw new HttpFehler(400, 'Zur Störung gehören nur Fotos und Videos.', { feld: 'mime' });
  const name = String(q('name') || '').replace(/[\u0000-\u001f\u007f/\\]/g, ' ').trim().slice(0, 120) || (video ? 'Video' : 'Foto');
  const vorgang = await satzHolen(db, dr, 'vorgaenge', vorgangId);
  const meins = (s) => !!(s && s.o && s.o.gast && s.o.gast.freigabe === (f.haupt || f).id);
  if (!meins(vorgang) || vorgang.fahrzeugId !== f.fahrzeug_id) throw new HttpFehler(409, 'Die Meldung ist noch nicht angekommen.');
  const dok = await satzHolen(db, dr, 'dokumente', dokId), datei = await satzHolen(db, dr, 'dateien', dateiId);
  if ((dok && (!meins(dok) || dok.o.vorgangId !== vorgangId)) || (datei && (!datei.o || datei.o.dokumentId !== dokId))) throw new HttpFehler(403, 'Diese Datei gehört nicht zu deiner Meldung.');
  const laenge = parseInt(request.headers.get('Content-Length') || '', 10);
  if (!Number.isInteger(laenge) || laenge < 1 || !request.body) throw new HttpFehler(411, 'Die Datei ist leer oder ihre Größe fehlt.');
  const grenzeDatei = video ? MAX_VIDEO_BYTES : MAX_DATEI_BYTES;
  if (laenge > grenzeDatei) throw new HttpFehler(413, 'Die Datei ist zu groß (höchstens ' + (grenzeDatei / 1048576) + ' MB).', { feld: 'groesse' });
  /* Liegt unter dieser Kennung schon eine Datei ohne Angaben dazu, kommt sie nicht von dieser Meldung: nichts überschreiben. */
  if (!datei && (await db.prepare("SELECT 1 AS ja FROM datei WHERE datenraum_id = ? AND tabelle = 'dateien' AND objekt_id = ?").bind(dr, dateiId).first())) throw new HttpFehler(403, 'Diese Datei gehört nicht zu deiner Meldung.');
  if (!dok) {
    const r = await db.prepare("SELECT json_extract(v.nutzlast, '$.werte.dateiTyp') AS typ FROM abgleich x JOIN abgleich v ON v.datenraum_id = x.datenraum_id AND v.tabelle = 'verlaeufe' AND v.geloescht = 0 AND json_extract(v.nutzlast, '$.objektId') = x.objekt_id WHERE x.datenraum_id = ? AND x.tabelle = 'dokumente' AND x.geloescht = 0 AND " + J('$.vorgangId') + ' = ? AND ' + J('$.gast.freigabe') + ' = ?').bind(dr, vorgangId, f.id).all();
    const da = (r.results || []).filter((x) => /^video\//.test(String(x.typ || '')) === video).length;
    if (da >= (video ? 1 : MAX_MELDUNG_FOTOS)) throw new HttpFehler(409, video ? 'Zu dieser Meldung gibt es schon ein Video.' : 'Zu dieser Meldung gibt es schon ' + MAX_MELDUNG_FOTOS + ' Fotos.');
    await bremsen(db, await schluesselFuer('gast-d', a.id), 60, 60 * MINUTE, jetzt, 'Zu viele Dateien in kurzer Zeit.');
  }
  const belegt = await db.prepare("SELECT COALESCE(SUM(groesse), 0) AS n FROM datei WHERE datenraum_id = ? AND NOT (tabelle = 'dateien' AND objekt_id = ?)").bind(dr, dateiId).first();
  if ((belegt ? belegt.n : 0) + laenge > (await kontoGrenze(db, chef && chef.email))) throw new HttpFehler(413, 'Der Speicherplatz der Basis ist voll. Die Meldung ist angekommen, die Datei nicht. Bitte ruf die Basis an.', { feld: 'speicher' });
  const pfad = dateiPfad(dr, 'dateien', dateiId);
  const o = await r2.put(pfad, request.body);
  if (!o || o.size !== laenge) {
    try { await r2.delete(pfad); } catch (e) { /* nichts zu tun */ }
    throw new HttpFehler(400, 'Die Datei ist nicht vollständig angekommen. Bitte noch einmal versuchen.');
  }
  await db.prepare("INSERT INTO datei (datenraum_id, tabelle, objekt_id, groesse, verschluesselt, erstellt_am) VALUES (?, 'dateien', ?, ?, 0, ?) ON CONFLICT(datenraum_id, tabelle, objekt_id) DO UPDATE SET groesse = excluded.groesse, erstellt_am = excluded.erstellt_am")
    .bind(dr, dateiId, laenge, jetzt).run();
  if (!dok) {
    const zeit = jsonZeit(jetzt), marke = gastMarke(f), vid = 'vl-g-' + crypto.randomUUID();
    const werte = { art: 'foto', notiz: null, bezeichnung: name.replace(/\.[^.]+$/, '') || name, quelle: 'datei', link: null, dateiName: name, dateiTyp: mime, dateiGroesse: laenge };
    await abgleichNeu(db, dr, [
      { tabelle: 'dokumente', id: dokId, fahrzeugId: f.fahrzeug_id, objekt: { id: dokId, fahrzeugId: f.fahrzeug_id, komponenteId: vorgang.o.komponenteId || null, vorgangId, kostenId: null, erstelltAm: zeit, gast: marke } },
      { tabelle: 'verlaeufe', id: vid, fahrzeugId: null, objekt: { id: vid, objektTyp: 'dokument', objektId: dokId, nr: 1, werte, quelle: 'hand', korrekturZu: null, erstelltAm: zeit, gast: marke } },
      { tabelle: 'dateien', id: dateiId, fahrzeugId: null, objekt: { id: dateiId, dokumentId: dokId, name, mime, groesse: laenge, erstelltAm: zeit, gast: marke } }
    ], jetzt);
  }
  return { ok: true, groesse: laenge };
}

/* Neue Nachweise des Leihers: Der Dienst kann sie nicht lesen. Die App des Leihers verschlüsselt sie für den Schlüssel des Besitzers.
   Sie warten hier, bis die App des Besitzers sie abgeholt hat. */
const MAX_ZURUECK_NACHWEISE = 50;
function rueckFehler(e) {
  if (fehltTabelle(e)) return new HttpFehler(503, 'Im Dienst fehlt die SQL-Zeile 13r (Rückgabe). Siehe server/EINRICHTUNG.md, „Update auf 13r“.');
  return e;
}
function zurueckPfad(freigabe, id) { return 'zurueck/' + freigabe + '/' + id; }
async function besitzerNutzer(db, dr) {
  const o = await db.prepare('SELECT nutzer_id FROM datenraum WHERE id = ?').bind(dr).first();
  return o ? o.nutzer_id : null;
}
async function geteiltBesitzerSchluessel(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const f = await rueckgabeFreigabe(db, a, new URL(request.url).searchParams.get('freigabe'), jetzt);
  try {
    const s = await db.prepare('SELECT oeffentlich, fingerabdruck FROM leih_schluessel WHERE nutzer_id = ?').bind(await besitzerNutzer(db, f.datenraum_id)).first();
    return { ok: true, speicher: !!(env && env.DATEN), schluessel: s ? { oeffentlich: s.oeffentlich, fingerabdruck: s.fingerabdruck } : null };
  } catch (e) { throw papierFehler(e); }
}
async function geteiltNachweisDatei(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const r2 = dateiSpeicher(env);
  const u = new URL(request.url);
  const f = await rueckgabeFreigabe(db, a, u.searchParams.get('freigabe'), jetzt);
  const pfad = zurueckPfad(f.id, kennung(u.searchParams.get('id'), 'id'));
  const laenge = parseInt(request.headers.get('Content-Length') || '', 10);
  if (!Number.isInteger(laenge) || laenge < 1 || !request.body) throw new HttpFehler(411, 'Die Datei ist leer oder ihre Größe fehlt.');
  if (laenge > MAX_DATEI_BYTES + 64) throw new HttpFehler(413, 'Die Datei ist zu groß (höchstens ' + (MAX_DATEI_BYTES / 1048576) + ' MB).', { feld: 'groesse' });
  await bremsen(db, await schluesselFuer('zur-d', a.id), 100, 60 * MINUTE, jetzt, 'Zu viele Dateien in kurzer Zeit.');
  const o = await r2.put(pfad, request.body);
  if (!o || o.size !== laenge) {
    try { await r2.delete(pfad); } catch (e) { /* nichts zu tun */ }
    throw new HttpFehler(400, 'Die Datei ist nicht vollständig angekommen. Bitte noch einmal versuchen.');
  }
  return { ok: true };
}
async function geteiltNachweis(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const b = await bodyLesen(request, MAX_PAPIER_TEXT + 5000);
  const f = await rueckgabeFreigabe(db, a, b.freigabe, jetzt);
  const id = kennung(b.id, 'id'), fp = b64Pruefen(b.fingerabdruck, 'fingerabdruck', 80);
  const huelle = b64Pruefen(b.huelle, 'huelle', 1000), inhalt = b64Pruefen(b.inhalt, 'inhalt', MAX_PAPIER_TEXT);
  try {
    const s = await db.prepare('SELECT fingerabdruck FROM leih_schluessel WHERE nutzer_id = ?').bind(await besitzerNutzer(db, f.datenraum_id)).first();
    if (!s || s.fingerabdruck !== fp) throw new HttpFehler(409, 'Der Schlüssel des Besitzers hat sich geändert.');
    const n = await db.prepare('SELECT COUNT(*) AS n FROM leih_zurueck WHERE freigabe_id = ? AND nachweis_id <> ?').bind(f.id, id).first();
    if (n && n.n >= MAX_ZURUECK_NACHWEISE) throw new HttpFehler(409, 'Es warten schon zu viele Nachweise auf den Besitzer.');
    await db.prepare('INSERT INTO leih_zurueck (freigabe_id, nachweis_id, datenraum_id, fahrzeug_id, schluessel, huelle, inhalt, datei, am) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(freigabe_id, nachweis_id) DO UPDATE SET schluessel = excluded.schluessel, huelle = excluded.huelle, inhalt = excluded.inhalt, datei = excluded.datei, am = excluded.am')
      .bind(f.id, id, f.datenraum_id, f.fahrzeug_id, fp, huelle, inhalt, b.datei === true ? 1 : 0, jetzt).run();
    return { ok: true };
  } catch (e) { throw rueckFehler(e); }
}
/* Besitzer: Was wartet auf mich? */
async function leihZurueckListe(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  try {
    const r = await db.prepare('SELECT z.freigabe_id, z.nachweis_id, z.fahrzeug_id, z.schluessel, z.huelle, z.inhalt, z.datei, f.gast_name FROM leih_zurueck z LEFT JOIN freigabe f ON f.id = z.freigabe_id WHERE z.datenraum_id = ? ORDER BY z.am LIMIT 50').bind(a.datenraumId || '').all();
    return { ok: true, nachweise: (r.results || []).map((z) => ({ freigabe: z.freigabe_id, id: z.nachweis_id, fahrzeugId: z.fahrzeug_id, fingerabdruck: z.schluessel, huelle: z.huelle, inhalt: z.inhalt, datei: !!z.datei, von: z.gast_name || 'Leiher' })) };
  } catch (e) { throw rueckFehler(e); }
}
async function leihZurueckZeile(db, a, freigabe, id) {
  let z;
  try { z = await db.prepare('SELECT freigabe_id, nachweis_id FROM leih_zurueck WHERE freigabe_id = ? AND nachweis_id = ? AND datenraum_id = ?').bind(kennung(freigabe, 'freigabe'), kennung(id, 'id'), a.datenraumId || '').first(); } catch (e) { throw rueckFehler(e); }
  if (!z) throw new HttpFehler(404, 'Diesen Nachweis gibt es nicht (mehr).');
  return z;
}
async function leihZurueckDatei(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const u = new URL(request.url);
  const z = await leihZurueckZeile(db, a, u.searchParams.get('freigabe'), u.searchParams.get('id'));
  const o = await dateiSpeicher(env).get(zurueckPfad(z.freigabe_id, z.nachweis_id));
  if (!o) throw new HttpFehler(404, 'Diese Datei liegt nicht beim Dienst.');
  return new Response(o.body, { status: 200, headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(o.size), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Verschluesselt': '1' } });
}
async function leihZurueckAbgeholt(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const b = await bodyLesen(request);
  const z = await leihZurueckZeile(db, a, b.freigabe, b.id);
  await zurueckWeg(env, db, 'freigabe_id = ? AND nachweis_id = ?', z.freigabe_id, z.nachweis_id);
  return { ok: true };
}
async function zurueckWeg(env, db, wo, ...werte) {
  try {
    const r = await db.prepare('SELECT freigabe_id, nachweis_id FROM leih_zurueck WHERE ' + wo).bind(...werte).all();
    for (const z of r.results || []) {
      if (env && env.DATEN) await env.DATEN.delete([zurueckPfad(z.freigabe_id, z.nachweis_id)]);
      await db.prepare('DELETE FROM leih_zurueck WHERE freigabe_id = ? AND nachweis_id = ?').bind(z.freigabe_id, z.nachweis_id).run();
    }
  } catch (e) { if (!fehltTabelle(e)) throw e; }
}

async function geteiltErfassen(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const b = await bodyLesen(request);
  const f = await gastFreigabe(db, a, b.freigabe, jetzt, true, b.art === 'stoerung');
  if (f.rechte !== 'mitnutzen') throw new HttpFehler(403, 'Diese Freigabe erlaubt nur das Ansehen. Der Besitzer kann dir die Mitnutzung geben.');
  await bremsen(db, await schluesselFuer('gast-e', a.id), 120, 60 * MINUTE, jetzt, 'Du hast in kurzer Zeit zu viele Einträge gemacht.');
  if ((await gastAnzahl(db, f)) >= MAX_GAST_EINTRAEGE) throw new HttpFehler(409, 'Für diese Freigabe gibt es schon ' + MAX_GAST_EINTRAEGE + ' Einträge. Bitte den Besitzer fragen.');
  const fz = await gastFahrzeugRecord(db, f), fzId = f.fahrzeug_id, dr = f.datenraum_id;
  const marke = gastMarke(f), zeit = jsonZeit(jetzt), neueKennung = (p) => p + '-g-' + crypto.randomUUID();
  const art = b.art;
  const liste = [];
  /* Charter: Das Profil entscheidet über Melden und Erfassen. Reparatur und Wartung bleiben immer bei der Basis. */
  if (f.sicht) {
    if (art === 'kosten') throw new HttpFehler(403, 'Reparatur und Wartung macht die Basis. Melde eine Störung.', { feld: 'art' });
    if (art === 'stoerung' && !f.sicht.f.stoerung) throw new HttpFehler(403, 'Störungen meldest du bei dieser Basis nicht über MobiMory.', { feld: 'art' });
    if (art === 'kilometer' && !f.sicht.f.zaehler) throw new HttpFehler(403, 'Zählerstände trägt bei dieser Basis nur die Basis ein.', { feld: 'art' });
  }
  if (art === 'kilometer') {
    const zid = kennung(b.zaehlerId, 'zaehlerId');
    const z = await db.prepare("SELECT nutzlast FROM abgleich WHERE datenraum_id = ? AND tabelle = 'zaehler' AND objekt_id = ? AND fahrzeug_id = ? AND geloescht = 0").bind(dr, zid, fzId).first();
    let zo = null; try { zo = z ? JSON.parse(z.nutzlast) : null; } catch (e) { zo = null; }
    if (!zo || zo.art !== 'strecke') throw new HttpFehler(404, 'Diesen Kilometerzähler gibt es an diesem Fahrzeug nicht.', { feld: 'zaehlerId' });
    const wert = gastZahl(b.wert, 'wert', 0, 10000000, 'Bitte den Kilometerstand als Zahl eingeben.');
    const datum = gastDatum(b.datum, jetzt);
    const alle = await db.prepare("SELECT nutzlast FROM abgleich x WHERE x.datenraum_id = ? AND x.tabelle = 'zaehlerstaende' AND x.geloescht = 0 AND " + J('$.zaehlerId') + ' = ?').bind(dr, zid).all();
    let nr = 0, hoechster = null;
    for (const r of (alle.results || [])) {
      let o; try { o = JSON.parse(r.nutzlast); } catch (e) { continue; }
      if ((o.nr || 0) > nr) nr = o.nr || 0;
      if (typeof o.wert === 'number' && String(o.datum || '') <= datum && (hoechster === null || o.wert > hoechster)) hoechster = o.wert;
    }
    if (hoechster !== null && wert < hoechster) throw new HttpFehler(400, 'Der Stand ist niedriger als ein früherer Stand (' + hoechster + '). Bitte prüfen.', { feld: 'wert' });
    const id = neueKennung('zs');
    liste.push({ tabelle: 'zaehlerstaende', id, fahrzeugId: null, objekt: { id, zaehlerId: zid, nr: nr + 1, wert, datum, quelle: 'hand', erstelltAm: zeit, gast: marke } });
  } else if (art === 'kosten') {
    const gruppe = b.gruppe;
    if (gruppe === 'fix') throw new HttpFehler(403, 'Fixkosten legt nur der Besitzer an.', { feld: 'gruppe' });
    if (gruppe === 'reisekasse') throw new HttpFehler(400, 'Reisekosten (Campingplatz, Essen, Souvenirs) bleiben bei dir und gehen nicht ins Fahrzeug.', { feld: 'gruppe' });
    if (gruppe === 'variabel') throw new HttpFehler(400, 'Treibstoff, Maut, Stellplatz und Wasser sind deine Reisekosten. Sie bleiben bei dir und gehen nicht ins Fahrzeug des Besitzers.', { feld: 'gruppe' });
    if (!GAST_KOSTENARTEN[gruppe]) throw new HttpFehler(400, 'Im Fahrzeug des Besitzers trägst du nur Reparatur und Wartung ein.', { feld: 'gruppe' });
    let kostenart = null;
    if (b.kostenart !== undefined && b.kostenart !== null && b.kostenart !== '') {
      if (!GAST_KOSTENARTEN[gruppe].includes(b.kostenart)) throw new HttpFehler(400, 'Diese Art der Kosten gibt es in dieser Gruppe nicht.', { feld: 'kostenart' });
      kostenart = b.kostenart;
    }
    const bez = gastText(b.bezeichnung, 'bezeichnung', MAX_BEZEICHNUNG, true, 'Bitte kurz sagen, wofür der Betrag ist, zum Beispiel „Diesel“ oder „Maut“.');
    const betrag = Math.round(gastZahl(b.betrag, 'betrag', 0.01, 10000000, 'Bitte einen Betrag über 0 eingeben.') * 100) / 100;
    const datum = gastDatum(b.datum, jetzt);
    const ort = gastText(b.ortText, 'ortText', 120, false);
    const id = neueKennung('ko'), vid = neueKennung('vl');
    const werte = { bezeichnung: bez, kostenart, betrag, datum, gruppe, rhythmus: 'einmalig', bis: null, grundlage: 'eingegeben', waehrung: null, betragWaehrung: null, ortText: ort,
      komponenteId: null, aktivitaetId: null, ortId: null, abschnittId: null, besuchId: null, vorgangId: null, ausgeblendet: 'nein' };
    liste.push({ tabelle: 'kosten', id, fahrzeugId: fzId, objekt: { id, datenraumId: fz.datenraumId || null, fahrzeugId: fzId, erstelltAm: zeit, gast: marke } },
      { tabelle: 'verlaeufe', id: vid, fahrzeugId: null, objekt: { id: vid, objektTyp: 'kosten', objektId: id, nr: 1, werte, quelle: 'hand', korrekturZu: null, erstelltAm: zeit, gast: marke } });
  } else if (art === 'stoerung') {
    const bez = gastText(b.bezeichnung, 'bezeichnung', MAX_BEZEICHNUNG, true, 'Bitte kurz sagen, worum es geht, zum Beispiel „Motor springt schlecht an“.');
    const beschr = gastText(b.beschreibung, 'beschreibung', MAX_BESCHREIBUNG, false);
    if (!GAST_AUSWIRKUNGEN.includes(b.auswirkung)) throw new HttpFehler(400, 'Bitte wählen, wie weit die Störung das Fahrzeug einschränkt.', { feld: 'auswirkung' });
    const id = neueKennung('vg'), vid = neueKennung('vl');
    const werte = { bezeichnung: bez, beschreibung: beschr, auswirkung: b.auswirkung, gemeldetAm: datumText(jetzt), ausfuehrung: null, arbeit: null, adresseId: null, art: 'stoerung', status: 'offen', erledigtAm: null };
    liste.push({ tabelle: 'vorgaenge', id, fahrzeugId: fzId, objekt: { id, fahrzeugId: fzId, komponenteId: null, erstelltAm: zeit, gast: marke } },
      { tabelle: 'verlaeufe', id: vid, fahrzeugId: null, objekt: { id: vid, objektTyp: 'vorgang', objektId: id, nr: 1, werte, quelle: 'hand', korrekturZu: null, erstelltAm: zeit, gast: marke } });
  } else {
    throw new HttpFehler(400, 'Diese Art von Eintrag gibt es nicht. Möglich sind Kilometer, Kosten und Störung.', { feld: 'art' });
  }
  await abgleichNeu(db, dr, liste, jetzt);
  if (art === 'stoerung') return { ok: true, id: liste[0].id, mail: await stoerungMailen(env, db, f, a, liste[1].objekt.werte, jetzt) };
  return { ok: true, id: liste[0].id };
}

/* 13f-3: Info-Mail an den Besitzer, wenn ein Gast eine Störung meldet. Nur zur Information. Ein Fehler hier darf die Meldung nie verhindern,
   sie ist schon gespeichert. Höchstens 5 Mails je Freigabe und Stunde. Die Mail nennt nichts, was der Besitzer nicht ohnehin sieht. */
const MAX_STOERUNG_MAILS = 5;
function bucher(f, gast) {
  const adresse = f.email || gast.email;
  return f.gast_name && f.gast_name !== adresse ? f.gast_name + ' (' + adresse + ')' : adresse;
}
export const STOERUNG_AUSWIRKUNG_TEXT = { keine: 'Das Fahrzeug bleibt nutzbar.', bedingt: 'Das Fahrzeug ist nur bedingt einsatzfähig.', nicht: 'Das Fahrzeug ist nicht einsatzfähig.' };
const STOERUNG_AUSWIRKUNG_EN = { keine: 'The vehicle remains usable.', bedingt: 'The vehicle is only usable with restrictions.', nicht: 'The vehicle is not usable.' };
async function stoerungMailen(env, db, f, gast, werte, jetzt, zeilen) {
  try {
    await bremsen(db, await schluesselFuer('gast-m', f.id), MAX_STOERUNG_MAILS, 60 * MINUTE, jetzt, 'Zu viele Mails.');
    const o = await db.prepare('SELECT n.email AS email FROM datenraum d JOIN nutzer n ON n.id = d.nutzer_id WHERE d.id = ?').bind(f.datenraum_id).first();
    if (!o || !o.email) return false;
    const n = await db.prepare("SELECT json_extract(e.nutzlast, '$.werte.bezeichnung') AS name FROM abgleich e WHERE e.datenraum_id = ? AND e.tabelle = 'eintraege' AND e.fahrzeug_id = ? AND e.geloescht = 0 ORDER BY json_extract(e.nutzlast, '$.nr') DESC LIMIT 1").bind(f.datenraum_id, f.fahrzeug_id).first();
    const fahrzeug = (n && n.name) || 'dein Fahrzeug';
    const wer = f.charter ? bucher(f.haupt || f, gast) : (f.gast_name || gast.email);
    const m = werte.meldung, mitDatei = !!(m && (m.fotos || m.videos));
    const worum = (s) => (zeilen ? zeilen[s].join('\n') : werte.bezeichnung);
    const dateiDe = mitDatei ? '\n\n' + [m.fotos ? 'Fotos: ' + m.fotos : '', m.videos ? 'Video: ' + m.videos : ''].filter(Boolean).join(', ') + '. Sie liegen in MobiMory bei der Störung, nicht in dieser Mail.' : '';
    const dateiEn = mitDatei ? '\n\n' + [m.fotos ? 'Photos: ' + m.fotos : '', m.videos ? 'Video: ' + m.videos : ''].filter(Boolean).join(', ') + '. You find them in MobiMory with the fault, not in this email.' : '';
    const text = wer + ' hat an „' + fahrzeug + '“ eine Störung gemeldet.\n\n' + worum('de') + (werte.beschreibung ? '\n' + werte.beschreibung : '') + '\n\n' + (STOERUNG_AUSWIRKUNG_TEXT[werte.auswirkung] || '') + dateiDe +
      '\n\nDie Störung steht in MobiMory unter Werkstatt (nach dem nächsten Abgleich). Diese Mail ist nur zur Information, du musst nichts tun und sie nicht beantworten.';
    const fahrzeugEn = (n && n.name) || 'your vehicle';
    const r = await mailSenden(env, o.email, 'MobiMory: Störung an „' + fahrzeug + '“ gemeldet', text, {
      betreff: 'MobiMory: fault reported on “' + fahrzeugEn + '”',
      text: wer + ' reported a fault on “' + fahrzeugEn + '”.\n\n' + worum('en') + (werte.beschreibung ? '\n' + werte.beschreibung : '') + '\n\n' + (STOERUNG_AUSWIRKUNG_EN[werte.auswirkung] || '') + dateiEn +
        '\n\nThe fault is in MobiMory under Workshop (after the next sync). This email is for information only, you do not have to do anything or reply.'
    });
    return !!(r && r.gesendet);
  } catch (e) { return false; }
}

/* Kontroll-Code durch den Gast (Campingplatz, Kontrolle unterwegs): nur mit „mitnutzen“, nie länger als die Freigabe. */
async function geteiltKontrolle(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const b = await bodyLesen(request);
  const f = await gastFreigabe(db, a, b.freigabe, jetzt, true);
  if (f.crew_von) throw new HttpFehler(403, 'Kontroll-Codes erzeugt nur, wer das Boot gebucht hat.');
  if (f.rechte !== 'mitnutzen') throw new HttpFehler(403, 'Diese Freigabe erlaubt nur das Ansehen. Der Besitzer kann dir die Mitnutzung geben.');
  const stunden = b.stunden === undefined || b.stunden === null ? KONTROLLE_STANDARD_STUNDEN : b.stunden;
  if (!Number.isInteger(stunden) || stunden < 1 || stunden > KONTROLLE_MAX_STUNDEN) throw new HttpFehler(400, 'Die Gültigkeit liegt zwischen 1 Stunde und ' + KONTROLLE_MAX_STUNDEN + ' Stunden (7 Tage).', { feld: 'stunden' });
  if (!(await fahrzeugDa(db, f.datenraum_id, f.fahrzeug_id))) throw new HttpFehler(404, 'Dieses Fahrzeug wird nicht mehr geteilt.');
  await bremsen(db, await schluesselFuer('gast-k', a.id), 20, 60 * MINUTE, jetzt, 'Du hast in kurzer Zeit zu viele Codes erzeugt.');
  const offen = await db.prepare('SELECT COUNT(*) AS n FROM kontrolle WHERE datenraum_id = ? AND widerrufen_am IS NULL AND laeuft_ab > ?').bind(f.datenraum_id, jetzt).first();
  if (offen && offen.n >= MAX_KONTROLLEN) throw new HttpFehler(409, 'Es gibt schon ' + MAX_KONTROLLEN + ' gültige Kontroll-Codes. Bitte den Besitzer fragen.');
  const code = zufallCode(KONTROLLE_CODE_LAENGE), id = 'g.' + f.id + '.' + crypto.randomUUID(), laeuftAb = Math.min(jetzt + stunden * 60 * MINUTE, f.laeuft_ab);
  await db.prepare('INSERT INTO kontrolle (id, datenraum_id, fahrzeug_id, code_hash, erstellt_am, laeuft_ab) VALUES (?, ?, ?, ?, ?, ?)').bind(id, f.datenraum_id, f.fahrzeug_id, await codeAbdruck(env, 'kontrolle', code), jetzt, laeuftAb).run();
  return { ok: true, id, code, laeuftAb, stunden };
}

/* Kontroll-Freigabe: kurzer Code, nur Papiere und Prüfergebnis, ohne Konto des Kontrolleurs, nur kurz gültig. */
async function kontrolleErstellen(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt), dr = raumVon(a);
  const b = await bodyLesen(request);
  const fz = kennung(b.fahrzeugId, 'fahrzeugId');
  const stunden = b.stunden === undefined || b.stunden === null ? KONTROLLE_STANDARD_STUNDEN : b.stunden;
  if (!Number.isInteger(stunden) || stunden < 1 || stunden > KONTROLLE_MAX_STUNDEN) throw new HttpFehler(400, 'Die Gültigkeit liegt zwischen 1 Stunde und ' + KONTROLLE_MAX_STUNDEN + ' Stunden (7 Tage).', { feld: 'stunden' });
  if (!(await fahrzeugDa(db, dr, fz))) throw new HttpFehler(404, 'Dieses Fahrzeug liegt nicht beim Dienst. Bitte zuerst unter Funktionen › Konto abgleichen.', { feld: 'fahrzeugId' });
  await bremsen(db, await schluesselFuer('kon-e', a.id), 20, 60 * MINUTE, jetzt, 'Du hast in kurzer Zeit zu viele Codes erzeugt.');
  const offen = await db.prepare('SELECT COUNT(*) AS n FROM kontrolle WHERE datenraum_id = ? AND widerrufen_am IS NULL AND laeuft_ab > ?').bind(dr, jetzt).first();
  if (offen && offen.n >= MAX_KONTROLLEN) throw new HttpFehler(409, 'Es gibt schon ' + MAX_KONTROLLEN + ' gültige Kontroll-Codes. Bitte widerrufe zuerst einen.');
  const code = zufallCode(KONTROLLE_CODE_LAENGE), id = crypto.randomUUID(), laeuftAb = jetzt + stunden * 60 * MINUTE;
  /* 13v: Auswahl der Dokumente. Fehlt die Tabelle, wird kein Code erzeugt (sonst wären alle Dokumente sichtbar). */
  let auswahl = null;
  if (b.auswahl !== undefined && b.auswahl !== null) {
    if (!Array.isArray(b.auswahl) || b.auswahl.length > MAX_AUSWAHL) throw new HttpFehler(400, 'Die Auswahl der Dokumente ist ungültig.', { feld: 'auswahl' });
    auswahl = b.auswahl.map((x) => kennung(x, 'auswahl'));
    try { await db.prepare('SELECT 1 FROM kontrolle_auswahl LIMIT 1').first(); }
    catch (e) { if (fehltTabelle(e)) throw new HttpFehler(503, 'Im Dienst fehlt die SQL-Zeile 13v. Siehe server/EINRICHTUNG.md, „Update auf 13v“.'); throw e; }
  }
  await db.prepare('INSERT INTO kontrolle (id, datenraum_id, fahrzeug_id, code_hash, erstellt_am, laeuft_ab) VALUES (?, ?, ?, ?, ?, ?)').bind(id, dr, fz, await codeAbdruck(env, 'kontrolle', code), jetzt, laeuftAb).run();
  if (auswahl) await db.prepare('INSERT INTO kontrolle_auswahl (kontrolle_id, datenraum_id, auswahl, beilage) VALUES (?, ?, ?, 0)').bind(id, dr, JSON.stringify(auswahl)).run();
  return { ok: true, id, code, laeuftAb, stunden, auswahl: !!auswahl };
}

const MAX_AUSWAHL = 200;
const MAX_BEILAGE = 15 * 1024 * 1024;
const beilagePfad = (dr, id) => 'kontrolle/' + dr + '/' + id;
async function kontrolleZeile(db, id) {
  try { return await db.prepare('SELECT auswahl, beilage FROM kontrolle_auswahl WHERE kontrolle_id = ?').bind(id).first(); }
  catch (e) { if (fehltTabelle(e)) return null; throw e; }
}
/* 13v: Beilage (Angaben, Nummern, Logbuch), in der App mit dem Code verschlüsselt. Der Dienst kann sie nicht lesen. */
async function kontrolleBeilageHoch(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt), dr = raumVon(a);
  const r2 = dateiSpeicher(env);
  const id = kennung(new URL(request.url).searchParams.get('id'), 'id');
  const k = await db.prepare('SELECT id FROM kontrolle WHERE id = ? AND datenraum_id = ? AND widerrufen_am IS NULL AND laeuft_ab > ?').bind(id, dr, jetzt).first();
  if (!k || !(await kontrolleZeile(db, id))) throw new HttpFehler(404, 'Diesen Kontroll-Code gibt es nicht (mehr).');
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (!bytes.length || bytes.length > MAX_BEILAGE) throw new HttpFehler(413, 'Die Beilage ist zu groß (höchstens 15 MB). Wähle weniger aus.');
  await r2.put(beilagePfad(dr, id), bytes);
  await db.prepare('UPDATE kontrolle_auswahl SET beilage = 1 WHERE kontrolle_id = ?').bind(id).run();
  return { ok: true };
}
async function kontrolleBeilageLesen(request, env, db, jetzt) {
  const k = await kontrolleFinden(request, env, db, jetzt);
  const o = await dateiSpeicher(env).get(beilagePfad(k.datenraum_id, k.id));
  if (!o) throw new HttpFehler(404, 'Zu diesem Code gibt es keine Beilage.');
  return new Response(o.body, { status: 200, headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}
/* Entfernt Beilage und Auswahl zu den Codes, auf die die Bedingung (über „kontrolle“) passt. */
async function beilagenWeg(env, db, wo, ...werte) {
  try {
    const r = await db.prepare('SELECT id, datenraum_id FROM kontrolle WHERE ' + wo).bind(...werte).all();
    for (const x of (r.results || [])) {
      if (env && env.DATEN) await env.DATEN.delete(beilagePfad(x.datenraum_id, x.id));
      await db.prepare('DELETE FROM kontrolle_auswahl WHERE kontrolle_id = ?').bind(x.id).run();
    }
  } catch (e) { if (!fehltTabelle(e)) throw e; }
}

async function kontrolleWiderrufen(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt), dr = raumVon(a);
  const b = await bodyLesen(request);
  const r = await db.prepare('UPDATE kontrolle SET widerrufen_am = ? WHERE id = ? AND datenraum_id = ? AND widerrufen_am IS NULL').bind(jetzt, kennung(b.id), dr).run();
  if (!r.meta || r.meta.changes < 1) throw new HttpFehler(404, 'Diesen Kontroll-Code gibt es nicht (mehr).');
  await beilagenWeg(env, db, 'id = ? AND datenraum_id = ?', kennung(b.id), dr);
  return { ok: true };
}

/* Ohne Anmeldung: Der Code ist der Schlüssel. Falsche Versuche werden je Adresse gebremst. */
async function kontrolleFinden(request, env, db, jetzt) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unbekannt';
  await bremsen(db, await schluesselFuer('kon-i', ip), 40, 15 * MINUTE, jetzt, 'Zu viele Versuche.');
  const code = codeSauber(new URL(request.url).searchParams.get('code'), KONTROLLE_CODE_LAENGE);
  const nein = new HttpFehler(404, 'Dieser Code gilt nicht (mehr).');
  if (!code) throw nein;
  const k = await db.prepare('SELECT id, datenraum_id, fahrzeug_id, laeuft_ab FROM kontrolle WHERE code_hash = ? AND widerrufen_am IS NULL AND laeuft_ab > ?').bind(await codeAbdruck(env, 'kontrolle', code), jetzt).first();
  if (!k) throw nein;
  return k;
}

/* 13m: Ein Code, den ein Gast erzeugt hat (Kennung „g.<Freigabe>.…“), verbirgt dieselben Dokumente wie die Freigabe und endet mit ihr. */
async function kontrolleAusnahmen(db, k, jetzt) {
  const m = /^g\.([^.]+)\./.exec(k.id);
  if (!m) {
    const z = await kontrolleZeile(db, k.id);
    if (!z) return [];
    const ja = new Set(JSON.parse(z.auswahl));
    const r = await db.prepare("SELECT objekt_id AS id FROM abgleich WHERE datenraum_id = ? AND tabelle = 'dokumente' AND fahrzeug_id = ?").bind(k.datenraum_id, k.fahrzeug_id).all();
    return (r.results || []).map((x) => x.id).filter((id) => !ja.has(id));
  }
  const f = await db.prepare('SELECT datenraum_id, fahrzeug_id, ausnahmen, widerrufen_am, ab_am, laeuft_ab FROM freigabe WHERE id = ?').bind(m[1]).first();
  if (!f || f.widerrufen_am || f.laeuft_ab <= jetzt) throw new HttpFehler(404, 'Dieser Code gilt nicht (mehr).');
  if (!charterLesen(f.ausnahmen)) return ausnahmenLesen(f.ausnahmen);
  const sicht = await sichtFuer(db, f.datenraum_id, f.fahrzeug_id, await kontoVonRaum(db, f.datenraum_id));
  return ausnahmenLesen(f.ausnahmen).concat(await dokumenteAusProfil(db, f.datenraum_id, f.fahrzeug_id, sicht.dokAus),
    await charterDokSperren(db, f.datenraum_id, f.fahrzeug_id, !sicht.unterlagenVorher && f.ab_am > jetzt));
}

async function kontrolleLesen(request, env, db, jetzt) {
  const k = await kontrolleFinden(request, env, db, jetzt);
  const s = await fahrzeugSicht(db, k.datenraum_id, k.fahrzeug_id, 'kontrolle', await kontrolleAusnahmen(db, k, jetzt));
  if (!s) throw new HttpFehler(404, 'Dieses Fahrzeug wird nicht mehr geteilt.');
  const z = await kontrolleZeile(db, k.id);
  return { ok: true, fahrzeugId: k.fahrzeug_id, laeuftAb: k.laeuft_ab, datensaetze: s, beilage: !!(z && z.beilage) };
}

async function kontrolleDatei(request, env, db, jetzt) {
  const k = await kontrolleFinden(request, env, db, jetzt);
  return dokumentDatei(env, db, k.datenraum_id, k.fahrzeug_id, new URL(request.url).searchParams.get('id'), await kontrolleAusnahmen(db, k, jetzt));
}

/* Abgelaufene Freigaben und Codes bleiben 30 Tage sichtbar, dann verschwinden sie. Fehlen die Tabellen (13c noch nicht eingerichtet), ist nichts zu tun. */
async function freigabenAufraeumen(db, jetzt, env) {
  /* Papier-Kopien enden mit der Freigabe. */
  await papiereWeg(env, db, 'freigabe_id NOT IN (SELECT id FROM freigabe WHERE widerrufen_am IS NULL AND laeuft_ab > ?)', jetzt);
  await beilagenWeg(env, db, 'laeuft_ab <= ? OR widerrufen_am IS NOT NULL', jetzt);
  try {
    await db.batch([
      db.prepare('DELETE FROM freigabe WHERE laeuft_ab <= ? OR widerrufen_am <= ?').bind(jetzt - 30 * TAG, jetzt - 30 * TAG),
      db.prepare('DELETE FROM kontrolle WHERE laeuft_ab <= ? OR widerrufen_am <= ?').bind(jetzt - 30 * TAG, jetzt - 30 * TAG)
    ]);
  } catch (e) { if (!/no such table/i.test(String(e && e.message || e))) throw e; }
  /* 14d: Crew-Einladungen und der gemeinsame Stand gehen mit der Buchung. */
  try {
    await db.batch(['crew_code', 'crew_stand'].map((t) => db.prepare('DELETE FROM ' + t + ' WHERE gruppe NOT IN (SELECT code_hash FROM freigabe)')));
  } catch (e) { if (!/no such table/i.test(String(e && e.message || e))) throw e; }
}

async function gesundheit(env) {
  let kontrollauswahl = false;
  try { await datenbank(env).prepare('SELECT 1 FROM kontrolle_auswahl LIMIT 1').first(); kontrollauswahl = true; } catch (e) { kontrollauswahl = false; }
  let tabellen = false, abgleich = false, dateien = false, freigaben = false, stufen = false;
  try { await datenbank(env).prepare('SELECT 1 FROM nutzer LIMIT 1').first(); tabellen = true; } catch (e) { tabellen = false; }
  try { const db = datenbank(env); await db.prepare('SELECT 1 FROM abgleich_stand LIMIT 1').first(); await db.prepare('SELECT 1 FROM abgleich LIMIT 1').first(); await db.prepare('SELECT 1 FROM sicherung LIMIT 1').first(); await db.prepare('SELECT 1 FROM sicherungsteil LIMIT 1').first(); abgleich = true; } catch (e) { abgleich = false; }
  try { await datenbank(env).prepare('SELECT 1 FROM datei LIMIT 1').first(); dateien = true; } catch (e) { dateien = false; }
  try { const db = datenbank(env); await db.prepare('SELECT 1 FROM freigabe LIMIT 1').first(); await db.prepare('SELECT 1 FROM kontrolle LIMIT 1').first(); freigaben = true; } catch (e) { freigaben = false; }
  try { const db = datenbank(env); await db.prepare('SELECT 1 FROM stufe_konto LIMIT 1').first(); await db.prepare('SELECT 1 FROM testwoche LIMIT 1').first(); await db.prepare('SELECT 1 FROM check_nutzung LIMIT 1').first(); await db.prepare('SELECT 1 FROM check_ergebnis LIMIT 1').first(); stufen = true; } catch (e) { stufen = false; }
  let crewDa14e = false;
  try { await datenbank(env).prepare('SELECT funktionen, geraet, zuletzt_am FROM crew_code LIMIT 1').first(); await datenbank(env).prepare('SELECT 1 FROM crew_sitzung LIMIT 1').first(); crewDa14e = true; } catch (e) { crewDa14e = false; }
  let charter = false;
  try { await datenbank(env).prepare('SELECT 1 FROM charter_konto LIMIT 1').first(); charter = true; } catch (e) { charter = false; }
  let abrechnung = false, vermieter = false;
  try { await datenbank(env).prepare('SELECT 1 FROM vermieter_antrag LIMIT 1').first(); await datenbank(env).prepare('SELECT 1 FROM charter_guthaben LIMIT 1').first(); vermieter = true; } catch (e) { vermieter = false; }
  try { await datenbank(env).prepare('SELECT 1 FROM charter_buchung LIMIT 1').first(); await datenbank(env).prepare('SELECT lizenz_bis, pilot, boote, zusatz_gb, sperre FROM charter_konto LIMIT 1').first(); abrechnung = true; } catch (e) { abrechnung = false; }
  let rollen = false;
  try { await datenbank(env).prepare('SELECT 1 FROM rolle LIMIT 1').first(); rollen = true; } catch (e) { rollen = false; }
  let verleih = false;
  try { await datenbank(env).prepare('SELECT nachweis_art, nachweis_bis, bestaetigt_am FROM freigabe LIMIT 1').first(); verleih = true; } catch (e) { verleih = false; }
  let mitnutzung = false;
  try { await datenbank(env).prepare('SELECT rechte, gast_name, ausnahmen FROM freigabe LIMIT 1').first(); mitnutzung = true; } catch (e) { mitnutzung = false; }
  let planung = false;
  try { await datenbank(env).prepare('SELECT plan_ab FROM freigabe LIMIT 1').first(); planung = true; } catch (e) { planung = false; }
  let leihpapiere = false;
  try { const db = datenbank(env); await db.prepare('SELECT 1 FROM leih_schluessel LIMIT 1').first(); await db.prepare('SELECT 1 FROM leih_papier LIMIT 1').first(); leihpapiere = true; } catch (e) { leihpapiere = false; }
  let rueckgabe = false;
  try { await datenbank(env).prepare('SELECT 1 FROM leih_zurueck LIMIT 1').first(); rueckgabe = true; } catch (e) { rueckgabe = false; }
  let waechter = false;
  try { await datenbank(env).prepare('SELECT 1 FROM waechter_stand LIMIT 1').first(); waechter = !!(env && env.EMAIL && env.ABSENDER && waechterEmpfaenger(env)); } catch (e) { waechter = false; }
  /* Bezahlung (13e-4): die Tabellen und was im Worker eingetragen ist. Es steht nur „ja“ oder „nein“ da, nie ein Wert. */
  let bezTabellen = false;
  try { const db = datenbank(env); for (const t of ['bestellung', 'beleg', 'check_extra', 'erinnerung', 'zaehler']) await db.prepare('SELECT 1 FROM ' + t + ' LIMIT 1').first(); bezTabellen = true; } catch (e) { bezTabellen = false; }
  let routenTab = false;
  try { const db = datenbank(env); await db.prepare('SELECT 1 FROM route_nutzung LIMIT 1').first(); await db.prepare('SELECT 1 FROM route_extra LIMIT 1').first(); routenTab = true; } catch (e) { routenTab = false; }
  let lesenTab = false;
  try { await datenbank(env).prepare('SELECT 1 FROM lese_nutzung LIMIT 1').first(); lesenTab = true; } catch (e) { lesenTab = false; }
  let wiederfinden = false;
  try { await datenbank(env).prepare('SELECT 1 FROM wache_lage LIMIT 1').first(); wiederfinden = true; } catch (e) { wiederfinden = false; }
  let wachleben = false;
  try { await datenbank(env).prepare('SELECT 1 FROM wache_leben LIMIT 1').first(); wachleben = true; } catch (e) { wachleben = false; }
  let wachnamen = false;
  try { await datenbank(env).prepare('SELECT namen FROM wache_leben LIMIT 1').first(); wachnamen = true; } catch (e) { wachnamen = false; }
  let mobalarm = false;
  try { await datenbank(env).prepare('SELECT 1 FROM mob_lage LIMIT 1').first(); mobalarm = true; } catch (e) { mobalarm = false; }
  let gutscheine = false;
  try { const db = datenbank(env); await db.prepare('SELECT 1 FROM gutschein LIMIT 1').first(); await db.prepare('SELECT 1 FROM gutschein_einloesung LIMIT 1').first(); await db.prepare('SELECT gutschein, liste_cent FROM bestellung LIMIT 1').first(); await db.prepare('SELECT gutschein, liste_cent FROM beleg LIMIT 1').first(); gutscheine = true; } catch (e) { gutscheine = false; }
  const bezahlung = { tabellen: bezTabellen, gutscheine, paypal: paypalEingerichtet(env), paypalEchtgeld: !!(env && env.PAYPAL_LIVE === '1'), ueberweisung: !!ueberweisungDaten(env), freischalten: !!adminToken(env), beleg: !!belegAnschrift(env) };
  return {
    ok: true, dienst: DIENST, version: VERSION, app: { mindestversion: appMindestversion(env) },
    datenbank: !!(env && env.DB), tabellen, abgleich, dateien, freigaben, stufen, rollen, verleih, mitnutzung, planung, crew: crewDa14e, leihpapiere, rueckgabe, kontrollauswahl, charter, abrechnung, vermieter, stoerungsmail: true, waechter, wiederfinden, wachleben, wachnamen, mobalarm,
    routen: { tabellen: routenTab, schluessel: !!(env && typeof env.HERE_SCHLUESSEL === 'string' && env.HERE_SCHLUESSEL.trim().length >= 8) },
    lesen: { tabelle: lesenTab, schluessel: !!(env && typeof env.GOOGLE_VISION_KEY === 'string' && env.GOOGLE_VISION_KEY.trim().length >= 8) },
    recherche: !!(env && typeof env.RECHERCHE_URL === 'string' && /^https:\/\//.test(env.RECHERCHE_URL) && typeof env.RECHERCHE_TOKEN === 'string' && env.RECHERCHE_TOKEN.length >= 8),
    pepper: typeof (env && env.PASSWORT_PEPPER) === 'string' && env.PASSWORT_PEPPER.length >= 32,
    mail: !!(env && env.EMAIL && env.ABSENDER),
    speicher: !!(env && env.DATEN),
    bezahlung: bezahlung,
    entwicklung: !!(env && env.ENTWICKLUNG === '1')
  };
}


/* ---------- 13e: Stufen, Kontingent und Online-Checks ---------- */

/* Die Zahlen sind Richtwerte (Nutzer, 12.11.2026). Sie stehen nur hier und in js/konto.js (ein Test vergleicht beide). */
export const STUFEN = {
  basic: { name: 'Basic', geraete: 2, checks: 0, routen: 0, fahrzeuge: 1, online: false, scans: 0 },
  test: { name: 'Testwoche', geraete: 4, checks: 1, routen: 50, fahrzeuge: 3, online: true, scans: 10 },
  mittel: { name: 'Mittel', geraete: 4, checks: 3, routen: 500, fahrzeuge: 3, online: true, scans: 50 },
  voll: { name: 'Voll', geraete: 10, checks: 10, routen: 5000, fahrzeuge: null, online: true, scans: 100 },
  /* Leihtarif (13p): Rechte wie Mittel. Eigene Fahrzeuge bleiben wie in der Stufe darunter. */
  leiher: { name: 'Leiher', geraete: 4, checks: 3, routen: 500, fahrzeuge: 1, online: true, scans: 50 },
  /* Nur für den Entwickler, nur per SQL setzbar, keine Grenzen (null = unbegrenzt). Nur die Bremse gegen zu viele Checks hintereinander bleibt. */
  entwickler: { name: 'Entwickler', geraete: null, checks: null, routen: null, fahrzeuge: null, online: true, scans: null }
};
export const TESTWOCHE_TAGE = 7;
export const LEIH_PLAETZE = 3;
export const LEIH_MONATE = 3;
const LEIH_GRENZE_KAEUFE = 2;
const LEIH_GRENZE_MONATE = 9;
export const CHECK_ZEITRAUM_TAGE = 365;
const MAX_CHECK_BODY = 256 * 1024;
const MAX_CHECK_ERGEBNIS = 500 * 1024;
const CHECK_ARTEN = ['reise', 'tag', 'grund'];
const ZEIT_RECHERCHE_MS = 170 * 1000;

function fehltTabelle(e) { return /no such table/i.test(String(e && e.message || e)); }

/* Die Stufe eines Nutzers: bezahlt (Mittel oder Voll, gültig), sonst Testwoche, sonst Basic. Fehlen die Tabellen und ist „nachsichtig“ gesetzt
   (beim Anmelden), gibt es keine Grenze, damit sich vor dem Einrichten der Tabellen niemand aussperrt. */
async function stufeVon(db, nutzerId, jetzt, nachsichtig) {
  const p = await stufePrivat(db, nutzerId, jetzt, nachsichtig);
  if (!p || p.id === 'entwickler') return p;
  const lz = await lizenzVonNutzer(db, nutzerId, jetzt);
  return lz && lz.da ? lizenzStufe(db, p, lz, nutzerId) : p;
}
async function stufePrivat(db, nutzerId, jetzt, nachsichtig) {
  const basis = await basisStufe(db, nutzerId, jetzt, nachsichtig);
  if (!basis) return basis;
  const leihBis = await leihtarifBis(db, nutzerId, jetzt);
  if (!leihBis) return basis;
  if (basis.id === 'basic' || basis.id === 'test') {
    return { id: 'leiher', name: STUFEN.leiher.name, grenzen: Object.assign({}, STUFEN.leiher, { fahrzeuge: basis.grenzen.fahrzeuge }), bis: leihBis, leihBis, basis: basis.id };
  }
  return Object.assign({}, basis, { leihBis });
}

async function basisStufe(db, nutzerId, jetzt, nachsichtig) {
  try {
    const z = await db.prepare('SELECT stufe, gueltig_bis FROM stufe_konto WHERE nutzer_id = ?').bind(nutzerId).first();
    if (z && STUFEN[z.stufe] && (z.stufe === 'mittel' || z.stufe === 'voll' || z.stufe === 'entwickler') && (z.gueltig_bis === null || z.gueltig_bis === undefined || z.gueltig_bis > jetzt)) {
      return { id: z.stufe, name: STUFEN[z.stufe].name, grenzen: STUFEN[z.stufe], bis: z.gueltig_bis === undefined ? null : z.gueltig_bis };
    }
    const t = await db.prepare('SELECT ende_am FROM testwoche WHERE nutzer_id = ? AND ende_am > ?').bind(nutzerId, jetzt).first();
    if (t) return { id: 'test', name: STUFEN.test.name, grenzen: STUFEN.test, bis: t.ende_am };
    return { id: 'basic', name: STUFEN.basic.name, grenzen: STUFEN.basic, bis: null };
  } catch (e) {
    if (fehltTabelle(e)) { if (nachsichtig) return null; throw e; }
    throw e;
  }
}

/* 13p: Bis wann gilt der Leihtarif? null, wenn keiner läuft oder die Tabelle noch fehlt. */
async function leihtarifBis(db, nutzerId, jetzt) {
  try {
    const z = await db.prepare('SELECT MAX(ende_am) AS ende FROM leihtarif WHERE nutzer_id = ? AND ende_am > ?').bind(nutzerId, jetzt).first();
    return z && z.ende ? z.ende : null;
  } catch (e) { if (fehltTabelle(e)) return null; throw e; }
}
async function leihMail(env, email) { return zuHex(await hmac(pepper(env), 'leihtarif:' + email)); }

/* Höchstens zwei Leihtarife in neun Monaten je E-Mail-Adresse, auch nach dem Löschen eines Kontos. */
async function leihKaufPruefen(env, db, email, jetzt) {
  let r;
  try {
    r = await db.prepare('SELECT gekauft_am FROM leihtarif WHERE email_hash = ? AND gekauft_am > ? ORDER BY gekauft_am').bind(await leihMail(env, email), plusMonateMs(jetzt, -LEIH_GRENZE_MONATE)).all();
  } catch (e) { if (fehltTabelle(e)) throw new HttpFehler(503, 'Den Leihtarif gibt es noch nicht: Im Dienst fehlen die SQL-Zeilen aus 13p.sql.'); throw e; }
  const l = r.results || [];
  if (l.length >= LEIH_GRENZE_KAEUFE) {
    throw new HttpFehler(400, 'Je E-Mail-Adresse sind höchstens ' + LEIH_GRENZE_KAEUFE + ' Leihtarife in ' + LEIH_GRENZE_MONATE + ' Monaten möglich. Wieder möglich ab ' + datumDe(plusMonateMs(l[l.length - LEIH_GRENZE_KAEUFE].gekauft_am, LEIH_GRENZE_MONATE)) + '.');
  }
}
/* Die Zeile für einen bezahlten oder geschenkten Leihtarif. Läuft schon einer, wird angehängt. */
async function leihtarifEintrag(env, db, nutzerId, email, jetzt) {
  const bisher = await leihtarifBis(db, nutzerId, jetzt);
  const start = bisher || jetzt, ende = plusMonateMs(start, LEIH_MONATE);
  return { start, ende, anweisung: db.prepare('INSERT INTO leihtarif (id, nutzer_id, email_hash, gekauft_am, start_am, ende_am) VALUES (?, ?, ?, ?, ?, ?)').bind(crypto.randomUUID(), nutzerId, await leihMail(env, email), jetzt, start, ende) };
}

/* Darf dieses Konto leihen? Mittel, Voll, Entwickler oder laufender Leihtarif; nicht Basic, nicht Testwoche. */
function leihRecht(st) { const id = st && (st.privat || st.id); return !st || id === 'mittel' || id === 'voll' || id === 'entwickler' || !!st.leihBis; }

/* Plätze für geliehene Fahrzeuge: Voll ohne Grenze. Mittel: 3 abzüglich der eigenen Fahrzeuge. Leihtarif: 3 dazu. */
async function leihPlaetze(db, nutzerId, datenraumId, jetzt) {
  const st = await stufeVon(db, nutzerId, jetzt, true);
  const plaetze = 'SELECT COUNT(*) AS n FROM freigabe WHERE gast_nutzer_id = ? AND angenommen_am IS NOT NULL AND widerrufen_am IS NULL AND laeuft_ab > ?';
  let z;
  try { z = await db.prepare(plaetze + " AND (ausnahmen IS NULL OR instr(ausnahmen, '\"opt:charter\"') = 0)").bind(nutzerId, jetzt).first(); } catch (e) {
    if (!/no such column/i.test(String(e && e.message || e))) throw e;
    z = await db.prepare(plaetze).bind(nutzerId, jetzt).first();
  }
  const belegt = z ? z.n : 0;
  const basis = st ? (st.privat || st.basis || st.id) : null;
  if (!st || basis === 'voll' || basis === 'entwickler') return { st, recht: true, grenze: null, belegt, frei: null, eigeneBelegen: 0 };
  let eigene = 0;
  if (basis === 'mittel' && datenraumId) {
    const e = await db.prepare("SELECT COUNT(*) AS n FROM abgleich WHERE datenraum_id = ? AND tabelle = 'fahrzeuge' AND geloescht = 0 AND json_extract(nutzlast, '$.geliehen') IS NULL AND json_extract(nutzlast, '$.abgabe') IS NULL").bind(datenraumId).first();
    eigene = e ? e.n : 0;
    /* 14m (2.0.191): Mit Leihtarif zählt ein selbst angelegtes Charterboot oder Mietfahrzeug nicht mit. */
    if (eigene && st.leihBis) {
      const an = await db.prepare("SELECT COUNT(*) AS n FROM abgleich WHERE datenraum_id = ? AND tabelle = 'fahrzeuge' AND geloescht = 0 AND json_extract(nutzlast, '$.angemietet') = 1 AND json_extract(nutzlast, '$.abgabe') IS NULL").bind(datenraumId).first();
      if (an && an.n) eigene -= 1;
    }
  }
  const ausStufe = basis === 'mittel' ? Math.max(0, STUFEN.mittel.fahrzeuge - eigene) : 0;
  const ausTarif = st.leihBis ? LEIH_PLAETZE : 0;
  const grenze = ausStufe + ausTarif;
  /* Wie viele Plätze der eigenen Stufe sind durch Geliehenes belegt (für die Grenze beim Anlegen eigener Fahrzeuge)? */
  return { st, recht: leihRecht(st), grenze, belegt, frei: Math.max(0, grenze - belegt), eigeneBelegen: basis === 'mittel' ? Math.max(0, belegt - ausTarif) : 0 };
}

/* Nachgetragene Fahrzeuge, die auf einen Platz warten, kommen von selbst, sobald einer frei ist. */
async function wartendeNachholen(db, a, jetzt) {
  const w = (await db.prepare('SELECT id FROM freigabe WHERE email = ? AND angenommen_am IS NULL AND widerrufen_am IS NULL AND laeuft_ab > ? AND einladung_bis > ? AND code_hash IN (SELECT code_hash FROM freigabe WHERE gast_nutzer_id = ? AND angenommen_am IS NOT NULL) ORDER BY erstellt_am, id').bind(a.email, jetzt, jetzt, a.id).all()).results || [];
  if (!w.length) return;
  const p = await leihPlaetze(db, a.id, a.datenraumId, jetzt);
  if (!p.recht) return;
  for (const z of w.slice(0, p.frei === null ? w.length : p.frei)) {
    await db.prepare('UPDATE freigabe SET gast_nutzer_id = ?, angenommen_am = ? WHERE id = ? AND angenommen_am IS NULL').bind(a.id, jetzt, z.id).run();
  }
}

async function testwocheStarten(db, env, nutzerId, email, jetzt) {
  try {
    const h = zuHex(await hmac(pepper(env), 'testwoche:' + email));
    await db.prepare('INSERT INTO testwoche (email_hash, nutzer_id, start_am, ende_am) VALUES (?, ?, ?, ?) ON CONFLICT(email_hash) DO UPDATE SET nutzer_id = excluded.nutzer_id')
      .bind(h, nutzerId, jetzt, jetzt + TESTWOCHE_TAGE * TAG).run();
  } catch (e) { if (!fehltTabelle(e)) throw e; }
}

async function checksAufraeumen(db, jetzt) {
  try {
    await db.batch([
      db.prepare('DELETE FROM leihtarif WHERE ende_am <= ? AND gekauft_am <= ?').bind(jetzt, jetzt - 400 * TAG),
      db.prepare('DELETE FROM leih_nutzung WHERE am <= ?').bind(jetzt - (CHECK_ZEITRAUM_TAGE + 35) * TAG)
    ]);
  } catch (e) { if (!fehltTabelle(e)) throw e; }
  try { await db.prepare('DELETE FROM route_nutzung WHERE am <= ? OR (status = ? AND am <= ?)').bind(jetzt - (CHECK_ZEITRAUM_TAGE + 35) * TAG, 'laeuft', jetzt - 1 * TAG).run(); } catch (e) { if (!fehltTabelle(e)) throw e; }
  try {
    await db.batch([
      db.prepare('DELETE FROM check_nutzung WHERE am <= ?').bind(jetzt - (CHECK_ZEITRAUM_TAGE + 35) * TAG),
      db.prepare('DELETE FROM check_nutzung WHERE status = ? AND am <= ?').bind('laeuft', jetzt - 1 * TAG),
      db.prepare('DELETE FROM check_ergebnis WHERE erstellt_am <= ?').bind(jetzt - 2 * CHECK_ZEITRAUM_TAGE * TAG)
    ]);
  } catch (e) { if (!fehltTabelle(e)) throw e; }
}

/* Wie viele Online-Checks zählen gegen die Grenze: bei der Testwoche nur die der Testwoche, bei bezahlten Stufen nur die bezahlten. */
/* 13p: Beim Leihtarif zählt die E-Mail-Adresse, nicht das Konto. Ein neuer Tarif bringt keine neuen Checks und Routen. */
async function leihGenutzt(db, dr, art, jetzt) {
  const z = await db.prepare('SELECT COUNT(*) AS n FROM leih_nutzung WHERE art = ? AND am > ? AND email_hash IN (SELECT l.email_hash FROM leihtarif l JOIN datenraum d ON d.nutzer_id = l.nutzer_id WHERE d.id = ?)').bind(art, jetzt - CHECK_ZEITRAUM_TAGE * TAG, dr).first();
  return z ? z.n : 0;
}
async function leihZaehlen(db, nutzerId, id, art, jetzt) {
  await db.prepare('INSERT INTO leih_nutzung (id, email_hash, art, am) SELECT ?, email_hash, ?, ? FROM leihtarif WHERE nutzer_id = ? LIMIT 1').bind(id, art, jetzt, nutzerId).run();
}
async function leihZaehlenZurueck(db, id) {
  try { await db.prepare('DELETE FROM leih_nutzung WHERE id = ?').bind(id).run(); } catch (e) { if (!fehltTabelle(e)) throw e; }
}

async function checksGenutzt(db, dr, stufeId, jetzt) {
  if (stufeId === 'leiher') return leihGenutzt(db, dr, 'check', jetzt);
  const klasse = stufeId === 'test' || stufeId === 'charter' || stufeId === 'entwickler' ? [stufeId] : ['mittel', 'voll'];
  const z = await db.prepare('SELECT COUNT(*) AS n FROM check_nutzung WHERE datenraum_id = ? AND am > ? AND status IN (?, ?) AND stufe IN (?, ?)')
    .bind(dr, jetzt - CHECK_ZEITRAUM_TAGE * TAG, 'laeuft', 'ok', klasse[0], klasse[1] || klasse[0]).first();
  return z ? z.n : 0;
}

/* Nachgekaufte Recherchen (seit 2.0.72): Tabelle check_extra. Fehlt sie noch, gibt es keine. */
async function extraFrei(db, nutzerId) {
  try {
    const z = await db.prepare('SELECT anzahl FROM check_extra WHERE nutzer_id = ?').bind(nutzerId).first();
    return z ? z.anzahl : 0;
  } catch (e) { if (fehltTabelle(e)) return 0; throw e; }
}
async function extraNehmen(db, nutzerId) {
  try {
    const r = await db.prepare('UPDATE check_extra SET anzahl = anzahl - 1 WHERE nutzer_id = ? AND anzahl > 0').bind(nutzerId).run();
    return !!(r && r.meta && r.meta.changes === 1);
  } catch (e) { if (fehltTabelle(e)) return false; throw e; }
}
async function extraZurueck(db, nutzerId) {
  try { await db.prepare('UPDATE check_extra SET anzahl = anzahl + 1 WHERE nutzer_id = ?').bind(nutzerId).run(); } catch (e) { /* nächster Versuch beim Support */ }
}

/* ---------- 13f-10: Routenplanung (seit 2.0.88) ---------- */

/* Zählung wie bei den Online-Checks, aber getrennt davon (Tabellen route_nutzung und route_extra). Fehlen die Tabellen, gibt es nichts Gezähltes und nichts Nachgekauftes. */
async function routenGenutzt(db, dr, stufeId, jetzt) {
  try {
    if (stufeId === 'leiher') return await leihGenutzt(db, dr, 'route', jetzt);
    const klasse = stufeId === 'test' || stufeId === 'charter' || stufeId === 'entwickler' ? [stufeId] : ['mittel', 'voll'];
    const z = await db.prepare('SELECT COUNT(*) AS n FROM route_nutzung WHERE datenraum_id = ? AND am > ? AND status IN (?, ?) AND stufe IN (?, ?)')
      .bind(dr, jetzt - CHECK_ZEITRAUM_TAGE * TAG, 'laeuft', 'ok', klasse[0], klasse[1] || klasse[0]).first();
    return z ? z.n : 0;
  } catch (e) { if (fehltTabelle(e)) return 0; throw e; }
}
async function routenExtraFrei(db, nutzerId) {
  try {
    const z = await db.prepare('SELECT anzahl FROM route_extra WHERE nutzer_id = ?').bind(nutzerId).first();
    return z ? z.anzahl : 0;
  } catch (e) { if (fehltTabelle(e)) return 0; throw e; }
}
async function routenExtraNehmen(db, nutzerId) {
  try {
    const r = await db.prepare('UPDATE route_extra SET anzahl = anzahl - 1 WHERE nutzer_id = ? AND anzahl > 0').bind(nutzerId).run();
    return !!(r && r.meta && r.meta.changes === 1);
  } catch (e) { if (fehltTabelle(e)) return false; throw e; }
}
async function routenExtraZurueck(db, nutzerId) {
  try { await db.prepare('UPDATE route_extra SET anzahl = anzahl + 1 WHERE nutzer_id = ?').bind(nutzerId).run(); } catch (e) { /* nächster Versuch beim Support */ }
}

const HERE_URL = 'https://router.hereapi.com/v8/routes';
const ZEIT_HERE_MS = 30 * 1000;
/* Seit 2.0.123: bis 25 Zwischenziele (die App prüft die Zahl der Tage; der Dienst kennt sie nicht). */
const MAX_VIA = 25;
const MAX_ROUTE_PUNKTE = 3000;
const MAX_HINWEISE = 600;
const MAX_TEMPO = 800;
const MAX_STOERUNGEN = 30;
/* 15c: höchstens so viele Alternativen zur besten Route. */
const MAX_ALTERNATIVEN = 2;
/* 15a: Bis zu diesem Gesamtgewicht rechnet HERE ein Fahrzeug als PKW (ohne Anhänger). */
const PKW_MAX_KG = 4250;
const MEIDEN = { maut: 'tollRoad', autobahn: 'controlledAccessHighway', faehre: 'ferry', schotter: 'dirtRoad' };
/* Umweltzonen sind bei HERE eine Zonen-Art, kein Straßenmerkmal. */
const MEIDEN_ZONEN = { umweltzonen: 'environmental' };

/* Die Positionen aus der Anfrage: { breite, laenge } oder Fehler. */
function routePunkt(p, feld) {
  const b = p && typeof p === 'object' ? Number(p.breite) : NaN, l = p && typeof p === 'object' ? Number(p.laenge) : NaN;
  if (!(b >= -90 && b <= 90) || !(l >= -180 && l <= 180) || (p.breite === null || p.laenge === null)) throw new HttpFehler(400, 'Die Position von ' + feld + ' fehlt oder ist ungültig.', { feld });
  return { breite: Math.round(b * 100000) / 100000, laenge: Math.round(l * 100000) / 100000 };
}
/* Maße in Metern, Gewichte in Kilogramm (Angaben aus dem Fahrzeug). HERE rechnet Maße in Zentimetern. Fehlende Angaben bleiben weg. */
function routeFahrzeug(f) {
  const q = f && typeof f === 'object' ? f : {};
  const z = (v, min, max) => { const n = Number(v); return v !== null && v !== undefined && v !== '' && isFinite(n) && n >= min && n <= max ? n : null; };
  const o = { hoehe: z(q.hoehe, 0.5, 6), breite: z(q.breite, 0.5, 5), laenge: z(q.laenge, 1, 40), gesamtgewicht: z(q.gesamtgewicht, 100, 100000), achslast: z(q.achslast, 100, 30000), achsen: z(q.achsen, 1, 10) };
  return o;
}

/* HERE liefert die Linie als „flexible polyline“. Dekodieren ohne Zusatzpaket (2D, die Höhe wird übersprungen). */
export function polylineDekodieren(text) {
  const tab = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const pos = { i: 0 };
  const wert = () => {
    let r = 0, schub = 0, c;
    for (;;) {
      if (pos.i >= text.length) throw new Error('Linie unvollständig');
      c = tab.indexOf(text[pos.i++]);
      if (c < 0) throw new Error('Linie ungültig');
      r |= (c & 31) << schub; schub += 5;
      if (!(c & 32)) break;
    }
    return r;
  };
  const vz = (n) => (n & 1 ? ~(n >> 1) : n >> 1);
  const kopf = wert(); if (kopf !== 1) throw new Error('Linienformat unbekannt');
  const bits = wert();
  const genau = bits & 15, dritte = (bits >> 4) & 7;
  const f = Math.pow(10, genau);
  const aus = [];
  let b = 0, l = 0;
  while (pos.i < text.length) {
    b += vz(wert()); l += vz(wert());
    if (dritte) wert();
    aus.push({ breite: b / f, laenge: l / f });
  }
  return aus;
}

function ausduennen(punkte, max) {
  if (punkte.length <= max) return punkte;
  const schritt = (punkte.length - 1) / (max - 1);
  const r = [];
  for (let i = 0; i < max; i++) r.push(punkte[Math.round(i * schritt)]);
  return r;
}

/* Aus der Antwort von HERE: Punkte, Länge (km), Dauer (Minuten), Warnungen. Wirft HttpFehler, wenn es keine Route gibt. */
export function routeAuswerten(j, mitHinweisen) {
  const route = j && Array.isArray(j.routes) ? j.routes[0] : null;
  if (!route || !Array.isArray(route.sections) || !route.sections.length) {
    const nr = j && Array.isArray(j.notices) && j.notices.some((n) => n && n.code === 'noRouteFound');
    throw new HttpFehler(404, nr || (j && j.routes) ? 'Zwischen diesen Orten wurde keine Route für dieses Fahrzeug gefunden. Dieser Versuch wurde nicht gezählt.' : 'Der Routen-Dienst hat keine Route geliefert. Dieser Versuch wurde nicht gezählt.');
  }
  let punkte = [], meter = 0, sek = 0;
  const warnungen = [], gesehen = {}, hinweise = [];
  /* 15c: erlaubtes Tempo als Wechselpunkte { breite, laenge, kmh } (0 = ohne Limit, null = unbekannt) und Verkehrsmeldungen. */
  const tempo = [], stoerungen = [];
  let letztesTempo;
  for (const s of route.sections) {
    if (typeof s.polyline !== 'string') continue;
    const basis = punkte.length;
    let pl;
    try { pl = polylineDekodieren(s.polyline); } catch (e) { throw new HttpFehler(502, 'Die Route des Routen-Dienstes ist nicht lesbar. Dieser Versuch wurde nicht gezählt.'); }
    punkte = punkte.concat(pl);
    if (mitHinweisen && Array.isArray(s.actions)) s.actions.forEach((x) => {
      const p = x && typeof x.offset === 'number' ? pl[x.offset] : null;
      /* Abfahrt und Zwischenankünfte braucht die Anzeige nicht. */
      if (!p || x.action === 'depart' || hinweise.length >= MAX_HINWEISE) return;
      hinweise.push({ breite: Math.round(p.breite * 100000) / 100000, laenge: Math.round(p.laenge * 100000) / 100000, art: String(x.action || '').slice(0, 30),
        richtung: x.direction === 'left' || x.direction === 'right' ? x.direction : null, staerke: x.severity === 'light' || x.severity === 'heavy' ? x.severity : null,
        ausfahrt: typeof x.exit === 'number' ? x.exit : null, text: String(x.instruction || '').slice(0, 200) });
    });
    if (s.summary) { meter += Number(s.summary.length) || 0; sek += Number(s.summary.duration) || 0; }
    const rund = (p) => ({ breite: Math.round(p.breite * 100000) / 100000, laenge: Math.round(p.laenge * 100000) / 100000 });
    (Array.isArray(s.spans) ? s.spans : []).forEach((sp) => {
      const p = sp && typeof sp.offset === 'number' ? pl[sp.offset] : null;
      if (!p) return;
      const kmh = sp.maxSpeed === 'unlimited' ? 0 : (Number(sp.maxSpeed) > 0 ? Math.round(Number(sp.maxSpeed) * 3.6) : null);
      if (kmh !== letztesTempo && tempo.length < MAX_TEMPO) { letztesTempo = kmh; tempo.push(Object.assign(rund(p), { kmh })); }
    });
    (Array.isArray(s.incidents) ? s.incidents : []).forEach((x, idx) => {
      if (!x || typeof x !== 'object' || stoerungen.length >= MAX_STOERUNGEN) return;
      const sp = (Array.isArray(s.spans) ? s.spans : []).find((y) => y && Array.isArray(y.incidents) && y.incidents.includes(idx) && pl[y.offset]);
      const d = x.description, text = String(d && typeof d === 'object' ? d.value || '' : d || '').slice(0, 200);
      const art = String(x.type || '').slice(0, 40);
      if (!sp || (!text && !art) || stoerungen.some((o) => o.text === text && o.art === art)) return;
      stoerungen.push(Object.assign(rund(pl[sp.offset]), { art, text, wichtig: x.criticality === 'critical' || x.criticality === 'major' }));
    });
    const notices = Array.isArray(s.notices) ? s.notices : [];
    const spans = Array.isArray(s.spans) ? s.spans : [];
    notices.forEach((n, idx) => {
      if (!n || typeof n !== 'object') return;
      const code = String(n.code || ''), stufe = n.severity === 'critical' ? 'kritisch' : 'hinweis';
      if (code === 'noRouteFound') return;
      let ort = null;
      for (const sp of spans) { if (Array.isArray(sp.notices) && sp.notices.includes(idx) && typeof sp.offset === 'number' && pl[sp.offset]) { ort = pl[sp.offset]; break; } }
      const schl = code + ':' + stufe + ':' + (ort ? ort.breite.toFixed(3) + ',' + ort.laenge.toFixed(3) : '');
      if (gesehen[schl]) return; gesehen[schl] = 1;
      const einzel = Array.isArray(n.details) ? n.details.map((d) => d && typeof d.cause === 'string' ? d.cause : '').filter(Boolean)[0] : '';
      warnungen.push({ code: code.slice(0, 60), stufe, titel: String(n.title || '').slice(0, 160), grund: String(einzel || '').slice(0, 200), ort });
    });
  }
  if (punkte.length < 2) throw new HttpFehler(502, 'Der Routen-Dienst hat keine Linie geliefert. Dieser Versuch wurde nicht gezählt.');
  const erg = { punkte: ausduennen(punkte, MAX_ROUTE_PUNKTE).map((p) => ({ breite: Math.round(p.breite * 100000) / 100000, laenge: Math.round(p.laenge * 100000) / 100000 })),
    laengeKm: Math.round(meter / 10) / 100, dauerMin: Math.round(sek / 60), warnungen: warnungen.slice(0, 30) };
  if (mitHinweisen) erg.hinweise = hinweise;
  if (tempo.some((t) => t.kmh !== null)) erg.tempo = tempo;
  if (stoerungen.length) erg.stoerungen = stoerungen;
  return erg;
}

/* Eine Route planen: Anmeldung, Stufe und Kontingent prüfen, zählen, HERE fragen. Schlägt HERE fehl oder gibt es keine Route, wird nicht gezählt. */
async function routePlanen(request, env, db, jetzt, optionen) {
  const a = await authentifizieren(request, db, jetzt);
  const b = await bodyLesen(request, 32 * 1024);
  const von = routePunkt(b.von, 'von'), nach = routePunkt(b.nach, 'nach');
  const via = (Array.isArray(b.via) ? b.via : []).slice(0, MAX_VIA).map((p, i) => routePunkt(p, 'via'));
  if (Array.isArray(b.via) && b.via.length > MAX_VIA) throw new HttpFehler(400, 'Es sind höchstens ' + MAX_VIA + ' Zwischenziele möglich.', { feld: 'via' });
  const fz = routeFahrzeug(b.fahrzeug);
  if (!a.datenraumId) throw new HttpFehler(400, 'Zu diesem Konto gehört noch kein Datenraum.');
  const st = await stufeVon(db, a.id, jetzt, false);
  const tarif = await charterTarif(db, a, b.freigabe, jetzt);
  const sonder = tarif && await sonderGenutzt(db, 'route', a.datenraumId, tarif.schluessel, 0) < CHARTER_ROUTEN ? tarif.schluessel : null;
  const zaehlt = st.zaehlt || st.id;
  if (!sonder && (!st.grenzen.online || st.grenzen.routen === 0)) throw new HttpFehler(402, 'Die Routenplanung gibt es ab der Stufe Mittel oder in der Testwoche. Deine Stufe ist ' + st.name + '.', { stufe: st.id });
  const schluessel = env && typeof env.HERE_SCHLUESSEL === 'string' ? env.HERE_SCHLUESSEL.trim() : '';
  if (schluessel.length < 8) throw new HttpFehler(503, 'Der Routen-Dienst ist im Konto-Dienst noch nicht eingetragen.');
  await bremsen(db, await schluesselFuer('rte', a.datenraumId), 20, 10 * MINUTE, jetzt, 'Es wurden zu viele Routen hintereinander geplant.');
  const genutzt = sonder ? await sonderGenutzt(db, 'route', a.datenraumId, sonder, 0) : await routenGenutzt(db, a.datenraumId, zaehlt, jetzt);
  const grenze = sonder ? CHARTER_ROUTEN : st.grenzen.routen;
  let extraGenommen = false;
  if (!sonder && st.grenzen.routen !== null && genutzt >= st.grenzen.routen) {
    extraGenommen = await routenExtraNehmen(db, a.id);
    if (!extraGenommen) throw new HttpFehler(402, 'Dein Kontingent ist aufgebraucht: ' + genutzt + ' von ' + st.grenzen.routen + ' geplanten Routen in den letzten 12 Monaten. Unter Konto kannst du 500 zusätzliche Routen kaufen.', { genutzt, grenze: st.grenzen.routen, stufe: st.id });
  }
  const nid = crypto.randomUUID();
  try {
    await db.prepare('INSERT INTO route_nutzung (id, datenraum_id, stufe, am, status) VALUES (?, ?, ?, ?, ?)').bind(nid, a.datenraumId, sonder || (extraGenommen ? 'extra' : zaehlt), jetzt, 'laeuft').run();
    if (!sonder && !extraGenommen && zaehlt === 'leiher') await leihZaehlen(db, a.id, nid, 'route', jetzt);
  } catch (e) { if (extraGenommen) await routenExtraZurueck(db, a.id); throw e; }
  async function zurueck() {
    try { await db.prepare('DELETE FROM route_nutzung WHERE id = ?').bind(nid).run(); await leihZaehlenZurueck(db, nid); } catch (e) { /* wird später aufgeräumt */ }
    if (extraGenommen) await routenExtraZurueck(db, a.id);
  }
  const pt = (p) => p.breite + ',' + p.laenge;
  const meiden = Object.keys(MEIDEN).concat(Object.keys(MEIDEN_ZONEN)).filter((k) => b.meiden && b.meiden[k] === true);
  const mitHinweisen = b.hinweise === true;
  const pkwGewuenscht = b.modus === 'pkw';
  const pkw = pkwGewuenscht && (fz.gesamtgewicht === null || fz.gesamtgewicht <= PKW_MAX_KG);
  const mitTempo = b.tempo === true, mitVerkehr = b.verkehr === true;
  const alternativen = b.alternativen === true ? MAX_ALTERNATIVEN : 0;
  function anfrageBauen(mode) {
    const q = ['transportMode=' + mode, 'origin=' + pt(von), 'destination=' + pt(nach), 'return=polyline,summary' + (mitHinweisen ? ',actions,instructions' : '') + (mitVerkehr ? ',incidents' : ''),
      'spans=notices' + (mitTempo ? ',maxSpeed' : '') + (mitVerkehr ? ',incidents' : ''), 'lang=' + (b.sprache === 'en' ? 'en-US' : 'de')];
    if (alternativen) q.push('alternatives=' + alternativen);
    via.forEach((p) => q.push('via=' + pt(p)));
    const merkmale = meiden.filter((k) => MEIDEN[k]).map((k) => MEIDEN[k]), zonen = meiden.filter((k) => MEIDEN_ZONEN[k]).map((k) => MEIDEN_ZONEN[k]);
    if (merkmale.length) q.push('avoid[features]=' + merkmale.join(','));
    if (zonen.length) q.push('avoid[zoneCategories]=' + zonen.join(','));
    if (fz.hoehe !== null) q.push('vehicle[height]=' + Math.round(fz.hoehe * 100));
    if (fz.breite !== null) q.push('vehicle[width]=' + Math.round(fz.breite * 100));
    if (fz.laenge !== null) q.push('vehicle[length]=' + Math.round(fz.laenge * 100));
    if (fz.gesamtgewicht !== null) q.push('vehicle[grossWeight]=' + Math.round(fz.gesamtgewicht));
    if (fz.achslast !== null) q.push('vehicle[weightPerAxle]=' + Math.round(fz.achslast));
    /* Im PKW-Modus nimmt HERE erst ab 2 Achsen. */
    if (fz.achsen !== null && (mode === 'truck' || fz.achsen >= 2)) q.push('vehicle[axleCount]=' + Math.round(fz.achsen));
    return q;
  }
  const holen = (optionen && optionen.fetch) || fetch;
  async function fragen(mode) {
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), ZEIT_HERE_MS) : null;
    try {
      const r = await holen(HERE_URL + '?' + anfrageBauen(mode).join('&') + '&apiKey=' + encodeURIComponent(schluessel), { method: 'GET', signal: ctl ? ctl.signal : undefined });
      return { r, text: await r.text() };
    } finally { if (timer) clearTimeout(timer); }
  }
  let r, text, modus = pkw ? 'pkw' : 'lkw';
  try {
    ({ r, text } = await fragen(pkw ? 'car' : 'truck'));
    /* Nimmt HERE eine Angabe im PKW-Modus nicht an, gilt wie bisher die LKW-Rechnung mit allen Maßen. */
    if (pkw && r.status === 400) { modus = 'lkw'; ({ r, text } = await fragen('truck')); }
  } catch (e) {
    await zurueck();
    throw new HttpFehler(502, 'Der Routen-Dienst hat nicht rechtzeitig geantwortet. Dieser Versuch wurde nicht gezählt.');
  }
  let j = null;
  try { j = JSON.parse(text); } catch (e) { j = null; }
  if (!r.ok || !j || typeof j !== 'object') {
    await zurueck();
    throw new HttpFehler(502, 'Der Routen-Dienst konnte die Route nicht berechnen (Antwort ' + (r && r.status) + '). Dieser Versuch wurde nicht gezählt.');
  }
  let erg;
  try { erg = routeAuswerten(j, mitHinweisen); } catch (e) { await zurueck(); throw e; }
  if (alternativen) {
    const weitere = [];
    for (const r2 of j.routes.slice(1, 1 + MAX_ALTERNATIVEN)) {
      try { weitere.push(routeAuswerten({ routes: [r2] }, mitHinweisen)); } catch (e) { /* diese Alternative fällt weg */ }
    }
    if (weitere.length) erg.alternativen = weitere;
  }
  erg.modus = modus;
  erg.meiden = meiden;
  await db.prepare('UPDATE route_nutzung SET status = ? WHERE id = ?').bind('ok', nid).run();
  const kontingent = { genutzt: extraGenommen ? genutzt : genutzt + 1, grenze, stufe: sonder ? 'chartertarif' : st.id };
  if (extraGenommen) kontingent.extraFrei = await routenExtraFrei(db, a.id);
  return { ok: true, route: erg, kontingent, fahrzeugAngaben: fz };
}

/* ---------- 15c: Live-Verkehr. Solange es keinen Preis gibt, nur für Admin und Entwickler. Die Prüfung zählt keine Route,
   erst das Übernehmen der Umfahrung zählt 1 Route (POST /route/verkehr/nehmen). ---------- */
async function verkehrDarf(db, a, jetzt) {
  if (await rolleVon(db, a.email)) return true;
  return (await stufeVon(db, a.id, jetzt, false)).id === 'entwickler';
}
async function routeVerkehr(request, env, db, jetzt, optionen) {
  const a = await authentifizieren(request, db, jetzt);
  const b = await bodyLesen(request, 32 * 1024);
  if (!(await verkehrDarf(db, a, jetzt))) throw new HttpFehler(403, 'Live-Verkehr ist noch nicht freigeschaltet.');
  const von = routePunkt(b.von, 'von'), nach = routePunkt(b.nach, 'nach');
  const via = (Array.isArray(b.via) ? b.via : []).slice(0, MAX_VIA).map((p) => routePunkt(p, 'via'));
  const bisher = (Array.isArray(b.bisher) ? b.bisher : []).slice(0, 8).map((p) => routePunkt(p, 'bisher'));
  const fz = routeFahrzeug(b.fahrzeug);
  const schluessel = env && typeof env.HERE_SCHLUESSEL === 'string' ? env.HERE_SCHLUESSEL.trim() : '';
  if (schluessel.length < 8) throw new HttpFehler(503, 'Der Routen-Dienst ist im Konto-Dienst noch nicht eingetragen.');
  await bremsen(db, 'verkehr:' + a.id, 30, 60 * MINUTE, jetzt, 'Der Verkehr wurde zu oft geprüft.');
  const pt = (p) => p.breite + ',' + p.laenge;
  const mode = b.modus === 'pkw' && (fz.gesamtgewicht === null || fz.gesamtgewicht <= PKW_MAX_KG) ? 'car' : 'truck';
  const holen = (optionen && optionen.fetch) || fetch;
  async function fragen(punkte) {
    const q = ['transportMode=' + mode, 'origin=' + pt(von), 'destination=' + pt(nach), 'return=polyline,summary,actions,instructions,incidents', 'spans=notices,maxSpeed,incidents', 'lang=' + (b.sprache === 'en' ? 'en-US' : 'de')];
    punkte.forEach((p) => q.push('via=' + p));
    const merkmale = Object.keys(MEIDEN).filter((k) => b.meiden && b.meiden[k] === true).map((k) => MEIDEN[k]);
    const zonen = Object.keys(MEIDEN_ZONEN).filter((k) => b.meiden && b.meiden[k] === true).map((k) => MEIDEN_ZONEN[k]);
    if (merkmale.length) q.push('avoid[features]=' + merkmale.join(','));
    if (zonen.length) q.push('avoid[zoneCategories]=' + zonen.join(','));
    if (fz.hoehe !== null) q.push('vehicle[height]=' + Math.round(fz.hoehe * 100));
    if (fz.breite !== null) q.push('vehicle[width]=' + Math.round(fz.breite * 100));
    if (fz.laenge !== null) q.push('vehicle[length]=' + Math.round(fz.laenge * 100));
    if (fz.gesamtgewicht !== null) q.push('vehicle[grossWeight]=' + Math.round(fz.gesamtgewicht));
    try {
      const r = await holen(HERE_URL + '?' + q.join('&') + '&apiKey=' + encodeURIComponent(schluessel), { method: 'GET' });
      return routeAuswerten(JSON.parse(await r.text()), true);
    } catch (e) { throw new HttpFehler(502, 'Der Verkehr konnte nicht geprüft werden.'); }
  }
  const stopps = via.map(pt);
  const beste = await fragen(stopps);
  /* Liegen die Punkte der bisherigen Route auf der besten, gibt es nichts anzubieten und keine zweite Abfrage. */
  const nahM = (p) => beste.punkte.some((q) => Math.abs(q.breite - p.breite) < 0.004 && Math.abs(q.laenge - p.laenge) < 0.006);
  if (!bisher.length || bisher.every(nahM)) return { ok: true, umfahrung: null, stoerungen: beste.stoerungen || [] };
  /* Die bisherige Route mit heutigem Verkehr: ihre Punkte als Durchfahrt. Mit Stopps bleibt deren Reihenfolge dem Vergleich überlassen. */
  const alt = await fragen(stopps.length ? stopps : bisher.map((p) => pt(p) + '!passThrough=true'));
  const schnellerMin = alt.dauerMin - beste.dauerMin;
  return { ok: true, umfahrung: schnellerMin >= 5 ? Object.assign({ schnellerMin }, beste) : null, stoerungen: alt.stoerungen || [] };
}
async function routeVerkehrNehmen(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  if (!(await verkehrDarf(db, a, jetzt))) throw new HttpFehler(403, 'Live-Verkehr ist noch nicht freigeschaltet.');
  if (!a.datenraumId) throw new HttpFehler(400, 'Zu diesem Konto gehört noch kein Datenraum.');
  const st = await stufeVon(db, a.id, jetzt, false), zaehlt = st.zaehlt || st.id;
  const genutzt = await routenGenutzt(db, a.datenraumId, zaehlt, jetzt), grenze = st.grenzen.routen;
  if (grenze !== null && genutzt >= grenze) throw new HttpFehler(402, 'Dein Kontingent ist aufgebraucht.');
  await db.prepare('INSERT INTO route_nutzung (id, datenraum_id, stufe, am, status) VALUES (?, ?, ?, ?, ?)').bind(crypto.randomUUID(), a.datenraumId, zaehlt, jetzt, 'ok').run();
  return { ok: true, kontingent: { genutzt: genutzt + 1, grenze, stufe: st.id } };
}

/* ---------- 13h: Alarm-Nachrichten an die angemeldeten Geräte (seit 2.0.120) ----------
   Ein Gerät (die Wache) meldet „Alarm“. Der Dienst schickt an alle ANDEREN Geräte des Kontos eine Push-Nachricht und an die E-Mail-Adresse des Kontos
   eine E-Mail. Der Text ist allgemein gehalten und enthält keine Position und keinen Fahrzeugnamen: Er geht über die Dienste von Google, Mozilla und Apple.
   Web-Push (Browser, Tablet): VAPID-Schlüssel (Geheimnisse VAPID_PRIVAT als JWK-Text und VAPID_OEFFENTLICH), Nachricht ohne Inhalt, die App holt den Text selbst.
   Android-Hülle: Firebase Cloud Messaging (Geheimnis FCM_KONTO = Dienstkonto-Schlüssel als JSON-Text). */

const PUSH_DIENSTE = ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'push.apple.com', 'notify.windows.com', 'push.services.mozilla.com'];
const ALARM_TEXT = { titel: 'MobiMory: Alarm', text: 'Eine deiner Wachen hat ausgelöst. Bitte MobiMory öffnen.' };
const TEST_TEXT = { titel: 'MobiMory: Test', text: 'Das ist eine Test-Nachricht. Es ist kein Alarm.' };

function pushZielOk(art, ziel) {
  if (typeof ziel !== 'string' || !ziel) return false;
  if (art === 'fcm') return /^[A-Za-z0-9_:\-.]{20,4096}$/.test(ziel);
  if (art !== 'web' || ziel.length > 1000) return false;
  let u;
  try { u = new URL(ziel); } catch (e) { return false; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
  return PUSH_DIENSTE.some((d) => u.hostname === d || u.hostname.endsWith('.' + d));
}

async function pushAnmelden(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const b = await bodyLesen(request);
  const geraet = typeof b.geraet === 'string' ? b.geraet : '';
  if (!/^[A-Za-z0-9_-]{4,64}$/.test(geraet)) throw new HttpFehler(400, 'Die Gerätekennung ist ungültig.', { feld: 'geraet' });
  if (!pushZielOk(b.art, b.ziel)) throw new HttpFehler(400, 'Diese Push-Adresse nimmt der Dienst nicht an.', { feld: 'ziel' });
  await db.prepare('INSERT INTO push_ziel (id, nutzer_id, geraet, art, ziel, erstellt_am) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(nutzer_id, geraet) DO UPDATE SET art = excluded.art, ziel = excluded.ziel, erstellt_am = excluded.erstellt_am')
    .bind('pz' + zuBase64Url(zufall(9)), a.id, geraet, b.art, b.ziel, jetzt).run();
  return { ok: true };
}

async function pushAbmelden(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const b = await bodyLesen(request);
  const geraet = typeof b.geraet === 'string' ? b.geraet : '';
  if (!/^[A-Za-z0-9_-]{4,64}$/.test(geraet)) throw new HttpFehler(400, 'Die Gerätekennung ist ungültig.', { feld: 'geraet' });
  await db.prepare('DELETE FROM push_ziel WHERE nutzer_id = ? AND geraet = ?').bind(a.id, geraet).run();
  return { ok: true };
}

async function pushSchluessel(request, env, db, jetzt) {
  await authentifizieren(request, db, jetzt);
  return { ok: true, vapid: env.VAPID_OEFFENTLICH || null, fcm: !!env.FCM_KONTO };
}

const textBytes = (t) => new TextEncoder().encode(t);

async function vapidKopf(env, endpoint, jetzt) {
  const jwk = JSON.parse(env.VAPID_PRIVAT);
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const kopf = zuBase64Url(textBytes(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const inhalt = zuBase64Url(textBytes(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(jetzt / 1000) + 12 * 3600, sub: 'mailto:' + (env.ABSENDER_ADRESSE || 'info@mobimory.com') })));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, textBytes(kopf + '.' + inhalt)));
  return 'vapid t=' + kopf + '.' + inhalt + '.' + zuBase64Url(sig) + ', k=' + env.VAPID_OEFFENTLICH;
}

async function webPushSenden(env, ziel, jetzt) {
  const r = await fetch(ziel, { method: 'POST', headers: { Authorization: await vapidKopf(env, ziel, jetzt), TTL: '3600', Urgency: 'high', 'Content-Length': '0' } });
  return { ok: r.status >= 200 && r.status < 300, weg: r.status === 404 || r.status === 410, status: r.status };
}

async function fcmToken(env, jetzt) {
  const k = JSON.parse(env.FCM_KONTO);
  const pem = String(k.private_key).replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, '');
  const key = await crypto.subtle.importKey('pkcs8', ausBase64Url(pem.replace(/\+/g, '-').replace(/\//g, '_')), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const jetztS = Math.floor(jetzt / 1000);
  const kopf = zuBase64Url(textBytes(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const inhalt = zuBase64Url(textBytes(JSON.stringify({ iss: k.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat: jetztS, exp: jetztS + 3000 })));
  const sig = zuBase64Url(new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, textBytes(kopf + '.' + inhalt))));
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=' + encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer') + '&assertion=' + kopf + '.' + inhalt + '.' + sig });
  if (!r.ok) throw new Error('FCM-Anmeldung abgelehnt');
  return { token: (await r.json()).access_token, projekt: k.project_id };
}

async function fcmSenden(env, t, ziel, text) {
  text = text || ALARM_TEXT;
  const r = await fetch('https://fcm.googleapis.com/v1/projects/' + encodeURIComponent(t.projekt) + '/messages:send', {
    method: 'POST', headers: { Authorization: 'Bearer ' + t.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { token: ziel, notification: { title: text.titel, body: text.text }, android: { priority: 'HIGH', notification: { channel_id: 'alarm' } }, data: { art: text === TEST_TEXT ? 'test' : (text.art || 'alarm') } } }) });
  return { ok: r.ok, weg: r.status === 404, status: r.status };
}

/* Seit 13u: Fahrzeug- und Gerätename für die Warnungen. Nur diese Felder, ohne Zeilenumbrüche, gekürzt; nie ein Standort. */
function wachNamen(roh) {
  const d = roh && typeof roh === 'object' && !Array.isArray(roh) ? roh : {};
  const t = (v) => typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) : '';
  return { fahrzeug: t(d.fahrzeug), kennung: t(d.kennung), boot: d.boot === true, geraet: t(d.geraet) };
}
function wachWer(n) {
  const teile = [];
  if (n.fahrzeug) teile.push((n.boot ? 'Boot' : 'Fahrzeug') + ' „' + n.fahrzeug + '“' + (n.kennung && n.kennung !== n.fahrzeug ? ' (' + n.kennung + ')' : ''));
  if (n.geraet) teile.push('Gerät „' + n.geraet + '“');
  return teile.join(', ');
}
const RICHTUNG_WORT = { N: 'Nord', NO: 'Nordost', O: 'Ost', SO: 'Südost', S: 'Süd', SW: 'Südwest', W: 'West', NW: 'Nordwest' };
function mitWer(text, n) {
  const wer = wachWer(n);
  return wer ? Object.assign({}, text, { text: wer + ': ' + text.text }) : text;
}

/* Schickt an alle Geräte des Kontos außer dem eigenen. */
async function nachrichtenSenden(env, db, a, eigenes, text, jetzt) {
  const r = await db.prepare('SELECT id, geraet, art, ziel FROM push_ziel WHERE nutzer_id = ?').bind(a.id).all();
  const ziele = ((r && r.results) || []).filter((z) => z.geraet !== eigenes);
  let gesendet = 0, fehler = 0, fcmT = null;
  const grund = [];
  for (const z of ziele) {
    try {
      let e;
      if (z.art === 'web' && env.VAPID_PRIVAT && env.VAPID_OEFFENTLICH) e = await webPushSenden(env, z.ziel, jetzt);
      else if (z.art === 'fcm' && env.FCM_KONTO) { if (!fcmT) fcmT = await fcmToken(env, jetzt); e = await fcmSenden(env, fcmT, z.ziel, text); }
      else { fehler++; grund.push(z.art + ': Schlüssel beim Dienst fehlt'); continue; }
      if (e.ok) gesendet++; else { fehler++; grund.push(z.art + ' ' + (e.status || '?')); }
      if (e.weg) await db.prepare('DELETE FROM push_ziel WHERE id = ?').bind(z.id).run();
    } catch (err) { fehler++; grund.push(z.art + ': ' + (z.art === 'fcm' && String(err && err.message).indexOf('FCM-Anmeldung') === 0 ? 'Anmeldung bei Google abgelehnt (FCM_KONTO prüfen)' : 'Fehler')); }
  }
  return { gesendet, fehler, grund, anzahl: ziele.length };
}

/* 2.0.173: englische Fassungen der Wache-Mails. */
function wachWerEn(n) {
  const teile = [];
  if (n.fahrzeug) teile.push((n.boot ? 'Boat' : 'Vehicle') + ' “' + n.fahrzeug + '”' + (n.kennung && n.kennung !== n.fahrzeug ? ' (' + n.kennung + ')' : ''));
  if (n.geraet) teile.push('Device “' + n.geraet + '”');
  return teile.join(', ');
}
function mitWerEn(text, n) { const wer = wachWerEn(n); return wer ? wer + ': ' + text : text; }
const RICHTUNG_EN = { N: 'north', NO: 'north-east', O: 'east', SO: 'south-east', S: 'south', SW: 'south-west', W: 'west', NW: 'north-west' };
const VON_WACHE_EN = '\n\nThis message comes from a watch in your MobiMory account.';
const VON_KONTO_EN = '\n\nThis message comes from your MobiMory account.';
const WACHE_EN = {
  strom: { betreff: 'MobiMory: charging power lost', text: 'The watch device has had no charging power for 2 minutes. It is running on its battery.' },
  akku: { betreff: 'MobiMory: watch device battery low', text: 'The watch device’s battery is at 30 % or less and is not being charged.' }
};
function alarmMailEn(b) {
  const wohin = typeof b.richtung === 'string' && Object.prototype.hasOwnProperty.call(RICHTUNG_EN, b.richtung) && Number.isFinite(b.abstand) && b.abstand >= 0 && b.abstand < 1e7
    ? 'is moving away towards ' + RICHTUNG_EN[b.richtung] + ', ' + Math.round(b.abstand) + ' m from the centre.' : '';
  return { betreff: 'MobiMory: alarm', text: mitWerEn(wohin || 'One of your watches has gone off. Please open MobiMory.', wachNamen(b.namen)) + VON_WACHE_EN };
}

async function alarmSenden(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const b = await bodyLesen(request);
  const eigenes = typeof b.geraet === 'string' && /^[A-Za-z0-9_-]{4,64}$/.test(b.geraet) ? b.geraet : '';
  await bremsen(db, 'alarm:' + a.id, 12, 10 * MINUTE, jetzt, 'Es wurden zu viele Alarme gesendet. Bitte warte einige Minuten.');
  const test = b.test === true;
  let text = ALARM_TEXT;
  if (!test) {
    const wer = wachWer(wachNamen(b.namen));
    const wohin = typeof b.richtung === 'string' && Object.prototype.hasOwnProperty.call(RICHTUNG_WORT, b.richtung) && Number.isFinite(b.abstand) && b.abstand >= 0 && b.abstand < 1e7
      ? 'entfernt sich Richtung ' + RICHTUNG_WORT[b.richtung] + ', ' + Math.round(b.abstand) + ' m vom Mittelpunkt.' : '';
    if (wer || wohin) text = Object.assign({}, ALARM_TEXT, { text: (wer ? wer + ': ' : '') + (wohin || ALARM_TEXT.text) });
  }
  const s = await nachrichtenSenden(env, db, a, eigenes, test ? TEST_TEXT : text, jetzt);
  const gesendet = s.gesendet, fehler = s.fehler, grund = s.grund, ziele = { length: s.anzahl };
  if (test) return { ok: true, push: gesendet, fehler, mail: false, ziele: ziele.length, grund };
  let mail = false;
  try {
    const m = await mailSenden(env, a.email, text.titel, text.text + '\n\nDiese Nachricht kommt von einer Wache in deinem MobiMory-Konto.', alarmMailEn(b));
    mail = !!m.gesendet;
  } catch (err) { mail = false; }
  return { ok: true, push: gesendet, fehler, mail, ziele: ziele.length, grund };
}

/* ---------- 13i: Fahrzeug wiederfinden (seit 2.0.132) ---------- */

const MAX_LAGE_BODY = 70 * 1024;
const MAX_LAGE_DATEN = 64 * 1024;
const LAGE_ZEIGEN = 2 * TAG;
const LAGE_BEHALTEN = 7 * TAG;

function lageKennung(b) {
  const geraet = typeof b.geraet === 'string' ? b.geraet : '';
  if (!/^[A-Za-z0-9_-]{4,64}$/.test(geraet)) throw new HttpFehler(400, 'Die Gerätekennung ist ungültig.', { feld: 'geraet' });
  if (!Number.isSafeInteger(b.alarmAm) || b.alarmAm <= 0) throw new HttpFehler(400, 'Die Zeit des Alarms fehlt.', { feld: 'alarmAm' });
  return { geraet, alarmAm: b.alarmAm };
}

async function lageAufraeumen(db, jetzt) {
  await db.prepare('DELETE FROM wache_lage WHERE am <= ?').bind(jetzt - LAGE_BEHALTEN).run();
}

/* Das wachende Gerät meldet seine Lage. Die Antwort „beendet“ sagt ihm, dass die Wache auf einem anderen Gerät beendet wurde. */
async function wachePosition(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const b = await bodyLesen(request, MAX_LAGE_BODY);
  const k = lageKennung(b);
  /* Nur verschlüsselte Blöcke („v1.“ und Base64): Positionen im Klartext nimmt der Dienst nicht an. */
  if (typeof b.daten !== 'string' || b.daten.length > MAX_LAGE_DATEN || !/^v1\.[A-Za-z0-9+/]+={0,2}$/.test(b.daten)) throw new HttpFehler(400, 'Die Positionsdaten sind ungültig.', { feld: 'daten' });
  await bremsen(db, 'lage:' + a.id, 120, 10 * MINUTE, jetzt, 'Es wurden zu viele Positionen gesendet.');
  await lageAufraeumen(db, jetzt);
  const alt = await db.prepare('SELECT alarm_am, seit, beendet FROM wache_lage WHERE nutzer_id = ? AND geraet = ?').bind(a.id, k.geraet).first();
  const selber = !!alt && alt.alarm_am === k.alarmAm;
  if (selber && alt.beendet) return { ok: true, beendet: true };
  await db.prepare('INSERT INTO wache_lage (nutzer_id, geraet, alarm_am, daten, seit, am, beendet) VALUES (?, ?, ?, ?, ?, ?, 0) ON CONFLICT(nutzer_id, geraet) DO UPDATE SET alarm_am = excluded.alarm_am, daten = excluded.daten, seit = excluded.seit, am = excluded.am, beendet = 0')
    .bind(a.id, k.geraet, k.alarmAm, b.daten, selber ? alt.seit : jetzt, jetzt).run();
  return { ok: true, beendet: false };
}

/* 15c: „Wo ist es?“ ohne Alarm. Dieselbe Zeile wie beim Alarm, aber alarm_am ist der negative Beginn der Wache. So sehen ältere App-Stände
   (GET /wache/lage) nie einen Alarm, der keiner ist. Ein laufender Alarm wird nicht überschrieben. */
async function wacheOrt(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const b = await bodyLesen(request, MAX_LAGE_BODY);
  const k = lageKennung({ geraet: b.geraet, alarmAm: b.seit });
  if (typeof b.daten !== 'string' || b.daten.length > MAX_LAGE_DATEN || !/^v1\.[A-Za-z0-9+/]+={0,2}$/.test(b.daten)) throw new HttpFehler(400, 'Die Positionsdaten sind ungültig.', { feld: 'daten' });
  await bremsen(db, 'lage:' + a.id, 120, 10 * MINUTE, jetzt, 'Es wurden zu viele Positionen gesendet.');
  await lageAufraeumen(db, jetzt);
  const alt = await db.prepare('SELECT alarm_am, seit, beendet FROM wache_lage WHERE nutzer_id = ? AND geraet = ?').bind(a.id, k.geraet).first();
  if (alt && alt.alarm_am === -k.alarmAm && alt.beendet) return { ok: true, beendet: true };
  if (alt && alt.alarm_am > 0 && !alt.beendet) return { ok: true, beendet: false };
  await db.prepare('INSERT INTO wache_lage (nutzer_id, geraet, alarm_am, daten, seit, am, beendet) VALUES (?, ?, ?, ?, ?, ?, 0) ON CONFLICT(nutzer_id, geraet) DO UPDATE SET alarm_am = excluded.alarm_am, daten = excluded.daten, seit = excluded.seit, am = excluded.am, beendet = 0')
    .bind(a.id, k.geraet, -k.alarmAm, b.daten, jetzt, jetzt).run();
  return { ok: true, beendet: false };
}
async function wacheOrte(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const r = await db.prepare('SELECT geraet, alarm_am, daten, seit, am FROM wache_lage WHERE nutzer_id = ? AND beendet = 0 AND alarm_am < 0 AND am > ? ORDER BY am DESC').bind(a.id, jetzt - LAGE_ZEIGEN).all();
  return { ok: true, jetzt, orte: ((r && r.results) || []).map((z) => ({ geraet: z.geraet, wacheSeit: -z.alarm_am, daten: z.daten, am: z.am })) };
}

/* Die laufenden Alarme des Kontos mit ihrer letzten Meldung. „jetzt“ ist die Uhr des Dienstes, damit das Alter unabhängig von der Uhr des Handys stimmt. */
async function wacheLage(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const r = await db.prepare('SELECT geraet, alarm_am, daten, seit, am FROM wache_lage WHERE nutzer_id = ? AND beendet = 0 AND alarm_am > 0 AND am > ? ORDER BY am DESC').bind(a.id, jetzt - LAGE_ZEIGEN).all();
  return { ok: true, jetzt, lagen: ((r && r.results) || []).map((z) => ({ geraet: z.geraet, alarmAm: z.alarm_am, daten: z.daten, seit: z.seit, am: z.am })) };
}

/* Beenden, vom Handy oder vom wachenden Gerät selbst. Die Positionen werden sofort geleert; die Zeile bleibt, damit das Gerät das Ende noch erfährt. */
async function wacheEnde(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const k = lageKennung(await bodyLesen(request));
  await db.prepare('INSERT INTO wache_lage (nutzer_id, geraet, alarm_am, daten, seit, am, beendet) VALUES (?, ?, ?, ?, ?, ?, 1) ON CONFLICT(nutzer_id, geraet) DO UPDATE SET alarm_am = excluded.alarm_am, daten = excluded.daten, am = excluded.am, beendet = 1')
    .bind(a.id, k.geraet, k.alarmAm, '', jetzt, jetzt).run();
  try { await db.prepare('UPDATE wache_leben SET beendet = 1 WHERE nutzer_id = ? AND geraet = ?').bind(a.id, k.geraet).run(); } catch (e) { if (!fehltTabelle(e)) throw e; }
  await namenSetzen(db, a.id, k.geraet, null);
  return { ok: true };
}

/* Seit 13u. Fehlt die Spalte noch (13u.sql) oder die Tabelle, läuft alles andere weiter, nur ohne Namen. */
function fehltNamen(e) { return fehltTabelle(e) || /no such column|has no column/i.test(String(e && e.message || e)); }
async function namenSetzen(db, nutzerId, geraet, namen) {
  try { await db.prepare('UPDATE wache_leben SET namen = ? WHERE nutzer_id = ? AND geraet = ?').bind(namen, nutzerId, geraet).run(); } catch (e) { if (!fehltNamen(e)) throw e; }
}

/* Beenden von einem anderen Gerät aus: Wache abmelden, dann allen anderen Geräten und per E-Mail sagen, dass und von wo aus. */
async function wacheFernende(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const b = await bodyLesen(request);
  const kennungOk = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{4,64}$/.test(v);
  if (!kennungOk(b.geraet) || !kennungOk(b.von) || b.geraet === b.von) throw new HttpFehler(400, 'Die Gerätekennung ist ungültig.', { feld: 'geraet' });
  const seit = Number.isSafeInteger(b.seit) && b.seit > 0 ? b.seit : null;
  const alarmAm = Number.isSafeInteger(b.alarmAm) && b.alarmAm > 0 ? b.alarmAm : null;
  if (seit === null && alarmAm === null) throw new HttpFehler(400, 'Der Beginn der Wache fehlt.', { feld: 'seit' });
  await bremsen(db, 'fernende:' + a.id, 12, 10 * MINUTE, jetzt, 'Es wurde zu oft beendet. Bitte warte einige Minuten.');
  if (alarmAm !== null) {
    await db.prepare("INSERT INTO wache_lage (nutzer_id, geraet, alarm_am, daten, seit, am, beendet) VALUES (?, ?, ?, '', ?, ?, 1) ON CONFLICT(nutzer_id, geraet) DO UPDATE SET alarm_am = excluded.alarm_am, daten = '', am = excluded.am, beendet = 1")
      .bind(a.id, b.geraet, alarmAm, jetzt, jetzt).run();
  }
  if (seit !== null) {
    await db.prepare("UPDATE wache_lage SET beendet = 1, daten = '', am = ? WHERE nutzer_id = ? AND geraet = ? AND alarm_am = ?").bind(jetzt, a.id, b.geraet, -seit).run();
    await db.prepare('INSERT INTO wache_leben (nutzer_id, geraet, wache_seit, am, gewarnt, beendet) VALUES (?, ?, ?, ?, 0, 1) ON CONFLICT(nutzer_id, geraet) DO UPDATE SET wache_seit = excluded.wache_seit, am = excluded.am, beendet = 1 WHERE wache_leben.wache_seit <= excluded.wache_seit')
      .bind(a.id, b.geraet, seit, jetzt).run();
  } else {
    await db.prepare('UPDATE wache_leben SET beendet = 1 WHERE nutzer_id = ? AND geraet = ?').bind(a.id, b.geraet).run();
  }
  await namenSetzen(db, a.id, b.geraet, null);
  const wer = wachNamen(b.namen), von = wachNamen({ geraet: b.vonName }).geraet;
  const satz = 'Die Wache wurde ' + (von ? 'von Gerät „' + von + '“' : 'von einem anderen Gerät') + ' aus beendet.';
  const text = mitWer({ art: 'beendet', titel: 'MobiMory: Wache beendet', text: satz }, wer);
  const s = await nachrichtenSenden(env, db, a, b.von, text, jetzt);
  let mail = false;
  const en = { betreff: 'MobiMory: watch ended', text: mitWerEn('The watch was ended from ' + (von ? 'device “' + von + '”.' : 'another device.'), wer) + VON_KONTO_EN };
  try { mail = !!(await mailSenden(env, a.email, text.titel, text.text + '\n\nDiese Nachricht kommt von deinem MobiMory-Konto.', en)).gesendet; } catch (err) { mail = false; }
  return { ok: true, push: s.gesendet, fehler: s.fehler, mail };
}

/* ---------- 13t: Wachgerät verstummt, Ladestrom weg, Akku niedrig (seit 2.0.148) ----------
 * Bei laufender Wache mit Haken meldet sich das Gerät alle 5 Minuten (Lebenszeichen, ohne Position). Bleibt es 15 Minuten aus, schickt der
 * Auslöser einmal Push an die anderen Geräte und eine E-Mail. Tabelle wache_leben (13t.sql). wache_seit ist die Startzeit der Wache nach der Uhr
 * des Geräts: Sie trennt eine beendete Wache von der nächsten. */
export const LEBEN_STILL = 15 * MINUTE;
const LEBEN_BEHALTEN = 7 * TAG;
const VERSTUMMT_TEXT = { art: 'verstummt', titel: 'MobiMory: Wachgerät meldet sich nicht', text: 'Ein Gerät mit laufender Wache hat sich seit 15 Minuten nicht gemeldet. Bitte nach Fahrzeug und Gerät sehen.' };
export const WACHE_MELDUNGEN = {
  strom_weg: { art: 'strom', titel: 'MobiMory: Ladestrom weg', text: 'Das Wachgerät bekommt seit 2 Minuten keinen Ladestrom. Es läuft auf seinem Akku.' },
  akku_niedrig: { art: 'akku', titel: 'MobiMory: Akku des Wachgeräts niedrig', text: 'Der Akku des Wachgeräts hat nur noch 30 % oder weniger und wird nicht geladen.' }
};

function lebenKennung(b) {
  const geraet = typeof b.geraet === 'string' ? b.geraet : '';
  if (!/^[A-Za-z0-9_-]{4,64}$/.test(geraet)) throw new HttpFehler(400, 'Die Gerätekennung ist ungültig.', { feld: 'geraet' });
  if (!Number.isSafeInteger(b.seit) || b.seit <= 0) throw new HttpFehler(400, 'Der Beginn der Wache fehlt.', { feld: 'seit' });
  return { geraet, seit: b.seit };
}

async function wacheLebt(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const b = await bodyLesen(request);
  const k = lebenKennung(b);
  await bremsen(db, 'lebt:' + a.id, 120, 10 * MINUTE, jetzt, 'Es wurden zu viele Lebenszeichen gesendet.');
  const alt = await db.prepare('SELECT wache_seit, beendet FROM wache_leben WHERE nutzer_id = ? AND geraet = ?').bind(a.id, k.geraet).first();
  if (alt && alt.beendet && alt.wache_seit >= k.seit) return { ok: true, beendet: true };
  if (alt && alt.wache_seit > k.seit) return { ok: true, beendet: false };
  await db.prepare('INSERT INTO wache_leben (nutzer_id, geraet, wache_seit, am, gewarnt, beendet) VALUES (?, ?, ?, ?, 0, 0) ON CONFLICT(nutzer_id, geraet) DO UPDATE SET wache_seit = excluded.wache_seit, am = excluded.am, gewarnt = 0, beendet = 0')
    .bind(a.id, k.geraet, k.seit, jetzt).run();
  const namen = wachNamen(b.namen);
  await namenSetzen(db, a.id, k.geraet, wachWer(namen) ? JSON.stringify(namen) : null);
  return { ok: true, beendet: false };
}

/* Abmelden: Die Wache mit diesem Beginn (oder eine frühere) ist beendet, es kommt keine Warnung mehr. */
async function wacheAb(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const k = lebenKennung(await bodyLesen(request));
  await db.prepare('INSERT INTO wache_leben (nutzer_id, geraet, wache_seit, am, gewarnt, beendet) VALUES (?, ?, ?, ?, 0, 1) ON CONFLICT(nutzer_id, geraet) DO UPDATE SET wache_seit = excluded.wache_seit, am = excluded.am, beendet = 1 WHERE wache_leben.wache_seit <= excluded.wache_seit')
    .bind(a.id, k.geraet, k.seit, jetzt).run();
  try { await db.prepare('UPDATE wache_leben SET namen = NULL WHERE nutzer_id = ? AND geraet = ? AND beendet = 1').bind(a.id, k.geraet).run(); } catch (e) { if (!fehltNamen(e)) throw e; }
  return { ok: true };
}

async function wacheMeldung(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const b = await bodyLesen(request);
  const eigenes = typeof b.geraet === 'string' && /^[A-Za-z0-9_-]{4,64}$/.test(b.geraet) ? b.geraet : '';
  const text = typeof b.art === 'string' && Object.prototype.hasOwnProperty.call(WACHE_MELDUNGEN, b.art) ? WACHE_MELDUNGEN[b.art] : null;
  if (!text) throw new HttpFehler(400, 'Diese Meldung kennt der Dienst nicht.', { feld: 'art' });
  await bremsen(db, 'meldung:' + a.id, 12, 10 * MINUTE, jetzt, 'Es wurden zu viele Meldungen gesendet. Bitte warte einige Minuten.');
  const voll = mitWer(text, wachNamen(b.namen));
  const s = await nachrichtenSenden(env, db, a, eigenes, voll, jetzt);
  let mail = false;
  const e = WACHE_EN[text.art];
  const en = e ? { betreff: e.betreff, text: mitWerEn(e.text, wachNamen(b.namen)) + VON_WACHE_EN } : null;
  try { mail = !!(await mailSenden(env, a.email, voll.titel, voll.text + '\n\nDiese Nachricht kommt von einer Wache in deinem MobiMory-Konto.', en)).gesendet; } catch (err) { mail = false; }
  return { ok: true, push: s.gesendet, fehler: s.fehler, mail };
}

/* Läuft mit dem Auslöser (alle 5 Minuten). Je Ausfall genau eine Warnung. Geht gar nichts hinaus, versucht es der nächste Lauf noch einmal. */
export async function stillePruefen(env, db, jetzt) {
  const ergebnis = { gewarnt: 0, fehler: 0 };
  let zeilen;
  try {
    await db.prepare('DELETE FROM wache_leben WHERE am <= ?').bind(jetzt - LEBEN_BEHALTEN).run();
    zeilen = (await db.prepare('SELECT w.nutzer_id AS nutzer_id, w.geraet AS geraet, w.am AS am, n.email AS email FROM wache_leben w JOIN nutzer n ON n.id = w.nutzer_id WHERE w.beendet = 0 AND w.gewarnt = 0 AND w.am <= ? ORDER BY w.am LIMIT 50').bind(jetzt - LEBEN_STILL).all()).results || [];
  } catch (e) { if (fehltTabelle(e)) return ergebnis; throw e; }
  for (const z of zeilen) {
    try {
      await db.prepare('UPDATE wache_leben SET gewarnt = 1 WHERE nutzer_id = ? AND geraet = ? AND am = ?').bind(z.nutzer_id, z.geraet, z.am).run();
      let push = 0, mail = false, namen = null;
      try { const n = await db.prepare('SELECT namen FROM wache_leben WHERE nutzer_id = ? AND geraet = ?').bind(z.nutzer_id, z.geraet).first(); namen = n && n.namen ? JSON.parse(n.namen) : null; } catch (e) { namen = null; }
      const text = mitWer(VERSTUMMT_TEXT, wachNamen(namen));
      try { push = (await nachrichtenSenden(env, db, { id: z.nutzer_id }, z.geraet, text, jetzt)).gesendet; } catch (e) { push = 0; }
      const zeit = new Date(z.am).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
      try { mail = !!(await mailSenden(env, z.email, text.titel, text.text + '\n\nLetztes Lebenszeichen: ' + zeit + ' Uhr (deutsche Zeit).\nMögliche Gründe: Gerät aus oder Akku leer, kein Mobilfunk, App beendet.\n\nDiese Nachricht kommt von deinem MobiMory-Konto.', {
        betreff: 'MobiMory: watch device not reporting',
        text: mitWerEn('A device with a running watch has not reported for 15 minutes. Please check the vehicle and the device.', wachNamen(namen)) + '\n\nLast sign of life: '
          + new Date(z.am).toLocaleString('en-GB', { timeZone: 'Europe/Berlin', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
          + ' (German time).\nPossible reasons: device off or battery empty, no mobile network, app closed.' + VON_KONTO_EN
      })).gesendet; } catch (e) { mail = false; }
      if (push || mail) ergebnis.gewarnt += 1;
      else {
        ergebnis.fehler += 1;
        await db.prepare('UPDATE wache_leben SET gewarnt = 0 WHERE nutzer_id = ? AND geraet = ? AND am = ?').bind(z.nutzer_id, z.geraet, z.am).run();
      }
    } catch (e) { ergebnis.fehler += 1; }
  }
  return ergebnis;
}

/* ---------- 13j: Person über Bord an die anderen Geräte (seit 2.0.134) ---------- */

const MOB_ZEIGEN = 12 * 60 * MINUTE;
const MOB_BEHALTEN = 2 * TAG;
const MOB_TEXT = { titel: 'MobiMory: Person über Bord', text: 'Bitte MobiMory sofort öffnen und den Notruf absetzen.', art: 'mob' };

function mobKennung(b) {
  const kennung = typeof b.kennung === 'string' ? b.kennung : '';
  if (!/^[A-Za-z0-9_-]{4,80}$/.test(kennung)) throw new HttpFehler(400, 'Die Kennung des Manövers ist ungültig.', { feld: 'kennung' });
  return kennung;
}

/* Nur diese Felder werden angenommen. */
function mobDaten(roh) {
  const d = roh && typeof roh === 'object' ? roh : {};
  const t = (v) => typeof v === 'string' ? v.trim().slice(0, 80) : '';
  const z = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : null;
  return { art: t(d.art), name: t(d.name), rufzeichen: t(d.rufzeichen), mmsi: t(d.mmsi), atis: t(d.atis), ms: z(d.ms, 0, 1e14),
    breite: z(d.breite, -90, 90), laenge: z(d.laenge, -180, 180), personen: z(d.personen, 0, 999), uebung: d.uebung === true };
}

async function mobAufraeumen(db, jetzt) {
  await db.prepare('DELETE FROM mob_lage WHERE am <= ?').bind(jetzt - MOB_BEHALTEN).run();
}

/* Das auslösende Gerät meldet „Person über Bord“. Nur die erste Meldung eines Manövers verschickt Nachrichten, Wiederholungen aktualisieren die Angaben. */
async function mobMelden(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const b = await bodyLesen(request);
  const kennung = mobKennung(b);
  const geraet = typeof b.geraet === 'string' && /^[A-Za-z0-9_-]{4,64}$/.test(b.geraet) ? b.geraet : '';
  if (!geraet) throw new HttpFehler(400, 'Die Gerätekennung ist ungültig.', { feld: 'geraet' });
  await bremsen(db, 'mob:' + a.id, 60, 10 * MINUTE, jetzt, 'Es wurden zu viele Alarme gesendet. Bitte warte einige Minuten.');
  await mobAufraeumen(db, jetzt);
  const daten = JSON.stringify(mobDaten(b.daten));
  const neu = await db.prepare('INSERT OR IGNORE INTO mob_lage (nutzer_id, kennung, geraet, daten, seit, am, abgesetzt_am, beendet) VALUES (?, ?, ?, ?, ?, ?, NULL, 0)')
    .bind(a.id, kennung, geraet, daten, jetzt, jetzt).run();
  if (!(neu.meta && neu.meta.changes)) {
    /* Seit 13k: Eine Zeile ohne Angaben stammt vom Vermerk „abgesetzt“ eines anderen Geräts. Dann ist dies die erste Meldung des Alarms. */
    const alt = await db.prepare('SELECT daten, beendet FROM mob_lage WHERE nutzer_id = ? AND kennung = ?').bind(a.id, kennung).first();
    await db.prepare('UPDATE mob_lage SET daten = ?, am = ? WHERE nutzer_id = ? AND kennung = ? AND beendet = 0').bind(daten, jetzt, a.id, kennung).run();
    if (!alt || alt.daten || alt.beendet) return { ok: true, neu: false };
  }
  const s = await nachrichtenSenden(env, db, a, geraet, MOB_TEXT, jetzt);
  let mail = false;
  try {
    const m = await mailSenden(env, a.email, MOB_TEXT.titel, MOB_TEXT.text + '\n\nDiese Nachricht kommt von „Person über Bord“ in deinem MobiMory-Konto.',
      { betreff: 'MobiMory: person overboard', text: 'Please open MobiMory immediately and send the distress call.\n\nThis message comes from “Person overboard” in your MobiMory account.' });
    mail = !!m.gesendet;
  } catch (err) { mail = false; }
  return { ok: true, neu: true, push: s.gesendet, fehler: s.fehler, mail };
}

async function mobLage(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const r = await db.prepare('SELECT kennung, geraet, daten, seit, abgesetzt_am, beendet FROM mob_lage WHERE nutzer_id = ? AND am > ? ORDER BY seit DESC').bind(a.id, jetzt - MOB_ZEIGEN).all();
  return { ok: true, jetzt, lagen: ((r && r.results) || []).map((z) => {
    let daten = null;
    try { daten = z.daten ? JSON.parse(z.daten) : null; } catch (e) { daten = null; }
    return { kennung: z.kennung, geraet: z.geraet, daten, seit: z.seit, abgesetztAm: z.abgesetzt_am || null, beendet: !!z.beendet };
  }) };
}

/* „Notruf abgesetzt“ von einem anderen Gerät. Die erste Zeit bleibt.
   Seit 13k: um = Uhrzeit vom Gerät (höchstens zwei Tage alt), sonst gilt die Uhr des Dienstes. Kennt der Dienst den Alarm noch nicht
   (ohne Internet über den QR-Code weitergegeben), legt er ihn mit der Kennung des auslösenden Geräts ohne Angaben an, damit dieses den Vermerk abholt. */
async function mobAbgesetzt(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const b = await bodyLesen(request);
  const kennung = mobKennung(b);
  const um = Number.isInteger(b.um) && b.um > jetzt - MOB_BEHALTEN && b.um <= jetzt + 5 * MINUTE ? b.um : jetzt;
  const geraet = typeof b.geraet === 'string' && /^[A-Za-z0-9_-]{4,64}$/.test(b.geraet) ? b.geraet : '';
  if (geraet) {
    await bremsen(db, 'mob:' + a.id, 60, 10 * MINUTE, jetzt, 'Es wurden zu viele Alarme gesendet. Bitte warte einige Minuten.');
    await db.prepare("INSERT OR IGNORE INTO mob_lage (nutzer_id, kennung, geraet, daten, seit, am, abgesetzt_am, beendet) VALUES (?, ?, ?, '', ?, ?, NULL, 0)")
      .bind(a.id, kennung, geraet, jetzt, jetzt).run();
  }
  await db.prepare('UPDATE mob_lage SET abgesetzt_am = COALESCE(abgesetzt_am, ?) WHERE nutzer_id = ? AND kennung = ?').bind(um, a.id, kennung).run();
  const z = await db.prepare('SELECT abgesetzt_am FROM mob_lage WHERE nutzer_id = ? AND kennung = ?').bind(a.id, kennung).first();
  if (!z) throw new HttpFehler(409, 'Dieser Alarm ist beim Dienst nicht (mehr) vorhanden.');
  return { ok: true, abgesetztAm: z.abgesetzt_am };
}

async function mobBeenden(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const kennung = mobKennung(await bodyLesen(request));
  await db.prepare("UPDATE mob_lage SET beendet = 1, daten = '' WHERE nutzer_id = ? AND kennung = ?").bind(a.id, kennung).run();
  return { ok: true };
}

/* ---------- 13g: Lesedienst für Smart Capture (seit 2.0.98) ---------- */

/* Festlegung des Nutzers (16.11.2026): Smart Capture liest das Foto beim Google-Dienst (Cloud Vision, EU-Adresse). Nur für Konten mit bezahlter Stufe
   (Mittel 50, Voll 100 Scans pro Konto und Monat; ein Foto = ein Scan, Vorder- und Rückseite zählen als zwei). Ein ermäßigter oder geschenkter Preis ändert
   die Grenze nicht, sie richtet sich nur nach der Stufe. Der Dienst speichert weder das Foto noch den Text, er zählt nur (Tabelle lese_nutzung).
   Der Zugangsschlüssel steht nur als Secret GOOGLE_VISION_KEY im Worker. Der Monat ist der Kalendermonat nach UTC. */
const VISION_URL = 'https://eu-vision.googleapis.com/v1/images:annotate';
const ZEIT_VISION_MS = 40 * 1000;
const MAX_LESEN_BILD = 3 * 1024 * 1024;         /* Zeichen der Base64-Schrift, rund 2,2 MB Bild */
const MAX_LESEN_WOERTER = 3000;
const MAX_LESEN_TEXT = 30000;

function monatVon(jetzt) { const d = new Date(jetzt); return { anfang: Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1), name: d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') }; }

/* Wie viele Scans in diesem Monat gezählt sind (laufende und gelungene). Fehlt die Tabelle noch, ist es null. */
async function lesenGenutzt(db, dr, jetzt, stufeId) {
  try {
    /* Die Testwoche zählt über die ganze Woche (nur Scans, die in der Testwoche gemacht wurden), alle anderen Stufen je Kalendermonat. */
    const z = stufeId === 'test'
      ? await db.prepare('SELECT COUNT(*) AS n FROM lese_nutzung WHERE datenraum_id = ? AND stufe = ? AND status IN (?, ?)').bind(dr, 'test', 'laeuft', 'ok').first()
      : await db.prepare('SELECT COUNT(*) AS n FROM lese_nutzung WHERE datenraum_id = ? AND am >= ? AND status IN (?, ?)').bind(dr, monatVon(jetzt).anfang, 'laeuft', 'ok').first();
    return z ? z.n : 0;
  } catch (e) { if (fehltTabelle(e)) return 0; throw e; }
}

function bildPruefen(roh) {
  const b = typeof roh === 'string' ? roh.replace(/^data:[^,]*,/, '').replace(/\s+/g, '') : '';
  if (!b || b.length < 100) throw new HttpFehler(400, 'Es wurde kein Bild mitgeschickt.', { feld: 'bild' });
  if (b.length > MAX_LESEN_BILD) throw new HttpFehler(413, 'Das Bild ist zu groß.', { feld: 'bild' });
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b)) throw new HttpFehler(400, 'Das Bild ist nicht lesbar.', { feld: 'bild' });
  const kopf = b.slice(0, 8);
  /* JPEG beginnt mit FF D8 FF (Base64 „/9j/“), PNG mit 89 50 4E 47 (Base64 „iVBOR“) */
  if (!/^\/9j\//.test(kopf) && !/^iVBOR/.test(kopf)) throw new HttpFehler(400, 'Das Bild muss ein JPEG oder PNG sein.', { feld: 'bild' });
  return b;
}

/* Die Antwort von Google auf das Wesentliche kürzen: Wörter mit den vier Eckpunkten (x0,y0,x1,y1,x2,y2,x3,y3), Sicherheit 0 bis 100 und „Zeilenende“. */
export function visionAuswerten(j) {
  const r = j && Array.isArray(j.responses) ? j.responses[0] : null;
  if (!r || typeof r !== 'object') throw new HttpFehler(502, 'Der Lesedienst hat keine lesbare Antwort geschickt. Dieser Versuch wurde nicht gezählt.');
  if (r.error) throw new HttpFehler(502, 'Der Lesedienst konnte das Foto nicht lesen. Dieser Versuch wurde nicht gezählt.');
  const fa = r.fullTextAnnotation;
  const seite = fa && Array.isArray(fa.pages) ? fa.pages[0] : null;
  const woerter = [];
  let breite = 0, hoehe = 0;
  if (seite) {
    breite = Math.round(Number(seite.width) || 0); hoehe = Math.round(Number(seite.height) || 0);
    for (const bl of seite.blocks || []) for (const pa of bl.paragraphs || []) for (const wo of pa.words || []) {
      if (woerter.length >= MAX_LESEN_WOERTER) break;
      const sy = wo.symbols || [];
      const t = sy.map((x) => String(x.text || '')).join('').trim();
      if (!t) continue;
      const vs = wo.boundingBox && Array.isArray(wo.boundingBox.vertices) ? wo.boundingBox.vertices : [];
      if (vs.length < 4) continue;
      const v = [];
      for (let i = 0; i < 4; i++) { v.push(Math.round(Number(vs[i].x) || 0), Math.round(Number(vs[i].y) || 0)); }
      const letzte = sy.length ? sy[sy.length - 1] : null;
      const br = letzte && letzte.property && letzte.property.detectedBreak ? letzte.property.detectedBreak.type : '';
      const k = typeof wo.confidence === 'number' ? Math.max(0, Math.min(100, Math.round(wo.confidence * 100))) : 50;
      woerter.push({ t: t.slice(0, 80), v, k, e: br === 'EOL_SURE_SPACE' || br === 'LINE_BREAK' ? 1 : 0 });
    }
  }
  return { text: fa && typeof fa.text === 'string' ? fa.text.slice(0, MAX_LESEN_TEXT) : '', breite, hoehe, woerter };
}

async function lesenSenden(request, env, db, jetzt, optionen) {
  const a = await authentifizieren(request, db, jetzt);
  const b = await bodyLesen(request, MAX_LESEN_BILD + 4096);
  if (b.zustimmung !== true) throw new HttpFehler(400, 'Ohne deine Zustimmung wird kein Foto zum Lesen gesendet.', { feld: 'zustimmung' });
  const bild = bildPruefen(b.bild);
  if (!a.datenraumId) throw new HttpFehler(400, 'Zu diesem Konto gehört noch kein Datenraum.');
  const st = await stufeVon(db, a.id, jetzt, false);
  const grenze = st.grenzen.scans;
  if (grenze === 0) throw new HttpFehler(402, 'Smart Capture gibt es mit der Stufe Mittel oder Voll. Deine Stufe ist ' + st.name + '.', { stufe: st.id, grund: 'stufe' });
  const schluessel = env && typeof env.GOOGLE_VISION_KEY === 'string' ? env.GOOGLE_VISION_KEY.trim() : '';
  if (schluessel.length < 8) throw new HttpFehler(503, 'Der Lesedienst ist im Konto-Dienst noch nicht eingetragen.');
  await bremsen(db, await schluesselFuer('les', a.datenraumId), 20, 10 * MINUTE, jetzt, 'Es wurden zu viele Fotos hintereinander gesendet.');
  const monat = monatVon(jetzt);
  const genutzt = await lesenGenutzt(db, a.datenraumId, jetzt, st.id);
  if (grenze !== null && genutzt >= grenze) {
    throw new HttpFehler(402, st.id === 'test' ? 'Deine Scans der Testwoche sind aufgebraucht: ' + genutzt + ' von ' + grenze + '. Mit Mittel oder Voll gibt es jeden Monat neue Scans. Bis dahin kannst du die Erkennung auf dem Gerät nehmen.' : 'Dein Kontingent für diesen Monat ist aufgebraucht: ' + genutzt + ' von ' + grenze + ' Scans. Ab dem 1. des nächsten Monats gibt es wieder neue. Bis dahin kannst du die Erkennung auf dem Gerät nehmen.', { genutzt, grenze, stufe: st.id, grund: 'limit', monat: monat.name });
  }
  const nid = crypto.randomUUID();
  await db.prepare('INSERT INTO lese_nutzung (id, datenraum_id, stufe, am, status) VALUES (?, ?, ?, ?, ?)').bind(nid, a.datenraumId, st.id, jetzt, 'laeuft').run();
  async function zurueck() { try { await db.prepare('DELETE FROM lese_nutzung WHERE id = ?').bind(nid).run(); } catch (e) { /* wird später aufgeräumt */ } }
  const holen = (optionen && optionen.fetch) || fetch;
  const koerper = JSON.stringify({ requests: [{ image: { content: bild }, features: [{ type: 'DOCUMENT_TEXT_DETECTION' }], imageContext: { languageHints: ['de'] } }] });
  let r, text;
  try {
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), ZEIT_VISION_MS) : null;
    try {
      r = await holen(VISION_URL + '?key=' + encodeURIComponent(schluessel), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: koerper, signal: ctl ? ctl.signal : undefined });
      text = await r.text();
    } finally { if (timer) clearTimeout(timer); }
  } catch (e) {
    await zurueck();
    throw new HttpFehler(502, 'Der Lesedienst hat nicht rechtzeitig geantwortet. Dieser Versuch wurde nicht gezählt.');
  }
  let j = null;
  try { j = JSON.parse(text); } catch (e) { j = null; }
  if (!r.ok || !j || typeof j !== 'object') {
    await zurueck();
    throw new HttpFehler(502, 'Der Lesedienst konnte das Foto nicht lesen (Antwort ' + (r && r.status) + '). Dieser Versuch wurde nicht gezählt.');
  }
  let erg;
  try { erg = visionAuswerten(j); } catch (e) { await zurueck(); throw e; }
  await db.prepare('UPDATE lese_nutzung SET status = ? WHERE id = ?').bind('ok', nid).run();
  return Object.assign({ ok: true }, erg, { kontingent: { genutzt: genutzt + 1, grenze, stufe: st.id, monat: monat.name } });
}

async function lesenAufraeumen(db, jetzt) {
  try { await db.prepare('DELETE FROM lese_nutzung WHERE am <= ? OR (status = ? AND am <= ?)').bind(jetzt - 400 * TAG, 'laeuft', jetzt - 1 * TAG).run(); } catch (e) { if (!fehltTabelle(e)) throw e; }
}

async function kontoStufe(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const st = await stufeVon(db, a.id, jetzt, false);
  const g = st.grenzen;
  const p = await leihPlaetze(db, a.id, a.datenraumId, jetzt);
  let nutzungBis = null;
  const lang = await db.prepare('SELECT MAX(laeuft_ab) AS m FROM freigabe WHERE gast_nutzer_id = ? AND angenommen_am IS NOT NULL AND widerrufen_am IS NULL AND laeuft_ab > ?').bind(a.id, jetzt).first().catch(() => null);
  if (lang && lang.m) nutzungBis = lang.m;
  const geraete = await db.prepare('SELECT COUNT(*) AS n FROM sitzung WHERE nutzer_id = ? AND laeuft_ab > ?').bind(a.id, jetzt).first();
  const genutzt = a.datenraumId && g.online ? await checksGenutzt(db, a.datenraumId, st.zaehlt || st.id, jetzt) : 0;
  const routen = { genutzt: a.datenraumId && g.online ? await routenGenutzt(db, a.datenraumId, st.zaehlt || st.id, jetzt) : 0, extra: await routenExtraFrei(db, a.id) };
  const scans = a.datenraumId && g.scans !== 0 ? await lesenGenutzt(db, a.datenraumId, jetzt, st.id) : 0;
  const lz = st.lizenz;
  const tarife = await charterTarife(db, a, jetzt);
  return {
    ok: true,
    lizenz: lz ? { bis: lizenzDatum(lz.bis), abgelaufen: lz.abgelaufen, pilot: lz.pilot, sperre: lz.sperre, fahrzeuge: lz.fahrzeuge, speicherGb: lz.speicherGb } : null,
    chartertarif: tarife,
    stufe: { id: st.id, name: st.name, bis: st.bis },
    grenzen: { geraete: g.geraete, checks: g.checks, routen: g.routen, fahrzeuge: g.fahrzeuge, online: g.online, scans: g.scans },
    nutzung: { geraete: geraete ? geraete.n : 0, checks: genutzt, checksFrei: g.checks === null ? null : Math.max(0, g.checks - genutzt), zeitraumTage: CHECK_ZEITRAUM_TAGE, extra: await extraFrei(db, a.id),
      routen: routen.genutzt, routenFrei: g.routen === null ? null : Math.max(0, g.routen - routen.genutzt), routenExtra: routen.extra,
      scans, scansFrei: g.scans === null ? null : Math.max(0, g.scans - scans), scansMonat: monatVon(jetzt).name },
    rolle: await rolleVon(db, a.email),
    leih: { bis: st.leihBis ? datumText(st.leihBis) : null, grenze: p.grenze, belegt: p.belegt, frei: p.frei, eigeneBelegen: p.eigeneBelegen, nutzungBis: nutzungBis ? datumText(nutzungBis) : null, neuesEnde: datumText(plusMonateMs(st.leihBis || jetzt, LEIH_MONATE)) }
  };
}

/* ---------- 13e-5: Rollen-Tabelle (seit 2.0.73) ---------- */

/* Festlegung des Nutzers (13.11.2026): Eine Tabelle mit E-Mail-Adresse, Name und Funktion (Admin oder Entwickler). Daran erkennt die App, wer den Bereich
   „Nur für Entwickler“ sieht (Admin und Entwickler). Ändern dürfen die Tabelle nur Admins. Der erste Admin wird einmal von Hand eingetragen (13e-5.sql). */
export const FUNKTIONEN = ['admin', 'entwickler'];
const MAX_ROLLEN = 50;

/* Die Funktion einer E-Mail-Adresse: 'admin', 'entwickler' oder null. Fehlt die Tabelle noch, gibt es keine Rolle. */
async function rolleVon(db, email) {
  try {
    const z = await db.prepare('SELECT funktion FROM rolle WHERE email = ?').bind(String(email || '').toLowerCase()).first();
    return z && FUNKTIONEN.includes(z.funktion) ? z.funktion : null;
  } catch (e) { if (fehltTabelle(e)) return null; throw e; }
}
async function nurAdmin(request, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  if (await rolleVon(db, a.email) !== 'admin') throw new HttpFehler(403, 'Die Rollen dürfen nur Administratoren ändern.');
  return a;
}
async function rolleListe(request, env, db, jetzt) {
  /* Lesen dürfen Admin und Entwickler (beide sehen alle Kacheln im Bereich), ändern nur Admins. */
  const a = await authentifizieren(request, db, jetzt);
  if (!(await rolleVon(db, a.email))) throw new HttpFehler(403, 'Diese Tabelle sehen nur Administratoren und Entwickler.');
  const r = await db.prepare('SELECT email, name, funktion FROM rolle ORDER BY funktion, email').all();
  return { ok: true, rollen: (r.results || []).map((x) => ({ email: x.email, name: x.name, funktion: x.funktion })) };
}
/* 14y: Die angemeldeten E-Mail-Adressen, nur für Admins. Keine Passwörter, keine Daten der Nutzer. */
async function nutzerListe(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  if (await rolleVon(db, a.email) !== 'admin') throw new HttpFehler(403, 'Diese Liste sehen nur Administratoren.');
  const r = await db.prepare('SELECT email, erstellt_am, bestaetigt_am, letzte_anmeldung FROM nutzer ORDER BY erstellt_am DESC LIMIT 2000').all();
  return { ok: true, nutzer: (r.results || []).map((x) => ({ email: x.email, angelegt: x.erstellt_am || null, bestaetigt: x.bestaetigt_am || null, angemeldet: x.letzte_anmeldung || null })) };
}
async function rolleSetzen(request, env, db, jetzt) {
  const a = await nurAdmin(request, db, jetzt);
  const b = await bodyLesen(request);
  const email = emailNormal(b.email);
  const name = typeof b.name === 'string' ? b.name.trim() : '';
  if (!name || name.length > 80) throw new HttpFehler(400, 'Der Name fehlt oder ist zu lang (höchstens 80 Zeichen).', { feld: 'name' });
  if (!FUNKTIONEN.includes(b.funktion)) throw new HttpFehler(400, 'Die Funktion muss Admin oder Entwickler sein.', { feld: 'funktion' });
  const alt = await db.prepare('SELECT funktion FROM rolle WHERE email = ?').bind(email).first();
  if (!alt) {
    const n = await db.prepare('SELECT COUNT(*) AS n FROM rolle').first();
    if (n && n.n >= MAX_ROLLEN) throw new HttpFehler(400, 'Es sind höchstens ' + MAX_ROLLEN + ' Einträge möglich.');
  }
  if (email === a.email && b.funktion !== 'admin') throw new HttpFehler(400, 'Du kannst dich nicht selbst zum Entwickler machen. Das macht ein anderer Admin.', { feld: 'funktion' });
  await db.prepare('INSERT INTO rolle (email, name, funktion) VALUES (?, ?, ?) ON CONFLICT(email) DO UPDATE SET name = excluded.name, funktion = excluded.funktion').bind(email, name, b.funktion).run();
  return { ok: true };
}
async function rolleEntfernen(request, env, db, jetzt) {
  const a = await nurAdmin(request, db, jetzt);
  const b = await bodyLesen(request);
  const email = emailNormal(b.email);
  if (email === a.email) throw new HttpFehler(400, 'Du kannst dich nicht selbst entfernen. Das macht ein anderer Admin.', { feld: 'email' });
  await db.prepare('DELETE FROM rolle WHERE email = ?').bind(email).run();
  return { ok: true };
}

function stabilText(x) {
  if (x === null || typeof x !== 'object') return JSON.stringify(x === undefined ? null : x);
  if (Array.isArray(x)) return '[' + x.map(stabilText).join(',') + ']';
  return '{' + Object.keys(x).sort().map((k) => JSON.stringify(k) + ':' + stabilText(x[k])).join(',') + '}';
}

/* Ein Online-Check: Anmeldung, Stufe und Kontingent prüfen, zählen, an den Recherche-Dienst weiterreichen, Ergebnis speichern.
   Schlägt die Recherche fehl, wird der Check nicht gezählt. Ein gespeicherter Check (quelle „gespeichert“) zählt nie. */
async function checkSenden(request, env, db, jetzt, optionen) {
  const a = await authentifizieren(request, db, jetzt);
  const b = await bodyLesen(request, MAX_CHECK_BODY);
  const art = typeof b.art === 'string' ? b.art : '';
  if (!CHECK_ARTEN.includes(art)) throw new HttpFehler(400, 'Die Art des Checks fehlt oder ist unbekannt.', { feld: 'art' });
  if (!b.anfrage || typeof b.anfrage !== 'object' || Array.isArray(b.anfrage)) throw new HttpFehler(400, 'Die Anfrage fehlt.', { feld: 'anfrage' });
  const quelle = b.quelle === 'gespeichert' ? 'gespeichert' : 'frisch';
  /* 13p: Mit „freigabe“ prüft der Leiher in der Planung oder Nutzung. Der Check zählt bei ihm, der Besitzer bezahlt nichts. */
  let gastF = null;
  const zahler = { id: a.id, datenraumId: a.datenraumId };
  /* 14j: Mit dem Chartertarif hat der Mieter 1 Reisecheck für das gemietete Fahrzeug, auch ohne eigene Stufe. */
  let sonder = null;
  if (art === 'reise' && b.freigabe) {
    const tarif = await charterTarif(db, a, b.freigabe, jetzt);
    if (tarif && await sonderGenutzt(db, 'check', a.datenraumId, tarif.schluessel, 0) < CHARTER_CHECKS) sonder = tarif.schluessel;
  }
  if (!sonder && b.freigabe !== undefined && b.freigabe !== null && b.freigabe !== '') gastF = await gastFreigabe(db, a, b.freigabe, jetzt);
  if (gastF && gastF.crew_von && gastF.rechte !== 'mitnutzen') throw new HttpFehler(403, 'Du bist in der Crew nur zum Ansehen eingeladen.');
  if (!zahler.datenraumId) throw new HttpFehler(400, 'Zu diesem Konto gehört noch kein Datenraum.');
  const st = await stufeVon(db, zahler.id, jetzt, false);
  const zaehlt = st.zaehlt || st.id;
  /* 14j: Grundcheck der Basislizenz, 1 je Bootstyp in 12 Monaten. */
  if (!sonder && art === 'grund' && st.lizenz && st.lizenz.aktiv) {
    const typ = await typSchluessel(db, zahler.datenraumId, b.fahrzeugId);
    if (typ && await sonderGenutzt(db, 'check', zahler.datenraumId, typ, jetzt - CHECK_ZEITRAUM_TAGE * TAG) < 1) sonder = typ;
  }
  if (!sonder && !st.grenzen.online) throw new HttpFehler(402, 'Online-Checks gibt es ab der Stufe Mittel. Deine Stufe ist ' + st.name + '.', { stufe: st.id });
  const schluessel = await sha256Hex(art + ':' + stabilText(b.anfrage));

  if (quelle === 'gespeichert') {
    const g = await db.prepare('SELECT antwort, erstellt_am FROM check_ergebnis WHERE schluessel = ?').bind(schluessel).first();
    if (!g) throw new HttpFehler(404, 'Dazu gibt es noch keinen gespeicherten Check. Ein frischer Check zählt zu deinem Kontingent.', { gespeichert: false });
    let antwort;
    try { antwort = JSON.parse(g.antwort); } catch (e) { throw new HttpFehler(404, 'Der gespeicherte Check ist nicht lesbar. Mach einen frischen Check.'); }
    return { ok: true, gespeichert: true, stand: g.erstellt_am, hinweis: 'Gespeicherter Check vom ' + datumText(g.erstellt_am) + '. Er kann veraltet sein, eine Aktualisierung ist nicht garantiert.', antwort };
  }

  const url = env && typeof env.RECHERCHE_URL === 'string' ? env.RECHERCHE_URL.trim().replace(/\/+$/, '') : '';
  const token = env && typeof env.RECHERCHE_TOKEN === 'string' ? env.RECHERCHE_TOKEN : '';
  if (!/^https:\/\//.test(url) || token.length < 8) throw new HttpFehler(503, 'Der Recherche-Dienst ist im Konto-Dienst noch nicht eingetragen.');

  await bremsen(db, await schluesselFuer('chk', zahler.datenraumId), 8, 10 * MINUTE, jetzt, 'Es wurden zu viele Checks hintereinander gestartet.');
  const genutzt = sonder ? 0 : await checksGenutzt(db, zahler.datenraumId, zaehlt, jetzt);
  /* Ist das Kontingent der Stufe aufgebraucht, werden nachgekaufte Recherchen benutzt (seit 2.0.72). Sie zählen nicht zum Kontingent (Stufe „extra“). */
  let extraGenommen = false;
  if (!sonder && st.grenzen.checks !== null && genutzt >= st.grenzen.checks) {
    extraGenommen = await extraNehmen(db, zahler.id);
    if (!extraGenommen) {
      throw new HttpFehler(402, 'Dein Kontingent ist aufgebraucht: ' + genutzt + ' von ' + st.grenzen.checks + ' Online-Checks in den letzten 12 Monaten. Ein gespeicherter Check zählt nicht. Unter Konto kannst du 5 zusätzliche Recherchen kaufen.', { genutzt, grenze: st.grenzen.checks, stufe: st.id });
    }
  }
  const nid = crypto.randomUUID();
  try {
    await db.prepare('INSERT INTO check_nutzung (id, datenraum_id, art, stufe, am, status) VALUES (?, ?, ?, ?, ?, ?)').bind(nid, zahler.datenraumId, art, sonder || (extraGenommen ? 'extra' : zaehlt), jetzt, 'laeuft').run();
    if (!sonder && !extraGenommen && zaehlt === 'leiher') await leihZaehlen(db, a.id, nid, 'check', jetzt);
  } catch (e) { if (extraGenommen) await extraZurueck(db, zahler.id); throw e; }
  async function zurueck() {
    try { await db.prepare('DELETE FROM check_nutzung WHERE id = ?').bind(nid).run(); await leihZaehlenZurueck(db, nid); } catch (e) { /* wird später aufgeräumt */ }
    if (extraGenommen) await extraZurueck(db, zahler.id);
  }

  const holen = (optionen && optionen.fetch) || fetch;
  let r, text;
  try {
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), ZEIT_RECHERCHE_MS) : null;
    try {
      /* Der Recherche-Dienst lässt nur bekannte App-Adressen (ALLOWED_ORIGINS) durch. Der Konto-Dienst meldet sich mit der ersten erlaubten Adresse der App. */
      const kopf = { 'Content-Type': 'application/json', 'X-Mobimory-Token': token };
      const ur = erlaubteUrspruenge(env)[0];
      if (ur) kopf.Origin = ur;
      r = await holen(url + '/research', { method: 'POST', headers: kopf, body: JSON.stringify(b.anfrage), signal: ctl ? ctl.signal : undefined });
      text = await r.text();
    } finally { if (timer) clearTimeout(timer); }
  } catch (e) {
    await zurueck();
    throw new HttpFehler(502, 'Der Recherche-Dienst hat nicht rechtzeitig geantwortet. Dieser Check wurde nicht gezählt.');
  }
  let antwort = null;
  try { antwort = JSON.parse(text); } catch (e) { antwort = null; }
  if (!r.ok || !antwort || typeof antwort !== 'object') {
    await zurueck();
    const m = antwort && typeof antwort.error === 'string' ? antwort.error.slice(0, 300) : '';
    throw new HttpFehler(502, 'Der Recherche-Dienst konnte den Check nicht ausführen' + (m ? ': ' + m : '.') + ' Dieser Check wurde nicht gezählt.');
  }
  await db.prepare('UPDATE check_nutzung SET status = ? WHERE id = ?').bind('ok', nid).run();
  const roh = JSON.stringify(antwort);
  if (roh.length <= MAX_CHECK_ERGEBNIS) {
    await db.prepare('INSERT INTO check_ergebnis (schluessel, art, antwort, erstellt_am) VALUES (?, ?, ?, ?) ON CONFLICT(schluessel) DO UPDATE SET antwort = excluded.antwort, erstellt_am = excluded.erstellt_am').bind(schluessel, art, roh, jetzt).run();
  }
  const kontingent = sonder ? { genutzt: 1, grenze: 1, stufe: sonder.startsWith('typ:') ? 'grundcheck' : 'chartertarif' } : { genutzt: extraGenommen ? genutzt : genutzt + 1, grenze: st.grenzen.checks, stufe: st.id };
  if (extraGenommen) kontingent.extraFrei = await extraFrei(db, a.id);
  return { ok: true, gespeichert: false, antwort, kontingent };
}

/* ---------- 14n: Kartendienst (Schleusen und Brücken zur Route, App 2.0.198) ----------
   Die öffentlichen Overpass-Server verlangen, dass sich der Anfragende ausweist. Der Dienst tut das und merkt sich jede Antwort 30 Tage
   im Speicher (R2, „karte/<Prüfsumme der Abfrage>“, ohne Bezug zum Konto). Er ist kein offener Weiterleiter: Nur genau die zwei Abfragen der App gehen durch (seit 14q auch Häfen, Anleger, Ankerplätze). */
const KARTENDIENSTE = ['https://lz4.overpass-api.de/api/interpreter', 'https://z.overpass-api.de/api/interpreter', 'https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
const KARTE_FRISCH = 30 * 24 * 3600000;

/* Seit 14w (2.0.213): Der Satz, den der Kartenserver als Fehler nennt: das Feld „remark“ (Antwort als JSON) oder der Fehlerabsatz der Seite (XML/HTML).
   Kopf, Titel und der Standardsatz über OpenStreetMap-Daten zählen nicht. Mehrere Fehlersätze stehen mit „ | “ getrennt, höchstens 200 Zeichen. */
export function kartenFehlerSatz(text) {
  var t = String(text === null || text === undefined ? '' : text);
  function flach(s) {
    return String(s).replace(/<(br|\/p|\/div|\/li|\/h[1-6])\b[^>]*>/gi, ' ').replace(/<[^>]*>/g, '')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0*39;|&apos;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
      .replace(/\s+/g, ' ').trim();
  }
  var saetze = [], j = null;
  try { j = JSON.parse(t); } catch (e) { j = null; }
  if (j && typeof j.remark === 'string' && flach(j.remark)) saetze.push(flach(j.remark));
  else if (!j) {
    var ohneKopf = t.replace(/<head\b[\s\S]*?<\/head>/i, '').replace(/<title\b[\s\S]*?<\/title>/i, ''), re = /<p\b[^>]*>([\s\S]*?)<\/p>/gi, m;
    while ((m = re.exec(ohneKopf))) { var s = flach(m[1]); if (/^(error|fehler)\b/i.test(s) && saetze.indexOf(s) < 0) saetze.push(s); }
    if (!saetze.length) {
      var rest = flach(ohneKopf).replace(/The data included in this document is from www\.openstreetmap\.org\.( The data is made available under ODbL\.)?/i, '').trim();
      if (rest) saetze.push(rest);
    }
  }
  var ganz = saetze.join(' | ');
  return ganz.length > 200 ? ganz.slice(0, 199) + '…' : ganz;
}

function karteAbfrageErlaubt(q) {
  if (typeof q !== 'string' || q.length > 20000) return false;
  const m = /\(around:(120|500),([0-9.,-]+)\);/.exec(q);
  if (!m) return false;
  const z = m[2].split(',');
  if (z.length < 4 || z.length > 400 || z.length % 2 || !z.every((x) => /^-?\d{1,3}\.\d{5}$/.test(x))) return false;
  const um = '(around:' + m[1] + ',' + m[2] + ');';
  /* Seit 14q zwei Formen: Schleusen und Brücken (120 m) und Häfen, Anleger, Ankerplätze (500 m). Sonst nichts. */
  if (m[1] === '120') return q === '[out:json][timeout:60];(way["lock"="yes"]' + um + 'node["waterway"="lock_gate"]' + um + 'nwr["bridge:movable"]' + um + 'way["bridge"="movable"]' + um + ');out body bb;';
  /* Seit 14r zusätzlich mit Bootstankstellen; die Form von 14q bleibt erlaubt, damit ältere Apps weiter gehen. */
  const kopf = '[out:json][timeout:60];(nwr["leisure"="marina"]' + um + 'nwr["harbour"="yes"]' + um + 'nwr["seamark:type"~"^(harbour|berth|anchorage|mooring)$"]' + um +
    'nwr["man_made"~"^(pier|quay)$"]' + um + 'nwr["mooring"]' + um;
  const tank = 'nwr["waterway"="fuel"]' + um + 'nwr["amenity"="fuel"]["boat"~"^(yes|only)$"]' + um + 'nwr["seamark:small_craft_facility:category"~"fuel"]' + um;
  return q === kopf + ');out body bb;' || q === kopf + tank + ');out body bb;';
}

async function karteAbfrage(request, env, db, jetzt, optionen) {
  const a = await authentifizieren(request, db, jetzt);
  const abfrage = (await bodyLesen(request, 32 * 1024)).abfrage;
  if (!karteAbfrageErlaubt(abfrage)) throw new HttpFehler(400, 'Diese Kartenabfrage ist nicht erlaubt.');
  const pfad = 'karte/' + (await sha256Hex(abfrage));
  let alt = null;
  if (env.DATEN) {
    try {
      const o = await env.DATEN.get(pfad);
      if (o) alt = JSON.parse(await new Response(o.body).text());
    } catch (e) { alt = null; }
  }
  if (alt && jetzt - alt.am < KARTE_FRISCH) return { ok: true, antwort: alt.antwort, gespeichert: true };
  await bremsen(db, await schluesselFuer('karte', String(a.id)), 60, 3600000, jetzt, 'Zu viele Kartenabfragen.');
  const hole = (optionen && optionen.kartenFetch) || fetch;
  /* Seit 14s (2.0.209): Ist der Kartendienst überlastet, zweite Runde nach kurzer Pause (zwei Runden über alle Server). */
  const pause = optionen && typeof optionen.kartenPauseMs === 'number' ? optionen.kartenPauseMs : 2000;
  const start = Date.now();
  const gruende = [];
  const kurzUrl = (u) => String(u).replace(/^https:\/\//, '').split('/')[0];
  for (let runde = 0; runde < 2; runde++) {
   if (runde) { if (Date.now() - start > 40000) break; await new Promise((fertig) => setTimeout(fertig, pause)); }
   for (const url of KARTENDIENSTE) {
    if (Date.now() - start > 50000) break;
    try {
      const r = await hole(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Accept': 'application/json', 'User-Agent': 'MobiMory/' + VERSION + ' (https://mobimory.com; info@mobimory.com)', 'Referer': 'https://app.mobimory.com/' },
        body: 'data=' + encodeURIComponent(abfrage),
        signal: AbortSignal.timeout(15000)
      });
      if (!r.ok) { console.log('Kartendienst ' + url + ' Antwort ' + r.status); gruende.push(kurzUrl(url) + ' ' + r.status); continue; }
      /* Seit 14v (2.0.212): Kommt statt der Daten eine Fehlerseite (XML/HTML), steht ihr Text im Grund; seit 14w (2.0.213) der Fehlersatz, nicht der Kopf der Seite. */
      const text = await r.text();
      let j = null;
      try { j = JSON.parse(text); } catch (e) { gruende.push(kurzUrl(url) + ' keine Daten: ' + (kartenFehlerSatz(text) || 'leere Antwort')); continue; }
      if (!j || !Array.isArray(j.elements) || (j.remark && /error/i.test(j.remark))) { gruende.push(kurzUrl(url) + ' unvollständig' + (j && j.remark ? ': ' + kartenFehlerSatz(text) : '')); continue; }
      if (env.DATEN) { try { await env.DATEN.put(pfad, JSON.stringify({ am: jetzt, antwort: { elements: j.elements } })); } catch (e) { /* ohne Zwischenspeicher geht es auch */ } }
      return { ok: true, antwort: { elements: j.elements }, gespeichert: false };
    } catch (e) { console.log('Kartendienst ' + url + ' ' + (e && e.message)); gruende.push(kurzUrl(url) + ' ' + String((e && e.name === 'TimeoutError') ? 'Zeit abgelaufen' : (e && e.message) || 'Fehler').slice(0, 60)); }
   }
  }
  if (alt) return { ok: true, antwort: alt.antwort, gespeichert: true };
  throw new HttpFehler(502, 'Der Kartendienst hat nicht geantwortet (' + gruende.slice(-3).join('; ') + ').');
}

/* ---------- 14z: Länderdaten und Meldungen zur Karte (seit 2.0.219) ---------- */

/* Törnplanung Schritt 1: Die Länderpakete (Schleusen, Brücken, Häfen, Wasserwege aus OpenStreetMap) baut ein monatlicher Lauf in den Zweig „daten“.
   Der Dienst holt sie dort, merkt sie sich in R2 („laender/…“) und gibt sie an angemeldete Geräte weiter; so spricht die App nur mit dem eigenen Dienst.
   Meldungen (Sperrtor, gibt es nicht, immer offen, Maße, fehlender Hafen, Angaben zum Hafen): 3 gleiche von 3 verschiedenen Nutzern in 4 Wochen gelten
   für alle; weniger wartet auf die Prüfung durch einen Administrator. Maße werden immer geprüft. Schleusenzeiten werden ohne Konto-Bezug gespeichert. */
const LAENDER_QUELLE = 'https://raw.githubusercontent.com/ralphhasslacher34-create/MobiMori-V2/daten/';
const LAENDER_FRISCH = 6 * 3600000;

async function laenderVonQuelle(env, optionen, datei) {
  const hole = (optionen && optionen.laenderFetch) || fetch;
  const basis = String((env && env.LAENDER_URL) || LAENDER_QUELLE);
  try {
    const r = await hole(basis + datei, { headers: { 'User-Agent': 'MobiMory/' + VERSION + ' (https://mobimory.com)' }, signal: AbortSignal.timeout(20000) });
    return r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
  } catch (e) { console.log('Länderdaten ' + datei + ' ' + (e && e.message)); return null; }
}
async function ausR2(env, pfad) {
  if (!env.DATEN) return null;
  try { const o = await env.DATEN.get(pfad); return o ? new Uint8Array(await new Response(o.body).arrayBuffer()) : null; } catch (e) { return null; }
}
async function nachR2(env, pfad, bytes) { if (env.DATEN) { try { await env.DATEN.put(pfad, bytes); } catch (e) { /* ohne Zwischenspeicher geht es auch */ } } }

async function laenderVerzeichnis(env, jetzt, optionen) {
  let alt = null;
  const b = await ausR2(env, 'laender/index.json');
  if (b) { try { alt = JSON.parse(new TextDecoder().decode(b)); } catch (e) { alt = null; } }
  if (alt && jetzt - alt.am < LAENDER_FRISCH) return alt.index;
  const neu = await laenderVonQuelle(env, optionen, 'index.json');
  if (neu) {
    try {
      const index = JSON.parse(new TextDecoder().decode(neu));
      if (index && Array.isArray(index.laender) && index.laender.length) {
        await nachR2(env, 'laender/index.json', new TextEncoder().encode(JSON.stringify({ am: jetzt, index })));
        return index;
      }
    } catch (e) { /* kaputt: beim alten Stand bleiben */ }
  }
  if (alt) return alt.index;
  throw new HttpFehler(503, 'Die Länderdaten sind noch nicht da. Bitte später noch einmal.');
}
async function laenderStand(request, env, db, jetzt, optionen) {
  await authentifizieren(request, db, jetzt);
  const index = await laenderVerzeichnis(env, jetzt, optionen);
  return { ok: true, laender: index.laender };
}
async function laenderTeil(request, env, db, jetzt, optionen) {
  const a = await authentifizieren(request, db, jetzt);
  const u = new URL(request.url);
  const code = String(u.searchParams.get('code') || ''), art = String(u.searchParams.get('art') || '');
  if (!/^[a-z]{2}$/.test(code) || (art !== 'orte' && art !== 'wasser')) throw new HttpFehler(400, 'Diese Länderdaten gibt es nicht.');
  const l = (await laenderVerzeichnis(env, jetzt, optionen)).laender.find((x) => x.code === code);
  if (!l) throw new HttpFehler(404, 'Diese Länderdaten gibt es nicht.');
  await bremsen(db, await schluesselFuer('laender', String(a.id)), 200, 3600000, jetzt, 'Zu viele Abrufe der Länderdaten.');
  const stand = String(l.stand).replace(/[^0-9-]/g, '');
  const pfad = 'laender/' + code + '-' + art + '-' + stand + '-' + (Number(art === 'wasser' ? l.wasser : l.orte) || 0);
  let bytes = await ausR2(env, pfad);
  if (!bytes) {
    bytes = await laenderVonQuelle(env, optionen, code + (art === 'wasser' ? '-wasser' : '') + '.json.gz');
    /* Nur ein echtes Paket (gzip) wird behalten. */
    if (!bytes || bytes[0] !== 0x1f || bytes[1] !== 0x8b) throw new HttpFehler(502, 'Die Länderdaten konnten nicht geholt werden.');
    await nachR2(env, pfad, bytes);
  }
  return new Response(bytes, { status: 200, headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}

const MELDE_ARTEN = ['sperrtor', 'fehlt', 'offen', 'mass', 'hafen_neu', 'hafen_info'];
const MELDE_NOETIG = 3;
const MELDE_FENSTER = 28 * 24 * 3600000;
const KARTEN_FEHLT = 'Die Tabellen für die Kartenmeldungen fehlen noch (Update auf 14z, siehe server/EINRICHTUNG.md).';

/* Keine Personennamen oder privaten Nummern: Namen erkennt keine Maschine, Telefonnummern und E-Mail-Adressen werden abgewiesen. */
function meldeText(wert, feld, min, max) {
  const t = String(wert === undefined || wert === null ? '' : wert).replace(/\s+/g, ' ').trim();
  if (t.length < min || t.length > max) throw new HttpFehler(400, 'Bitte bei „' + feld + '“ ' + min + ' bis ' + max + ' Zeichen eintragen.', { feld });
  if (/@|(?:\d[\s\/()+-]*){7,}/.test(t)) throw new HttpFehler(400, 'Bitte keine Telefonnummern oder E-Mail-Adressen melden.', { feld });
  return t;
}
function meldungKarteLesen(b) {
  const art = String(b.art || '');
  if (!MELDE_ARTEN.includes(art)) throw new HttpFehler(400, 'Diese Meldung kennt der Dienst nicht.');
  const breite = Number(b.breite), laenge = Number(b.laenge);
  if (!(breite >= -90 && breite <= 90 && laenge >= -180 && laenge <= 180) || typeof b.breite !== 'number') throw new HttpFehler(400, 'Die Stelle fehlt.');
  let objekt = String(b.objekt || '');
  if (art === 'hafen_neu') objekt = '';
  else if (art === 'hafen_info') { if (!/^(an[nwr]\d{1,14}|gm[0-9a-f-]{36})$/.test(objekt)) throw new HttpFehler(400, 'Angaben können nur zu Häfen aus der Karte gemeldet werden.'); }
  else if (!/^[nwr]\d{1,14}$/.test(objekt)) throw new HttpFehler(400, 'Melden kann man nur Bauwerke aus der Karte.');
  const w = b.wert && typeof b.wert === 'object' ? b.wert : {};
  const wert = {};
  if (art === 'mass') {
    for (const k of ['breiteMax', 'hoeheMax', 'laengeMax', 'tiefeMax']) {
      if (w[k] === undefined) continue;
      const n = Number(w[k]);
      if (!(n > 0 && n < 1000)) throw new HttpFehler(400, 'Bitte die Maße in Metern eintragen.');
      wert[k] = Math.round(n * 100) / 100;
    }
  }
  if (art === 'hafen_info') {
    for (const k of ['gebuehr', 'oeffnung']) if (w[k]) wert[k] = meldeText(w[k], k === 'gebuehr' ? 'Gebühr' : 'Öffnung', 1, 60);
    for (const k of ['strom', 'wasser']) if (w[k] === 'ja' || w[k] === 'nein') wert[k] = w[k];
  }
  if ((art === 'mass' || art === 'hafen_info') && !Object.keys(wert).length) throw new HttpFehler(400, 'Es fehlt die Angabe.');
  const zusatz = art === 'hafen_neu' ? meldeText(b.zusatz, 'Name', 2, 60) : (b.zusatz ? String(b.zusatz).slice(0, 60) : null);
  const text = Object.keys(wert).length ? JSON.stringify(wert) : '';
  return { art, objekt, wert: text, zusatz, breite: Math.round(breite * 1e5) / 1e5, laenge: Math.round(laenge * 1e5) / 1e5 };
}

async function karteMelden(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const m = meldungKarteLesen(await bodyLesen(request, 4096));
  await bremsen(db, await schluesselFuer('melden', String(a.id)), 30, 24 * 60 * MINUTE, jetzt, 'Du hast heute schon sehr viel gemeldet.');
  try {
    if (m.art === 'hafen_neu') {
      /* Derselbe Hafen: eine frühere Meldung im Umkreis von rund 200 m. */
      const nah = await db.prepare("SELECT objekt FROM karten_meldung WHERE art = 'hafen_neu' AND ABS(breite - ?) < 0.0018 AND ABS(laenge - ?) < 0.0027 ORDER BY erstellt_am LIMIT 1").bind(m.breite, m.laenge).first();
      m.objekt = nah ? nah.objekt : 'hn:' + crypto.randomUUID();
    }
    const gleich = 'objekt = ? AND art = ? AND vergleich = ?';
    const vergleich = m.wert.toLowerCase();
    const meine = await db.prepare('SELECT status FROM karten_meldung WHERE nutzer_id = ? AND ' + gleich).bind(a.id, m.objekt, m.art, vergleich).first();
    if (meine) return { ok: true, status: meine.status };
    const id = crypto.randomUUID();
    await db.prepare("INSERT INTO karten_meldung (id, nutzer_id, art, objekt, wert, vergleich, zusatz, breite, laenge, status, erstellt_am) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'gemeldet', ?)")
      .bind(id, a.id, m.art, m.objekt, m.wert, vergleich, m.zusatz, m.breite, m.laenge, jetzt).run();
    let frei = !!(await db.prepare("SELECT id FROM karten_meldung WHERE status = 'freigegeben' AND " + gleich + ' LIMIT 1').bind(m.objekt, m.art, vergleich).first());
    /* Maße immer prüfen. Was ein Administrator schon abgelehnt hat, geht nicht von selbst durch. */
    if (!frei && m.art !== 'mass') {
      const nein = await db.prepare("SELECT id FROM karten_meldung WHERE status = 'abgelehnt' AND " + gleich + ' LIMIT 1').bind(m.objekt, m.art, vergleich).first();
      const z = await db.prepare("SELECT COUNT(DISTINCT nutzer_id) AS n FROM karten_meldung WHERE nutzer_id <> '' AND erstellt_am >= ? AND " + gleich).bind(jetzt - MELDE_FENSTER, m.objekt, m.art, vergleich).first();
      frei = !nein && z && z.n >= MELDE_NOETIG;
    }
    if (frei) await db.prepare("UPDATE karten_meldung SET status = 'freigegeben', entschieden_am = ? WHERE status = 'gemeldet' AND " + gleich).bind(jetzt, m.objekt, m.art, vergleich).run();
    return { ok: true, status: frei ? 'freigegeben' : 'gemeldet' };
  } catch (e) { if (fehltTabelle(e)) throw new HttpFehler(503, KARTEN_FEHLT); throw e; }
}

/* Mehrere gleiche Meldungen werden zu einem Eintrag. */
function meldungenZusammen(zeilen) {
  const je = new Map();
  for (const z of zeilen) {
    const k = z.objekt + '|' + z.art + '|' + z.vergleich;
    const am = z.entschieden_am || z.erstellt_am;
    let e = je.get(k);
    if (!e) {
      let wert = null;
      if (z.wert) { try { wert = JSON.parse(z.wert); } catch (x) { wert = null; } }
      const d = new Date(am);
      je.set(k, { id: z.id, art: z.art, objekt: z.objekt, wert, zusatz: z.zusatz, breite: z.breite, laenge: z.laenge, stand: String(d.getUTCMonth() + 1).padStart(2, '0') + '/' + d.getUTCFullYear(), anzahl: 1 });
    } else e.anzahl++;
  }
  return [...je.values()];
}
/* Durchschnitt je Schleuse: grobe Ausreißer (mehr als doppelt oder weniger als halb so lang wie der mittlere Wert) bleiben draußen. */
export function schleusenDurchschnitt(zeilen) {
  const je = new Map();
  for (const z of zeilen) { if (!je.has(z.bauwerk)) je.set(z.bauwerk, []); je.get(z.bauwerk).push(z.minuten); }
  const aus = {};
  for (const [bauwerk, l] of je) {
    const s = l.slice().sort((a, b) => a - b), n = s.length, mitte = n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
    const gut = s.filter((x) => x <= 2 * mitte && x >= mitte / 2);
    if (gut.length) aus[bauwerk] = { m: Math.round(gut.reduce((a, b) => a + b, 0) / gut.length), n: gut.length };
  }
  return aus;
}
async function kartenGemeinsam(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const rolle = await rolleVon(db, a.email);
  try {
    const m = await db.prepare("SELECT id, art, objekt, wert, vergleich, zusatz, breite, laenge, erstellt_am, entschieden_am FROM karten_meldung WHERE status = 'freigegeben' ORDER BY entschieden_am LIMIT 5000").all();
    const z = await db.prepare('SELECT bauwerk, minuten FROM schleusen_zeit ORDER BY erstellt_am DESC LIMIT 20000').all();
    return { ok: true, rolle, korrekturen: meldungenZusammen(m.results || []), zeiten: schleusenDurchschnitt(z.results || []) };
  } catch (e) { if (fehltTabelle(e)) throw new HttpFehler(503, KARTEN_FEHLT); throw e; }
}
async function schleusenZeitenMelden(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const b = await bodyLesen(request, 16 * 1024);
  const l = Array.isArray(b.zeiten) ? b.zeiten.slice(0, 100) : [];
  await bremsen(db, await schluesselFuer('zeiten', String(a.id)), 20, 24 * 60 * MINUTE, jetzt, 'Zu viele Übertragungen.');
  let anzahl = 0;
  try {
    for (const x of l) {
      if (!x || !/^[nwr]\d{1,14}$/.test(String(x.bauwerk)) || !Number.isInteger(x.minuten) || x.minuten < 1 || x.minuten > 180 || typeof x.schluessel !== 'string' || x.schluessel.length > 80) continue;
      /* Der Schlüssel ist eine Prüfsumme: Dieselbe Messung zählt nur einmal, und es steht kein Konto dabei. */
      const id = await sha256Hex(String(env.PASSWORT_PEPPER || '') + ':' + a.id + ':' + x.schluessel);
      await db.prepare('INSERT OR REPLACE INTO schleusen_zeit (id, bauwerk, minuten, erstellt_am) VALUES (?, ?, ?, ?)').bind(id, x.bauwerk, x.minuten, jetzt).run();
      anzahl++;
    }
  } catch (e) { if (fehltTabelle(e)) throw new HttpFehler(503, KARTEN_FEHLT); throw e; }
  return { ok: true, anzahl };
}
async function kartenPruefliste(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  if (await rolleVon(db, a.email) !== 'admin') throw new HttpFehler(403, 'Die Prüfliste sehen nur Administratoren.');
  const spalten = 'id, art, objekt, wert, vergleich, zusatz, breite, laenge, erstellt_am, entschieden_am';
  try {
    const offen = await db.prepare("SELECT " + spalten + " FROM karten_meldung WHERE status = 'gemeldet' ORDER BY erstellt_am LIMIT 500").all();
    const frei = await db.prepare("SELECT " + spalten + " FROM karten_meldung WHERE status = 'freigegeben' ORDER BY entschieden_am DESC LIMIT 500").all();
    return { ok: true, offen: meldungenZusammen(offen.results || []).slice(0, 200), freigegeben: meldungenZusammen(frei.results || []).slice(0, 200) };
  } catch (e) { if (fehltTabelle(e)) throw new HttpFehler(503, KARTEN_FEHLT); throw e; }
}
async function kartenEntscheiden(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  if (await rolleVon(db, a.email) !== 'admin') throw new HttpFehler(403, 'Freigeben oder ablehnen dürfen nur Administratoren.');
  const b = await bodyLesen(request, 2048);
  const wie = b.entscheidung === 'freigeben' ? 'freigegeben' : (b.entscheidung === 'ablehnen' ? 'abgelehnt' : null);
  if (!wie) throw new HttpFehler(400, 'Bitte „freigeben“ oder „ablehnen“ wählen.', { feld: 'entscheidung' });
  try {
    const z = await db.prepare('SELECT objekt, art, vergleich FROM karten_meldung WHERE id = ?').bind(kennung(b.id)).first();
    if (!z) throw new HttpFehler(404, 'Diese Meldung gibt es nicht (mehr).');
    await db.prepare('UPDATE karten_meldung SET status = ?, entschieden_am = ? WHERE objekt = ? AND art = ? AND vergleich = ?').bind(wie, jetzt, z.objekt, z.art, z.vergleich).run();
  } catch (e) { if (fehltTabelle(e)) throw new HttpFehler(503, KARTEN_FEHLT); throw e; }
  return { ok: true, status: wie };
}

/* ---------- Anfrage → Antwort ---------- */

function erlaubteUrspruenge(env) {
  return String((env && env.ERLAUBTE_URSPRUENGE) || '').split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);
}

function antwort(status, obj, cors) {
  const kopf = Object.assign({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  }, cors || {});
  return new Response(JSON.stringify(obj), { status, headers: kopf });
}

export async function behandeln(request, env, optionen) {
  const jetzt = optionen && typeof optionen.jetzt === 'function' ? optionen.jetzt() : Date.now();
  const url = new URL(request.url);
  const ursprung = request.headers.get('Origin');
  let cors = null;
  /* Die Freischalt-Seite des Betreibers ruft den Dienst von seiner eigenen Adresse aus auf: gleicher Ursprung, keine Kopfzeilen nötig. */
  if (ursprung && ursprung !== url.origin) {
    /* Die Ablehnung trägt die Kopfzeile für diese Adresse, damit die App „abgelehnt“ von „keine Verbindung“ unterscheiden kann. Sie enthält nur den Fehlertext. */
    if (!erlaubteUrspruenge(env).includes(ursprung)) return antwort(403, { ok: false, error: 'Diese App-Adresse ist beim Dienst nicht erlaubt.' }, { 'Access-Control-Allow-Origin': ursprung, 'Vary': 'Origin' });
    cors = { 'Access-Control-Allow-Origin': ursprung, 'Vary': 'Origin', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS', 'Access-Control-Expose-Headers': 'X-Verschluesselt', 'Access-Control-Max-Age': '600' };
  }
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors || {} });

  try {
    const weg = request.method + ' ' + url.pathname.replace(/\/+$/, '');
    if (weg === 'GET /gesundheit') return antwort(200, await gesundheit(env), cors);
    /* Anfragen aus der App (cors gesetzt) müssen von einer Version ab der Mindestversion kommen (seit 2.0.101). */
    if (cors) appPruefen(url, env);
    const wege = {
      'POST /konto/registrieren': registrieren,
      'POST /konto/code-anfordern': codeAnfordern,
      'POST /konto/code-pruefen': codePruefen,
      'POST /konto/anmelden': anmelden,
      'GET /konto/ich': ich,
      'POST /konto/passwort-setzen': passwortSetzen,
      'POST /konto/abmelden': abmelden,
      'GET /konto/geraete': geraeteListe,
      'POST /konto/geraet-abmelden': geraetAbmelden,
      'POST /konto/loeschen': loeschen,
      'GET /abgleich/stand': abgleichStandWeg,
      'GET /abgleich/aenderungen': abgleichAenderungen,
      'POST /abgleich/senden': abgleichSenden,
      'POST /abgleich/leeren': abgleichLeeren,
      'POST /sicherung/anfangen': sicherungAnfangen,
      'POST /sicherung/teil': sicherungTeil,
      'POST /sicherung/fertig': sicherungFertig,
      'GET /sicherung/liste': sicherungListe,
      'GET /sicherung/teil': sicherungHolen,
      'POST /sicherung/loeschen': sicherungLoeschen,
      'PUT /datei': dateiHochladen,
      'GET /datei': dateiHolen,
      'GET /datei/liste': dateiListe,
      'POST /datei/loeschen': dateiLoeschenWeg,
      'POST /freigabe/einladen': freigabeEinladen, 'POST /freigabe/dazu': freigabeDazu, 'POST /charter/mail': charterMailSetzen,
      'POST /freigabe/annehmen': freigabeAnnehmen,
      'POST /freigabe/nachweis': freigabeNachweis,
      'POST /crew/einladen': crewEinladen, 'GET /crew/liste': crewListe, 'POST /crew/entfernen': crewEntfernen, 'POST /crew/rechte': crewRechteSetzen, 'POST /crew/beitreten': crewBeitreten, 'GET /crew/ich': crewIch,
      'POST /charter/basis': charterBasisSetzen,
      'POST /charter/profil': charterProfilSetzen,
      'GET /verwaltung/charter': verwaltungCharterListe,
      'POST /verwaltung/charter': verwaltungCharterSetzen,
      'GET /verwaltung/abrechnung': verwaltungAbrechnung,
      'GET /vermieter/antrag': vermieterStand,
      'POST /vermieter/antrag': vermieterAnmelden,
      'POST /vermieter/zurueck': vermieterZurueck,
      'GET /verwaltung/vermieter': verwaltungVermieterListe,
      'POST /verwaltung/vermieter': verwaltungVermieterFreigeben,
      'GET /charter/buchungen': charterBuchungen,
      'POST /freigabe/widerrufen': freigabeWiderrufen,
      'POST /freigabe/aendern': freigabeAendern,
      'POST /freigabe/stornieren': freigabeStornieren,
      'GET /freigabe/liste': freigabeListe,
      'GET /geteilt/fahrzeug': geteiltFahrzeug,
      'GET /geteilt/datei': geteiltDatei,
      'GET /geteilt/protokolle': geteiltProtokolle,
      'GET /geteilt/protokollfoto': geteiltProtokollFoto,
      'POST /protokoll/mail': protokollMail,
      'GET /geteilt/papiere': geteiltPapiere,
      'GET /geteilt/papierdatei': geteiltPapierDatei,
      'GET /leihschluessel': leihSchluesselHolen,
      'POST /leihschluessel': leihSchluesselSetzen,
      'GET /leihpapier/auftraege': leihPapierAuftraege,
      'PUT /leihpapier/datei': leihPapierDateiHoch,
      'POST /leihpapier': leihPapierSetzen,
      'POST /geteilt/zurueck': geteiltZurueck,
      'PUT /geteilt/logbuch': geteiltLogbuch,
      'GET /geteilt/meldungen': geteiltMeldungen,
      'PUT /geteilt/meldungdatei': geteiltMeldungDatei,
      'GET /geteilt/besitzerschluessel': geteiltBesitzerSchluessel,
      'PUT /geteilt/nachweisdatei': geteiltNachweisDatei,
      'POST /geteilt/nachweis': geteiltNachweis,
      'GET /leihzurueck': leihZurueckListe,
      'GET /leihzurueck/datei': leihZurueckDatei,
      'POST /leihzurueck/abgeholt': leihZurueckAbgeholt,
      'POST /geteilt/erfassen': geteiltErfassen,
      'POST /geteilt/staende': geteiltStaende,
      'POST /geteilt/kontrolle': geteiltKontrolle,
      'POST /kontrolle/erstellen': kontrolleErstellen,
      'POST /kontrolle/widerrufen': kontrolleWiderrufen,
      'GET /kontrolle/lesen': kontrolleLesen,
      'GET /kontrolle/datei': kontrolleDatei,
      'PUT /kontrolle/beilage': kontrolleBeilageHoch,
      'GET /kontrolle/beilage': kontrolleBeilageLesen,
      'GET /konto/stufe': kontoStufe,
      'GET /rolle/liste': rolleListe,
      'GET /verwaltung/nutzer': nutzerListe,
      'POST /rolle/setzen': rolleSetzen,
      'POST /rolle/entfernen': rolleEntfernen,
      'POST /check/senden': checkSenden,
      'POST /route/planen': routePlanen,
      'POST /route/verkehr': routeVerkehr,
      'POST /route/verkehr/nehmen': routeVerkehrNehmen,
      'POST /karte/abfrage': karteAbfrage,
      'GET /laender/stand': laenderStand,
      'GET /laender/teil': laenderTeil,
      'GET /karten/gemeinsam': kartenGemeinsam,
      'POST /karten/melden': karteMelden,
      'POST /karten/zeiten': schleusenZeitenMelden,
      'GET /karten/pruefliste': kartenPruefliste,
      'POST /karten/entscheiden': kartenEntscheiden,
      'POST /quellen/melden': quelleMelden,
      'GET /quellen/liste': quellenListe,
      'POST /quellen/entscheiden': quelleEntscheiden,
      'POST /lesen/senden': lesenSenden,
      'POST /bezahlen/starten': bezahlenStarten,
      'POST /gutschein/pruefen': gutscheinPruefen,
      'POST /gutschein/einloesen': gutscheinEinloesen,
      'POST /gutschein/anlegen': gutscheinAnlegen,
      'GET /gutschein/liste': gutscheinListe,
      'POST /gutschein/loeschen': gutscheinLoeschen,
      'GET /bezahlen/paypal/zurueck': paypalZurueck,
      'GET /bezahlen/paypal/abbruch': paypalAbbruch,
      'GET /bezahlen/verlaengern': verlaengernLink,
      'GET /freischalten': freischaltSeite,
      'POST /freischalten/liste': freischaltListe,
      'POST /freischalten/bestaetigen': freischaltBestaetigen,
      'POST /freischalten/direkt': freischaltDirekt,
      'POST /freischalten/loeschen': freischaltLoeschen,
      'GET /verwaltung/statistik': verwaltungStatistik,
      'GET /verwaltung/bestellungen': verwaltungBestellungen,
      'POST /verwaltung/bestaetigen': verwaltungBestaetigen,
      'POST /verwaltung/direkt': verwaltungDirekt,
      'GET /push/schluessel': pushSchluessel,
      'POST /push/anmelden': pushAnmelden,
      'POST /push/abmelden': pushAbmelden,
      'POST /alarm/senden': alarmSenden,
      'POST /wache/position': wachePosition,
      'POST /wache/ort': wacheOrt,
      'GET /wache/orte': wacheOrte,
      'GET /wache/lage': wacheLage,
      'POST /wache/beenden': wacheEnde,
      'POST /wache/lebt': wacheLebt,
      'POST /wache/ab': wacheAb,
      'POST /wache/meldung': wacheMeldung,
      'POST /wache/fernende': wacheFernende,
      'POST /mob/melden': mobMelden,
      'GET /mob/lage': mobLage,
      'POST /mob/abgesetzt': mobAbgesetzt,
      'POST /mob/beenden': mobBeenden,
      'POST /verwaltung/loeschen': verwaltungLoeschen
    };
    const f = wege[weg];
    if (!f) return antwort(404, { ok: false, error: 'Diese Adresse gibt es beim Dienst nicht.' }, cors);
    const db = datenbank(env);
    if (weg.startsWith('POST /konto/') && weg !== 'POST /konto/abmelden') await aufraeumen(db, jetzt, env);
    const erg = await f(request, env, db, jetzt, optionen);
    if (erg instanceof Response) { if (cors) Object.keys(cors).forEach((k) => erg.headers.set(k, cors[k])); return erg; }
    return antwort(200, erg, cors);
  } catch (e) {
    if (e instanceof HttpFehler) return antwort(e.status, Object.assign({ ok: false, error: e.message }, e.extra), cors);
    if (e && /no such table/i.test(String(e.message || e))) return antwort(503, { ok: false, error: 'Im Dienst fehlen Tabellen in der Datenbank. Die SQL-Zeilen der Einrichtung (Schritt 13b, 13d, 13c, 13e, 13e-5, 13g, 13h, 13i, 13j, 13t und 13u) müssen noch ausgeführt werden.' }, cors);
    return antwort(500, { ok: false, error: 'Im Dienst ist ein Fehler aufgetreten.' }, cors);
  }
}

/* ---------- 13e-4: Bezahlung (seit 2.0.72) ---------- */

/* Festlegung des Nutzers (12.11.2026): nur Jahreszahlung (12 × 4,99 € und 12 × 9,99 €), kein Abo, keine automatische Abbuchung.
   Zusätzliche Online-Recherchen nur in Blöcken zu 5 für 9,99 €. Die Preise stehen nur hier und in js/konto.js (ein Test vergleicht beide).
   Der Dienst speichert nur Stufe und Ablaufdatum, Zahlungsdaten bekommt er nie zu sehen. Für die Buchhaltung gibt es je Zahlung eine Zeile
   in „beleg“ (Nummer, Datum, Adresse, Leistung, Betrag), die auch nach dem Löschen eines Kontos bleibt. */
export const PRODUKTE = {
  mittel: { name: 'MobiMory Mittel, Nutzung für ein Jahr', kurz: 'Mittel (ein Jahr)', cent: 5988, art: 'stufe', stufe: 'mittel' },
  voll: { name: 'MobiMory Voll, Nutzung für ein Jahr', kurz: 'Voll (ein Jahr)', cent: 11988, art: 'stufe', stufe: 'voll' },
  leiher: { name: 'MobiMory Leihtarif, 3 Monate', kurz: 'Leihtarif (3 Monate)', cent: 1000, art: 'leih' },
  recherche5: { name: '5 zusätzliche Online-Recherchen', kurz: '5 Recherchen', cent: 999, art: 'checks', anzahl: 5 },
  route100: { name: '500 zusätzliche Routen', kurz: '500 Routen', cent: 999, art: 'routen', anzahl: 500 }
};
const ERINNERUNG_TAGE = [30, 7];
const LINK_TAGE = 45;
const PAYPAL_BESTELLUNG_TAGE = 3;
const UEBERWEISUNG_BESTELLUNG_TAGE = 60;
const MAX_OFFENE_UEBERWEISUNGEN = 5;
const DIENST_URL_STANDARD = 'https://konto.mobimory.com';

function dienstUrl(env) {
  const u = env && typeof env.DIENST_URL === 'string' ? env.DIENST_URL.trim().replace(/\/+$/, '') : '';
  return /^https:\/\/[^\s/]+$/.test(u) ? u : DIENST_URL_STANDARD;
}
function appUrl(env) { return erlaubteUrspruenge(env)[0] || ''; }
function datumDe(ms) { const d = new Date(ms); return String(d.getUTCDate()).padStart(2, '0') + '.' + String(d.getUTCMonth() + 1).padStart(2, '0') + '.' + d.getUTCFullYear(); }
function plusJahr(ms) { const d = new Date(ms); d.setUTCFullYear(d.getUTCFullYear() + 1); return d.getTime(); }
function centText(cent) { return euroText(cent / 100); }
function centWert(cent) { return (cent / 100).toFixed(2); }

function produktVon(roh) {
  const id = typeof roh === 'string' ? roh : '';
  if (!Object.prototype.hasOwnProperty.call(PRODUKTE, id)) throw new HttpFehler(400, 'Dieses Angebot gibt es nicht.', { feld: 'produkt' });
  return { id, p: PRODUKTE[id] };
}

function paypalEingerichtet(env) {
  return !!(env && typeof env.PAYPAL_CLIENT_ID === 'string' && env.PAYPAL_CLIENT_ID.length > 5 && typeof env.PAYPAL_SECRET === 'string' && env.PAYPAL_SECRET.length > 5);
}
function paypalBasis(env) { return env && env.PAYPAL_LIVE === '1' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com'; }
function ueberweisungDaten(env) {
  const t = (n) => (env && typeof env[n] === 'string' ? env[n].trim() : '');
  const iban = t('UEBERWEISUNG_IBAN').replace(/\s+/g, '');
  const inhaber = t('UEBERWEISUNG_INHABER');
  if (iban.length < 15 || !inhaber) return null;
  return { inhaber, iban, bic: t('UEBERWEISUNG_BIC') };
}
function adminToken(env) { return env && typeof env.FREISCHALT_TOKEN === 'string' && env.FREISCHALT_TOKEN.length >= 20 ? env.FREISCHALT_TOKEN : ''; }
function belegAnschrift(env) { return env && typeof env.BELEG_ANSCHRIFT === 'string' && env.BELEG_ANSCHRIFT.trim() ? env.BELEG_ANSCHRIFT.trim() : ''; }

async function paypalToken(env, holen) {
  const basic = btoa(env.PAYPAL_CLIENT_ID + ':' + env.PAYPAL_SECRET);
  let r, j = null;
  try {
    r = await holen(paypalBasis(env) + '/v1/oauth2/token', { method: 'POST', headers: { Authorization: 'Basic ' + basic, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=client_credentials' });
    j = await r.json();
  } catch (e) { throw new HttpFehler(502, 'PayPal ist gerade nicht erreichbar. Bitte später noch einmal versuchen.'); }
  if (!r.ok || !j || typeof j.access_token !== 'string') throw new HttpFehler(502, 'PayPal hat die Anmeldung des Dienstes abgelehnt.');
  return j.access_token;
}

/* Was ist erlaubt zu kaufen? Das Entwickler-Konto nie, Mittel nicht bei laufendem Voll, Recherchen nur mit Online-Stufe. */
async function bestellPruefen(env, db, nutzerId, produktId, jetzt) {
  const st = await stufePrivat(db, nutzerId, jetzt, false);
  if (st.id === 'entwickler') throw new HttpFehler(400, 'Dieses Konto hat die Stufe Entwickler und braucht nichts zu kaufen.');
  const p = PRODUKTE[produktId];
  if (p.art === 'stufe' && p.stufe === 'mittel' && st.id === 'voll') throw new HttpFehler(400, 'Du hast bereits Voll' + (st.bis ? ' (bis ' + datumDe(st.bis) + ')' : '') + '. Mittel kannst du nach dem Ablauf kaufen.');
  if (p.art === 'leih') {
    if (st.id === 'voll') throw new HttpFehler(400, 'Mit Voll kannst du ohne Grenze leihen. Du brauchst keinen Leihtarif.');
    const n = await db.prepare('SELECT email FROM nutzer WHERE id = ?').bind(nutzerId).first();
    await leihKaufPruefen(env, db, n ? n.email : '', jetzt);
  }
  if (p.art === 'checks' && !st.grenzen.online) throw new HttpFehler(400, 'Zusätzliche Recherchen gibt es ab der Stufe Mittel oder in der Testwoche.');
  if (p.art === 'routen' && !st.grenzen.online) throw new HttpFehler(400, 'Zusätzliche Routen gibt es ab der Stufe Mittel oder in der Testwoche.');
  return st;
}

async function bestellungAnlegen(db, nutzer, produktId, weg, jetzt, gs) {
  const p = PRODUKTE[produktId];
  const id = 'MM-' + zufallCode(8);
  if (gs) {
    /* Mit Gutscheincode (13f-8): bezahlt wird der Preis nach Abzug, der Listenpreis und der Code bleiben an der Bestellung. */
    await gutscheinSchutz(() => db.prepare('INSERT INTO bestellung (id, nutzer_id, email, produkt, cent, weg, paypal_id, erstellt_am, gutschein, liste_cent) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)')
      .bind(id, nutzer.id, nutzer.email, produktId, gs.zahlCent, weg, jetzt, gs.code, p.cent).run());
    return id;
  }
  await db.prepare('INSERT INTO bestellung (id, nutzer_id, email, produkt, cent, weg, paypal_id, erstellt_am) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)').bind(id, nutzer.id, nutzer.email, produktId, p.cent, weg, jetzt).run();
  return id;
}

/* Legt bei PayPal eine Bestellung an und gibt die Adresse zurück, zu der der Kunde zum Bezahlen geht. */
async function paypalBestellen(env, db, nutzer, produktId, jetzt, optionen, gs) {
  if (!paypalEingerichtet(env)) throw new HttpFehler(503, 'Das Bezahlen mit PayPal ist im Dienst noch nicht eingerichtet.');
  await bestellPruefen(env, db, nutzer.id, produktId, jetzt);
  await bremsen(db, await schluesselFuer('bez', nutzer.id), 10, 60 * MINUTE, jetzt, 'Es wurden zu viele Bestellungen hintereinander angelegt.');
  const holen = (optionen && optionen.fetch) || fetch;
  const token = await paypalToken(env, holen);
  const p = PRODUKTE[produktId];
  const cent = gs ? gs.zahlCent : p.cent;
  const bid = await bestellungAnlegen(db, nutzer, produktId, 'paypal', jetzt, gs);
  async function weg() { try { await db.prepare('DELETE FROM bestellung WHERE id = ?').bind(bid).run(); } catch (e) { /* wird später aufgeräumt */ } }
  let r, j = null;
  try {
    r = await holen(paypalBasis(env) + '/v2/checkout/orders', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', 'PayPal-Request-Id': bid },
      body: JSON.stringify({
        intent: 'CAPTURE',
        purchase_units: [{ reference_id: bid, custom_id: bid, description: p.name, amount: { currency_code: 'EUR', value: centWert(cent) } }],
        payment_source: { paypal: { experience_context: {
          brand_name: 'MobiMory', locale: 'de-DE', landing_page: 'LOGIN', shipping_preference: 'NO_SHIPPING', user_action: 'PAY_NOW',
          payment_method_preference: 'IMMEDIATE_PAYMENT_REQUIRED',
          return_url: dienstUrl(env) + '/bezahlen/paypal/zurueck?b=' + bid,
          cancel_url: dienstUrl(env) + '/bezahlen/paypal/abbruch'
        } } }
      })
    });
    j = await r.json();
  } catch (e) { await weg(); throw new HttpFehler(502, 'PayPal ist gerade nicht erreichbar. Bitte später noch einmal versuchen.'); }
  const link = j && Array.isArray(j.links) ? j.links.find((l) => l && (l.rel === 'payer-action' || l.rel === 'approve')) : null;
  if (!r.ok || !j || typeof j.id !== 'string' || !link || !/^https:\/\//.test(link.href || '')) { await weg(); throw new HttpFehler(502, 'PayPal hat die Bestellung nicht angenommen.'); }
  await db.prepare('UPDATE bestellung SET paypal_id = ? WHERE id = ?').bind(j.id, bid).run();
  return { url: link.href, referenz: bid };
}

/* Verbucht eine bezahlte Bestellung: Beleg, Stufe oder Recherchen, Mail. Ein zweiter Aufruf mit derselben Referenz tut nichts. */
async function bestellungAbschliessen(env, db, best, weg, referenz, jetzt) {
  const alt = await db.prepare('SELECT nummer FROM beleg WHERE referenz = ?').bind(referenz).first();
  if (alt) { await db.prepare('DELETE FROM bestellung WHERE id = ?').bind(best.id).run(); return { nummer: alt.nummer, neu: false, bis: null }; }
  const p = PRODUKTE[best.produkt];
  if (!p) throw new HttpFehler(400, 'Dieses Angebot gibt es nicht.');
  const jahr = new Date(jetzt).getUTCFullYear();
  const z = await db.prepare('INSERT INTO zaehler (schluessel, wert) VALUES (?, 1) ON CONFLICT(schluessel) DO UPDATE SET wert = wert + 1 RETURNING wert').bind('beleg:' + jahr).first();
  const nummer = 'MM-' + jahr + '-' + String(z.wert).padStart(4, '0');
  const gsCode = typeof best.gutschein === 'string' && best.gutschein ? best.gutschein : null;
  let gsProzent = null;
  if (gsCode) { try { const z = await db.prepare('SELECT prozent FROM gutschein WHERE code = ?').bind(gsCode).first(); gsProzent = z ? z.prozent : null; } catch (e) { gsProzent = null; } }
  const liste = [gsCode
    ? db.prepare('INSERT INTO beleg (nummer, am, email, produkt, cent, weg, referenz, gutschein, liste_cent) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(nummer, jetzt, best.email, best.produkt, best.cent, weg, referenz, gsCode, best.liste_cent)
    : db.prepare('INSERT INTO beleg (nummer, am, email, produkt, cent, weg, referenz) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(nummer, jetzt, best.email, best.produkt, best.cent, weg, referenz)];
  if (gsCode) {
    /* Zählt die Einlösung, aber nur einmal je Konto (zwei offene Bestellungen mit demselben Code zählen nicht doppelt). */
    liste.push(db.prepare('UPDATE gutschein SET eingeloest = eingeloest + 1 WHERE code = ? AND NOT EXISTS (SELECT 1 FROM gutschein_einloesung WHERE code = ? AND nutzer_id = ?)').bind(gsCode, gsCode, best.nutzer_id));
    liste.push(db.prepare('INSERT OR IGNORE INTO gutschein_einloesung (code, nutzer_id, am, art, referenz) VALUES (?, ?, ?, ?, ?)').bind(gsCode, best.nutzer_id, jetzt, 'rabatt', referenz));
  }
  let bis = null;
  if (p.art === 'stufe') {
    const s = await db.prepare('SELECT stufe, gueltig_bis FROM stufe_konto WHERE nutzer_id = ?').bind(best.nutzer_id).first();
    if (!s || s.stufe !== 'entwickler') {
      const verlaengern = s && s.stufe === p.stufe && s.gueltig_bis !== null && s.gueltig_bis > jetzt;
      bis = plusJahr(verlaengern ? s.gueltig_bis : jetzt);
      liste.push(db.prepare('INSERT OR REPLACE INTO stufe_konto (nutzer_id, stufe, gueltig_bis, geaendert_am) VALUES (?, ?, ?, ?)').bind(best.nutzer_id, p.stufe, bis, jetzt));
    }
  } else if (p.art === 'leih') {
    const t = await leihtarifEintrag(env, db, best.nutzer_id, best.email, jetzt);
    bis = t.ende;
    liste.push(t.anweisung);
  } else if (p.art === 'routen') {
    liste.push(db.prepare('INSERT INTO route_extra (nutzer_id, anzahl) VALUES (?, ?) ON CONFLICT(nutzer_id) DO UPDATE SET anzahl = anzahl + excluded.anzahl').bind(best.nutzer_id, p.anzahl));
  } else {
    liste.push(db.prepare('INSERT INTO check_extra (nutzer_id, anzahl) VALUES (?, ?) ON CONFLICT(nutzer_id) DO UPDATE SET anzahl = anzahl + excluded.anzahl').bind(best.nutzer_id, p.anzahl));
  }
  liste.push(db.prepare('DELETE FROM bestellung WHERE id = ?').bind(best.id));
  await db.batch(liste);
  try { await belegSenden(env, { nummer, am: jetzt, email: best.email, produkt: best.produkt, cent: best.cent, weg, referenz, bis, gutschein: gsCode, listeCent: gsCode ? best.liste_cent : null, prozent: gsProzent }); } catch (e) { console.log('Beleg-Mail nicht gesendet: ' + String(e && e.message || e)); }
  return { nummer, neu: true, bis };
}

/* Der Rabatt steht auf dem Beleg als eigene Zeile (seit 2.0.83): Preis, Rabatt mit Code, dann der gezahlte Betrag. */
function rabattZeilen(b) {
  if (!b.gutschein || !(b.listeCent > b.cent)) return '';
  return '\nPreis: ' + centText(b.listeCent) + '\nRabatt (Code ' + codeAnzeige(b.gutschein) + (b.prozent ? ', ' + prozentText(b.prozent / 100) : '') + '): −' + centText(b.listeCent - b.cent);
}

function belegText(b) {
  const p = PRODUKTE[b.produkt];
  const z = [];
  z.push('Beleg (Rechnung) Nr. ' + b.nummer + '\nDatum: ' + datumDe(b.am));
  z.push('Leistender:\n' + (belegAnschrift(b.env) || 'Ralph Hasslacher, 74372 Sersheim'));
  z.push('Empfänger: ' + b.email);
  z.push('Leistung: ' + p.name + ((p.art === 'stufe' || p.art === 'leih') && b.bis ? ' (Zeitraum ' + datumDe(b.am) + ' bis ' + datumDe(b.bis) + ')' : ' (Leistungszeitpunkt ' + datumDe(b.am) + ')') + rabattZeilen(b) + '\nBetrag: ' + centText(b.cent) + '\nBezahlt per ' + (b.weg === 'paypal' ? 'PayPal' : 'Überweisung') + ', Zahlungsreferenz ' + b.referenz);
  z.push('Gemäß § 19 UStG wird keine Umsatzsteuer berechnet.');
  if (p.art === 'stufe') z.push('Deine Stufe ' + p.stufe.charAt(0).toUpperCase() + p.stufe.slice(1) + (b.bis ? ' gilt jetzt bis ' + datumDe(b.bis) : ' ist freigeschaltet') + '. Es ist kein Abo: Es wird nichts automatisch abgebucht. Vor dem Ablauf bekommst du eine Erinnerung.');
  else if (p.art === 'leih') z.push('Dein Leihtarif' + (b.bis ? ' gilt bis ' + datumDe(b.bis) : ' ist freigeschaltet') + '. Es ist kein Abo: Es wird nichts automatisch abgebucht. 7 und 3 Tage vor dem Ablauf bekommst du eine Erinnerung.');
  else if (p.art === 'routen') z.push('Die ' + p.anzahl + ' Routen sind deinem Konto gutgeschrieben. Sie werden benutzt, wenn dein Kontingent an Routen aufgebraucht ist.');
  else z.push('Die ' + p.anzahl + ' Recherchen sind deinem Konto gutgeschrieben. Sie werden benutzt, wenn dein Kontingent aufgebraucht ist.');
  z.push('Bitte hebe diese Mail als Beleg auf.');
  return z.join('\n\n');
}

/* 2.0.173: Beleg auf Englisch (die Kopie an den Anbieter bleibt deutsch). */
const PRODUKT_EN = { mittel: 'MobiMory Medium, use for one year', voll: 'MobiMory Full, use for one year', leiher: 'MobiMory loan tariff, 3 months', recherche5: '5 additional online researches', route100: '500 additional routes' };
const STUFE_EN = { basic: 'Basic', mittel: 'Medium', voll: 'Full' };
function euroEn(cent) { return '€' + (cent / 100).toFixed(2); }

function belegTextEn(b) {
  const p = PRODUKTE[b.produkt];
  const z = [];
  const rabatt = !b.gutschein || !(b.listeCent > b.cent) ? '' : '\nPrice: ' + euroEn(b.listeCent) + '\nDiscount (code ' + codeAnzeige(b.gutschein) + (b.prozent ? ', ' + Math.round(b.prozent * 10) / 10 + ' %' : '') + '): −' + euroEn(b.listeCent - b.cent);
  z.push('Receipt (invoice) no. ' + b.nummer + '\nDate: ' + datumDe(b.am));
  z.push('Supplier:\n' + (belegAnschrift(b.env) || 'Ralph Hasslacher, 74372 Sersheim'));
  z.push('Recipient: ' + b.email);
  z.push('Service: ' + (PRODUKT_EN[b.produkt] || p.name) + ((p.art === 'stufe' || p.art === 'leih') && b.bis ? ' (period ' + datumDe(b.am) + ' to ' + datumDe(b.bis) + ')' : ' (date of service ' + datumDe(b.am) + ')') + rabatt + '\nAmount: ' + euroEn(b.cent) + '\nPaid by ' + (b.weg === 'paypal' ? 'PayPal' : 'bank transfer') + ', payment reference ' + b.referenz);
  z.push('No VAT is charged under § 19 UStG (German small business rule).');
  if (p.art === 'stufe') z.push('Your ' + (STUFE_EN[p.stufe] || p.stufe) + ' tier ' + (b.bis ? 'is now valid until ' + datumDe(b.bis) : 'is activated') + '. It is not a subscription: nothing is debited automatically. You get a reminder before it ends.');
  else if (p.art === 'leih') z.push('Your loan tariff ' + (b.bis ? 'is valid until ' + datumDe(b.bis) : 'is activated') + '. It is not a subscription: nothing is debited automatically. You get a reminder 7 and 3 days before it ends.');
  else if (p.art === 'routen') z.push('The ' + p.anzahl + ' routes have been credited to your account. They are used when your route allowance is used up.');
  else z.push('The ' + p.anzahl + ' researches have been credited to your account. They are used when your allowance is used up.');
  z.push('Please keep this email as your receipt.');
  return z.join('\n\n');
}

async function belegSenden(env, b) {
  const text = belegText(Object.assign({ env }, b));
  await mailSenden(env, b.email, 'Dein Beleg Nr. ' + b.nummer + ' – MobiMory', text, { betreff: 'Your receipt no. ' + b.nummer + ' – MobiMory', text: belegTextEn(Object.assign({ env }, b)) });
  const kopie = env && typeof env.BELEG_KOPIE === 'string' ? env.BELEG_KOPIE.trim() : '';
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(kopie)) { try { await mailSenden(env, kopie, 'Kopie Beleg ' + b.nummer, text); } catch (e) { /* die Kopie ist nur eine Hilfe */ } }
}

/* ---------- 13f-8: Gutscheincodes beim Bezahlen (seit 2.0.83) ---------- */

/* Festlegung des Nutzers (15.11.2026):
   - Der Code gilt bei PayPal und bei Überweisung.
   - Rabatt: mehr als 0 bis 25 % stufenlos, oder genau 100 %. Alles dazwischen lehnt der Dienst ab (PayPal-Festgebühr).
   - 1 bis 25 %: nur für Neukunden beim ersten Kauf (Konto hat nie bezahlt und nie Mittel oder Voll gehabt). Kein Rabatt bei Recherchen und beim Wechsel von Mittel auf Voll.
     Ein Code für viele (mit Obergrenze) oder persönlich (Grenze 1).
   - 100 %: nur persönlich (Grenze 1), auch für Bestandskunden (Geschenk). Gilt für Mittel oder Voll für 1 bis 12 Monate, ohne Zahlung, PayPal wird nicht aufgerufen.
     Gleiche Stufe: die Laufzeit wird angehängt. Höhere Stufe schon da: Dienst lehnt ab. Mittel da und Code gibt Voll: Voll gilt ab sofort, der Rest von Mittel wird nicht angerechnet.
   - Jeder Code hat ein Ablaufdatum. Nur Admins legen Codes an. */
export const GUTSCHEIN_MAX_PROZENT = 25;
const GUTSCHEIN_RANG = { mittel: 1, voll: 2 };
const GUTSCHEIN_MAX_GRENZE = 100000;
const GUTSCHEIN_MAX_ANZAHL = 1000;
const GUTSCHEIN_MAX_JAHRE = 5;

/* Zeigt ein 8-stelliger Code in zwei Vierergruppen (ABCD-EFGH), andere Codes unverändert. */
function codeAnzeige(code) { const c = String(code || ''); return /^[A-Z0-9]{8}$/.test(c) ? c.slice(0, 4) + '-' + c.slice(4) : c; }
/* Eingabe: Groß, ohne Leerzeichen und Striche. Leer, wenn ungültig. */
function gutscheinCode(roh) {
  const t = typeof roh === 'string' ? roh.toUpperCase().replace(/[\s-]+/g, '') : '';
  return /^[A-Z0-9]{4,24}$/.test(t) ? t : '';
}
function plusMonateMs(ms, n) {
  const d = new Date(ms), tag = d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n);
  const max = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(tag, max));
  return d.getTime();
}

/* Fehlen die Tabellen oder Spalten aus 13f-8.sql, sagt der Dienst es klar. Ohne Code läuft das Bezahlen wie bisher. */
async function gutscheinSchutz(f) {
  try { return await f(); } catch (e) {
    if (e instanceof HttpFehler) throw e;
    if (/no such (table|column)/i.test(String(e && e.message || e))) throw new HttpFehler(503, 'Gutscheincodes gehen noch nicht: Im Dienst fehlen die SQL-Zeilen aus 13f-8.sql. Bitte beim Betreiber melden.');
    throw e;
  }
}

/* Wie viele Versuche pro Stunde: je Konto 20 und je Adresse 60 (Schutz gegen Durchprobieren). */
async function gutscheinBremse(request, db, a, jetzt) {
  await bremsen(db, await schluesselFuer('gs-k', a.id), 20, 60 * MINUTE, jetzt, 'Es wurden zu viele Codes ausprobiert.');
  await bremsen(db, await schluesselFuer('gs-i', request.headers.get('CF-Connecting-IP') || 'unbekannt'), 60, 60 * MINUTE, jetzt, 'Von hier wurden zu viele Codes ausprobiert.');
}

/* Lädt den Code und prüft, ob er für dieses Konto noch zu haben ist. */
async function gutscheinLaden(db, a, roh, jetzt) {
  const code = gutscheinCode(roh);
  if (!code) throw new HttpFehler(400, 'Bitte einen Code eintragen (Buchstaben und Ziffern).', { feld: 'code' });
  const g = await db.prepare('SELECT code, prozent, stufe, monate, grenze, eingeloest, laeuft_ab FROM gutschein WHERE code = ?').bind(code).first();
  if (!g) throw new HttpFehler(400, 'Diesen Code gibt es nicht.', { feld: 'code' });
  if (g.laeuft_ab <= jetzt) throw new HttpFehler(400, 'Dieser Code ist abgelaufen.', { feld: 'code' });
  if (g.eingeloest >= g.grenze) throw new HttpFehler(400, 'Dieser Code ist schon aufgebraucht.', { feld: 'code' });
  const schon = await db.prepare('SELECT 1 AS x FROM gutschein_einloesung WHERE code = ? AND nutzer_id = ?').bind(code, a.id).first();
  if (schon) throw new HttpFehler(400, 'Du hast diesen Code schon eingelöst.', { feld: 'code' });
  return g;
}

/* Neukunde: das Konto hat nie bezahlt (kein Beleg zur E-Mail-Adresse, auch nach einer Kontolöschung) und nie Mittel oder Voll gehabt. */
async function istNeukunde(db, a) {
  const b = await db.prepare('SELECT 1 AS x FROM beleg WHERE lower(email) = ? LIMIT 1').bind(String(a.email || '').toLowerCase()).first();
  if (b) return false;
  const s = await db.prepare("SELECT 1 AS x FROM stufe_konto WHERE nutzer_id = ? AND stufe IN ('mittel', 'voll', 'entwickler')").bind(a.id).first();
  return !s;
}

/* Rabattcode (1 bis 25 %) für ein Angebot: rechnet den Preis. Wirft, wenn der Code hier nicht gilt. */
async function gutscheinRabatt(db, a, g, produktId) {
  const p = PRODUKTE[produktId];
  if (p.art !== 'stufe') throw new HttpFehler(400, 'Der Rabattcode gilt nicht für zusätzliche Recherchen und Routen, nur für den ersten Kauf von Mittel oder Voll.', { feld: 'code' });
  if (!(await istNeukunde(db, a))) throw new HttpFehler(400, 'Dieser Rabattcode gilt nur für Neukunden beim ersten Kauf. Beim Verlängern, beim Wechsel von Mittel auf Voll und bei Recherchen gibt es keinen Rabatt.', { feld: 'code' });
  const rabattCent = Math.round(p.cent * g.prozent / 100);
  return { code: g.code, prozent: g.prozent, listeCent: p.cent, rabattCent, zahlCent: p.cent - rabattCent };
}
function gutscheinAntwort(gs) {
  return { code: codeAnzeige(gs.code), prozent: gs.prozent, preis: centText(gs.listeCent), rabatt: '−' + centText(gs.rabattCent), betrag: centText(gs.zahlCent), cent: gs.zahlCent };
}

/* Beim Bezahlen: gibt die Rechnung des Rabatts zurück. Ein 100-%-Code gehört nicht hierher, er schaltet direkt frei. */
async function gutscheinFuerKauf(db, a, produktId, roh, jetzt) {
  return gutscheinSchutz(async () => {
    const g = await gutscheinLaden(db, a, roh, jetzt);
    if (g.prozent === 100) throw new HttpFehler(400, 'Dieser Code schaltet ohne Bezahlen frei. Bitte „Code einlösen“ wählen.', { feld: 'code' });
    return gutscheinRabatt(db, a, g, produktId);
  });
}

/* Was würde ein 100-%-Code tun? Gibt Stufe und neues Ende zurück oder wirft. Ändert nichts. */
async function gutscheinFreiPlan(env, db, a, g, jetzt) {
  const st = await stufePrivat(db, a.id, jetzt, false);
  if (st.id === 'entwickler') throw new HttpFehler(400, 'Dieses Konto hat die Stufe Entwickler und braucht keinen Code.', { feld: 'code' });
  if (g.stufe === 'leiher') {
    if (st.id === 'voll') throw new HttpFehler(400, 'Mit Voll kannst du ohne Grenze leihen. Dieser Code wäre nicht nützlich.', { feld: 'code' });
    await leihKaufPruefen(env, db, a.email, jetzt);
    return { stufe: 'leiher', name: 'Leihtarif', monate: LEIH_MONATE, bis: plusMonateMs(st.leihBis || jetzt, LEIH_MONATE), verlaengert: !!st.leihBis, ersetzt: null };
  }
  const rc = GUTSCHEIN_RANG[g.stufe];
  if (!rc || !(g.monate >= 1 && g.monate <= 12)) throw new HttpFehler(400, 'Dieser Code ist nicht in Ordnung. Bitte beim Betreiber melden.', { feld: 'code' });
  const rs = GUTSCHEIN_RANG[st.id] || 0;
  if (rs > rc) throw new HttpFehler(400, 'Du hast bereits ' + st.name + (st.bis ? ' (bis ' + datumDe(st.bis) + ')' : '') + '. Dieser Code gibt nur ' + STUFEN[g.stufe].name + ' und wäre nicht nützlich.', { feld: 'code' });
  let start = jetzt;
  if (rs === rc) {
    if (st.bis === null || st.bis === undefined) throw new HttpFehler(400, 'Deine Stufe ' + st.name + ' hat kein Ablaufdatum, der Code wird nicht gebraucht.', { feld: 'code' });
    start = st.bis;
  }
  return { stufe: g.stufe, name: STUFEN[g.stufe].name, monate: g.monate, bis: plusMonateMs(start, g.monate), verlaengert: rs === rc, ersetzt: rs > 0 && rs < rc ? st.name : null };
}

/* App: Code prüfen, bevor bezahlt wird. Rabattcode: Preise der beiden Stufen. 100-%-Code: Stufe, Laufzeit und neues Ende. */
async function gutscheinPruefen(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const b = await bodyLesen(request, MAX_BODY);
  await gutscheinBremse(request, db, a, jetzt);
  return gutscheinSchutz(async () => {
    const g = await gutscheinLaden(db, a, b.code, jetzt);
    if (g.prozent === 100) {
      const plan = await gutscheinFreiPlan(env, db, a, g, jetzt);
      return { ok: true, art: 'frei', code: codeAnzeige(g.code), stufe: plan.stufe, stufeName: plan.name, monate: plan.monate, bis: datumDe(plan.bis), verlaengert: plan.verlaengert, ersetzt: plan.ersetzt };
    }
    const preise = {};
    for (const id of ['mittel', 'voll']) {
      const bp = await bestellPruefen(env, db, a.id, id, jetzt).then(() => true, () => false);
      /* Auch ein Angebot, das gerade nicht kaufbar ist (Mittel bei laufendem Voll), bekommt keinen Preis. */
      if (!bp) continue;
      preise[id] = gutscheinAntwort(await gutscheinRabatt(db, a, g, id));
    }
    return { ok: true, art: 'rabatt', code: codeAnzeige(g.code), prozent: g.prozent, preise };
  });
}

/* 100-%-Code einlösen: Stufe ohne Zahlung setzen. */
async function gutscheinEinloesen(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const b = await bodyLesen(request, MAX_BODY);
  await gutscheinBremse(request, db, a, jetzt);
  return gutscheinSchutz(async () => {
    const g = await gutscheinLaden(db, a, b.code, jetzt);
    if (g.prozent !== 100) throw new HttpFehler(400, 'Das ist ein Rabattcode. Gib ihn beim Bezahlen ein, er schaltet nicht allein frei.', { feld: 'code' });
    const plan = await gutscheinFreiPlan(env, db, a, g, jetzt);
    /* Erst die Einlösung sichern (nur wenn noch frei und nicht abgelaufen), dann Stufe setzen. */
    const r = await db.prepare('UPDATE gutschein SET eingeloest = eingeloest + 1 WHERE code = ? AND eingeloest < grenze AND laeuft_ab > ?').bind(g.code, jetzt).run();
    if (!(r && r.meta && r.meta.changes === 1)) throw new HttpFehler(400, 'Dieser Code ist schon aufgebraucht.', { feld: 'code' });
    try {
      await db.batch([
        plan.stufe === 'leiher' ? (await leihtarifEintrag(env, db, a.id, a.email, jetzt)).anweisung
          : db.prepare('INSERT OR REPLACE INTO stufe_konto (nutzer_id, stufe, gueltig_bis, geaendert_am) VALUES (?, ?, ?, ?)').bind(a.id, plan.stufe, plan.bis, jetzt),
        db.prepare('INSERT INTO gutschein_einloesung (code, nutzer_id, am, art, referenz) VALUES (?, ?, ?, ?, ?)').bind(g.code, a.id, jetzt, 'frei', plan.stufe + ':' + plan.monate)
      ]);
    } catch (e) {
      try { await db.prepare('UPDATE gutschein SET eingeloest = eingeloest - 1 WHERE code = ? AND eingeloest > 0').bind(g.code).run(); } catch (e2) { /* Support */ }
      throw e;
    }
    const text = 'Hallo,\n\ndein Code ' + codeAnzeige(g.code) + ' ist eingelöst. Dein MobiMory ' + plan.name + ' gilt jetzt bis ' + datumDe(plan.bis) + '.\n\n'
      + (plan.ersetzt ? 'Die restliche Zeit deiner Stufe ' + plan.ersetzt + ' wird nicht angerechnet, ' + plan.name + ' gilt ab sofort.\n\n' : '')
      + 'Es ist kein Abo: Es wird nichts abgebucht. Vor dem Ablauf bekommst du eine Erinnerung. Es wurde nichts bezahlt, deshalb gibt es keinen Beleg.';
    const en = { betreff: 'MobiMory: your code has been redeemed', text: 'Hello,\n\nyour code ' + codeAnzeige(g.code) + ' has been redeemed. Your MobiMory ' + (STUFE_EN[plan.stufe] || plan.name) + ' is now valid until ' + datumDe(plan.bis) + '.\n\n'
      + (plan.ersetzt ? 'The remaining time of your ' + (STUFE_EN[String(plan.ersetzt).toLowerCase()] || (plan.ersetzt === 'Mittel' ? 'Medium' : plan.ersetzt)) + ' tier is not credited, the new tier applies immediately.\n\n' : '')
      + 'It is not a subscription: nothing is debited. You get a reminder before it ends. Nothing was paid, so there is no receipt.' };
    try { await mailSenden(env, a.email, 'MobiMory: Dein Code ist eingelöst', text, en); } catch (e) { /* die Mail ist nur eine Hilfe */ }
    return { ok: true, art: 'frei', stufe: plan.stufe, stufeName: plan.name, bis: plan.bis, bisText: datumDe(plan.bis) };
  });
}

/* ---- nur Admins: anlegen, auflisten, löschen ---- */

async function gutscheinAnlegen(request, env, db, jetzt) {
  const a = await nurAdmin(request, db, jetzt);
  const b = await bodyLesen(request, MAX_BODY);
  const proz = Number(String(b.prozent === undefined || b.prozent === null ? '' : b.prozent).trim().replace(',', '.'));
  const prozent = Math.round(proz * 100) / 100;
  if (!Number.isFinite(proz) || String(b.prozent).trim() === '' || !((prozent > 0 && prozent <= GUTSCHEIN_MAX_PROZENT) || prozent === 100)) {
    throw new HttpFehler(400, 'Der Rabatt muss mehr als 0 und höchstens ' + GUTSCHEIN_MAX_PROZENT + ' % sein, oder genau 100 %. Dazwischen geht nicht.', { feld: 'prozent' });
  }
  const frei = prozent === 100;
  let stufe = null, monate = null, grenze = 1;
  if (frei) {
    if (b.stufe !== 'leiher' && !Object.prototype.hasOwnProperty.call(GUTSCHEIN_RANG, b.stufe)) throw new HttpFehler(400, 'Bei 100 % muss Mittel, Voll oder der Leihtarif gewählt sein.', { feld: 'stufe' });
    stufe = b.stufe;
    monate = b.stufe === 'leiher' ? LEIH_MONATE : Number(b.monate);
    if (!Number.isInteger(monate) || monate < 1 || monate > 12) throw new HttpFehler(400, 'Die Laufzeit muss 1 bis 12 Monate sein.', { feld: 'monate' });
  } else {
    grenze = b.grenze === undefined || b.grenze === null || String(b.grenze).trim() === '' ? 1 : Number(b.grenze);
    if (!Number.isInteger(grenze) || grenze < 1 || grenze > GUTSCHEIN_MAX_GRENZE) throw new HttpFehler(400, 'Die Obergrenze der Einlösungen muss eine ganze Zahl von 1 bis ' + GUTSCHEIN_MAX_GRENZE + ' sein.', { feld: 'grenze' });
  }
  const tag = datumTeile(b.laeuftAb);
  if (!tag) throw new HttpFehler(400, 'Das Ablaufdatum fehlt oder ist ungültig (Jahr-Monat-Tag).', { feld: 'laeuftAb' });
  const ablauf = tagEnde(b.laeuftAb);
  if (ablauf <= jetzt) throw new HttpFehler(400, 'Das Ablaufdatum muss in der Zukunft liegen.', { feld: 'laeuftAb' });
  if (ablauf > jetzt + GUTSCHEIN_MAX_JAHRE * 366 * TAG) throw new HttpFehler(400, 'Das Ablaufdatum darf höchstens ' + GUTSCHEIN_MAX_JAHRE + ' Jahre entfernt sein.', { feld: 'laeuftAb' });
  const notiz = typeof b.notiz === 'string' ? b.notiz.trim().slice(0, 80) : '';
  /* Empfänger der Mail (freiwillig, 13f-9): wird nur zum Senden gebraucht und nicht gespeichert. */
  let empfaenger = '';
  if (typeof b.empfaenger === 'string' && b.empfaenger.trim()) {
    try { empfaenger = emailNormal(b.empfaenger); } catch (e) { throw new HttpFehler(400, 'Die E-Mail-Adresse des Empfängers ist ungültig.', { feld: 'empfaenger' }); }
  }
  /* Ein 100-%-Code ist Geld wert: Er wird immer zufällig erzeugt, nie frei gewählt. */
  const eigener = !frei && typeof b.code === 'string' && b.code.trim() ? gutscheinCode(b.code) : '';
  if (!frei && typeof b.code === 'string' && b.code.trim() && !eigener) throw new HttpFehler(400, 'Der Code darf nur Buchstaben und Ziffern enthalten (4 bis 24 Zeichen).', { feld: 'code' });
  return gutscheinSchutz(async () => {
    const n = await db.prepare('SELECT COUNT(*) AS n FROM gutschein').first();
    if (n && n.n >= GUTSCHEIN_MAX_ANZAHL) throw new HttpFehler(400, 'Es sind höchstens ' + GUTSCHEIN_MAX_ANZAHL + ' Codes möglich. Bitte alte löschen.');
    let code = eigener;
    if (eigener) {
      const da = await db.prepare('SELECT 1 AS x FROM gutschein WHERE code = ?').bind(eigener).first();
      if (da) throw new HttpFehler(400, 'Diesen Code gibt es schon.', { feld: 'code' });
    } else {
      for (let i = 0; i < 5 && !code; i++) {
        const c = zufallCode(8);
        const da = await db.prepare('SELECT 1 AS x FROM gutschein WHERE code = ?').bind(c).first();
        if (!da) code = c;
      }
      if (!code) throw new HttpFehler(500, 'Es konnte kein freier Code erzeugt werden. Bitte noch einmal versuchen.');
    }
    await db.prepare('INSERT INTO gutschein (code, prozent, stufe, monate, grenze, eingeloest, laeuft_ab, erstellt_am, erstellt_von, notiz) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?)')
      .bind(code, prozent, stufe, monate, grenze, ablauf, jetzt, a.email, notiz || null).run();
    const antwort = { ok: true, code: codeAnzeige(code) };
    if (empfaenger) {
      let r = null;
      try { const g = { code, prozent, stufe, monate, grenze, ablauf };
        r = await mailSenden(env, empfaenger, gutscheinMailBetreff(grenze), gutscheinMailText(g), { betreff: grenze > 1 ? 'MobiMory: voucher code to pass on' : 'MobiMory: your voucher code', text: gutscheinMailTextEn(g) }); } catch (e) { r = null; }
      antwort.mail = !!(r && r.gesendet === true);
    }
    return antwort;
  });
}

/* Mail beim Anlegen (13f-9). Persönlicher Code (Grenze 1): an die Person, die ihn einlöst. Code für viele: an den, der ihn verteilt. */
function gutscheinMailTextEn(g) {
  const frei = g.prozent === 100, viele = g.grenze > 1;
  const was = frei
    ? (g.stufe === 'leiher' ? 'loan tariff' : (STUFE_EN[g.stufe] || STUFEN[g.stufe].name)) + ' for ' + g.monate + (g.monate === 1 ? ' month' : ' months') + ', without payment'
    : (Math.round(g.prozent * 100) / 100) + ' % discount on the first purchase of Medium or Full (new customers only)';
  return 'Hello,\n\n'
    + (viele ? 'here is a MobiMory code to pass on:' : 'there is a MobiMory code for you:') + '\n\n'
    + codeAnzeige(g.code) + '\n\n'
    + 'What it does: ' + was + '.\n'
    + 'It is valid until ' + datumDe(g.ablauf) + (viele ? ' and can be redeemed ' + g.grenze + ' times (once per account).' : ' and can be redeemed once.') + '\n\n'
    + (viele ? 'How the recipients redeem it: ' : 'How to redeem it: ')
    + 'In the app under Account › Your tier › Voucher code, enter it at the offer you want (' + (g.stufe === 'leiher' ? 'loan tariff' : 'Medium or Full') + '), tap “Check code” and then ' + (frei ? '“Redeem code”.' : 'pay as usual. The price is then shown with the discount.') + '\n\n'
    + 'Please only pass the code on if that is intended.';
}

function gutscheinMailBetreff(grenze) { return grenze > 1 ? 'MobiMory: Gutscheincode zum Weitergeben' : 'MobiMory: Dein Gutscheincode'; }
function gutscheinMailText(g) {
  const frei = g.prozent === 100;
  const was = frei
    ? (g.stufe === 'leiher' ? 'Leihtarif' : STUFEN[g.stufe].name) + ' für ' + g.monate + (g.monate === 1 ? ' Monat' : ' Monate') + ', ohne Bezahlen'
    : String(Math.round(g.prozent * 100) / 100).replace('.', ',') + ' % Rabatt auf den ersten Kauf von Mittel oder Voll (nur für Neukunden)';
  const viele = g.grenze > 1;
  return 'Hallo,\n\n'
    + (viele ? 'hier ist ein MobiMory-Code zum Weitergeben:' : 'für dich gibt es einen MobiMory-Code:') + '\n\n'
    + codeAnzeige(g.code) + '\n\n'
    + 'Das bewirkt er: ' + was + '.\n'
    + 'Er gilt bis ' + datumDe(g.ablauf) + (viele ? ' und kann ' + g.grenze + '-mal eingelöst werden (je Konto einmal).' : ' und kann einmal eingelöst werden.') + '\n\n'
    + (viele ? 'So lösen ihn die Empfänger ein: ' : 'So löst du ihn ein: ')
    + 'In der App unter Konto › Deine Stufe › Gutscheincode bei dem Angebot eintragen, das gewünscht ist (' + (g.stufe === 'leiher' ? 'Leihtarif' : 'Mittel oder Voll') + '), „Code prüfen“ antippen und dann ' + (frei ? '„Code einlösen“.' : 'wie gewohnt bezahlen. Der Preis steht dann mit Rabatt da.') + '\n\n'
    + 'Bitte gib den Code nur weiter, wenn das so gedacht ist.';
}

async function gutscheinListe(request, env, db, jetzt) {
  await nurAdmin(request, db, jetzt);
  return gutscheinSchutz(async () => {
    const r = await db.prepare('SELECT code, prozent, stufe, monate, grenze, eingeloest, laeuft_ab, erstellt_am, notiz FROM gutschein ORDER BY erstellt_am DESC, code LIMIT 300').all();
    return { ok: true, codes: (r.results || []).map((x) => ({ code: codeAnzeige(x.code), prozent: x.prozent, stufe: x.stufe || null, monate: x.monate === undefined ? null : x.monate, grenze: x.grenze, eingeloest: x.eingeloest,
      laeuftAb: datumText(x.laeuft_ab), abgelaufen: x.laeuft_ab <= jetzt, aufgebraucht: x.eingeloest >= x.grenze, notiz: x.notiz || '' })) };
  });
}

async function gutscheinLoeschen(request, env, db, jetzt) {
  await nurAdmin(request, db, jetzt);
  const b = await bodyLesen(request, MAX_BODY);
  const code = gutscheinCode(b.code);
  if (!code) throw new HttpFehler(400, 'Der Code fehlt.', { feld: 'code' });
  return gutscheinSchutz(async () => {
    await db.prepare('DELETE FROM gutschein WHERE code = ?').bind(code).run();
    return { ok: true };
  });
}

/* ---------- die Wege ---------- */

const SEITE_KOPF = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'" };
function kleineSeite(titel, text, status, link) {
  const a = link && /^https:\/\//.test(link.url) ? '<p><a href="' + htmlSauber(link.url).replace(/"/g, '&quot;') + '">' + htmlSauber(link.text) + '</a></p>' : '';
  const html = '<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>' + htmlSauber(titel) + '</title>'
    + '<style>body{font-family:system-ui,sans-serif;max-width:32rem;margin:2rem auto;padding:0 1rem;line-height:1.5}a{font-size:1.2rem}</style></head><body><h1>' + htmlSauber(titel) + '</h1><p>' + htmlSauber(text) + '</p>' + a + '</body></html>';
  return new Response(html, { status: status || 200, headers: SEITE_KOPF });
}

/* App: Bezahlen starten. weg = „paypal“ (Antwort mit Adresse) oder „ueberweisung“ (Antwort mit Bankdaten und Verwendungszweck). */
async function bezahlenStarten(request, env, db, jetzt, optionen) {
  const a = await authentifizieren(request, db, jetzt);
  const b = await bodyLesen(request, MAX_BODY);
  const { id, p } = produktVon(b.produkt);
  const weg = b.weg === 'ueberweisung' ? 'ueberweisung' : (b.weg === 'paypal' ? 'paypal' : '');
  if (!weg) throw new HttpFehler(400, 'Der Zahlungsweg fehlt oder ist unbekannt.', { feld: 'weg' });
  /* Gutscheincode (13f-8): nur ein Rabattcode (1 bis 25 %) gilt beim Bezahlen. Ohne Code läuft alles wie bisher. */
  const codeRoh = typeof b.code === 'string' ? b.code.trim() : '';
  const gs = codeRoh ? await gutscheinFuerKauf(db, a, id, codeRoh, jetzt) : null;
  const preis = gs ? gs.zahlCent : p.cent;
  if (weg === 'paypal') {
    const r = await paypalBestellen(env, db, { id: a.id, email: a.email }, id, jetzt, optionen, gs);
    return Object.assign({ ok: true, weg, produkt: id, betrag: centText(preis), url: r.url }, gs ? { rabatt: gutscheinAntwort(gs) } : {});
  }
  const bank = ueberweisungDaten(env);
  if (!bank) throw new HttpFehler(503, 'Die Überweisung ist im Dienst noch nicht eingerichtet.');
  await bestellPruefen(env, db, a.id, id, jetzt);
  await bremsen(db, await schluesselFuer('bez', a.id), 10, 60 * MINUTE, jetzt, 'Es wurden zu viele Bestellungen hintereinander angelegt.');
  const offen = await db.prepare("SELECT COUNT(*) AS n FROM bestellung WHERE nutzer_id = ? AND weg = 'ueberweisung'").bind(a.id).first();
  if (offen && offen.n >= MAX_OFFENE_UEBERWEISUNGEN) throw new HttpFehler(400, 'Es warten schon ' + MAX_OFFENE_UEBERWEISUNGEN + ' Überweisungen auf Geldeingang. Bitte warte, bis sie verbucht sind.');
  const ref = await bestellungAnlegen(db, { id: a.id, email: a.email }, id, 'ueberweisung', jetzt, gs);
  const text = 'Du hast ' + p.name + ' für ' + centText(preis) + ' bestellt' + (gs ? ' (Preis ' + centText(p.cent) + ', Rabatt mit Code ' + codeAnzeige(gs.code) + ': −' + centText(gs.rabattCent) + ')' : '') + '. Bitte überweise den Betrag:\n\n'
    + 'Empfänger: ' + bank.inhaber + '\nIBAN: ' + bank.iban + (bank.bic ? '\nBIC: ' + bank.bic : '') + '\nBetrag: ' + centText(preis) + '\nVerwendungszweck: ' + ref
    + '\n\nBitte genau diesen Verwendungszweck angeben, damit die Zahlung zugeordnet wird. Nach Geldeingang wird dein Konto freigeschaltet, du bekommst dann eine Mail mit dem Beleg. Es ist kein Abo, es wird nichts abgebucht.';
  let mail = false;
  const en = { betreff: 'Your bank transfer to MobiMory (' + ref + ')', text: 'You have ordered ' + (PRODUKT_EN[id] || p.name) + ' for ' + euroEn(preis) + (gs ? ' (price ' + euroEn(p.cent) + ', discount with code ' + codeAnzeige(gs.code) + ': −' + euroEn(gs.rabattCent) + ')' : '') + '. Please transfer the amount:\n\n'
    + 'Recipient: ' + bank.inhaber + '\nIBAN: ' + bank.iban + (bank.bic ? '\nBIC: ' + bank.bic : '') + '\nAmount: ' + euroEn(preis) + '\nPayment reference: ' + ref
    + '\n\nPlease give exactly this payment reference so the payment can be assigned. After the money arrives your account is activated and you get an email with the receipt. It is not a subscription, nothing is debited.' };
  try { await mailSenden(env, a.email, 'Deine Überweisung an MobiMory (' + ref + ')', text, en); mail = true; } catch (e) { mail = false; }
  return Object.assign({ ok: true, weg, produkt: id, betrag: centText(preis), referenz: ref, empfaenger: bank.inhaber, iban: bank.iban, bic: bank.bic, verwendungszweck: ref, mail }, gs ? { rabatt: gutscheinAntwort(gs) } : {});
}

/* PayPal schickt den Kunden nach dem Bezahlen hierher zurück: Die Zahlung wird abgeschlossen (capture) und die Stufe gesetzt. */
async function paypalZurueck(request, env, db, jetzt, optionen) {
  const bid = (new URL(request.url).searchParams.get('b') || '').toUpperCase();
  const app = appUrl(env) ? { url: appUrl(env), text: 'Zurück zur App' } : null;
  if (!/^MM-[A-Z0-9]{8}$/.test(bid)) return kleineSeite('Unbekannte Bestellung', 'Diese Adresse gehört zu keiner Bestellung.', 404, app);
  const best = await db.prepare("SELECT * FROM bestellung WHERE id = ? AND weg = 'paypal'").bind(bid).first();
  if (!best || !best.paypal_id) return kleineSeite('Schon verbucht', 'Diese Zahlung ist schon verbucht oder die Bestellung gibt es nicht mehr. Öffne die App: Unter Konto siehst du deine Stufe.', 200, app);
  const holen = (optionen && optionen.fetch) || fetch;
  const token = await paypalToken(env, holen);
  const kopf = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  let order = null;
  try {
    const r = await holen(paypalBasis(env) + '/v2/checkout/orders/' + encodeURIComponent(best.paypal_id) + '/capture', { method: 'POST', headers: Object.assign({ 'PayPal-Request-Id': best.id + '-capture' }, kopf), body: '{}' });
    let j = null;
    try { j = await r.json(); } catch (e) { j = null; }
    if (r.ok) order = j;
    else if (/ORDER_ALREADY_CAPTURED/.test(JSON.stringify(j || {}))) {
      const g = await holen(paypalBasis(env) + '/v2/checkout/orders/' + encodeURIComponent(best.paypal_id), { method: 'GET', headers: kopf });
      order = g.ok ? await g.json() : null;
    }
  } catch (e) { order = null; }
  const pu = order && Array.isArray(order.purchase_units) ? order.purchase_units[0] : null;
  const cap = pu && pu.payments && Array.isArray(pu.payments.captures) ? pu.payments.captures[0] : null;
  if (!order || order.status !== 'COMPLETED' || !cap || cap.status !== 'COMPLETED' || typeof cap.id !== 'string') {
    return kleineSeite('Zahlung nicht abgeschlossen', 'Die Zahlung ist bei PayPal nicht abgeschlossen worden. Es wurde nichts abgebucht oder sie ist noch in Prüfung. Du kannst es in der App noch einmal versuchen.', 200, app);
  }
  if (!cap.amount || cap.amount.currency_code !== 'EUR' || cap.amount.value !== centWert(best.cent)) {
    console.log('Bezahlung: Betrag passt nicht, Bestellung ' + best.id);
    return kleineSeite('Betrag stimmt nicht', 'Der bezahlte Betrag passt nicht zur Bestellung. Das Konto wurde nicht freigeschaltet. Bitte melde dich beim Betreiber (info@mobimory.com) und nenne die Bestellnummer ' + best.id + '.', 200, app);
  }
  const erg = await bestellungAbschliessen(env, db, best, 'paypal', cap.id, jetzt);
  return kleineSeite('Danke, die Zahlung ist angekommen', 'Dein Konto ist freigeschaltet' + (erg.bis ? ' bis ' + datumDe(erg.bis) : '') + '. Der Beleg ' + erg.nummer + ' kommt per E-Mail. Öffne die App, unter Konto siehst du die neue Stufe.', 200, app);
}

async function paypalAbbruch(request, env) {
  const app = appUrl(env) ? { url: appUrl(env), text: 'Zurück zur App' } : null;
  return kleineSeite('Bezahlen abgebrochen', 'Du hast das Bezahlen abgebrochen. Es wurde nichts abgebucht.', 200, app);
}

/* Link aus der Erinnerungsmail: gehört zu einem Konto und einem Angebot, gilt 45 Tage, legt die PayPal-Bestellung an und leitet weiter. */
async function linkToken(env, nutzerId, produktId, bis) {
  const teil = zuBase64Url(kodieren.encode(nutzerId + '|' + produktId + '|' + bis));
  return teil + '.' + zuHex(await hmac(pepper(env), 'zahllink:' + teil));
}
async function verlaengernLink(request, env, db, jetzt, optionen) {
  const t = new URL(request.url).searchParams.get('t') || '';
  const m = /^([A-Za-z0-9_-]{10,300})\.([0-9a-f]{64})$/.exec(t);
  const app = appUrl(env) ? { url: appUrl(env), text: 'Zur App' } : null;
  if (!m) return kleineSeite('Link ungültig', 'Dieser Link ist ungültig. Öffne die App, dort kannst du unter Konto bezahlen.', 400, app);
  const soll = await hmac(pepper(env), 'zahllink:' + m[1]);
  const ist = new Uint8Array(m[2].match(/../g).map((x) => parseInt(x, 16)));
  if (!gleich(soll, ist)) return kleineSeite('Link ungültig', 'Dieser Link ist ungültig. Öffne die App, dort kannst du unter Konto bezahlen.', 400, app);
  const teile = new TextDecoder().decode(ausBase64Url(m[1])).split('|');
  const bis = Number(teile[2]);
  if (teile.length !== 3 || !Number.isFinite(bis) || bis < jetzt) return kleineSeite('Link abgelaufen', 'Dieser Link gilt nicht mehr. Öffne die App, dort kannst du unter Konto bezahlen.', 400, app);
  const n = await db.prepare('SELECT id, email FROM nutzer WHERE id = ?').bind(teile[0]).first();
  if (!n || !Object.prototype.hasOwnProperty.call(PRODUKTE, teile[1])) return kleineSeite('Link ungültig', 'Dieser Link gehört zu keinem Konto mehr.', 400, app);
  try {
    const r = await paypalBestellen(env, db, n, teile[1], jetzt, optionen);
    return new Response(null, { status: 302, headers: { Location: r.url, 'Cache-Control': 'no-store' } });
  } catch (e) {
    if (e instanceof HttpFehler) return kleineSeite('Bezahlen gerade nicht möglich', e.message, 200, app);
    throw e;
  }
}

/* Erinnerung vor dem Ablauf: je Konto und Ablaufdatum eine Mail bei 30 und eine bei 7 Tagen (nie beide auf einmal). Läuft im Cron-Auslöser mit. */
/* 13p: Leihtarif, 7 und 3 Tage vor dem Ablauf, mit dem Hinweis auf die eigene Sicherung. Gemerkt als 1007 und 1003 in „erinnerung“. */
async function leihErinnerungen(env, db, jetzt, ergebnis) {
  let zeilen;
  try {
    zeilen = (await db.prepare('SELECT l.nutzer_id AS nutzer_id, MAX(l.ende_am) AS bis, n.email AS email FROM leihtarif l JOIN nutzer n ON n.id = l.nutzer_id GROUP BY l.nutzer_id, n.email HAVING MAX(l.ende_am) > ? AND MAX(l.ende_am) <= ?').bind(jetzt, jetzt + 7 * TAG).all()).results || [];
  } catch (e) { if (fehltTabelle(e)) return; throw e; }
  for (const z of zeilen) {
    const tage = (z.bis - jetzt) <= 3 * TAG ? 1003 : 1007;
    try {
      if (await db.prepare('SELECT 1 AS x FROM erinnerung WHERE nutzer_id = ? AND gueltig_bis = ? AND tage = ?').bind(z.nutzer_id, z.bis, tage).first()) continue;
      await db.prepare('INSERT OR IGNORE INTO erinnerung (nutzer_id, gueltig_bis, tage) VALUES (?, ?, ?)').bind(z.nutzer_id, z.bis, tage).run();
    } catch (e) { if (fehltTabelle(e)) return; throw e; }
    const rest = Math.max(1, Math.ceil((z.bis - jetzt) / TAG));
    const text = 'Hallo,\n\ndein MobiMory Leihtarif läuft am ' + datumDe(z.bis) + ' ab (in ' + rest + ' Tag' + (rest === 1 ? '' : 'en') + ').\n\n'
      + 'Bitte sichere vorher deine Reise: Erstelle in der App dein Reisebuch und speichere eine Sicherung auf deinem Gerät.\n\n'
      + 'Danach enden nur das Leihen und Nutzen. Deine Reisen bleiben lesbar, das Reisebuch bleibt kostenlos. Weiter geht es unter Konto mit einem neuen Leihtarif (10 € für 3 Monate) oder einem Gutschein.\n\nEs ist kein Abo: Es wird nichts abgebucht.';
    const en = { betreff: 'MobiMory: your loan tariff ends soon', text: 'Hello,\n\nyour MobiMory loan tariff ends on ' + datumDe(z.bis) + ' (in ' + rest + ' day' + (rest === 1 ? '' : 's') + ').\n\n'
      + 'Please secure your trip beforehand: create your travel book in the app and save a backup on your device.\n\n'
      + 'Afterwards only borrowing and using end. Your trips stay readable, the travel book stays free. You can continue under Account with a new loan tariff (€10 for 3 months) or a voucher.\n\nIt is not a subscription: nothing is debited.' };
    try { await mailSenden(env, z.email, 'MobiMory: Dein Leihtarif läuft bald ab', text, en); ergebnis.gesendet += 1; } catch (e) {
      ergebnis.fehler += 1;
      try { await db.prepare('DELETE FROM erinnerung WHERE nutzer_id = ? AND gueltig_bis = ? AND tage = ?').bind(z.nutzer_id, z.bis, tage).run(); } catch (e2) { /* nächster Lauf */ }
    }
  }
}

export async function erinnerungenSenden(env, db, jetzt) {
  const ergebnis = { gesendet: 0, fehler: 0 };
  await leihErinnerungen(env, db, jetzt, ergebnis);
  await lizenzErinnerungen(env, db, jetzt, ergebnis);
  let zeilen;
  try {
    zeilen = await db.prepare("SELECT s.nutzer_id AS nutzer_id, s.stufe AS stufe, s.gueltig_bis AS bis, n.email AS email FROM stufe_konto s JOIN nutzer n ON n.id = s.nutzer_id WHERE s.stufe IN ('mittel', 'voll') AND s.gueltig_bis IS NOT NULL AND s.gueltig_bis > ? AND s.gueltig_bis <= ? ORDER BY s.gueltig_bis LIMIT 50")
      .bind(jetzt, jetzt + ERINNERUNG_TAGE[0] * TAG).all();
  } catch (e) { if (fehltTabelle(e)) return ergebnis; throw e; }
  for (const z of (zeilen.results || [])) {
    const tage = (z.bis - jetzt) <= ERINNERUNG_TAGE[1] * TAG ? ERINNERUNG_TAGE[1] : ERINNERUNG_TAGE[0];
    let schon;
    try { schon = await db.prepare('SELECT 1 AS x FROM erinnerung WHERE nutzer_id = ? AND gueltig_bis = ? AND tage = ?').bind(z.nutzer_id, z.bis, tage).first(); } catch (e) { if (fehltTabelle(e)) return ergebnis; throw e; }
    if (schon) continue;
    await db.prepare('INSERT OR IGNORE INTO erinnerung (nutzer_id, gueltig_bis, tage) VALUES (?, ?, ?)').bind(z.nutzer_id, z.bis, tage).run();
    try {
      const p = PRODUKTE[z.stufe];
      let link = '';
      if (paypalEingerichtet(env)) link = dienstUrl(env) + '/bezahlen/verlaengern?t=' + await linkToken(env, z.nutzer_id, z.stufe, jetzt + LINK_TAGE * TAG);
      const rest = Math.max(1, Math.ceil((z.bis - jetzt) / TAG));
      const text = 'Hallo,\n\ndein MobiMory ' + STUFEN[z.stufe].name + ' läuft am ' + datumDe(z.bis) + ' ab (in ' + rest + ' Tag' + (rest === 1 ? '' : 'en') + ').\n\n'
        + 'Wenn du weitermachen möchtest, kannst du für ein weiteres Jahr bezahlen (' + centText(p.cent) + ', also 12 × ' + centText(p.cent / 12) + '):\n'
        + (link ? '\nMit PayPal: ' + link + '\n' : '')
        + '\n' + (appUrl(env) ? 'In der App (' + appUrl(env) + ') geht es unter Konto › Deine Stufe, dort auch per Überweisung.' : 'In der App geht es unter Konto › Deine Stufe, dort auch per Überweisung.')
        + '\n\nEs ist kein Abo: Es wird nichts automatisch abgebucht. Läuft die Zeit ab, bleibt dein Konto auf Basic (1 Fahrzeug, keine Online-Checks). Deine Daten auf dem Gerät bleiben.\n\nWenn du nicht weitermachen möchtest, musst du nichts tun.';
      const stufeEn = STUFE_EN[z.stufe] || STUFEN[z.stufe].name;
      await mailSenden(env, z.email, 'MobiMory: Dein ' + STUFEN[z.stufe].name + ' läuft bald ab', text, { betreff: 'MobiMory: your ' + stufeEn + ' tier ends soon', text:
        'Hello,\n\nyour MobiMory ' + stufeEn + ' ends on ' + datumDe(z.bis) + ' (in ' + rest + ' day' + (rest === 1 ? '' : 's') + ').\n\n'
        + 'If you want to continue, you can pay for another year (' + euroEn(p.cent) + ', that is 12 × ' + euroEn(p.cent / 12) + '):\n'
        + (link ? '\nWith PayPal: ' + link + '\n' : '')
        + '\n' + (appUrl(env) ? 'In the app (' + appUrl(env) + ') go to Account › Your tier, also by bank transfer.' : 'In the app go to Account › Your tier, also by bank transfer.')
        + '\n\nIt is not a subscription: nothing is debited automatically. When the time ends your account stays on Basic (1 vehicle, no online checks). Your data on the device remains.\n\nIf you do not want to continue, you do not have to do anything.' });
      ergebnis.gesendet += 1;
    } catch (e) {
      ergebnis.fehler += 1;
      try { await db.prepare('DELETE FROM erinnerung WHERE nutzer_id = ? AND gueltig_bis = ? AND tage = ?').bind(z.nutzer_id, z.bis, tage).run(); } catch (e2) { /* nächster Lauf */ }
    }
  }
  return ergebnis;
}

async function bestellungenAufraeumen(db, jetzt) {
  try {
    await db.batch([
      db.prepare("DELETE FROM bestellung WHERE weg = 'paypal' AND erstellt_am <= ?").bind(jetzt - PAYPAL_BESTELLUNG_TAGE * TAG),
      db.prepare("DELETE FROM bestellung WHERE weg = 'ueberweisung' AND erstellt_am <= ?").bind(jetzt - UEBERWEISUNG_BESTELLUNG_TAGE * TAG),
      db.prepare('DELETE FROM erinnerung WHERE gueltig_bis <= ?').bind(jetzt - 400 * TAG)
    ]);
  } catch (e) { if (!fehltTabelle(e)) throw e; }
}

/* ---------- Freischalt-Seite nur für den Betreiber (Überweisungen) ---------- */

const FREISCHALT_SEITE = '<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>MobiMory Freischalten</title>'
  + '<style>body{font-family:system-ui,sans-serif;max-width:40rem;margin:1rem auto;padding:0 1rem;line-height:1.5}input,select,button{font-size:1rem;padding:.5rem;margin:.2rem 0;max-width:100%}button{cursor:pointer}'
  + '.z{border:1px solid #888;border-radius:.5rem;padding:.6rem;margin:.6rem 0}.m{min-height:1.5rem;font-weight:600}</style></head><body>'
  + '<h1>Freischalten</h1><p>Nur für den Betreiber. Das Passwort bleibt nur in diesem Fenster.</p>'
  + '<p><label>Passwort<br><input type="password" id="pw" autocomplete="current-password"></label></p>'
  + '<p><button id="laden">Offene Überweisungen laden</button></p><p class="m" id="meldung" role="status"></p><div id="liste"></div>'
  + '<h2>Direkt freischalten</h2><p>Wenn Geld ohne Bestellung in der App eingegangen ist.</p>'
  + '<p><label>E-Mail des Kontos<br><input type="email" id="mail"></label></p>'
  + '<p><label>Angebot<br><select id="prod"><option value="mittel">Mittel, ein Jahr</option><option value="voll">Voll, ein Jahr</option><option value="leiher">Leihtarif, 3 Monate</option><option value="recherche5">5 Recherchen</option><option value="route100">100 Routen</option></select></label></p>'
  + '<p><button id="direkt">Geld ist da: freischalten</button></p>'
  + '<script>(function(){var $=function(i){return document.getElementById(i)};function senden(pfad,body){return fetch(pfad,{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+$("pw").value},body:JSON.stringify(body||{})}).then(function(r){return r.json().then(function(j){if(!r.ok)throw new Error(j&&j.error||("Fehler "+r.status));return j})})}'
  + 'function fehler(e){$("meldung").textContent=String(e&&e.message||e)}'
  + 'function laden(){$("meldung").textContent="";return senden("/freischalten/liste").then(function(j){var l=$("liste");l.textContent="";if(!j.bestellungen.length){$("meldung").textContent="Keine offenen Überweisungen.";return}j.bestellungen.forEach(function(b){var d=document.createElement("div");d.className="z";d.appendChild(document.createTextNode(b.id+" · "+b.email+" · "+b.angebot+" · "+b.betrag+" · bestellt "+b.datum));d.appendChild(document.createElement("br"));var k=document.createElement("button");k.textContent="Geld ist da: freischalten";k.onclick=function(){if(!confirm("Freischalten: "+b.email+", "+b.angebot+"?"))return;senden("/freischalten/bestaetigen",{referenz:b.id}).then(function(r){$("meldung").textContent="Freigeschaltet, Beleg "+r.nummer;return laden()}).catch(fehler)};var x=document.createElement("button");x.textContent="Löschen";x.onclick=function(){if(!confirm("Bestellung "+b.id+" löschen?"))return;senden("/freischalten/loeschen",{referenz:b.id}).then(laden).catch(fehler)};d.appendChild(k);d.appendChild(x);l.appendChild(d)})}).catch(fehler)}'
  + '$("laden").onclick=laden;$("direkt").onclick=function(){if(!confirm("Freischalten: "+$("mail").value+"?"))return;senden("/freischalten/direkt",{email:$("mail").value,produkt:$("prod").value}).then(function(r){$("meldung").textContent="Freigeschaltet, Beleg "+r.nummer}).catch(fehler)}})();<\/script></body></html>';

async function freischaltSeite() {
  return new Response(FREISCHALT_SEITE, { status: 200, headers: Object.assign({}, SEITE_KOPF, { 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'", 'X-Robots-Tag': 'noindex' }) });
}

async function adminPruefen(request, env, db, jetzt) {
  const soll = adminToken(env);
  if (!soll) throw new HttpFehler(503, 'Die Freischalt-Seite ist im Dienst nicht eingerichtet (Geheimnis FREISCHALT_TOKEN fehlt oder ist zu kurz).');
  const m = /^Bearer (.{1,300})$/.exec(request.headers.get('Authorization') || '');
  const ok = m && gleich(await hmac(pepper(env), 'admin:' + m[1]), await hmac(pepper(env), 'admin:' + soll));
  if (!ok) {
    await bremsen(db, await schluesselFuer('adm', request.headers.get('CF-Connecting-IP') || 'unbekannt'), 8, 15 * MINUTE, jetzt, 'Zu viele falsche Versuche.');
    throw new HttpFehler(401, 'Das Passwort stimmt nicht.');
  }
}

/* Die vier Arbeiten der Freischaltung. Sie prüfen die Berechtigung nicht selbst: Die Freischalt-Seite (Passwort) und die Verwaltung in der App (Rolle Admin, seit 13f-11)
   rufen sie nach ihrer eigenen Prüfung auf. */
async function freischaltListeKern(db) {
  const z = await db.prepare("SELECT * FROM bestellung WHERE weg = 'ueberweisung' ORDER BY erstellt_am LIMIT 200").all();
  return { ok: true, bestellungen: (z.results || []).map((r) => ({ id: r.id, email: r.email, angebot: (PRODUKTE[r.produkt] ? PRODUKTE[r.produkt].kurz : r.produkt) + (r.gutschein ? ' mit Code ' + codeAnzeige(r.gutschein) : ''), betrag: centText(r.cent), datum: datumDe(r.erstellt_am) })) };
}

async function freischaltBestaetigenKern(request, env, db, jetzt) {
  const b = await bodyLesen(request, MAX_BODY);
  const ref = typeof b.referenz === 'string' ? b.referenz.toUpperCase().trim() : '';
  const best = /^MM-[A-Z0-9]{8}$/.test(ref) ? await db.prepare("SELECT * FROM bestellung WHERE id = ? AND weg = 'ueberweisung'").bind(ref).first() : null;
  if (!best) throw new HttpFehler(404, 'Diese Bestellung gibt es nicht (mehr).');
  const erg = await bestellungAbschliessen(env, db, best, 'ueberweisung', best.id, jetzt);
  return { ok: true, nummer: erg.nummer, bis: erg.bis };
}

async function freischaltDirektKern(request, env, db, jetzt) {
  const b = await bodyLesen(request, MAX_BODY);
  const email = emailNormal(b.email);
  const { id, p } = produktVon(b.produkt);
  const n = await db.prepare('SELECT id, email FROM nutzer WHERE lower(email) = ? AND bestaetigt_am IS NOT NULL').bind(email).first();
  if (!n) throw new HttpFehler(404, 'Zu dieser E-Mail-Adresse gibt es kein bestätigtes Konto.');
  await bestellPruefen(env, db, n.id, id, jetzt);
  const bid = await bestellungAnlegen(db, n, id, 'ueberweisung', jetzt);
  const erg = await bestellungAbschliessen(env, db, { id: bid, nutzer_id: n.id, email: n.email, produkt: id, cent: p.cent }, 'ueberweisung', bid, jetzt);
  return { ok: true, nummer: erg.nummer, bis: erg.bis };
}

async function freischaltLoeschenKern(request, db) {
  const b = await bodyLesen(request, MAX_BODY);
  const ref = typeof b.referenz === 'string' ? b.referenz.toUpperCase().trim() : '';
  if (!/^MM-[A-Z0-9]{8}$/.test(ref)) throw new HttpFehler(400, 'Die Bestellnummer ist ungültig.');
  await db.prepare("DELETE FROM bestellung WHERE id = ? AND weg = 'ueberweisung'").bind(ref).run();
  return { ok: true };
}

/* Die Freischalt-Seite im Browser (Passwort FREISCHALT_TOKEN), unverändert. */
async function freischaltListe(request, env, db, jetzt) { await adminPruefen(request, env, db, jetzt); return freischaltListeKern(db); }
async function freischaltBestaetigen(request, env, db, jetzt) { await adminPruefen(request, env, db, jetzt); return freischaltBestaetigenKern(request, env, db, jetzt); }
async function freischaltDirekt(request, env, db, jetzt) { await adminPruefen(request, env, db, jetzt); return freischaltDirektKern(request, env, db, jetzt); }
async function freischaltLoeschen(request, env, db, jetzt) { await adminPruefen(request, env, db, jetzt); return freischaltLoeschenKern(request, db); }

/* ---------- 14r: Quellenliste (seit 2.0.208) ---------- */

/* Festlegung des Nutzers (17.12.2026): Nutzer melden neue Dienste, Ralph oder ein Administrator prüft und gibt frei. Die freigegebenen sehen alle. Jeder Dienst muss
   danach in der App einmal angebunden werden; bis dahin ist die Liste ein Nachschlagewerk mit Link. Gespeichert wird nur, was zum Dienst gehört, kein Name des Melders. */
const QUELLE_LAENDER = ['DE', 'FR', 'NL', 'EU', 'ANDERE'];
const QUELLE_MAX_OFFEN = 200;

function quelleText(wert, name, min, max) {
  const t = String(wert === undefined || wert === null ? '' : wert).trim();
  if (t.length < min || t.length > max) throw new HttpFehler(400, 'Bitte bei „' + name + '“ ' + min + ' bis ' + max + ' Zeichen eintragen.', { feld: name });
  return t;
}
function quelleLesen(b) {
  const name = quelleText(b.name, 'name', 3, 80);
  const land = String(b.land || '').toUpperCase();
  if (!QUELLE_LAENDER.includes(land)) throw new HttpFehler(400, 'Bitte ein Land oder „Europa“ wählen.', { feld: 'land' });
  const adresse = quelleText(b.adresse, 'adresse', 10, 300);
  if (!/^https:\/\/[^\s]+\.[^\s]+$/i.test(adresse)) throw new HttpFehler(400, 'Bitte die Internetadresse mit https:// am Anfang eintragen.', { feld: 'adresse' });
  return { name, land, adresse, wofuer: quelleText(b.wofuer, 'wofuer', 3, 200) };
}
const QUELLE_FEHLT = 'Die Tabelle für die Quellen fehlt noch (Update auf 14r, siehe server/EINRICHTUNG.md).';

async function quelleMelden(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const q = quelleLesen(await bodyLesen(request, 4096));
  await bremsen(db, await schluesselFuer('quelle', String(a.id)), 5, 24 * 60 * MINUTE, jetzt, 'Du hast heute schon mehrere Dienste gemeldet.');
  const id = crypto.randomUUID();
  try {
    const offen = await db.prepare("SELECT COUNT(*) AS n FROM quelle_meldung WHERE status = 'gemeldet'").first();
    if (offen && offen.n >= QUELLE_MAX_OFFEN) throw new HttpFehler(429, 'Es warten schon sehr viele Meldungen auf Prüfung. Bitte später noch einmal.');
    const da = await db.prepare("SELECT id FROM quelle_meldung WHERE adresse = ? AND status <> 'abgelehnt' LIMIT 1").bind(q.adresse).first();
    if (da) throw new HttpFehler(409, 'Diesen Dienst hat schon jemand gemeldet.');
    await db.prepare('INSERT INTO quelle_meldung (id, nutzer_id, name, land, adresse, wofuer, status, erstellt_am) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(id, a.id, q.name, q.land, q.adresse, q.wofuer, 'gemeldet', jetzt).run();
  } catch (e) { if (fehltTabelle(e)) throw new HttpFehler(503, QUELLE_FEHLT); throw e; }
  return { ok: true, id };
}

async function quellenListe(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  const rolle = await rolleVon(db, a.email);
  const spalten = 'id, name, land, adresse, wofuer, status';
  try {
    const frei = await db.prepare("SELECT " + spalten + " FROM quelle_meldung WHERE status = 'freigegeben' ORDER BY name LIMIT 500").all();
    const eigene = await db.prepare('SELECT ' + spalten + ' FROM quelle_meldung WHERE nutzer_id = ? ORDER BY erstellt_am DESC LIMIT 50').bind(a.id).all();
    const offen = rolle === 'admin' ? await db.prepare("SELECT " + spalten + " FROM quelle_meldung WHERE status = 'gemeldet' ORDER BY erstellt_am LIMIT " + QUELLE_MAX_OFFEN).all() : { results: [] };
    return { ok: true, rolle, freigegeben: frei.results || [], eigene: eigene.results || [], offen: offen.results || [] };
  } catch (e) { if (fehltTabelle(e)) throw new HttpFehler(503, QUELLE_FEHLT); throw e; }
}

async function quelleEntscheiden(request, env, db, jetzt) {
  const a = await authentifizieren(request, db, jetzt);
  if (await rolleVon(db, a.email) !== 'admin') throw new HttpFehler(403, 'Dienste freigeben oder ablehnen dürfen nur Administratoren.');
  const b = await bodyLesen(request, 2048);
  const id = kennung(b.id), wie = b.entscheidung === 'freigeben' ? 'freigegeben' : (b.entscheidung === 'ablehnen' ? 'abgelehnt' : null);
  if (!wie) throw new HttpFehler(400, 'Bitte „freigeben“ oder „ablehnen“ wählen.', { feld: 'entscheidung' });
  try {
    const z = await db.prepare("SELECT id FROM quelle_meldung WHERE id = ? AND status = 'gemeldet'").bind(id).first();
    if (!z) throw new HttpFehler(404, 'Diese Meldung gibt es nicht (mehr) oder sie ist schon entschieden.');
    await db.prepare('UPDATE quelle_meldung SET status = ?, entschieden_am = ? WHERE id = ?').bind(wie, jetzt, id).run();
  } catch (e) { if (fehltTabelle(e)) throw new HttpFehler(503, QUELLE_FEHLT); throw e; }
  return { ok: true, status: wie };
}

/* ---------- 13f-11: Verwaltung in der App (seit 2.0.94) ---------- */

/* Festlegung des Nutzers (15.11.2026): Die Kachel „Verwaltung“ im Bereich „Nur für Entwickler“ zeigt die Statistik (Konten insgesamt, davon Test, Mittel, Voll) und
   bucht Zahlungseingänge von Überweisungen (Freischaltung). Die Statistik sehen Admin und Entwickler, Buchen und Freischalten dürfen nur Admins (wie bei den Gutscheincodes).
   Angemeldet wird wie sonst mit der Anmeldung der App, ein zweites Passwort gibt es dafür nicht. Die Seite /freischalten mit Passwort bleibt daneben bestehen. */
async function verwaltungPruefen(request, db, jetzt, nurAdminErlaubt) {
  const a = await authentifizieren(request, db, jetzt);
  const r = await rolleVon(db, a.email);
  if (!r || (nurAdminErlaubt && r !== 'admin')) throw new HttpFehler(403, nurAdminErlaubt ? 'Zahlungseingänge buchen und freischalten dürfen nur Administratoren.' : 'Die Verwaltung sehen nur Administratoren und Entwickler.');
  return a;
}

/* Gezählt werden bestätigte Konten nach der Stufe, die sie heute haben (dieselbe Regel wie stufeVon: bezahlt und gültig, sonst laufende Testwoche, sonst Basic). */
async function verwaltungStatistik(request, env, db, jetzt) {
  await verwaltungPruefen(request, db, jetzt, false);
  let z, abg;
  try {
    z = await db.prepare("SELECT CASE WHEN s.stufe IN ('mittel', 'voll', 'entwickler') AND (s.gueltig_bis IS NULL OR s.gueltig_bis > ?) THEN s.stufe "
      + "WHEN EXISTS (SELECT 1 FROM testwoche t WHERE t.nutzer_id = n.id AND t.ende_am > ?) THEN 'test' ELSE 'basic' END AS st, COUNT(*) AS n "
      + 'FROM nutzer n LEFT JOIN stufe_konto s ON s.nutzer_id = n.id WHERE n.bestaetigt_am IS NOT NULL GROUP BY st').bind(jetzt, jetzt).all();
    abg = await db.prepare("SELECT COUNT(*) AS n FROM stufe_konto s JOIN nutzer n ON n.id = s.nutzer_id WHERE n.bestaetigt_am IS NOT NULL AND s.stufe IN ('mittel', 'voll') AND s.gueltig_bis IS NOT NULL AND s.gueltig_bis <= ?").bind(jetzt).first();
  } catch (e) { if (fehltTabelle(e)) throw new HttpFehler(503, 'Die Tabellen für die Stufen fehlen noch (Update auf 13e, siehe server/EINRICHTUNG.md).'); throw e; }
  const nach = { test: 0, basic: 0, mittel: 0, voll: 0, entwickler: 0 };
  (z.results || []).forEach((r) => { if (r.st in nach) nach[r.st] = r.n; });
  const konten = nach.test + nach.basic + nach.mittel + nach.voll + nach.entwickler;
  return { ok: true, stand: datumDe(jetzt), konten, test: nach.test, mittel: nach.mittel, voll: nach.voll, entwickler: nach.entwickler, basic: nach.basic, abgelaufen: abg ? abg.n : 0 };
}

async function verwaltungBestellungen(request, env, db, jetzt) { await verwaltungPruefen(request, db, jetzt, true); return freischaltListeKern(db); }
async function verwaltungBestaetigen(request, env, db, jetzt) { await verwaltungPruefen(request, db, jetzt, true); return freischaltBestaetigenKern(request, env, db, jetzt); }
async function verwaltungDirekt(request, env, db, jetzt) { await verwaltungPruefen(request, db, jetzt, true); return freischaltDirektKern(request, env, db, jetzt); }
async function verwaltungLoeschen(request, env, db, jetzt) { await verwaltungPruefen(request, db, jetzt, true); return freischaltLoeschenKern(request, db); }

/* ---------- 13e-3: Kosten-Wächter für die Testwochen (seit 2.0.71) ---------- */

/* Standardwerte (Nutzer, 12.11.2026). Alles lässt sich als Variable im Konto-Worker ändern, ohne neue Version:
     KOSTEN_CHECK            Kosten eines Online-Checks in Euro (Standard 0,45; nur eine Schätzung, der echte Wert kommt aus der OpenAI-Abrechnung)
     WAECHTER_ANTEIL         Warnung, wenn die Testwochen-Kosten diesen Anteil der Einnahmen überschreiten (Standard 0,2 = 20 %)
     WAECHTER_TAGE           Zeitraum für die Rechnung in Tagen (Standard 30)
     WAECHTER_CHECKS_TAG     Solange es keine Einnahmen gibt: höchstens so viele Testwochen-Checks in 24 Stunden (Standard 10)
     WAECHTER_TESTWOCHEN_TAG Höchstens so viele neue Testwochen in 24 Stunden (Standard 5)
     WAECHTER_EMAIL          Empfänger der Warnung (ohne sie wird nur geprüft und ins Protokoll geschrieben)
     WAECHTER_AUSGENOMMEN    Mail-Adressen, durch Komma getrennt, die nicht mitzählen: eigene Test-Konten und geschenkte Voll-Konten
   Das Konto mit der Stufe „entwickler“ zählt nie mit. */
export const WAECHTER_STANDARD = { kostenCheck: 0.45, anteil: 0.2, tage: 30, checksTag: 10, testwochenTag: 5 };
const WAECHTER_MAIL_ABSTAND = 60 * MINUTE;

function zahlVariable(env, name, standard, min, max) {
  const roh = env && env[name];
  if (roh === undefined || roh === null || String(roh).trim() === '') return standard;
  const z = Number(String(roh).trim().replace(',', '.'));
  if (!Number.isFinite(z) || z < min || z > max) return standard;
  return z;
}

function waechterEmpfaenger(env) {
  const e = env && typeof env.WAECHTER_EMAIL === 'string' ? env.WAECHTER_EMAIL.trim() : '';
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : '';
}

function waechterAusgenommen(env) {
  const roh = env && typeof env.WAECHTER_AUSGENOMMEN === 'string' ? env.WAECHTER_AUSGENOMMEN : '';
  return roh.split(',').map((x) => x.trim().toLowerCase()).filter((x) => x.length > 0 && x.length < 255).slice(0, 50);
}

function euroText(x) { return (Math.round(x * 100) / 100).toFixed(2).replace('.', ',') + ' €'; }
function prozentText(x) { return (Math.round(x * 1000) / 10).toString().replace('.', ',') + ' %'; }

/* Rechnet die Werte aus der Datenbank. Gibt null zurück, wenn die nötigen Tabellen fehlen. */
export async function waechterWerte(env, db, jetzt) {
  const k = {
    kostenCheck: zahlVariable(env, 'KOSTEN_CHECK', WAECHTER_STANDARD.kostenCheck, 0, 1000),
    anteil: zahlVariable(env, 'WAECHTER_ANTEIL', WAECHTER_STANDARD.anteil, 0.001, 1000),
    tage: Math.round(zahlVariable(env, 'WAECHTER_TAGE', WAECHTER_STANDARD.tage, 1, 365)),
    checksTag: zahlVariable(env, 'WAECHTER_CHECKS_TAG', WAECHTER_STANDARD.checksTag, 0, 1000000),
    testwochenTag: zahlVariable(env, 'WAECHTER_TESTWOCHEN_TAG', WAECHTER_STANDARD.testwochenTag, 0, 1000000)
  };
  const kostenCheckGesetzt = !!(env && env.KOSTEN_CHECK !== undefined && String(env.KOSTEN_CHECK).trim() !== '' && k.kostenCheck === Number(String(env.KOSTEN_CHECK).trim().replace(',', '.')));
  const aus = waechterAusgenommen(env);
  const platz = aus.map(() => '?').join(',');
  /* Nutzer, die nicht mitzählen: das Entwickler-Konto und die ausgenommenen Adressen. */
  const ausNutzer = "SELECT nutzer_id FROM stufe_konto WHERE stufe = 'entwickler'" + (aus.length ? ' UNION SELECT id FROM nutzer WHERE lower(email) IN (' + platz + ')' : '');
  const ausRaeume = 'SELECT id FROM datenraum WHERE nutzer_id IN (' + ausNutzer + ')';
  try {
    const von = jetzt - k.tage * TAG, tag = jetzt - TAG;
    const c = await db.prepare("SELECT COUNT(*) AS n FROM check_nutzung WHERE stufe = 'test' AND status IN ('laeuft', 'ok') AND am > ? AND datenraum_id NOT IN (" + ausRaeume + ')')
      .bind(von, ...aus).first();
    const c24 = await db.prepare("SELECT COUNT(*) AS n FROM check_nutzung WHERE stufe = 'test' AND status IN ('laeuft', 'ok') AND am > ? AND datenraum_id NOT IN (" + ausRaeume + ')')
      .bind(tag, ...aus).first();
    const tw24 = await db.prepare('SELECT COUNT(*) AS n FROM testwoche WHERE start_am > ? AND nutzer_id NOT IN (' + ausNutzer + ')')
      .bind(tag, ...aus).first();
    const bezahlt = await db.prepare("SELECT stufe, COUNT(*) AS n FROM stufe_konto WHERE stufe IN ('mittel', 'voll') AND (gueltig_bis IS NULL OR gueltig_bis > ?) AND nutzer_id NOT IN (" + ausNutzer + ') GROUP BY stufe')
      .bind(jetzt, ...aus).all();
    let mittel = 0, voll = 0;
    for (const r of (bezahlt.results || [])) { if (r.stufe === 'mittel') mittel = r.n; else if (r.stufe === 'voll') voll = r.n; }
    const testChecks = c ? c.n : 0;
    const kosten = testChecks * k.kostenCheck;
    /* Einnahmen (seit 2.0.72): die echten Belege der letzten 365 Tage, durch 12 geteilt, damit eine Jahreszahlung nicht nur in einem Monat zählt.
       Belege der ausgenommenen Adressen zählen nicht. Fehlt die Tabelle noch, gibt es keine Einnahmen. */
    let umsatzCent = 0;
    try {
      const u = await db.prepare('SELECT COALESCE(SUM(cent), 0) AS s FROM beleg WHERE am > ?' + (aus.length ? ' AND lower(email) NOT IN (' + platz + ')' : ''))
        .bind(jetzt - 365 * TAG, ...aus).first();
      umsatzCent = u ? Number(u.s) : 0;
    } catch (e) { if (!fehltTabelle(e)) throw e; }
    const einnahmenMonat = umsatzCent / 100 / 12;
    const einnahmenZeitraum = einnahmenMonat * (k.tage / 30);
    return {
      einstellungen: k, kostenCheckGesetzt, von, bis: jetzt,
      testChecks, testChecks24: c24 ? c24.n : 0, neueTestwochen24: tw24 ? tw24.n : 0,
      kontenMittel: mittel, kontenVoll: voll, kosten, einnahmenMonat, einnahmenZeitraum,
      anteil: einnahmenZeitraum > 0 ? kosten / einnahmenZeitraum : null
    };
  } catch (e) {
    if (fehltTabelle(e)) return null;
    throw e;
  }
}

/* Welche Regeln schlagen an? Solange es keine Einnahmen gibt, gelten feste Obergrenzen, sonst der Anteil der Kosten an den Einnahmen.
   Die neuen Testwochen pro Tag gelten immer (ein plötzlicher Sprung deutet auf Missbrauch). */
export function waechterGruende(w) {
  const k = w.einstellungen, gruende = [];
  if (w.einnahmenMonat > 0) {
    if (w.anteil !== null && w.anteil > k.anteil) gruende.push('kosten-anteil');
  } else if (w.testChecks24 > k.checksTag) {
    gruende.push('checks-tag');
  }
  if (w.neueTestwochen24 > k.testwochenTag) gruende.push('testwochen-tag');
  return gruende;
}

function waechterText(w, gruende) {
  const k = w.einstellungen, z = [];
  z.push('Der Kosten-Wächter von MobiMory meldet auffällige Werte bei den Testwochen.');
  z.push('Zeitraum der Rechnung: ' + datumText(w.von) + ' bis ' + datumText(w.bis) + ' (' + k.tage + ' Tage). Stand: ' + new Date(w.bis).toISOString().slice(0, 16).replace('T', ' ') + ' UTC.');
  const zeilen = [];
  if (gruende.includes('kosten-anteil')) zeilen.push('- Die Kosten der Testwochen liegen bei ' + prozentText(w.anteil) + ' der Einnahmen (Schwelle ' + prozentText(k.anteil) + ').');
  if (gruende.includes('checks-tag')) zeilen.push('- Es gibt noch keine Einnahmen, und in den letzten 24 Stunden gab es ' + w.testChecks24 + ' Testwochen-Checks (Obergrenze ' + k.checksTag + ').');
  if (gruende.includes('testwochen-tag')) zeilen.push('- In den letzten 24 Stunden haben ' + w.neueTestwochen24 + ' neue Testwochen begonnen (Obergrenze ' + k.testwochenTag + ').');
  z.push('Ausgelöst durch:\n' + zeilen.join('\n'));
  z.push('Zahlen:\n'
    + '- Testwochen-Checks im Zeitraum: ' + w.testChecks + ', davon in den letzten 24 Stunden: ' + w.testChecks24 + '\n'
    + '- Neue Testwochen in den letzten 24 Stunden: ' + w.neueTestwochen24 + '\n'
    + '- Kosten der Testwochen im Zeitraum: ' + euroText(w.kosten) + ' (' + euroText(k.kostenCheck) + ' je Check' + (w.kostenCheckGesetzt ? '' : ', Schätzwert, die Variable KOSTEN_CHECK ist nicht gesetzt') + ')\n'
    + '- Bezahlte Konten: ' + w.kontenMittel + ' Mittel, ' + w.kontenVoll + ' Voll\n'
    + '- Einnahmen (Belege der letzten 365 Tage, durch 12 geteilt, auf den Zeitraum umgerechnet): ' + euroText(w.einnahmenZeitraum) + ' im Zeitraum');
  z.push('Eine weitere Mail kommt frühestens in einer Stunde, falls die Werte bleiben. Die Schwellen und Preise stehen als Variablen im Konto-Worker.');
  return z.join('\n\n');
}

/* Eine Prüfrunde. Sie läuft alle 15 Minuten (Cron-Auslöser) und ändert nichts an Konten oder Stufen.
   Ergebnis: { geprueft, warnung, gruende, mail, werte } mit mail = 'gesendet', 'gedrosselt', 'kein-empfaenger', 'fehlgeschlagen' oder 'keine'. */
export async function waechterPruefen(env, db, jetzt) {
  const w = await waechterWerte(env, db, jetzt);
  if (!w) return { geprueft: false, warnung: false, gruende: [], mail: 'keine', werte: null };
  const gruende = waechterGruende(w);
  if (!gruende.length) return { geprueft: true, warnung: false, gruende, mail: 'keine', werte: w };
  const an = waechterEmpfaenger(env);
  if (!an) return { geprueft: true, warnung: true, gruende, mail: 'kein-empfaenger', werte: w };
  let alt = null;
  try {
    const z = await db.prepare('SELECT wert FROM waechter_stand WHERE schluessel = ?').bind('letzte_mail').first();
    alt = z ? z.wert : null;
  } catch (e) {
    /* Ohne die Tabelle gäbe es keine Bremse (alle 15 Minuten eine Mail), also wird nichts gesendet. */
    if (fehltTabelle(e)) return { geprueft: true, warnung: true, gruende, mail: 'fehlgeschlagen', werte: w };
    throw e;
  }
  if (alt !== null && jetzt - alt < WAECHTER_MAIL_ABSTAND) return { geprueft: true, warnung: true, gruende, mail: 'gedrosselt', werte: w };
  /* Erst die Zeit eintragen, dann senden: Schlägt das Senden fehl, wird der alte Wert zurückgesetzt. */
  await db.prepare('INSERT OR REPLACE INTO waechter_stand (schluessel, wert) VALUES (?, ?)').bind('letzte_mail', jetzt).run();
  try {
    await mailSenden(env, an, 'MobiMory Kosten-Wächter: Warnung', waechterText(w, gruende));
  } catch (e) {
    try {
      if (alt === null) await db.prepare('DELETE FROM waechter_stand WHERE schluessel = ?').bind('letzte_mail').run();
      else await db.prepare('INSERT OR REPLACE INTO waechter_stand (schluessel, wert) VALUES (?, ?)').bind('letzte_mail', alt).run();
    } catch (e2) { /* nächster Lauf */ }
    return { geprueft: true, warnung: true, gruende, mail: 'fehlgeschlagen', werte: w };
  }
  return { geprueft: true, warnung: true, gruende, mail: 'gesendet', werte: w };
}

export default {
  fetch(request, env) { return behandeln(request, env); },
  /* Cron-Auslöser (wrangler-konto.jsonc, seit 13t alle 5 Minuten): jedes Mal die Prüfung auf verstummte Wachgeräte. Kosten-Wächter und
     Erinnerungen laufen wie bisher nur alle 15 Minuten. Fehler stören nichts anderes, sie stehen im Protokoll. */
  scheduled(event, env, ctx) {
    const stille = Promise.resolve().then(() => stillePruefen(env, datenbank(env), Date.now())).then((r) => {
      if (r.gewarnt || r.fehler) console.log('Wachgeräte: gewarnt=' + r.gewarnt + ' fehlgeschlagen=' + r.fehler);
    }).catch((e) => { console.log('Wachgeräte: Fehler ' + String(e && e.message || e)); });
    const plan = event && typeof event.scheduledTime === 'number' ? new Date(event.scheduledTime).getUTCMinutes() : 0;
    if (plan % 15 !== 0) {
      if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(stille);
      return stille;
    }
    const lauf = stille.then(() => waechterPruefen(env, datenbank(env), Date.now()).then((r) => {
      console.log('Kosten-Wächter: geprüft=' + r.geprueft + ' Warnung=' + r.warnung + ' Gründe=' + r.gruende.join(',') + ' Mail=' + r.mail);
    })).catch((e) => { console.log('Kosten-Wächter: Fehler ' + String(e && e.message || e)); })
      .then(() => bestellungenAufraeumen(datenbank(env), Date.now()))
      .then(() => papiereWeg(env, datenbank(env), 'freigabe_id NOT IN (SELECT id FROM freigabe WHERE widerrufen_am IS NULL AND laeuft_ab > ?)', Date.now()))
      .then(() => erinnerungenSenden(env, datenbank(env), Date.now()))
      .then((r) => { if (r.gesendet || r.fehler) console.log('Erinnerungen: gesendet=' + r.gesendet + ' fehlgeschlagen=' + r.fehler); })
      .catch((e) => { console.log('Erinnerungen: Fehler ' + String(e && e.message || e)); })
      .then(() => mobAufraeumen(datenbank(env), Date.now())).catch(() => { /* Tabelle mob_lage fehlt noch (13j.sql) */ });
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(lauf);
    return lauf;
  }
};
