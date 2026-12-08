import { AdbDaemonWebUsbDeviceManager, type AdbDaemonWebUsbDevice } from "@yume-chan/adb-daemon-webusb";
import {
  AndroidKeyEventAction,
  AndroidMotionEventAction,
  ScrcpyPointerId,
  type AndroidKeyCode,
} from "@yume-chan/scrcpy";

import { diagnoseDevice, NOT_LISTED_HELP, type Diagnosis } from "./diagnose.js";
import { mapKeyDown } from "./keys.js";
import { FriendlyError, PhoneMirror, type MirrorPhase } from "./mirror.js";
import { loadSettings, needsRestart, saveSettings, type Settings } from "./settings.js";

// ------------------------------------------------------------------ Grundlagen

const params = new URLSearchParams(location.search);
/** Läuft in einem eigenen Fenster statt in der Seitenleiste */
const isWindow = params.has("fenster");
/** Kleines Fenster, das nur die USB-Geräteauswahl anzeigt */
const isPair = params.has("koppeln");
/** Im Auswahlfenster direkt die Diagnose zeigen */
const isDiagnose = params.has("diagnose");

const LAST_SERIAL = "handyspiegel.lastSerial";
/** Nach so langer Unsichtbarkeit wird die Übertragung pausiert (spart Akku) */
const HIDDEN_PAUSE_MS = 60_000;

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

const els = {
  statusDot: $("status-dot"),
  statusText: $("status-text"),
  btnPopout: $<HTMLButtonElement>("btn-popout"),
  btnSettings: $<HTMLButtonElement>("btn-settings"),
  btnDisconnect: $<HTMLButtonElement>("btn-disconnect"),
  welcome: $("view-welcome"),
  busy: $("view-busy"),
  yielded: $("view-yielded"),
  pair: $("view-pair"),
  screenWrap: $("screen-wrap"),
  capture: $<HTMLVideoElement>("capture"),
  error: $("error"),
  errorTitle: $("error-title"),
  errorHint: $("error-hint"),
  btnConnect: $<HTMLButtonElement>("btn-connect"),
  btnPairWindow: $<HTMLButtonElement>("btn-pair-window"),
  btnCapture: $<HTMLButtonElement>("btn-capture"),
  steps: $<HTMLDetailsElement>("steps"),
  busyText: $("busy-text"),
  busyHint: $("busy-hint"),
  btnCancel: $<HTMLButtonElement>("btn-cancel"),
  btnTakeBack: $<HTMLButtonElement>("btn-take-back"),
  btnPair: $<HTMLButtonElement>("btn-pair"),
  pairText: $("pair-text"),
  btnPairDiagnose: $<HTMLButtonElement>("btn-pair-diagnose"),
  btnDiagnose: $<HTMLButtonElement>("btn-diagnose"),
  diag: $("view-diag"),
  diagIntro: $("diag-intro"),
  btnDiagRun: $<HTMLButtonElement>("btn-diag-run"),
  diagResult: $("diag-result"),
  diagTitle: $("diag-title"),
  diagText: $("diag-text"),
  diagDetails: $("diag-details"),
  btnDiagConnect: $<HTMLButtonElement>("btn-diag-connect"),
  btnDiagBack: $<HTMLButtonElement>("btn-diag-back"),
  tools: $("tools"),
  navbar: $("navbar"),
  settings: $<HTMLDialogElement>("settings"),
  settingsForm: $<HTMLFormElement>("settings-form"),
  toast: $("toast"),
};

let settings: Settings = loadSettings();
const manager = AdbDaemonWebUsbDeviceManager.BROWSER;

type View = "welcome" | "busy" | "yielded" | "pair" | "diag" | "screen" | "capture";
let view: View = "welcome";

function show(next: View): void {
  view = next;
  els.welcome.hidden = next !== "welcome";
  els.busy.hidden = next !== "busy";
  els.yielded.hidden = next !== "yielded";
  els.pair.hidden = next !== "pair";
  els.diag.hidden = next !== "diag";
  els.screenWrap.hidden = next !== "screen";
  els.capture.hidden = next !== "capture";
  els.navbar.hidden = next !== "screen";
  els.tools.hidden = next !== "screen" || !settings.showTools;
  els.btnDisconnect.hidden = next !== "screen" && next !== "capture";
  els.btnPopout.hidden = isWindow || isPair;
  els.btnSettings.hidden = isPair;
}

