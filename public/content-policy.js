export const contentPolicies = ["auto", "strict", "enrich"];
export const shortTopicLimit = 80;
export const contentLength = text => Array.from(String(text || "").replace(/\s/gu, "")).length;
export function needsEnrichment({ title = "", content = "", enriched = false }, policy = "auto") {
  if (enriched || policy === "strict") return false;
  const length = contentLength(content || title);
  return length > 0 && (policy === "enrich" || (policy === "auto" && length <= shortTopicLimit));
}
