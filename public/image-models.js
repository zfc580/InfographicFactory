// Shared by browser estimates and server-side billing. See docs/2026-09-gpt-image-2.5.md.
export const defaultModel = "gpt-image-2.5-flare";
export const imageModels = [
  { value: defaultModel, label: "GPT IMAGE 2.5 · 默认", description: "Flare · 10 积分 / 张（暂定）", sizes: ["1K", "2K", "4K"], points: 10 },
  { value: "gpt-image-2", label: "GPT IMAGE 2", description: "图文表达 · 10 积分 / 张", sizes: ["1K", "2K", "4K"], points: 10 },
  { value: "z-image-turbo", label: "Z Image Turbo", description: "快速探索 · 1—2 积分 / 张", sizes: ["512", "1K", "2K", "4K"], points: 2 }
];
export function modelSizes(model) {
  return imageModels.find(entry => entry.value === model)?.sizes || [];
}
export function imagePoints(model, size) {
  const entry = imageModels.find(entry => entry.value === model);
  if (!entry || !entry.sizes.includes(size)) throw new Error("不支持的模型或分辨率");
  return model === "z-image-turbo" && size === "512" ? 1 : entry.points;
}