function setStatus(text: string, kind: "idle" | "busy" | "ok" | "bad"): void {
  els.statusText.textContent = text;
  els.statusDot.className = `dot ${kind === "idle" ? "" : kind}`;
  document.title = kind === "ok" ? `${text} – Handy-Spiegel` : "Handy-Spiegel";
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
function toast(message: string, ms = 2600): void {
  els.toast.textContent = message;
  els.toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove("show"), ms);
}

function showError(e: unknown): void {
  console.error(e);
  let title = "Das hat nicht geklappt.";
  let hint = "";
  if (e instanceof FriendlyError) {
    title = e.message;
    hint = e.hint ?? "";
  } else if (e instanceof Error) {
    hint = `${e.name}: ${e.message}`;
  } else if (e !== undefined) {
    hint = String(e);
  }
  els.errorTitle.textContent = title;
  els.errorHint.textContent = hint;
  els.errorHint.hidden = !hint;
  els.error.hidden = false;
  setStatus("Nicht verbunden", "bad");
  show("welcome");
}

function clearError(): void {
  els.error.hidden = true;
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// ------------------------------------------------------------------ Absprache zwischen Seitenleiste und Fenster

type ChannelMessage = { from: string; type: "release" | "freed" | "paired" };
const channel = new BroadcastChannel("handyspiegel");
const instanceId = crypto.randomUUID();
/** Ein anderes Fenster hat das Handy übernommen – nicht automatisch zurückholen */
let yielded = false;

function post(type: ChannelMessage["type"]): void {
  channel.postMessage({ from: instanceId, type } satisfies ChannelMessage);
}

channel.addEventListener("message", (event: MessageEvent<ChannelMessage>) => {
  const message = event.data;
  if (!message || message.from === instanceId || isPair) return;
  switch (message.type) {
    case "release":
      // Ein anderes Fenster will das Handy: freigeben
      yielded = true;
      if (connecting) {
        cancelRequested = true;
        void mirror.cancel();
      }
      if (mirror.running) {
        void mirror.stop();
      }
      if (view === "screen" || view === "busy") {
        setStatus("In anderem Fenster", "idle");
        show("yielded");
      }
      break;
    case "freed":
      // Das andere Fenster wurde geschlossen
      yielded = false;
      if (view === "yielded") {
        void connect({ auto: true });
      }
      break;
    case "paired":
      // Im Auswahlfenster wurde ein Handy freigegeben
      void connect({ auto: true });
      break;
  }
});

addEventListener("pagehide", () => {
  if (mirror.running) post("freed");
});

// ------------------------------------------------------------------ Spiegel

let canvas: HTMLCanvasElement | undefined;
let connecting = false;
let choosing = false;
let cancelRequested = false;

const PHASE_TEXT: Record<MirrorPhase, [string, string]> = {
  verbinden: ["Verbinde mit dem Handy …", ""],
  freigabe: [
    "Bitte auf dem Handy bestätigen",
    "Auf dem Handy erscheint „USB-Debugging zulassen?“.\nHaken bei „Immer von diesem Computer zulassen“ setzen und auf „Zulassen“ tippen.",
  ],
  starten: ["Starte die Übertragung …", ""],
  läuft: ["", ""],
};

const mirror = new PhoneMirror({
  phase(phase) {
    if (phase === "läuft") {
      setStatus(mirror.deviceName, "ok");
      show("screen");
      layoutScreen();
      canvas?.focus({ preventScroll: true });
      return;
    }
    const [text, hint] = PHASE_TEXT[phase];
    els.busyText.textContent = text;
    els.busyHint.textContent = hint;
    setStatus(phase === "freigabe" ? "Warte auf Freigabe" : "Verbinde …", "busy");
  },
  size() {
    layoutScreen();
  },
  closed(error) {
    releaseAllKeys();
    canvas?.remove();
    canvas = undefined;
    updateScreenOffButton();
    if (view === "yielded") return;
    if (error) {
      showError(error);
    } else {
      setStatus("Nicht verbunden", "idle");
      show("welcome");
    }
  },
  clipboard(text) {
    void copyToPc(text).then((ok) => {
      if (ok) toast("Vom Handy kopiert – mit Strg+V am PC einfügen");
    });
  },
});

async function knownDevice(): Promise<AdbDaemonWebUsbDevice | undefined> {
  if (!manager) return undefined;
  const devices = await manager.getDevices();
  if (devices.length === 0) return undefined;
  const last = localStorage.getItem(LAST_SERIAL);
  return devices.find((d) => d.serial === last) ?? devices[0];
}

/** Zeigt die USB-Geräteauswahl des Browsers */
async function chooseDevice(): Promise<AdbDaemonWebUsbDevice | undefined> {
  if (!manager) return undefined;
  // Falls die Auswahl in der Seitenleiste gar nicht erscheint, gibt es diesen Ausweg
  els.btnPairWindow.hidden = isWindow;
  const started = performance.now();
  let device: AdbDaemonWebUsbDevice | undefined;
  try {
    device = await manager.requestDevice();
  } catch (e) {
    console.warn("Geräteauswahl fehlgeschlagen", e);
  }
  if (device) return device;

  // Kam die Absage sofort, konnte die Auswahl hier vermutlich nicht angezeigt werden
  // (manche Seitenleisten erlauben keine Dialoge) – dann ein kleines Fenster dafür öffnen.
  if (!isWindow && performance.now() - started < 600) {
    openPairWindow();
  } else {
    toast("Kein Handy ausgewählt – „Handy wird nicht gefunden?“ hilft weiter", 4500);
  }
  return undefined;
}

function openWindow(url: string, width: number, height: number): void {
  if (typeof chrome !== "undefined" && chrome.windows?.create) {
    void chrome.windows.create({ url: chrome.runtime.getURL(url), type: "popup", width, height });
  } else {
    window.open(url, "_blank", `popup,width=${width},height=${height}`);
  }
}

function openPairWindow(): void {
  openWindow("panel.html?koppeln=1", 480, 560);
  toast("Wähle dein Handy im neuen Fenster aus");
}

async function connect({ choose = false, auto = false } = {}): Promise<void> {
  if (connecting || mirror.running || capturing || isPair) return;
  if (!manager) {
    showError(
      new FriendlyError(
        "Hier ist kein USB-Zugriff möglich (WebUSB fehlt).",
        "Bitte Opera, Chrome oder Edge in einer aktuellen Version verwenden.",
      ),
    );
    return;
  }

  let device = await knownDevice();
  if (!device && choose) {
    // Die Auswahl läuft getrennt vom Verbinden, damit ein Handy aus dem
    // Auswahlfenster auch dann ankommt, wenn die Auswahl hier hängt.
    if (choosing) return;
    choosing = true;
    try {
      device = await chooseDevice();
    } finally {
      choosing = false;
    }
  }
  if (!device || connecting || mirror.running || capturing) return;

  connecting = true;
  cancelRequested = false;
  try {
    els.btnPairWindow.hidden = true;
    clearError();
    yielded = false;
    post("release");
    els.busyText.textContent = PHASE_TEXT.verbinden[0];
    els.busyHint.textContent = "";
    setStatus("Verbinde …", "busy");
    show("busy");

    // Ein anderes Fenster braucht evtl. einen Moment, um das Handy loszulassen
    for (let attempt = 0; ; attempt++) {
      canvas?.remove();
      canvas = createCanvas();
      try {
        await mirror.start(device, canvas, settings);
        break;
      } catch (e) {
        if (!cancelRequested && attempt < 2 && e instanceof FriendlyError && e.code === "busy") {
          await delay(900);
          continue;
        }
        throw e;
      }
    }
    localStorage.setItem(LAST_SERIAL, device.serial);
  } catch (e) {
    canvas?.remove();
    canvas = undefined;
    if (view === "yielded") return;
    if (cancelRequested) {
      setStatus("Nicht verbunden", "idle");
      show("welcome");
    } else if (auto && e instanceof FriendlyError && e.code === "busy") {
      // Beim automatischen Verbinden still bleiben, wenn ein anderes Programm das Handy hat
      setStatus("Nicht verbunden", "idle");
      show("welcome");
    } else {
      showError(e);
    }
  } finally {
    connecting = false;
  }
}

async function disconnect(): Promise<void> {
  if (capturing) {
    stopCapture();
    return;
  }
  if (connecting) {
    cancelRequested = true;
    await mirror.cancel();
    return;
  }
  await mirror.stop();
}

// ------------------------------------------------------------------ Bild und Eingabe

function createCanvas(): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.tabIndex = 0;
  c.setAttribute("aria-label", "Handy-Bildschirm");
  attachInput(c);
  els.screenWrap.append(c);
  return c;
}

