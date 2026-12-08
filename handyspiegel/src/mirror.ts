import { Adb, AdbDaemonTransport } from "@yume-chan/adb";
import AdbWebCredentialStore from "@yume-chan/adb-credential-web";
import { AdbDaemonWebUsbDevice } from "@yume-chan/adb-daemon-webusb";
import {
  AdbScrcpyClient,
  AdbScrcpyExitedError,
  AdbScrcpyOptionsLatest,
} from "@yume-chan/adb-scrcpy";
import {
  AndroidKeyCode,
  AndroidKeyEventAction,
  AndroidKeyEventMeta,
  AndroidMotionEventAction,
  AndroidScreenPowerMode,
  DefaultServerPath,
  type ScrcpyControlMessageWriter,
} from "@yume-chan/scrcpy";
import {
  BitmapVideoFrameRenderer,
  WebCodecsVideoDecoder,
  WebGLVideoFrameRenderer,
  type VideoFrameRenderer,
} from "@yume-chan/scrcpy-decoder-webcodecs";
import { ReadableStream, WritableStream } from "@yume-chan/stream-extra";

import type { Settings } from "./settings.js";

/** Fehler mit einer Meldung, die direkt so angezeigt werden kann */
export class FriendlyError extends Error {
  constructor(
    message: string,
    readonly hint?: string,
    readonly code?: "busy" | "access",
  ) {
    super(message);
    this.name = "FriendlyError";
  }
}

export type MirrorPhase = "verbinden" | "freigabe" | "starten" | "läuft";

export interface MirrorEvents {
  phase(phase: MirrorPhase): void;
  size(width: number, height: number): void;
  /** Spiegel wurde beendet; error ist gesetzt, wenn es unerwartet war */
  closed(error?: unknown): void;
  /** Das Handy hat etwas in seine Zwischenablage kopiert */
  clipboard(text: string): void;
}

type VideoCodec = "h264" | "h265" | "av1";

const CODEC_PROBES: { codec: VideoCodec; probe: string }[] = [
  { codec: "h264", probe: "avc1.42E01F" },
  { codec: "h265", probe: "hev1.1.6.L93.B0" },
  { codec: "av1", probe: "av01.0.05M.08" },
];

let cachedCodec: VideoCodec | undefined;

/** Ersten Video-Codec wählen, den der Browser dekodieren kann */
async function pickCodec(): Promise<VideoCodec> {
  if (cachedCodec) return cachedCodec;
  if (!WebCodecsVideoDecoder.isSupported) {
    throw new FriendlyError(
      "Dein Browser unterstützt kein WebCodecs.",
      "Bitte Opera bzw. den Browser aktualisieren.",
    );
  }
  for (const { codec, probe } of CODEC_PROBES) {
    try {
      const result = await VideoDecoder.isConfigSupported({ codec: probe });
      if (result.supported) {
        cachedCodec = codec;
        return codec;
      }
    } catch {
      // nächsten Codec probieren
    }
  }
  throw new FriendlyError(
    "Dein Browser kann das Handy-Video nicht abspielen (kein H.264, H.265 oder AV1).",
    "Unter Windows hilft meist die „HEVC-Videoerweiterung“ bzw. ein Browser-Update.",
  );
}

let serverBinary: Promise<Uint8Array> | undefined;

function loadServer(): Promise<Uint8Array> {
  serverBinary ??= fetch("scrcpy-server.jar")
    .then((response) => {
      if (!response.ok) throw new Error(`scrcpy-server.jar fehlt (${response.status})`);
      return response.arrayBuffer();
    })
    .then((buffer) => new Uint8Array(buffer));
  return serverBinary;
}

function createRenderer(canvas: HTMLCanvasElement): VideoFrameRenderer {
  if (WebGLVideoFrameRenderer.isSupported) {
    try {
      return new WebGLVideoFrameRenderer(canvas);
    } catch (e) {
      console.warn("WebGL nicht nutzbar, nehme Bitmap-Renderer", e);
    }
  }
  return new BitmapVideoFrameRenderer(canvas);
}

