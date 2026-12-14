# Galerie 26 — Werktexte: Aufbau, Freigabe, Pflege

| Dokument | Inhalt |
|---|---|
| `review.md` | Alle Texte der 15 Werke (DE/EN) zur redaktionellen Freigabe, mit Wortzahlen, Quellen, offenen Fragen |
| `sources.md` | Quellenverzeichnis: was belegt ist, was nur beobachtet ist, was gefunden aber nicht verifiziert ist |
| `revision-2.md` | Was sich in Revision 2 (14. Dezember 2026) gegenüber dem ersten Entwurf geändert hat |
| `interview.md` | Gesprächsbogen für den Künstler, erzeugt aus `deliverables/Galerie-26-Artist-Conversation/source/build.py` (dort auch das PDF für das Gespräch) |

## Wo die Texte liegen

Einzige Quelle ist der Katalog `lib/gallery/data/artworks.json`. Pro Werk:

| Feld | Auf der Seite | Umfang |
|---|---|---|
| `subtitle` | Überschrift des Abschnitts „Zum Werk“ / „On the work“ | 3–8 Wörter |
| `shortDescription` | Einleitung neben dem Bild, unter Titel und Jahr | 25–45 Wörter |
| `description` | Der Text, Absätze durch Leerzeile getrennt | 150–230 Wörter |
| `process` | „Material und Oberfläche“ — nur wo die Fotografie die Beobachtung trägt, sonst `null` (derzeit 6 von 15) | 60–100 Wörter |
| `interpretation` | Schlusszeile (kursiv), optional | — |
| `seoDescription` | Meta-Beschreibung (Deutsch; die Seiten werden deutsch ausgeliefert) | ≤ 170 Zeichen |
| `editorial` | `status` (`draft`/`approved`), `approvedAt`, `sources`, `openQuestions` | — |
| `artistStatement` | Aussage des Künstlers — `null`, bis ein freigegebener Wortlaut vorliegt | — |

Jede Sprache ist eigenständig geschrieben; Englisch ist keine Übersetzung des Deutschen. Die Sprachumschaltung zeigt
immer nur eine Sprache.

`tests/gallery-editorial.test.ts` prüft bei jedem Commit: Wortzahlen, gesperrte Floskeln, höchstens ein „vielleicht“,
eine Frage, zwei Gedankenstriche, keine Anführungszeichen (also keine Zitate), keine Jahreszahl außer der des Katalogs,
keine Technik- oder Maßangabe, wo der Katalog keine hat, „Letter 37“ statt „Letter 3t“, Schriftabdeckung.
Seit Revision 2 außerdem: keine Hinweise auf Katalog oder fehlende Dokumentation im öffentlichen Text, keine
geschlossenen Behauptungen (*Nichts hier stellt … dar*, *aufgegeben*, Reihenfolge des Farbauftrags), und die 15 Texte
dürfen keiner Schablone folgen (verschiedene Satzanfänge, Absatzzahlen und Untertitel).

**Forschungsgrenzen gehören in die internen Dokumente, nicht auf die Seite.** Was unbelegt ist, steht in
`editorial.openQuestions` (→ `review.md`) und in `sources.md`; der öffentliche Text lässt es weg, statt es anzukündigen.

## Freigabe — der Schalter

| Umgebung | `status: "draft"` | `status: "approved"` |
|---|---|---|
| Staging, Preview, lokal | sichtbar | sichtbar |
| Produktion (`APP_ENV=production` oder unbekannt) | **ausgeblendet** — die Seite zeigt Bild, Titel, Fakten wie bisher | sichtbar |

Der Schalter wirkt zur Laufzeit: Der Worker rendert die Werkseiten bei jeder Anfrage (OpenNext ohne
Incremental Cache, `x-nextjs-cache: MISS`) und liest dabei `APP_ENV`. Würde eine Seite einmal aus einem
Build-Zeit-Prerender ausgeliefert, gilt die Build-Umgebung — und ein Build ohne `APP_ENV` gilt als Produktion. Der
Schalter fällt also in jeder Konstellation geschlossen aus.

Freigabe eines Werks (oder aller): im Katalog setzen

```json
"editorial": { "voice": "galerie-26", "status": "approved", "approvedAt": "2026-12-20T10:00:00Z", ... }
```

**Stand 14. Dezember 2026: alle 15 Werke freigegeben** (`approvedAt: "2026-12-14T09:29:00.000Z"`).

Das Schema verlangt `approvedAt` bei `approved` und verbietet es bei `draft`. Danach `npm test`, Commit, Push
(Staging aktualisiert sich), und der Produktions-Deploy des freigegebenen Commits wie in der Release-Anleitung.

Die Einleitungszeile der Übersicht („Zu jedem Werk gibt es einen eigenen Text …“) erscheint erst, wenn **alle**
ausgestellten Werke in der jeweiligen Umgebung einen sichtbaren Text haben.

## Importe überschreiben keine Texte

Hat ein Werk einen `editorial`-Block, lehnt der Tabellen-Import (`scripts/gallery/import.ts`) jede Änderung oder
Löschung von Untertitel, Einleitung, Text, Material, Schlusszeile und Meta-Beschreibung ab — mit Fehlermeldung, nicht
stillschweigend. Leere Zellen lassen die Texte unverändert. Texte werden ausschließlich im Katalog gepflegt.

## Aussage des Künstlers

Wenn der Künstler einen eigenen Satz freigibt:

```json
"artistStatement": {
  "text": { "de": "…", "en": "…" },
  "attribution": { "de": "Milan Marin, im Gespräch mit der Galerie 26", "en": "Milan Marin, in conversation with Galerie 26" },
  "recordedAt": "2027-01",
  "approvedByArtist": true
}
```

Er erscheint als eigener Abschnitt „Der Künstler“ / „The artist“, klar getrennt von der Lesart der Galerie. Solange
`approvedByArtist` nicht `true` ist, erscheint nichts — kein Platzhalter.

## Detailbilder

Bewusst keine. Die vorhandenen Fotos (1536 × 2048 px, komprimierte Uploads) zeigen im 1:1-Ausschnitt Artefakte statt
Oberfläche. Mit neuen Aufnahmen (Streiflicht, Kamera-RAW) kann ein Detail pro Werk über `images.details` ergänzt werden.