function layoutScreen(): void {
  if (!canvas || !mirror.width || !mirror.height) return;
  const box = els.screenWrap.getBoundingClientRect();
  if (!box.width || !box.height) return;
  const scale = Math.min(box.width / mirror.width, box.height / mirror.height);
  canvas.style.width = `${Math.floor(mirror.width * scale)}px`;
  canvas.style.height = `${Math.floor(mirror.height * scale)}px`;
}

new ResizeObserver(layoutScreen).observe(els.screenWrap);

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

function relativePosition(target: HTMLElement, e: { clientX: number; clientY: number }) {
  const rect = target.getBoundingClientRect();
  return {
    x: clamp01((e.clientX - rect.left) / rect.width),
    y: clamp01((e.clientY - rect.top) / rect.height),
  };
}

const heldKeys = new Map<string, { keyCode: AndroidKeyCode; metaState: number }>();

function releaseAllKeys(): void {
  for (const { keyCode, metaState } of heldKeys.values()) {
    mirror.key(keyCode, AndroidKeyEventAction.Up, 0, metaState);
  }
  heldKeys.clear();
}

function attachInput(target: HTMLCanvasElement): void {
  const pointers = new Set<number>();
  const pointerIdOf = (e: PointerEvent): bigint =>
    e.pointerType === "mouse" ? ScrcpyPointerId.Finger : BigInt(e.pointerId);

  target.addEventListener("pointerdown", (e) => {
    target.focus({ preventScroll: true });
    if (e.pointerType === "mouse" && e.button !== 0) {
      e.preventDefault();
      if (e.button === 2) mirror.back();
      if (e.button === 1) mirror.home();
      return;
    }
    e.preventDefault();
    target.setPointerCapture(e.pointerId);
    pointers.add(e.pointerId);
    const { x, y } = relativePosition(target, e);
    mirror.touch(AndroidMotionEventAction.Down, pointerIdOf(e), x, y, 1);
  });

  target.addEventListener("pointermove", (e) => {
    if (!pointers.has(e.pointerId)) return;
    e.preventDefault();
    const { x, y } = relativePosition(target, e);
    mirror.touch(AndroidMotionEventAction.Move, pointerIdOf(e), x, y, 1);
  });

  const end = (e: PointerEvent) => {
    if (!pointers.delete(e.pointerId)) return;
    const { x, y } = relativePosition(target, e);
    mirror.touch(AndroidMotionEventAction.Up, pointerIdOf(e), x, y, 0);
  };
  target.addEventListener("pointerup", end);
  target.addEventListener("pointercancel", end);
  target.addEventListener("lostpointercapture", end);

  // Mittelklick soll nicht den Auto-Scroll des Browsers starten
  target.addEventListener("mousedown", (e) => {
    if (e.button === 1) e.preventDefault();
  });
  target.addEventListener("contextmenu", (e) => e.preventDefault());

  target.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const { x, y } = relativePosition(target, e);
      // Eine Rasterstufe des Mausrads (≈100 px bzw. 3 Zeilen) = eine Scroll-Einheit auf dem Handy
      const factor = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 1 / 3 : e.deltaMode === WheelEvent.DOM_DELTA_PAGE ? 3 : 1 / 100;
      mirror.scroll(x, y, -e.deltaX * factor, -e.deltaY * factor);
    },
    { passive: false },
  );

  target.addEventListener("keydown", (e) => {
    if (!mirror.running) return;
    const action = mapKeyDown(e);
    switch (action.kind) {
      case "ignore":
        return;
      case "paste":
        // Nicht abfangen: der Browser löst dann das „paste“-Ereignis mit dem Text aus
        return;
      case "text":
        e.preventDefault();
        mirror.text(action.text);
        return;
      case "key":
        e.preventDefault();
        mirror.key(action.keyCode, AndroidKeyEventAction.Down, e.repeat ? 1 : 0, action.metaState);
        heldKeys.set(e.code, { keyCode: action.keyCode, metaState: action.metaState });
        return;
    }
  });

  target.addEventListener("keyup", (e) => {
    const held = heldKeys.get(e.code);
    if (!held) return;
    e.preventDefault();
    heldKeys.delete(e.code);
    mirror.key(held.keyCode, AndroidKeyEventAction.Up, 0, held.metaState);
  });

  target.addEventListener("paste", (e) => {
    const text = e.clipboardData?.getData("text/plain");
    if (text) {
      e.preventDefault();
      mirror.paste(text);
    }
  });

  target.addEventListener("focus", () => target.classList.add("typing"));
  target.addEventListener("blur", () => {
    target.classList.remove("typing");
    releaseAllKeys();
  });
}

