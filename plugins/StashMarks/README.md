# StashMarks

StashMarks schlägt in einer geöffneten Stash-Szene Marker vor. Jeder Vorschlag enthält ein Action-Tag aus deinem Atlas-Baum, einen Start und ein Ende. Du kannst alle drei Angaben vor dem Speichern korrigieren. Vorhandene Marker und Tags werden weder geändert noch gelöscht.

## Einrichtung

1. Füge bei Bedarf unter **Einstellungen → Plugins → Verfügbare Plugins** die [StashSources-Quelle](https://raw.githubusercontent.com/Thietmar1/StashSources/stable/index.yml) hinzu. Aktualisiere die Liste, installiere **StashMarks** und lade Plugins und Browserseite neu.
2. Prüfe, ob Stash im Container Python 3.9 oder neuer mit OpenCV oder dem Befehl `ffmpeg` ausführen kann. Der Decoder liest die erste von Stash gelieferte Videodatei direkt. StashMarks braucht Schreibrechte im Stash-Konfigurationsordner.
3. Speichere die Gruppierung aus [Tag Atlas](https://gitlab.com/allisless0/stash-plugins/-/tree/main/plugins/TagAtlas) als Tag-Hierarchie in Stash. Die automatische Suche bevorzugt von Atlas angelegte Gruppen namens **Action** oder **Action (category)**. Sie durchsucht alle Untergruppen und überspringt die von Atlas markierten Ordnertags. Ohne Atlas-Beschreibungen werden nur Blätter angeboten. Bei mehreren möglichen Wurzeln oder einer abweichenden Bezeichnung trage bei **Atlas Action – Stamm-Tag-ID** die ID der übergeordneten Gruppe ein. Die ID eines einzelnen Tags reicht dafür nicht.
4. Öffne **Einstellungen → Plugins → StashMarks**. Trage die aus dem Stash-Container erreichbare lokale Ollama-Basisadresse ein, etwa `http://ollama:11434`. Ohne Eintrag wird die Adresse aus Stash Discovery übernommen, sofern vorhanden. Das leere Modellfeld verwendet die in [recognition.py](recognition.py) eingestellte Qwen3-VL-Variante. Für Gemma 4 kannst du beispielsweise `gemma4:12b` eintragen. Das Vision-Modell muss lokal in Ollama installiert sein und strukturierte Antworten unterstützen. Nach Änderungen die Szenenseite neu laden.

## Erster Scan

Öffne eine Szene und klicke unten links auf **StashMarks**. Kontrolliere die angezeigte Gruppen-ID und die Anzahl der gefundenen Tags. Wähle **Erste 30 s** oder gib einen kurzen Abschnitt in Sekunden an. Wähle die Qualität und klicke auf **Scan starten**. Für lange Videos empfiehlt sich zuerst ein Test mit **Low / Fast**. Ein Scan kann je nach Hardware wesentlich länger dauern als die Wiedergabe des Videos.

| Qualität | Abstand der Stichproben | Lange Bildkante | Abstand bei der Feinprüfung |
| --- | ---: | ---: | ---: |
| Low / Fast | 5 s | 448 px | 1 s |
| Middle (Vorgabe) | 2 s | 512 px | 0,5 s |
| High / Precise | 1 s | 768 px | 0,25 s |

Die Stash-Aufgabenliste zeigt den Fortschritt und erlaubt das Abbrechen. Du kannst das Fenster schließen. Öffne StashMarks in derselben Szene erneut, um die Ergebnisse zu sehen. Bei gleicher Datei, Tag-Liste, Modellkonfiguration, Qualität und gleichem Zeitraum setzt ein neuer Start einen unterbrochenen Scan fort. **Neu berechnen** verwirft die bisherigen Bildbewertungen für diese Szene.

## Prüfung und Speicherung

- **Ansehen** springt im Player an den vorgeschlagenen Start. Beim erneuten Öffnen bleiben die Änderungen auf dieser Seite erhalten.
- Ändere das Action-Tag über die Auswahlliste und korrigiere Start oder Ende in Sekunden. Das Ende muss nach dem Start und innerhalb der Szene liegen.
- **Speichern** erstellt genau einen [Stash-Marker](https://github.com/stashapp/stash/blob/develop/graphql/schema/types/scene-marker.graphql) mit dem gewählten Tag als Primärtag und Titel. Vor dem Anlegen prüft StashMarks erneut, ob bereits ein Marker mit demselben Primärtag im Zeitbereich liegt. Andere Tags können sich zeitlich überlappen. Lade die Seite bei Bedarf neu, um den Marker im Stash-Player zu sehen.
- **Verwerfen** entfernt den Vorschlag aus der aktuellen Ansicht. Beim Neuladen erscheinen die ursprünglichen Vorschläge wieder. Ungespeicherte Änderungen gehen beim Verlassen der Szene verloren.

## Erkennung anpassen

StashMarks übergibt jeweils bis zu drei Bilder und bis zu 100 erlaubte Tag-Namen pro Anfrage an die [Ollama-Vision-Schnittstelle](https://docs.ollama.com/capabilities/vision). Große Tag-Listen brauchen mehrere Anfragen pro Bildgruppe. Wechsel zwischen erkannten Tags lösen eine Feinprüfung aus. Die Grenze liegt jeweils zwischen zwei Messpunkten. Kurze Ereignisse zwischen Stichproben können fehlen. Die Zeitabstände sind keine Genauigkeitsgarantie.

| Einstellung | Vorgabe | Wirkung |
| --- | ---: | --- |
| Mindestkonfidenz | 55 % | Kleinere Werte lassen mehr Treffer zu. Die angezeigte Zahl ist die höchste Modellbewertung im Abschnitt und keine gemessene Trefferquote. |
| Unterbrechungen überbrücken | 1 s | Verbindet benachbarte Treffer desselben Tags bis zur gewählten Pausenlänge. |
| Mindestdauer | 0 s | Filtert nach dem Verbinden kurze Abschnitte heraus. |

Du kannst diese drei Werte ändern und denselben Abschnitt nochmals starten. Die vorhandenen Bewertungen werden weiterverwendet. Gegebenenfalls werden neue Bilder für geänderte Übergänge ausgewertet.

## Daten und Architektur

Verwende nur einen vertrauenswürdigen lokalen Ollama-Dienst. Beim Scan erhält er die ausgewählten Einzelbilder und Tag-Namen. Stash-Zugangsdaten und Dateipfade werden nicht an das Modell übermittelt. StashMarks speichert für die letzte Analyse jeder Szene Zeitpunkte, Tag-IDs, Modellbewertungen und den Scanstatus unter `stashmarks/<Szenen-ID>.json` im Stash-Konfigurationsordner. Die Bilder werden nicht dort gespeichert. Nach Ende eines Auftrags kannst du die zugehörige JSON-Datei löschen, ohne gespeicherte Stash-Marker zu verändern.

Die [Auftragsverwaltung von Stash-AIServer](https://github.com/skier233/Stash-AIServer/blob/main/backend/stash_ai_server/tasks/manager.py) und die [Intervallverarbeitung des AI-Tagging-Plugins](https://github.com/skier233/AIOverhaul_Plugin_Catalog_Official/blob/main/skier_aitagging/marker_handling.py) dienten als Vorbilder. StashMarks setzt die Wiederverwendung von Ergebnissen und das Zusammenführen von Zeitintervallen selbst um und nutzt die Stash-Aufgabenliste. Ein zusätzlicher AI-Server ist nicht erforderlich.
