export function safeDownloadName(value, fallback = "infographic.png") {
  const raw = String(value ?? "").trim();
  const name = raw || fallback;
  return /\.(png|jpe?g|webp)$/i.test(name) ? name : `${name}.png`;
}

export function makeDownloadUrl(previewUrl, fileName) {
  const url = new URL(String(previewUrl || ""), "http://local");
  url.searchParams.set("download", "1");
  url.searchParams.set("name", safeDownloadName(fileName));
  return `${url.pathname}${url.search}`;
}
