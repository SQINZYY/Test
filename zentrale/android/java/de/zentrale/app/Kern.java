package de.zentrale.app;

/** Zugang zu Node.js, siehe android/kern/kern.c. Läuft nur im eigenen Prozess des HubDienstes und dort nur einmal. */
final class Kern {
    static {
        System.loadLibrary("c++_shared");
        System.loadLibrary("node");
        System.loadLibrary("kern");
    }
    /** Eine Zeile je Wort: „node“, die Datei, dann Angaben wie ZENTRALE_ORT=handy. Kommt erst zurück, wenn Node zu Ende ist. */
    static native int starte(String worte);
    private Kern() { }
}
