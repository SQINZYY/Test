// Motiv-Erkennung per Antippen: MediaPipe Interactive Segmenter („Magic Touch“), läuft offline in der App.
// Dateien liegen in vendor/ (werden von build.sh geladen).

let segmenter = null;
let loading = null;

export function ready() {
  return !!segmenter;
}

export function init() {
  if (loading) return loading;
  loading = (async () => {
    const { InteractiveSegmenter } = await import('../vendor/vision_bundle.mjs');
    const base = new URL('../vendor/', import.meta.url).href;
    segmenter = await InteractiveSegmenter.createFromOptions(
      { wasmLoaderPath: base + 'vision_wasm_internal.js', wasmBinaryPath: base + 'vision_wasm_internal.wasm' },
      { baseOptions: { modelAssetPath: base + 'magic_touch.tflite', delegate: 'CPU' }, outputCategoryMask: false, outputConfidenceMasks: true },
    );
    return segmenter;
  })();
  loading.catch(() => {
    loading = null;
  });
  return loading;
}

/** Wahrscheinlichkeit (0–1) pro Pixel, dass er zum angetippten Objekt gehört. x, y relativ (0–1). */
export async function segmentAt(canvas, x, y) {
  const seg = await init();
  const res = seg.segment(canvas, { keypoint: { x, y } });
  try {
    const m = res.confidenceMasks[0];
    const data = m.getAsFloat32Array();
    return { data: new Float32Array(data), w: m.width, h: m.height };
  } finally {
    res.close();
  }
}
