export async function downloadSave(json: string): Promise<void> {
  const source = new Blob([json], { type: "application/json" });
  const gzip = typeof CompressionStream !== "undefined";
  const blob = gzip
    ? await new Response(source.stream().pipeThrough(new CompressionStream("gzip"))).blob()
    : source;
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = gzip ? "rl-save.json.gz" : "rl-save.json";
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function selectSaveFile(): Promise<string | undefined> {
  return new Promise((resolve, reject) => {
    const picker = document.createElement("input");
    picker.type = "file";
    picker.accept = ".json,.gz,application/json,application/gzip";
    picker.hidden = true;
    picker.addEventListener(
      "cancel",
      () => {
        picker.remove();
        resolve(undefined);
      },
      { once: true },
    );
    picker.addEventListener(
      "change",
      () => {
        const file = picker.files?.[0];
        picker.remove();
        if (!file) {
          resolve(undefined);
        } else {
          void readFile(file).then(resolve, reject);
        }
      },
      { once: true },
    );
    document.body.append(picker);
    picker.click();
  });
}

async function readFile(file: File): Promise<string> {
  const prefix = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  return prefix[0] === 0x1f && prefix[1] === 0x8b
    ? new Response(file.stream().pipeThrough(new DecompressionStream("gzip"))).text()
    : file.text();
}
