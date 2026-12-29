# StashSources

Vier unabhängig installierbare Plugins für [Stash](https://stashapp.cc/). Eine gemeinsame Paketquelle stellt die fertigen ZIP-Dateien bereit. Du kannst jedes Plugin einzeln installieren und aktualisieren.

## Installation

1. Öffne in Stash **Einstellungen → Plugins → Verfügbare Plugins → Quelle hinzufügen**.
2. Gib als Namen **StashSources** und als Quell-URL die folgende Adresse ein.

   ```text
   https://raw.githubusercontent.com/Thietmar1/StashSources/stable/index.yml
   ```

3. Speichere die Quelle und aktualisiere die Paketliste.
4. Installiere die gewünschten Plugins. Lade anschließend die Plugins und die Browserseite neu.

## Plugins

| Plugin und Anleitung | Funktion | Voraussetzungen auf dem Stash-Server |
| --- | --- | --- |
| [StashIP-TV](plugins/StashIP-TV/) | Live-Kanäle, M3U und XMLTV für externe Player | Node.js ab 20 und FFmpeg |
| [Stash Discovery](plugins/StashDiscovery/) | Szenen nach Tags, Besetzung, Figur und Studio suchen | Für die KI-Suche Python ab 3.9 und ein erreichbarer Ollama-Dienst |
| [Funscript Ollama](plugins/FunscriptOllama/) | Bewegungsanalyse und Funscript-Erstellung | Python, [Abhängigkeiten](plugins/FunscriptOllama/requirements.txt) und je nach Modus ein Modell oder CLI |
| [Intiface Sync](plugins/intifacesyncer/) | Synchronisation mit Intiface Central und The Handy | Python 3 mit pip und die jeweilige Geräteverbindung |

Bei Docker müssen die Laufzeitabhängigkeiten im Stash-Container verfügbar sein. Die Installation über den Paketmanager erfordert keinen lokalen Build. Die verlinkten Anleitungen beschreiben die Einrichtung pro Plugin.

## Umstieg von bisherigen Quellen

Das frühere Repository StashIP-TV heißt jetzt StashSources. Der Pluginname **StashIP-TV** bleibt bestehen. Die IDs `TVGuide`, `StashDiscovery`, `FunscriptOllama` und `IntifaceSync` sowie die Einstellungsnamen bleiben erhalten.

Verwende für neue Installationen und Updates die gemeinsame Quelle oben. Prüfe bei bestehenden Installationen auch den in Stash gespeicherten Ursprung des Pakets. Die bisherigen Zweige `tvguide-iptv` und `funscript-ollama` bleiben erreichbar. Der erste enthält den vollständigen Katalog, der zweite nur Funscript Ollama. Die bisherige eigenständige Discovery-Quelle bleibt mit Version 0.3.0 verfügbar. Vermeide doppelte Installationen desselben Plugins.

Die erste gemeinsame Ausgabe verwendet die vier ursprünglichen ZIP-Dateien unverändert. Darin enthaltene ältere Links beziehen sich auf die bisherigen Repositories. Die aktuellen Anleitungen findest du in der Tabelle oben.

## Entwicklung

Unter `plugins/` hat jedes Plugin ein eigenes Verzeichnis. Die Versionsverwaltung enthält beide bisherigen Git-Verläufe. Der Zweig [stable](https://github.com/Thietmar1/StashSources/tree/stable) enthält den gemeinsamen Index und die vier Installationspakete.

Für einen lokalen Test des Paketbaus mit Node.js, npm und Python von der Repository-Wurzel aus ausführen.

```sh
cd plugins/StashIP-TV
npm ci
npm run build
cd ../..
python tools/package_catalog.py --output-dir dist --revision local --check
```

Die [GitHub-Aktion](.github/workflows/publish-stashiptv.yml) prüft alle vier Plugins. Nach erfolgreichen Tests auf `main` veröffentlicht sie neue Paketstände gemeinsam auf den Installationszweigen. Bereits veröffentlichte Quellstände werden anhand von `REVISION` erkannt.

Die bestehende [Lizenz](LICENCE) und die Herkunftshinweise in den einzelnen Plugin-Verzeichnissen bleiben erhalten.
