// Darkens the map tiles off the main thread (used by explore.js): fetch the tile, apply the filter in an
// OffscreenCanvas, send the bitmap back. A canvas filter on the main thread cost ~250 ms per tile on a phone.
self.onmessage = async ({ data: { id, url, w, h, filter } }) => {
  try {
    const res = await fetch(url, { mode: "cors", credentials: "omit" });
    if (!res.ok) throw new Error(`tile ${res.status}`);
    const img = await createImageBitmap(await res.blob());
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext("2d");
    // no canvas filter in this browser: the page applies a CSS filter to the tile instead
    const filtered = typeof ctx.filter === "string";
    if (filtered) ctx.filter = filter;
    ctx.drawImage(img, 0, 0, w, h);
    img.close();
    const bitmap = canvas.transferToImageBitmap();
    self.postMessage({ id, bitmap, filtered }, [bitmap]);
  } catch (err) {
    self.postMessage({ id, error: String(err.message || err) });
  }
};