function describeUsbError(e: unknown): unknown {
  if (e instanceof AdbDaemonWebUsbDevice.DeviceBusyError) {
    return new FriendlyError(
      "Der Browser kommt nicht an die USB-Debugging-Schnittstelle des Handys.",
      "Entweder benutzt ein anderes Programm das Handy – dann adb, scrcpy, Android Studio, Samsung Smart Switch oder ein " +
        "anderes Handy-Spiegel-Fenster schließen (läuft adb im Hintergrund: „adb kill-server“ in der Eingabeaufforderung).\n" +
        "Oder ein Hersteller-Treiber belegt die Schnittstelle: bei Samsung den „SAMSUNG USB Driver for Mobile Phones“ " +
        "deinstallieren (Windows-Einstellungen → Apps), dann das Handy neu einstecken. Details in der Anleitung unter „Probleme“.",
      "busy",
    );
  }
  if (e instanceof Error && (e.name === "SecurityError" || /access denied/i.test(e.message))) {
    return new FriendlyError(
      "Windows gibt den USB-Zugriff aufs Handy nicht frei.",
      "Meist belegt ein Hersteller-Treiber das Handy. Bei Samsung: in den Windows-Einstellungen → Apps den " +
        "„SAMSUNG USB Driver for Mobile Phones“ deinstallieren, Handy ab- und wieder anstecken. " +
        "Andere Hersteller und weitere Lösungen: Anleitung unter „Probleme“.",
      "access",
    );
  }
  return e;
}

export class PhoneMirror {
  #events: MirrorEvents;
  #device: AdbDaemonWebUsbDevice | undefined;
  #adb: Adb | undefined;
  #client: AdbScrcpyClient<AdbScrcpyOptionsLatest<true>> | undefined;
  #decoder: WebCodecsVideoDecoder | undefined;
  #controller: ScrcpyControlMessageWriter | undefined;
  #closing = false;
  #screenOff = false;
  /** Zählt Verbindungen hoch, damit Ereignisse einer alten Verbindung keine neue beenden */
  #session = 0;

  width = 0;
  height = 0;
  deviceName = "";

  constructor(events: MirrorEvents) {
    this.#events = events;
  }

  get running(): boolean {
    return this.#controller !== undefined && !this.#closing;
  }

  get screenOff(): boolean {
    return this.#screenOff;
  }

  get serial(): string | undefined {
    return this.#device?.serial;
  }