async function copyToPc(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // ohne Fokus klappt die moderne Variante nicht – alter Weg
  }
  const previous = document.activeElement as HTMLElement | null;
  const area = document.createElement("textarea");
  area.value = text;
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.append(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  area.remove();
  previous?.focus({ preventScroll: true });
  return ok;
}

function timestamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}

async function screenshot(): Promise<void> {
  const blob = await mirror.snapshot();
  if (!blob) {
    toast("Noch kein Bild da");
    return;
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `Handy-Screenshot ${timestamp()}.png`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  toast("Screenshot gespeichert");
}

function updateScreenOffButton(): void {
  const button = els.tools.querySelector<HTMLButtonElement>('[data-action="screen-off"]');
  button?.classList.toggle("active", mirror.screenOff);
}

const ACTIONS: Record<string, () => void | Promise<void>> = {
  back: () => mirror.back(),
  home: () => mirror.home(),
  recents: () => mirror.recents(),
  "vol-down": () => mirror.volumeDown(),
  "vol-up": () => mirror.volumeUp(),
  rotate: () => mirror.rotate(),
  notifications: () => mirror.notifications(),
  power: () => mirror.power(),
  screenshot,
  "screen-off": async () => {
    await mirror.setScreenOff(!mirror.screenOff);
    updateScreenOffButton();
    toast(mirror.screenOff ? "Handy-Display aus – der Spiegel läuft weiter" : "Handy-Display an");
  },
};

for (const bar of [els.tools, els.navbar]) {
  bar.addEventListener("click", (e) => {
    const button = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-action]");
    const action = button?.dataset.action;
    if (action && ACTIONS[action]) void ACTIONS[action]();
    // Tastatur bleibt beim Handy
    canvas?.focus({ preventScroll: true });
  });
}

