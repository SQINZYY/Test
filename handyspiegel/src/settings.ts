export interface Settings {
  /** Längere Bildseite in Pixeln, 0 = Originalauflösung des Handys */
  maxSize: number;
  /** Video-Bitrate in Bit/s */
  bitRate: number;
  maxFps: number;
  /** Handy-Display ausschalten, solange gespiegelt wird */
  screenOff: boolean;
  /** Handy nicht in den Standby gehen lassen, solange es per USB verbunden ist */
  stayAwake: boolean;
  /** Berührungen auf dem Handy als Punkte anzeigen */
  showTouches: boolean;
  /** Automatisch verbinden, wenn ein freigegebenes Handy angesteckt wird */
  autoConnect: boolean;
  /** Zwischenablage zwischen PC und Handy abgleichen */
  clipboardSync: boolean;
  /** Zusatzleiste (Lautstärke, Drehen, Screenshot …) anzeigen */
  showTools: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  maxSize: 1080,
  bitRate: 8_000_000,
  maxFps: 60,
  screenOff: false,
  stayAwake: true,
  showTouches: false,
  autoConnect: true,
  clipboardSync: true,
  showTools: true,
};

const KEY = "handyspiegel.settings";

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<Settings>) };
    }
  } catch {
    // kaputte Daten ignorieren
  }
  return { ...DEFAULT_SETTINGS };
}

export function saveSettings(settings: Settings): void {
  localStorage.setItem(KEY, JSON.stringify(settings));
}

/** Einstellungen, die eine neue Verbindung brauchen, um zu wirken */
export function needsRestart(a: Settings, b: Settings): boolean {
  return (
    a.maxSize !== b.maxSize ||
    a.bitRate !== b.bitRate ||
    a.maxFps !== b.maxFps ||
    a.stayAwake !== b.stayAwake ||
    a.showTouches !== b.showTouches ||
    a.clipboardSync !== b.clipboardSync
  );
}
