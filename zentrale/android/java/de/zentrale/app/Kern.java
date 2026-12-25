package de.zentrale.app;

/** Zugang zu Node.js, siehe android/kern/kern.c. Läuft nur im eigenen Prozess des HubDienstes und dort nur einmal. */
final class Kern {
    static {
        System.loadLibrary("c++_shared");
        System.loadLibrary("node");
        System.loadLibrary("kern");
    }
    /** Führt die Datei aus der Umgebungsvariable ZENTRALE_START aus und kommt erst zurück, wenn sie zu Ende ist. */
    static native int starte();
    private Kern() { }
}
