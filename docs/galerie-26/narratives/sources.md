# Galerie 26 — Werktexte: Quellenverzeichnis (intern)

Stand: 13. Dezember 2026. Internes Arbeitsdokument, nicht öffentlich. Die Quellen-IDs (S01 …) stehen im
Katalog unter `editorial.sources` jedes Werks (`lib/gallery/data/artworks.json`).

## Grundsatz

Die öffentlichen Texte stützen sich auf **drei** Arten von Aussagen und mischen sie nicht:

| Art | Was sie darf | Woher |
|---|---|---|
| **Katalogfakt** | Titel, Jahr, Maße, Technik, so wie die Eigentümer sie bestätigt haben | S01, S03 |
| **Bildbeobachtung** | Was auf der Fotografie des einzelnen Werks sichtbar ist (Komposition, Farbe, Oberfläche, Ritzungen) | S02 |
| **Kuratorische Lesart** | Deutung durch die Galerie, im Text als Lesart erkennbar („in dieser Lesart“, „lässt sich lesen als“) und auf der Seite als „Eine kuratorische Lesart der Galerie 26“ gekennzeichnet | — |

**Dokumentierte künstlerische Praxis** (Biografie, Materialien, Arbeitsweise, Ausstellungen) wird in den
öffentlichen Texten derzeit **nicht** verwendet: Die externen Quellen (S10 ff.) konnten in dieser Sitzung
nur als Suchmaschinen-Auszüge eingesehen werden, nicht als Originalseiten. Sie sind unten verzeichnet,
damit sie nach Prüfung und mit Zustimmung des Künstlers genutzt werden können.

## Verwendete Quellen

### S01 — Katalog der Galerie 26 (Eigentümerangaben)
- `lib/gallery/data/artworks.json` (Felder `title`, `year`, `heightCm`, `widthCm`, `technique`).
- Bestätigte Liste der Eigentümer, 11. Dez. 2026: `docs/galerie-26-handover.md` (Abschnitt „Confirmed list as supplied“),
  `content/gallery/originals/named/ARTWORK-MAPPING.md`.
- Stützt: Jahr, Maße (H × B) und „Fresko auf Leinwand / Fresco on canvas“ für g26-001, 003, 004, 005, 007, 009, 010, 011, 013, 014, 015.
- Stützt **nicht**: wie ein einzelnes Werk entstanden ist. „Fresko auf Leinwand“ wird deshalb immer als
  Katalogangabe zitiert („Der Katalog verzeichnet …“), nie als beschriebener Arbeitsablauf.

### S02 — Die Fotografien der Werke
- `public/images/gallery/<id>/<id>-hires.jpg` (2000 px, aus den benannten Quellfotos; SHA-256 der Quellen in `ARTWORK-MAPPING.md`).
- Jede Bildbeschreibung in den Texten wurde am einzelnen Foto geprüft (Gesamtansicht und 1:1-Ausschnitte, 13. Dez. 2026).
- Grenzen: Die Fotos sind komprimierte WebP-Uploads (1536 × 2048 px), keine Kamera-Originale. Oberflächenaussagen
  („wirkt geritzt“, „scheint in Rinnen zu liegen“) sind deshalb als Beobachtung formuliert, nicht als Befund.

### S03 — Titelbestätigungen der Eigentümer
- g26-006 „Letter 37“: Bestätigung der Eigentümer vom 12. Dez. 2026 (vorher Dateiname „Letter 3t“).
- g26-002, 008, 012: Titel wie zur Veröffentlichung am 12. Dez. 2026 freigegeben; Jahr, Maße und Technik **unbekannt** und in keinem Text genannt.

### S04 — Berufsangabe
- „Akademischer Künstler und Kunsthistoriker“ (Eigentümer, 11. Dez. 2026; `lib/gallery/content.ts`). In den Werktexten nicht verwendet.

## Externe Quellen — gefunden, NICHT verifiziert, NICHT verwendet

Recherche vom 13. Dez. 2026. Alle Angaben stammen aus Suchergebnis-Auszügen. Die Seiten selbst konnten aus der
Arbeitsumgebung nicht geöffnet werden (Netzwerkfreigabe). **Vor jeder Verwendung im Original prüfen.**

Identität: Die Funde betreffen sehr wahrscheinlich denselben Künstler — Milan Marin, Maler in Umag (Istrien,
Kroatien), Präsident der HDLU Istre — erkennbar an den Werkgruppen *Imaginarni krajolici* (Imaginary Landscapes),
*Ptice* (Birds), *Letters* und *Tragovi* (Traces). Namensvettern (u. a. Sportler, Unternehmer) wurden ausgeschlossen.

