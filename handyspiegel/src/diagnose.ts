/**
 * Untersucht ein USB-Gerät, das der Nutzer aus der Liste *aller* USB-Geräte gewählt hat,
 * und erklärt, warum es (nicht) als Handy mit USB-Debugging gefunden wird.
 */

export interface Diagnosis {
  kind: "ok" | "warn" | "bad";
  title: string;
  text: string;
  /** Technische Angaben zum Gerät, zum Weitergeben bei Problemen */
  details: string;
  /** Das Gerät hat eine ADB-Schnittstelle und kann verbunden werden */
  hasAdb: boolean;
}

const APPLE = 0x05ac;

/** Bekannte Hersteller-Kennungen (USB Vendor-ID) von Android-Handys */
const ANDROID_VENDORS: Record<number, string> = {
  0x04e8: "Samsung",
  0x18d1: "Google",
  0x2717: "Xiaomi",
  0x2a70: "OnePlus",
  0x12d1: "Huawei",
  0x22b8: "Motorola",
  0x0fce: "Sony",
  0x1004: "LG",
  0x22d9: "OPPO / realme",
  0x2d95: "vivo",
  0x0bb4: "HTC",
  0x19d2: "ZTE",
  0x2a45: "Meizu",
  0x2ae5: "Fairphone",
  0x2e04: "Nokia (HMD)",
  0x17ef: "Lenovo",
  0x0b05: "ASUS",
  0x05c6: "Qualcomm",
  0x0e8d: "MediaTek",
};

const hex = (n: number) => n.toString(16).padStart(4, "0");

function describeInterface(cls: number, sub: number, proto: number): string {
  if (cls === 0xff && sub === 0x42 && proto === 0x01) return "ADB (USB-Debugging)";
  if (cls === 0xff && sub === 0x42 && proto === 0x03) return "Fastboot";
  if (cls === 0x06) return "MTP/PTP (Dateien/Fotos)";
  if (cls === 0xff && sub === 0xff) return "Herstellerspezifisch (oft MTP)";
  if (cls === 0xe0 || (cls === 0x02 && sub === 0x02) || cls === 0x0a) return "USB-Tethering/Modem";
  if (cls === 0x08) return "Massenspeicher";
  if (cls === 0x01) return "Audio";
  if (cls === 0x03) return "Eingabegerät (HID)";
  if (cls === 0x0e) return "Kamera";
  return "Sonstiges";
}

function interfaces(device: USBDevice): { cls: number; sub: number; proto: number }[] {
  const result: { cls: number; sub: number; proto: number }[] = [];
  for (const configuration of device.configurations ?? []) {
    for (const iface of configuration.interfaces) {
      for (const alt of iface.alternates) {
        result.push({ cls: alt.interfaceClass, sub: alt.interfaceSubclass, proto: alt.interfaceProtocol });
      }
    }
  }
  return result;
}

function deviceName(device: USBDevice, vendor: string | undefined): string {
  const maker = device.manufacturerName?.trim() ?? "";
  const product = (device.productName ?? "").replace(/_/g, " ").trim();
  if (product && maker && product.toLowerCase().startsWith(maker.toLowerCase())) return product;
  return [maker, product].filter(Boolean).join(" ") || vendor || "Unbekanntes Gerät";
}

export function diagnoseDevice(device: USBDevice): Diagnosis {
  const list = interfaces(device);
  const hasAdb = list.some((i) => i.cls === 0xff && i.sub === 0x42 && i.proto === 0x01);
  const hasFastboot = list.some((i) => i.cls === 0xff && i.sub === 0x42 && i.proto === 0x03);
  const hasMtp = list.some((i) => i.cls === 0x06 || (i.cls === 0xff && i.sub === 0xff));
  const vendor = ANDROID_VENDORS[device.vendorId];
  const name = deviceName(device, vendor);

  const details = [
    `Gerät: ${name}`,
    `ID: ${hex(device.vendorId)}:${hex(device.productId)}${device.serialNumber ? ` · Seriennr. ${device.serialNumber}` : ""}`,
    `Schnittstellen: ${
      list.length
        ? list
            .map((i) => `${describeInterface(i.cls, i.sub, i.proto)} [${i.cls.toString(16)}/${i.sub.toString(16)}/${i.proto.toString(16)}]`)
            .join(", ")
        : "keine gemeldet"
    }`,
  ].join("\n");

  if (device.vendorId === APPLE) {
    return {
      kind: "bad",
      title: "Das ist ein iPhone/iPad.",
      text:
        "Apple-Geräte lassen sich über USB nicht so spiegeln und steuern – das geht nur mit Android. " +
        "Fürs iPhone bleibt „Ohne Kabel: Fenster einer Spiegel-App anzeigen“ zusammen mit einer AirPlay-Empfänger-App am PC.",
      details,
      hasAdb: false,
    };
  }

  if (hasAdb) {
    return {
      kind: "ok",
      title: `${name}: USB-Debugging ist an.`,
      text: "Das Handy ist bereit. Es ist jetzt freigegeben und kann verbunden werden.",
      details,
      hasAdb: true,
    };
  }

  if (hasFastboot) {
    return {
      kind: "warn",
      title: `${name} ist im Fastboot-/Bootloader-Modus.`,
      text: "Das Handy bitte normal starten (Ein/Aus lange drücken → Neustart) und dann nochmal verbinden.",
      details,
      hasAdb: false,
    };
  }

  if (vendor || hasMtp) {
    return {
      kind: "warn",
      title: `${name} ist angeschlossen – aber USB-Debugging ist aus.`,
      text:
        "Der PC sieht das Handy, aber ohne die Debugging-Schnittstelle. So schaltest du sie ein:\n" +
        "1. Einstellungen → Über das Telefon (Samsung: Telefoninfo → Softwareinformationen) → 7× auf „Buildnummer“ tippen.\n" +
        "2. Einstellungen → Entwickleroptionen → „USB-Debugging“ einschalten (Samsung: Entwickleroptionen stehen ganz unten in den Einstellungen).\n" +
        "3. Kabel kurz ab- und wieder anstecken, dann auf „Verbinden“.\n" +
        "Ist es schon an: einmal aus- und wieder einschalten. Bei manchen Handys (z. B. Huawei, Xiaomi) zusätzlich in der " +
        "USB-Benachrichtigung „Dateiübertragung“ wählen bzw. „ADB-Debugging im Nur-Laden-Modus zulassen“ einschalten.",
      details,
      hasAdb: false,
    };
  }

  return {
    kind: "bad",
    title: `„${name}“ ist kein Android-Handy (oder meldet sich nicht als solches).`,
    text:
      "Wähle in der Liste den Eintrag deines Handys. Fehlt es dort, erkennt der PC es gar nicht als USB-Gerät – " +
      "siehe Tipps unten.",
    details,
    hasAdb: false,
  };
}

/** Tipps, wenn das Handy nicht einmal in der Liste aller USB-Geräte auftaucht */
export const NOT_LISTED_HELP =
  "Dann erkennt der PC das Handy gar nicht als USB-Gerät:\n" +
  "• Anderes Kabel probieren – viele Kabel (oft die mitgelieferten von Ladegeräten/Powerbanks) laden nur und übertragen keine Daten.\n" +
  "• Direkt am PC einstecken, nicht über USB-Hub, Monitor oder Tastatur.\n" +
  "• Handy entsperren. Erscheint eine USB-Benachrichtigung, „Dateiübertragung“ wählen.\n" +
  "• Gegenprobe: Taucht das Handy im Windows-Explorer unter „Dieser PC“ auf? Wenn nicht, liegt es am Kabel/Anschluss.";
