/*
 * Startet Node.js in der App. Android kann nur Bibliotheken laden, darum dieses kleine Zwischenstück:
 * Java ruft Kern.starte("node\n/pfad/zentrale.js\nNAME=wert …"), das hier zerlegt die Zeilen und ruft damit node::Start.
 * Braucht weder NDK noch Kopfdateien. Die beiden JNI-Funktionen stehen seit jeher an fester Stelle (JNI-Spezifikation, Kapitel 4).
 */
typedef const char *(*HoleText)(void *env, void *text, unsigned char *kopie); /* GetStringUTFChars, Platz 169 */
typedef void (*GibZurueck)(void *env, void *text, const char *zeichen);       /* ReleaseStringUTFChars, Platz 170 */
extern int _ZN4node5StartEiPPc(int, char **);                                 /* node::Start(int, char **) */

static char worte[8192]; /* Node verlangt, dass alle Wörter in einem Stück hintereinander liegen */
static char *zeiger[33];

__attribute__((visibility("default"))) int Java_de_zentrale_app_Kern_starte(void *env, void *klasse, void *text) {
  void **jni = *(void ***)env; unsigned n = 0; int zahl = 1; const char *z = ((HoleText)jni[169])(env, text, 0);
  (void)klasse; if (!z) return -1;
  zeiger[0] = worte;
  for (; z[n] && n < sizeof worte - 1; n++) { if (z[n] != '\n') worte[n] = z[n]; else { worte[n] = 0; if (zahl < 32) zeiger[zahl++] = worte + n + 1; } }
  worte[n] = 0; zeiger[zahl] = 0; ((GibZurueck)jni[170])(env, text, z);
  return _ZN4node5StartEiPPc(zahl, zeiger);
}
