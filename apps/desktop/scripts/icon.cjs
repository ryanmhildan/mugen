// Renders the logo SVG to a 512px PNG with Electron's own offscreen renderer.
// Usage: electron icon.cjs <in.svg> <out.png>
const { app, BrowserWindow } = require("electron");
const { readFileSync, writeFileSync } = require("node:fs");

const [input, output] = process.argv.slice(-2);
const SIZE = 512;

app.disableHardwareAcceleration();
setTimeout(() => {
  console.error("icon: rendering timed out");
  app.exit(1);
}, 15_000);

app.whenReady().then(() => {
  const win = new BrowserWindow({
    width: SIZE,
    height: SIZE,
    show: false,
    transparent: true,
    backgroundColor: "#00000000",
    webPreferences: { offscreen: true },
  });
  const svg = readFileSync(input, "utf8");
  const html = `<html><body style="margin:0;background:transparent;overflow:hidden"><img width="${SIZE}" height="${SIZE}" style="display:block" src="data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}"></body></html>`;
  let loaded = false;
  win.webContents.on("did-finish-load", () => (loaded = true));
  win.webContents.on("paint", (_event, _dirty, image) => {
    if (!loaded || image.getSize().width < SIZE) return;
    writeFileSync(output, image.resize({ width: SIZE, height: SIZE }).toPNG());
    app.exit(0);
  });
  win.webContents.setFrameRate(10);
  void win.loadURL(`data:text/html;base64,${Buffer.from(html).toString("base64")}`);
});