| ID | Quelle (URL) | Autor / Datum | Behauptete Fakten (laut Auszug) |
|---|---|---|---|
| S10 | https://akademija-art.hr/2020/01/03/milan-marin-vizualizirana-stanja/ | akademija-art.hr; Ausstellung 2014 | geb. 18.06.1955 in Bosanski Novi; Ausstellung „Vizualizirana stanja“, Galerija Fonticus Grožnjan, eröffnet 25.10.2014, vorgestellt von Eugen Borkovsky |
| S11 | https://eskadrila.hr/product/milan-marin/ | Buchhandelsangebot | Studium Kunstgeschichte (Filozofski fakultet Ljubljana), Magister Malerei (ALU Ljubljana); Monografie *Milan Marin* von Nataša Lah, Gradska knjižnica Umag, 2026 |
| S12 | https://radio.rojc.eu/kultura/rekvijem-za-ljepotu-u-hdlu-istre/ | Radio Rojc, 2023 | „akademski slikar i povjesničar umjetnosti“, Präsident der HDLU Istre |
| S13 | https://www.radio-maestral.hr/pula/milan-marin-u-gradskoj-galeriji-pula/ | Radio Maestral, 2. Aug. 2022; Text von Eugen Borkovsky, „srpnja 2022.“ | Ausstellung „Imaginarni krajolici / Ptice“, Gradska galerija Pula, 4.–30. Aug. 2022; Materialien: Sand, Erde, Farbpigmente, Baustoffe (Kleber, Fugenmasse); Arbeit beginnt nicht mit einem Motiv; Gesten „manchmal geplant, öfter spontan“; Vergleich des Ergebnisses mit Fresko in Verbindung mit Sgraffito |
| S14 | http://kulturistra.hr/lang/hr/2022/08/izlozba-milana-marina-imaginarni-krajolici-ptice-u-gradskoj-galeriji-pula/ | Kultur Istra, Aug. 2022 | wie S13 (Borkovsky-Text) |
| S15 | https://akademija-art.hr/2023/03/04/milan-marin-letters/ | akademija-art.hr, 4. März 2023; Kurator Eugen Borkovsky | Ausstellung „LETTERS“, Galerija Fonticus Grožnjan, eröffnet 3. März 2023; laut Kultur-Istra-Auszug 28 quadratische Arbeiten 50 × 50 cm; „gestualno činjenje“ (gestisches Arbeiten) |
| S16 | http://kulturistra.hr/2023/03/darija-dolanski-majdak-i-milan-marin-izlazu-u-fonticusu/ | Kultur Istra, März 2023 | wie S15 |
| S17 | https://visitzapresic.hr/novosti/izlozba-slika-imaginarni-krajolici-ptice/ | Tourismusverband Zaprešić, 2023 | „Imaginarni krajolici / Ptice“, Muzej Matije Skurjenija, 24. März–14. Apr. 2023 |
| S18 | https://likumzg.wordpress.com/2023/11/03/izlozba-milana-marina-imaginarni-krajolici-ptice-u-galeriji-idealni-grad/ | 3. Nov. 2023 | „Imaginarni krajolici / Ptice“, Galerija Idealni grad, Zagreb, Okt.–Nov. 2023; Bildunterschriften angeblich „100x100 cm, freska na platnu, 2023“ (nicht bestätigt) |
| S19 | https://www.mojarijeka.hr/tag/milan-marin/ | MojaRijeka | erste Einzelausstellung Grožnjan 1996; Sammlungen Grožnjan, Umag, Vodnjan, Novi Grad, Bosanska Gradiška |
| S20 | https://www.novilist.hr/ostalo/kultura/izlozbe/u-rovinju-se-otvara-zajednicka-izlozba-milana-marina-i-sase-jantoleka/ | Novi list | lebt und arbeitet in Umag; „über 50 internationale Auszeichnungen“ (Pressetext, ungeprüft) |
| S21 | https://galerija-alvona.hr/event?slug=dont-be-afraid | Galerija Alvona, Aug. 2023 | Ausstellung „Don't Be Afraid“, Labin (figurative Porträts) |

Nicht gefunden: eine Werkgruppe „Port“ in externen Quellen; die Werktitel „Imaginary Landscape 89/90“, „Letter 86“
oder andere nummerierte Titel; ein gedruckter Katalog 2023 mit Verlag. Ob Imaginary Landscape 90 oder ein anderes
Werk 2023 ausgestellt war, ist **nicht belegt** (Auftrag: „nur wenn bestätigt“) — es wird nichts behauptet.

**Eugen Borkovsky** (Eugen Vodopivec Borkovsky, Bildhauer, Kritiker, Leiter der Gradska galerija Fonticus Grožnjan
seit 1998/1999 laut Quellen) schrieb nach den Auszügen den Text zur Ausstellung Pula 2022 (S13/S14) und kuratierte
LETTERS 2023 (S15). Kein wörtliches Zitat wird verwendet, solange der Originaltext nicht geprüft ist und die
Zitierung (Quelle, Übersetzung) nicht abgestimmt ist.

## Nächste Schritte zur Verifikation

1. Netzwerkfreigabe für die Hosts oben ist in der Umgebung eingetragen; der Abruf selbst wurde in dieser Sitzung
   blockiert und muss einmal genehmigt werden. Danach S13, S15, S18 im Original lesen und wörtlich exzerpieren.
2. Den Künstler um Bestätigung bitten (Interviewbogen, Abschnitt „Allgemein“), bevor Biografie oder Material-
   angaben öffentlich werden.
3. Die Monografie von Nataša Lah (2026, S11) beschaffen — voraussichtlich die verlässlichste gedruckte Quelle.