  async start(device: AdbDaemonWebUsbDevice, canvas: HTMLCanvasElement, settings: Settings): Promise<void> {
    this.#device = device;
    this.#closing = false;
    const session = ++this.#session;
    const end = (error: unknown) => this.#unexpectedEnd(session, error);
    const checkCancelled = () => {
      if (this.#closing) throw new FriendlyError("Verbindung abgebrochen.");
    };
    this.deviceName = device.name || "Android-Handy";

    try {
      this.#events.phase("verbinden");
      const codec = await pickCodec();

      let connection;
      try {
        connection = await device.connect();
      } catch (e) {
        throw describeUsbError(e);
      }
      checkCancelled();

      // Bestätigung auf dem Handy nötig, wenn dieser PC noch nicht freigegeben ist
      const askTimer = setTimeout(() => this.#events.phase("freigabe"), 900);
      let transport;
      try {
        transport = await AdbDaemonTransport.authenticate({
          serial: device.serial,
          connection,
          credentialStore: new AdbWebCredentialStore("Handy-Spiegel"),
        });
      } finally {
        clearTimeout(askTimer);
      }
      const adb = new Adb(transport);
      this.#adb = adb;
      checkCancelled();
      void adb.disconnected.then(() => end(new FriendlyError("Das Handy wurde getrennt.")));

      try {
        const model = (await adb.getProp("ro.product.model")).trim();
        if (model) this.deviceName = model;
      } catch {
        // Name ist nur Deko
      }

      this.#events.phase("starten");
      const server = await loadServer();
      await AdbScrcpyClient.pushServer(
        adb,
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(server);
            controller.close();
          },
        }),
      );
      checkCancelled();

      const options = new AdbScrcpyOptionsLatest<true>({
        video: true,
        audio: false,
        control: true,
        videoCodec: codec,
        maxSize: settings.maxSize,
        videoBitRate: settings.bitRate,
        maxFps: settings.maxFps,
        stayAwake: settings.stayAwake,
        showTouches: settings.showTouches,
        clipboardAutosync: settings.clipboardSync,
        powerOffOnClose: false,
        logLevel: "info",
      });

      let client: AdbScrcpyClient<AdbScrcpyOptionsLatest<true>>;
      try {
        client = await AdbScrcpyClient.start(adb, DefaultServerPath, options);
      } catch (e) {
        if (e instanceof AdbScrcpyExitedError) {
          const tail = e.output.filter((line) => line.trim()).slice(-4).join("\n");
          throw new FriendlyError("Der Spiegel-Dienst auf dem Handy ist abgestürzt.", tail || undefined);
        }
        throw e;
      }
      this.#client = client;
      checkCancelled();

      // Alle Datenströme müssen gelesen werden, sonst blockiert die ADB-Verbindung
      void client.output
        .pipeTo(new WritableStream<string>({ write: (line) => console.debug("[scrcpy]", line) }))
        .catch(() => {});
      void client.clipboard
        ?.pipeTo(new WritableStream<string>({ write: (text) => this.#events.clipboard(text) }))
        .catch(() => {});
      void client.exited.then(() => end(new FriendlyError("Der Spiegel-Dienst auf dem Handy wurde beendet.")));

      const video = await client.videoStream;
      const decoder = new WebCodecsVideoDecoder({
        codec: video.metadata.codec,
        renderer: createRenderer(canvas),
      });
      this.#decoder = decoder;
      if (video.metadata.width && video.metadata.height) {
        this.#setSize(video.metadata.width, video.metadata.height);
      }
      decoder.sizeChanged(({ width, height }) => this.#setSize(width, height));
      void video.stream.pipeTo(decoder.writable).catch((e: unknown) => end(e));

      this.#controller = client.controller;
      if (settings.screenOff) {
        // kurz warten, bis der Dienst auf dem Handy bereit ist
        setTimeout(() => void this.setScreenOff(true), 400);
      }
      this.#events.phase("läuft");
    } catch (e) {
      const hadAdb = this.#adb !== undefined;
      await this.#teardown();
      if (!hadAdb) {
        // Ohne ADB-Sitzung schließt sonst niemand das USB-Gerät
        await device.raw.close().catch(() => {});
      }
      throw e;
    }
  }

  /** Spiegel beenden (vom Nutzer gewollt) */
  async stop(): Promise<void> {
    if (this.#closing) return;
    this.#closing = true;
    if (this.#screenOff) {
      try {
        await this.#controller?.setScreenPowerMode(AndroidScreenPowerMode.Normal);
      } catch {
        // egal, das Handy schaltet den Bildschirm beim Beenden ohnehin wieder ein
      }
    }
    await this.#teardown();
    this.#events.closed();
  }

  /** Bricht einen laufenden Verbindungsaufbau ab (z. B. während auf die Freigabe gewartet wird) */
  async cancel(): Promise<void> {
    this.#closing = true;
    try {
      await this.#device?.raw.close();
    } catch {
      // schon zu
    }
  }

  #setSize(width: number, height: number): void {
    if (width === this.width && height === this.height) return;
    this.width = width;
    this.height = height;
    this.#events.size(width, height);
  }

  #unexpectedEnd(session: number, error: unknown): void {
    if (session !== this.#session || this.#closing) return;
    this.#closing = true;
    void this.#teardown().then(() => this.#events.closed(error ?? new Error("Verbindung beendet")));
  }

  async #teardown(): Promise<void> {
    this.#controller = undefined;
    const client = this.#client;
    const adb = this.#adb;
    const decoder = this.#decoder;
    this.#client = undefined;
    this.#adb = undefined;
    this.#decoder = undefined;
    this.#screenOff = false;
    this.width = 0;
    this.height = 0;
    try {
      await client?.close();
    } catch {
      // ignorieren
    }
    try {
      await adb?.close();
    } catch {
      // ignorieren
    }
    try {
      decoder?.dispose();
    } catch {
      // ignorieren
    }
  }

  // ---------------------------------------------------------------- Eingaben

  touch(action: AndroidMotionEventAction, pointerId: bigint, x: number, y: number, pressure: number): void {
    if (!this.#controller || !this.width) return;
    void this.#controller
      .injectTouch({
        action,
        pointerId,
        pointerX: Math.round(x * this.width),
        pointerY: Math.round(y * this.height),
        videoWidth: this.width,
        videoHeight: this.height,
        pressure,
        actionButton: 0,
        buttons: 0,
      })
      .catch(() => {});
  }

  scroll(x: number, y: number, deltaX: number, deltaY: number): void {
    if (!this.#controller || !this.width) return;
    void this.#controller
      .injectScroll({
        pointerX: Math.round(x * this.width),
        pointerY: Math.round(y * this.height),
        videoWidth: this.width,
        videoHeight: this.height,
        scrollX: Math.max(-16, Math.min(16, deltaX)),
        scrollY: Math.max(-16, Math.min(16, deltaY)),
        buttons: 0,
      })
      .catch(() => {});
  }

  key(keyCode: AndroidKeyCode, action: AndroidKeyEventAction, repeat = 0, metaState: number = AndroidKeyEventMeta.None): void {
    void this.#controller
      ?.injectKeyCode({ action, keyCode, repeat, metaState: metaState as AndroidKeyEventMeta })
      .catch(() => {});
  }

  async press(keyCode: AndroidKeyCode, metaState: number = AndroidKeyEventMeta.None): Promise<void> {
    const controller = this.#controller;
    if (!controller) return;
    try {
      await controller.injectKeyCode({ action: AndroidKeyEventAction.Down, keyCode, repeat: 0, metaState: metaState as AndroidKeyEventMeta });
      await controller.injectKeyCode({ action: AndroidKeyEventAction.Up, keyCode, repeat: 0, metaState: metaState as AndroidKeyEventMeta });
    } catch {
      // Verbindung weg
    }
  }

  text(value: string): void {
    void this.#controller?.injectText(value).catch(() => {});
  }

  /** Text in die Zwischenablage des Handys legen und einfügen */
  paste(value: string): void {
    void this.#controller?.setClipboard({ sequence: 0n, paste: true, content: value }).catch(() => {});
  }

  back(): void {
    void this.press(AndroidKeyCode.AndroidBack);
  }

  home(): void {
    void this.press(AndroidKeyCode.AndroidHome);
  }

  recents(): void {
    void this.press(AndroidKeyCode.AndroidAppSwitch);
  }

  power(): void {
    void this.press(AndroidKeyCode.Power);
  }

  volumeUp(): void {
    void this.press(AndroidKeyCode.VolumeUp);
  }

  volumeDown(): void {
    void this.press(AndroidKeyCode.VolumeDown);
  }

  rotate(): void {
    void this.#controller?.rotateDevice().catch(() => {});
  }

  notifications(): void {
    void this.#controller?.expandNotificationPanel().catch(() => {});
  }

  async setScreenOff(off: boolean): Promise<void> {
    if (!this.#controller) return;
    try {
      await this.#controller.setScreenPowerMode(off ? AndroidScreenPowerMode.Off : AndroidScreenPowerMode.Normal);
      this.#screenOff = off;
    } catch {
      // ignorieren
    }
  }

  snapshot(): Promise<Blob | undefined> {
    return this.#decoder?.snapshot() ?? Promise.resolve(undefined);
  }
}