// ------------------------------------------------------------------ Fenster einer anderen Spiegel-App anzeigen

let captureStream: MediaStream | undefined;
let capturing = false;

async function startCapture(): Promise<void> {
  if (mirror.running || connecting) return;
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 60 }, audio: false });
    captureStream = stream;
    capturing = true;
    els.capture.srcObject = stream;
    await els.capture.play();
    stream.getVideoTracks()[0]?.addEventListener("ended", stopCapture);
    clearError();
    setStatus("Fenster wird angezeigt", "ok");
    show("capture");
  } catch (e) {
    capturing = false;
    if (e instanceof Error && e.name === "NotAllowedError") return; // abgebrochen
    showError(new FriendlyError("Das Fenster konnte nicht angezeigt werden.", e instanceof Error ? e.message : String(e)));
  }
}

function stopCapture(): void {
  captureStream?.getTracks().forEach((track) => track.stop());
  captureStream = undefined;
  capturing = false;
  els.capture.srcObject = null;
  setStatus("Nicht verbunden", "idle");
  show("welcome");
}

// ------------------------------------------------------------------ Einstellungen

function fillSettingsForm(): void {
  const form = els.settingsForm;
  for (const [key, value] of Object.entries(settings)) {
    const field = form.elements.namedItem(key);
    if (field instanceof HTMLInputElement && field.type === "checkbox") {
      field.checked = Boolean(value);
    } else if (field instanceof HTMLSelectElement) {
      field.value = String(value);
    }
  }
}

