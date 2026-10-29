// Shared by browser estimates and server-side billing. See docs/2026-09-gpt-image-2.5.md.
export const defaultModel = "gpt-image-2.5-flare";
export const imageModels = [
  { value: defaultModel, label: "GPT IMAGE 2.5 · 默认", description: "Flare · 10 积分 / 张（暂定）", sizes: ["1K", "2K", "4K"], points: 10 },
  { value: "gpt-image-2", label: "GPT IMAGE 2", description: "图文表达 · 10 积分 / 张", sizes: ["1K", "2K", "4K"], points: 10 },
  { value: "z-image-turbo", label: "Z Image Turbo", description: "快速探索 · 512 / 1K · 1—2 积分 / 张", sizes: ["512", "1K"], points: 2 }
];
export function modelSizes(model) {
  return imageModels.find(entry => entry.value === model)?.sizes || [];
}
export function generationSizes(provider, model) {
  return provider === "yunwu" ? ["1K"] : modelSizes(model);
}
export function generationRatios(provider, ratios) {
  // The legacy Yunwu adapter has no verified per-model size contract.
  return provider === "yunwu" ? ["1:1"] : ratios;
}
export function imagePoints(model, size) {
  const entry = imageModels.find(entry => entry.value === model);
  if (!entry || !entry.sizes.includes(size)) throw new Error("不支持的模型或分辨率");
  return model === "z-image-turbo" && size === "512" ? 1 : entry.points;
}

export function zImageDimensions(ratio, size) {
  const [width, height] = String(ratio).split(":").map(Number);
  if (!["3:4","9:16","4:3","16:9","1:1"].includes(ratio) || !["512","1K"].includes(size)) throw new Error("不支持的图片尺寸");
  // 512/1K denotes the shorter edge. Both edges stay within EvoLink's 376–1536 range.
  const edge = size === "512" ? 512 : 1024;
  const scale = Math.min(edge / Math.min(width, height), 1536 / Math.max(width, height));
  return Math.round(width * scale / 8) * 8 + "x" + Math.round(height * scale / 8) * 8;
}
