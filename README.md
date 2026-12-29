# Stash Discovery

Stash Discovery ergänzt [Stash](https://github.com/stashapp/stash) um eine deutschsprachige Suche nach Szenen und Profilen. Du kannst direkt filtern oder einen Suchtext mit einem lokalen Ollama-Modell in bearbeitbare Filter übersetzen.

## Installation über Stash

1. Öffne **Einstellungen → Plugins → Quelle hinzufügen**.
2. Gib als Namen **Stash Discovery** und als Quell-URL die folgende Adresse ein.

   ```text
   https://raw.githubusercontent.com/Thietmar1/StashDiscovery/main/index.yml
   ```

3. Speichere die Quelle, installiere **Stash Discovery** aus der verfügbaren Liste und lade die Plugins neu.
4. Aktualisiere die Seite mit **Strg+F5**. Öffne unten rechts **✦ KI-Suche**. Für eine manuelle Suche lasse das Textfeld leer.

Bei einer früheren manuellen Installation sichere den alten Ordner außerhalb des Plugin-Verzeichnisses und entferne den alten Eintrag aus Stash, bevor du die Paketquelle verwendest. Zwei Kopien mit derselben Plugin-ID können sich gegenseitig stören. Ab Version 0.3.0 werden die Einstellungen in Stash gespeichert. Eine alte lokale Konfigurationsdatei wird nicht eingelesen.

## Ollama einrichten

Für Freitext brauchst du Python 3.9 oder neuer als `python3` auf dem Stash-Server und ein lokales Ollama-Modell mit [strukturierten Ausgaben](https://docs.ollama.com/capabilities/structured-outputs). Es werden keine zusätzlichen Python-Pakete benötigt.

Öffne **Einstellungen → Plugins → Stash Discovery** und speichere die beiden Felder.

| Feld | Beispiel |
| --- | --- |
| Ollama-Basisadresse | `http://ollama:11434` |
| Lokales Ollama-Modell | `gemma4:12b` (Standard bei leerem Feld) |

Die Adresse muss vom Stash-Server aus erreichbar sein. Bei Docker funktioniert der Beispielname nur, wenn der Dienst im gemeinsamen Netzwerk so heißt. Verwende die Basisadresse ohne `/api/generate`. Die Freitextsuche wartet bis zu 240 Sekunden auf das Modell. Reverse Proxies können früher abbrechen.

## Suche

Beispiel mit fiktiven Namen

> Zeige 12 Szenen mit Nora Beispiel und Max Muster gemeinsam, nur die beiden, von Studio Testhaus, mit dem Tag Outdoor.

Wähle **Mit KI in Filter übersetzen**, prüfe die Einträge und klicke auf **Suchen**. Das Modell kann Kriterien auslassen oder falsch verstehen. Namen mit mehreren Treffern lassen sich über die Stash-ID auswählen.

- **Besetzung** erfordert alle ausgewählten Personen in derselben Szene. „Nur diese Besetzung“ schließt weitere verknüpfte Personen aus. Eine namentliche Auswahl erlaubt jedes Geschlecht.
- **Studios** lassen sich als Alternativen auswählen oder ausschließen. Es zählt das direkt zugeordnete Studio.
- **Szenentags** unterstützen alle, mindestens einen oder ausgeschlossene Tags. Trenne mehrere Namen mit Kommas. Ein Szenentag sagt nicht aus, welche Person eine Handlung ausführt.
- **Profilfilter** kombinieren Figurtyp, Haarfarbe, Größe, Favoriten und die Stash-Gruppen FEMALE und TRANSGENDER_FEMALE. Mindestens eine Darstellerin in der Szene muss alle aktiven Profilkriterien erfüllen. Bei offener Besetzung kann das eine weitere Person sein. Ohne namentliche Auswahl werden Szenen mit mindestens einer Darstellerin gesucht.
- **Figurtypen** werden anhand vorhandener Brust-, Taillen- und Hüftmaße geschätzt. Die Kategorien Pear, Hourglass, Rectangle, Apple und Inverted Triangle orientieren sich an [Performers Toolkit](https://gitlab.com/allisless0/stash-plugins/-/tree/main/plugins/PerformersToolkit). Dieses Plugin muss nicht installiert sein. Ohne auswertbare Maße ist keine Zuordnung möglich. Es findet keine Bildanalyse statt.
- **Ähnlich wie** sortiert nach Maßdifferenzen und, falls vorhanden, Körpergröße. Wiedergabe und Szenenbewertung können die Reihenfolge beeinflussen.

Die erste Suche lädt Szenenmetadaten seitenweise in den Arbeitsspeicher des Browser-Tabs. **Daten neu laden** aktualisiert den Bestand. Die Ergebnislisten verlinken auf die Szenen und Profile in Stash.

## Daten und Betrieb

Die Suche verändert keine Bibliotheksdaten. Nur die Schaltfläche für die KI-Übersetzung sendet Suchtext, Anweisungen und JSON-Schema an den eingestellten Dienst. Namen im Freitext sind darin enthalten. Der Python-Prozess liest die Plugin-Einstellungen über die lokale Stash-GraphQL-Schnittstelle auf der Loopback-Adresse. Dafür muss diese aus demselben Container erreichbar sein. Das Stash-Sitzungscookie wird nur für diese Abfrage verwendet.

Verwende einen vertrauenswürdigen lokalen Dienst. HTTP ist unverschlüsselt. Wer Plugin-Operationen in Stash starten darf, kann das konfigurierte Modell nutzen. Bei aktiviertem Debug-Logging können Suchinhalte in Protokollen stehen.

## Entwicklung

- `python3 -B tests/test_query.py` prüft die Modellanfrage und die Trennung von Stash- und Ollama-Zugriff.
- `node tests/search.cjs` testet die Filterlogik mit synthetischen Datensätzen.
- `node tests/ui.cjs` benötigt die Testpakete `jsdom@26`, `graphql@16` und `yaml@2`.
- Für eine neue Ausgabe die Version in `StashDiscovery.yml` erhöhen und `python3 build.py` ausführen. Die neue ZIP-Datei und `index.yml` gemeinsam veröffentlichen.

[Stash-Dokumentation zu Plugin-Quellen](https://docs.stashapp.cc/in-app-manual/plugins/)