function readSettingsForm(): Settings {
  const form = els.settingsForm;
  const next = { ...settings } as Record<string, unknown>;
  for (const key of Object.keys(settings)) {
    const field = form.elements.namedItem(key);
    if (field instanceof HTMLInputElement && field.type === "checkbox") {
      next[key] = field.checked;
    } else if (field instanceof HTMLSelectElement) {
      next[key] = Number(field.value);
    }
  }
  return next as unknown as Settings;
}

let settingsBefore: Settings = settings;

els.btnSettings.addEventListener("click", () => {
  settingsBefore = settings;
  fillSettingsForm();
  els.settings.showModal();
});

els.settingsForm.addEventListener("change", () => {
  const next = readSettingsForm();
  if (next.screenOff !== settings.screenOff && mirror.running) {
    void mirror.setScreenOff(next.screenOff).then(updateScreenOffButton);
  }
  settings = next;
  saveSettings(settings);
  els.tools.hidden = view !== "screen" || !settings.showTools;
});

els.settings.addEventListener("close", () => {
  if (mirror.running && needsRestart(settingsBefore, settings)) {
    toast("Übernehme Einstellungen …");
    void mirror.stop().then(() => connect());
  } else {
    canvas?.focus({ preventScroll: true });
  }
});

// Klick auf den abgedunkelten Hintergrund schließt den Dialog
els.settings.addEventListener("click", (e) => {
  if (e.target === els.settings) els.settings.close();
});

// ------------------------------------------------------------------ Knöpfe

els.btnConnect.addEventListener("click", () => void connect({ choose: true }));
els.btnPairWindow.addEventListener("click", openPairWindow);
els.btnCapture.addEventListener("click", () => void startCapture());
els.btnCancel.addEventListener("click", () => void disconnect());
els.btnDisconnect.addEventListener("click", () => void disconnect());
els.btnTakeBack.addEventListener("click", () => void connect({ choose: true }));

els.btnPopout.addEventListener("click", () => {
  const ratio = mirror.width && mirror.height ? mirror.width / mirror.height : 9 / 19.5;
  const height = Math.min(screen.availHeight - 40, 920);
  const width = Math.max(320, Math.round((height - 170) * ratio) + 40);
  openWindow("panel.html?fenster=1&start=1", width, height);
});

els.btnPair.addEventListener("click", async () => {
  if (!manager) return;
  let device: AdbDaemonWebUsbDevice | undefined;
  try {
    device = await manager.requestDevice();
  } catch (e) {
    els.pairText.textContent = `Fehler: ${e instanceof Error ? e.message : String(e)}`;
    return;
  }
  if (!device) {
    els.pairText.textContent =
      "Kein Handy ausgewählt. War die Liste leer? Dann unten auf „Handy wird nicht gefunden?“ klicken.";
    return;
  }
  post("paired");
  els.pairText.textContent = "Fertig! Das Fenster schließt sich gleich.";
  els.btnPair.hidden = true;
  setTimeout(() => window.close(), 900);
});

// ------------------------------------------------------------------ Diagnose

function openDiagnosis(): void {
  els.diagResult.hidden = true;
  els.btnDiagConnect.hidden = true;
  els.diagIntro.hidden = false;
  els.btnDiagRun.textContent = "Alle USB-Geräte anzeigen";
  els.btnDiagBack.hidden = false;
  show("diag");
}

function showDiagnosis(d: Pick<Diagnosis, "kind" | "title" | "text" | "details">): void {
  els.diagResult.className = `result ${d.kind}`;
  els.diagTitle.textContent = d.title;
  els.diagText.textContent = d.text;
  els.diagDetails.textContent = d.details;
  els.diagDetails.hidden = !d.details;
  els.diagResult.hidden = false;
  els.diagIntro.hidden = true;
  els.btnDiagRun.textContent = "Nochmal prüfen";
}

