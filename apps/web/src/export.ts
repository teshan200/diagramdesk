export function download(blob: Blob, filename: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

const fileName = (name: string) =>
  name.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || "diagram";

export const saveSource = (name: string, source: string) =>
  download(new Blob([source], { type: "text/plain" }), `${fileName(name)}.puml`);

export const saveSvg = (name: string, svg: string) =>
  download(new Blob([svg], { type: "image/svg+xml" }), `${fileName(name)}.svg`);

/** Draws the SVG on white at twice its size, so text stays sharp in documents. */
export async function savePng(name: string, svg: string) {
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth * 2;
    canvas.height = image.naturalHeight * 2;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
    if (!blob) throw new Error("The browser could not make a PNG this large. Try SVG.");
    download(blob, `${fileName(name)}.png`);
  } finally {
    URL.revokeObjectURL(url);
  }
}
