import { defaultModel, modelSizes } from "../public/image-models.js";

export function buildEvolinkImageRequest({ prompt, ratio, model = defaultModel, imageSize = "1K" }) {
  if (!modelSizes(model).includes(imageSize)) throw new Error("不支持的模型或分辨率");
  const body = { model, prompt, size: ratio || "1:1" };
  if (model === "gpt-image-2" || model === "gpt-image-2.5-flare") {
    Object.assign(body, { resolution: imageSize, quality: "medium", n: 1 });
  }
  return body;
}
