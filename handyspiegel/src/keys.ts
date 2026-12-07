import { AndroidKeyCode, AndroidKeyEventMeta } from "@yume-chan/scrcpy";

/** Tasten, die als Taste (nicht als Text) ans Handy gehen */
const SPECIAL_KEYS: Record<string, AndroidKeyCode> = {
  Backspace: AndroidKeyCode.Backspace,
  Delete: AndroidKeyCode.Delete,
  Enter: AndroidKeyCode.Enter,
  NumpadEnter: AndroidKeyCode.Enter,
  Tab: AndroidKeyCode.Tab,
  Escape: AndroidKeyCode.AndroidBack,
  ArrowUp: AndroidKeyCode.ArrowUp,
  ArrowDown: AndroidKeyCode.ArrowDown,
  ArrowLeft: AndroidKeyCode.ArrowLeft,
  ArrowRight: AndroidKeyCode.ArrowRight,
  Home: AndroidKeyCode.Home,
  End: AndroidKeyCode.End,
  PageUp: AndroidKeyCode.PageUp,
  PageDown: AndroidKeyCode.PageDown,
  Insert: AndroidKeyCode.Insert,
  ContextMenu: AndroidKeyCode.ContextMenu,
  AudioVolumeUp: AndroidKeyCode.VolumeUp,
  AudioVolumeDown: AndroidKeyCode.VolumeDown,
  AudioVolumeMute: AndroidKeyCode.VolumeMute,
  F1: AndroidKeyCode.F1,
  F2: AndroidKeyCode.F2,
  F3: AndroidKeyCode.F3,
  F4: AndroidKeyCode.F4,
  F5: AndroidKeyCode.F5,
  F6: AndroidKeyCode.F6,
  F7: AndroidKeyCode.F7,
  F8: AndroidKeyCode.F8,
  F9: AndroidKeyCode.F9,
  F10: AndroidKeyCode.F10,
  F11: AndroidKeyCode.F11,
  F12: AndroidKeyCode.F12,
};

export type KeyAction =
  | { kind: "text"; text: string }
  | { kind: "key"; keyCode: AndroidKeyCode; metaState: number }
  | { kind: "paste" }
  | { kind: "ignore" };

function metaOf(e: KeyboardEvent): number {
  let meta = 0;
  if (e.shiftKey) meta |= AndroidKeyEventMeta.Shift;
  if (e.ctrlKey) meta |= AndroidKeyEventMeta.Ctrl;
  if (e.altKey) meta |= AndroidKeyEventMeta.Alt;
  return meta;
}

/** Entscheidet, was ein Tastendruck am PC auf dem Handy auslöst */
export function mapKeyDown(e: KeyboardEvent): KeyAction {
  // AltGr (z. B. für @, €, {) meldet Windows als Strg+Alt – das ist normaler Text
  const altGraph = e.getModifierState("AltGraph");
  const shortcut = (e.ctrlKey || e.metaKey || e.altKey) && !altGraph;

  if (shortcut && e.ctrlKey && !e.altKey && e.code === "KeyV") {
    return { kind: "paste" };
  }

  if (!shortcut && e.key.length === 1) {
    return { kind: "text", text: e.key };
  }

  const special = SPECIAL_KEYS[e.key] ?? SPECIAL_KEYS[e.code];
  if (special !== undefined) {
    return { kind: "key", keyCode: special, metaState: metaOf(e) };
  }

  // Strg+A, Strg+C, Strg+X, Strg+Z … als Tastenkürzel weitergeben
  if (shortcut && e.ctrlKey) {
    const code = (AndroidKeyCode as Record<string, AndroidKeyCode>)[e.code];
    if (code !== undefined) {
      return { kind: "key", keyCode: code, metaState: metaOf(e) };
    }
  }

  return { kind: "ignore" };
}
