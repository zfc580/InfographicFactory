import { defaultModel, modelSizes, zImageDimensions } from "../public/image-models.js";

export function buildEvolinkImageRequest({ prompt, ratio, model = defaultModel, imageSize = "1K" }) {
  if (!modelSizes(model).includes(imageSize)) throw new Error("不支持的模型或分辨率");
  const body = { model, prompt, size: ratio || "1:1" };
  if (model === "z-image-turbo") {
    if (Array.from(prompt).length > 2000) throw new Error("Z Image最多支持2000字符提示词，这页内容较多，请选择GPT IMAGE模型或精简正文。");
    body.size = zImageDimensions(ratio || "1:1", imageSize);
  }
  if (model === "gpt-image-2" || model === "gpt-image-2.5-flare") {
    Object.assign(body, { resolution: imageSize, quality: "medium", n: 1 });
  }
  return body;
}
