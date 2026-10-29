export const promptVersion = "2026-10-29-single-v1";
export const fieldLabels = {
  title: "标题", author: "作者", dynasty: "朝代", originalText: "原文", sceneQuote: "诗句",
  body: "知识说明", example: "例题", steps: "解题步骤", answer: "例题答案",
  pitfall: "易错提醒", mnemonic: "记忆提示", grade: "适用年级",
  translation: "白话大意", annotations: "字词注释", theme: "主题理解", studyNotes: "理解要点",
  questions: "自测题", answers: "参考答案"
};
export function poemLines(item) {
  const lines = String(item.fields.originalText || "").split("\n").filter(Boolean);
  // This entry includes the author's prose preface; use the verse for scenes and recitation.
  if (item.title.startsWith("水调歌头") && lines[0]?.includes("作此篇，兼怀子由")) return lines.slice(1);
  return lines;
}
export function pageValues(item, prepared = {}, page = {}) {
  const f = item.fields || {};
  const exercises = (prepared.exercises || []).slice(0, page.exerciseLimit ?? 3);
  return {
    ...f, ...prepared, title: item.title, grade: item.grade,
    body: item.type === "poem" ? undefined : f.body,
    sceneQuote: poemLines(item).slice(0, 1).join(""),
    questions: exercises.map(q => q.id + "：" + q.question),
    answers: exercises.map(q => q.id + "：" + q.answer + (q.explanation ? "；" + q.explanation : ""))
  };
}
export function compilePageText(item, page, prepared = {}) {
  const values = pageValues(item, prepared, page);
  if (!Array.isArray(page.fields)) throw new Error("页面缺少内容边界配置，请更新生成方案。");
  return page.fields.map(key => {
    const value = values[key];
    if (value === undefined || value === null || value === "" || (Array.isArray(value) && !value.length)) return "";
    return (fieldLabels[key] || key) + "：\n" + (Array.isArray(value) ? value.join("\n") : value);
  }).filter(Boolean).join("\n\n");
}