async function runDiagnosis(): Promise<void> {
  if (!navigator.usb) {
    showDiagnosis({
      kind: "bad",
      title: "Dieser Browser erlaubt hier keinen USB-Zugriff (WebUSB fehlt).",
      text: "Bitte Opera, Chrome oder Edge aktualisieren.",
      details: navigator.userAgent,
    });
    return;
  }
  const started = performance.now();
  let device: USBDevice | undefined;
  try {
    // Leere Filterliste = der Browser zeigt alle USB-Geräte, nicht nur solche mit USB-Debugging
    device = await navigator.usb.requestDevice({ filters: [] });
  } catch (e) {
    if (!(e instanceof Error && e.name === "NotFoundError")) {
      showDiagnosis({
        kind: "bad",
        title: "Die Geräteliste konnte nicht geöffnet werden.",
        text: "",
        details: e instanceof Error ? `${e.name}: ${e.message}` : String(e),
      });
      return;
    }
  }

  if (!device) {
    if (!isWindow && !isPair && performance.now() - started < 600) {
      // Die Seitenleiste zeigt die Liste nicht an – im eigenen Fenster probieren
      openWindow("panel.html?koppeln=1&diagnose=1", 520, 720);
      toast("Die Suche geht im neuen Fenster weiter");
      return;
    }
    showDiagnosis({
      kind: "bad",
      title: "Kein Gerät ausgewählt.",
      text: `Fehlte dein Handy auch in dieser Liste?\n${NOT_LISTED_HELP}`,
      details: "",
    });
    return;
  }

  const diagnosis = diagnoseDevice(device);
  console.info("Diagnose", diagnosis);
  showDiagnosis(diagnosis);
  if (diagnosis.hasAdb) {
    if (isPair) {
      // Die Seitenleiste darf das Handy jetzt benutzen
      post("paired");
      els.diagText.textContent += "\nDie Seitenleiste verbindet sich jetzt – dieses Fenster schließt sich gleich.";
      els.btnDiagRun.hidden = true;
      setTimeout(() => window.close(), 3500);
    } else {
      els.btnDiagConnect.hidden = false;
    }
  }
}

els.btnDiagnose.addEventListener("click", openDiagnosis);
els.btnPairDiagnose.addEventListener("click", openDiagnosis);
els.btnDiagRun.addEventListener("click", () => void runDiagnosis());
els.btnDiagConnect.addEventListener("click", () => {
  show("welcome");
  void connect();
});
els.btnDiagBack.addEventListener("click", () => {
  if (isPair) {
    show("pair");
  } else {
    show("welcome");
  }
});

// ------------------------------------------------------------------ Automatik

let hiddenTimer: ReturnType<typeof setTimeout> | undefined;
let pausedWhileHidden = false;

function mayAutoConnect(): boolean {
  return settings.autoConnect && !yielded && !isPair && document.visibilityState === "visible";
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") {
    clearTimeout(hiddenTimer);
    hiddenTimer = setTimeout(() => {
      if (mirror.running) {
        pausedWhileHidden = true;
        void mirror.stop();
      }
    }, HIDDEN_PAUSE_MS);
  } else {
    clearTimeout(hiddenTimer);
    if (pausedWhileHidden || mayAutoConnect()) {
      pausedWhileHidden = false;
      void connect({ auto: true });
    }
  }
});

navigator.usb?.addEventListener("connect", () => {
  if (!mayAutoConnect()) return;
  // Das Handy braucht nach dem Einstecken einen Moment, bis ADB bereit ist
  setTimeout(() => void connect({ auto: true }), 800);
});

// ------------------------------------------------------------------ Start

document.body.classList.toggle("window", isWindow);

if (isPair) {
  setStatus(isDiagnose ? "Handy suchen" : "Handy auswählen", "idle");
  if (isDiagnose) openDiagnosis();
  else show("pair");
} else {
  setStatus("Nicht verbunden", "idle");
  show("welcome");
  if (!manager) {
    els.btnConnect.disabled = true;
    showError(
      new FriendlyError(
        "Hier ist kein USB-Zugriff möglich (WebUSB fehlt).",
        "Bitte Opera, Chrome oder Edge in einer aktuellen Version verwenden. Das Anzeigen eines Fensters (unten) geht trotzdem.",
      ),
    );
  } else if (params.has("start") || mayAutoConnect()) {
    void connect({ auto: true });
  }
}
