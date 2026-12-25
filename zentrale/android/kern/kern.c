/*
 * Startet Node.js in der App. Android kann nur Bibliotheken laden, darum dieses kleine Zwischenstück:
 * Java ruft Kern.starte(), das hier ruft node::Start("node", <Datei>). Die Datei steht in der Umgebungsvariable ZENTRALE_START.
 * Braucht weder NDK noch Kopfdateien; alles, was fehlt, bringen Android (libc) und libnode mit.
 */
extern char *getenv(const char *);
extern int _ZN4node5StartEiPPc(int, char **); /* node::Start(int, char **) */

static char worte[4096]; /* Node verlangt, dass alle Wörter in einem Stück hintereinander liegen */
static char *zeiger[3];

__attribute__((visibility("default"))) int Java_de_zentrale_app_Kern_starte(void *env, void *klasse) {
  const char *datei = getenv("ZENTRALE_START"); const char node[] = "node"; unsigned n = 0, i;
  (void)env; (void)klasse; if (!datei) return -1;
  zeiger[0] = worte; for (i = 0; i < sizeof node; i++) worte[n++] = node[i];
  zeiger[1] = worte + n; while (*datei && n < sizeof worte - 1) worte[n++] = *datei++;
  worte[n] = 0; zeiger[2] = 0;
  return _ZN4node5StartEiPPc(2, zeiger);
}
