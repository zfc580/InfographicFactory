import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { splitIntoModules, parseDocument } from "../src/documentParser.js";
import { parsePages } from "../public/page-content.js";
import { needsEnrichment, contentLength } from "../public/content-policy.js";
import { buildEducationPrompt } from "../src/promptBuilder.js";
import { stylePacks } from "../src/styles.js";
import { buildEvolinkImageRequest } from "../src/evolinkRequest.js";
import { generationSizes, generationRatios } from "../public/image-models.js";
import { pageValues } from "../src/pageContent.js";

const directory = await fs.mkdtemp(path.join(os.tmpdir(), "infographic-content-"));
process.env.LOCAL_DATA_DIR = directory;
const { enrichCustomContent, prepareEducationContent, poemExercises } = await import("../src/contentPreparation.js");
const plans = JSON.parse(await fs.readFile("data/generation-plans/education-plans.json", "utf8"));
const poem = { id:"poem-a", type:"poem", title:"静夜思", grade:"1-6年级", tags:["SEARCH_ONLY"],
  fields:{author:"李白",dynasty:"唐",originalText:"床前明月光，\n疑是地上霜。\n举头望明月，\n低头思故乡。",
    body:"INTERNAL_METADATA",practice:["UNRELATED_QUESTION"],pitfall:"UNRELATED_PITFALL"} };
const math = { id:"math-a", type:"knowledge", title:"比较多少", fields:{ body:"一一对应，比较多少。",
  example:"5个苹果和4个盘子谁多？",answer:"苹果多",practice:["6支铅笔和6块橡皮谁多？","7个圆和5个三角形谁多？"]} };
const config = { provider:"evolink",apiKey:"offline-only" };
const lyric = { type:'poem', title:'水调歌头·明月几时有', fields:{ originalText:'丙辰中秋，欢饮达旦，大醉，作此篇，兼怀子由。\n明月几时有？把酒问青天。' } };
assert.ok(pageValues(lyric).sceneQuote.startsWith('明月几时有'));
assert.ok(!poemExercises(lyric)[0].question.includes('兼怀子由'));
let calls=0;
const request = async () => { calls++;return {title:"观察月亮",additions:["观察月亮的位置和形状，可以发现它在不同日期有所变化。","举例：画下看到的月亮，记录观察日期与时间，便于比较。"]}; };
assert.equal(needsEnrichment({content:"字".repeat(80)}),true);
assert.equal(needsEnrichment({content:"字".repeat(81)}),false);
assert.equal(needsEnrichment({content:"月亮"},"strict"),false);
assert.equal(needsEnrichment({title:"月亮",enriched:true},"enrich"),false);
const original = "观察月亮，不要直视太阳。";
const first = await enrichCustomContent({title:"月亮",content:original,policy:"auto",config,owner:1,request});
const cached = await enrichCustomContent({title:"月亮",content:original,policy:"auto",config,owner:1,request});
assert.equal(calls,1);assert.deepEqual(first,cached);assert.ok(first.content.startsWith(original));assert.equal(first.originalContent,original);
await enrichCustomContent({title:"月亮",content:original,policy:"auto",config,owner:2,request});assert.equal(calls,2);
const strict = await enrichCustomContent({content:original,policy:"strict",config,owner:1,request});
assert.equal(strict.content,original);assert.equal(calls,2);
await assert.rejects(enrichCustomContent({content:"字".repeat(501),policy:"enrich",config,owner:1,request}),/500/);
console.log("PASS 内容丰富：80字边界、严格模式、原文保留、缓存与账号隔离");

const recite = plans.find(p=>p.id==="poem_recite_checkin");
const fixed = await prepareEducationContent({item:poem,plan:recite,config,owner:1,request:()=>{throw new Error("Must not call AI");}});
assert.equal(fixed.exercises.length,2);assert.equal(fixed.exercises[0].answer,"光");
const concise=await prepareEducationContent({item:poem,plan:plans.find(p=>p.id==='poem_explain_card'),config,owner:1,
 request:async()=>({translation:'月光让人想起故乡。',annotations:['疑：好像。'],theme:'月夜思乡。'})});
assert.equal(concise.studyNotes,undefined); // A plan requests only the fields it will display.
const practicePlan = plans.find(p=>p.id==="knowledge_daily_practice");
const exercises=math.fields.practice.map((question,i)=>({id:"q"+(i+1),question,answer:["一样多。","圆多。"][i],explanation:"一一对应比较。"}));
await assert.rejects(prepareEducationContent({item:math,plan:practicePlan,config,owner:3,request:async()=>({})}),/缺少/);
const recovered=await prepareEducationContent({item:math,plan:practicePlan,config,owner:3,request:async()=>({exercises})});
assert.equal(recovered.exercises.length,2); // An incomplete response must not poison the cache.
const mathDraft=await prepareEducationContent({item:math,plan:practicePlan,config,owner:1,request:async()=>({exercises})});
await assert.rejects(prepareEducationContent({item:math,plan:practicePlan,config,owner:1,override:{exercises:[{...exercises[0],question:"别的题"},exercises[1]]}}),/题号或题目/);
await prepareEducationContent({item:math,plan:practicePlan,config,owner:1,override:{exercises:exercises.map(e=>({...e,explanation:"校对后的解析"}))}});
const edited=await prepareEducationContent({item:math,plan:practicePlan,config,owner:1,request:()=>{throw new Error("Must use saved draft");}});
assert.equal(edited.exercises[0].explanation,"校对后的解析");assert.equal(edited.userEdited,true);
let count=0;
for(const plan of plans.filter(p=>p.id!=="custom_single_page")) for(const page of plan.pages) for(const style of stylePacks){
  assert.equal(plan.pages.length,1);assert.equal(plan.outputCount,1);
  const isPoem=plan.contentPackIds.includes("primary_poems_75");
  const prompt=await buildEducationPrompt({contentPack:{id:plan.contentPackIds[0]},item:isPoem?poem:math,plan,page,style,ratio:"3:4",imageSize:"1K",
    prepared:isPoem?{...fixed,translation:"白话大意",annotations:["重点字词"],theme:"思乡",studyNotes:["理解月夜意象"]}:mathDraft});
  assert.ok(!prompt.includes("INTERNAL_METADATA"));assert.ok(!prompt.includes("SEARCH_ONLY"));assert.ok(!prompt.includes("UNRELATED_QUESTION"));
  assert.ok(prompt.includes(style.typography));assert.ok(prompt.includes(style.negative));
  const visible=prompt.match(/<visible_text>([\s\S]*?)<\/visible_text>/)[1];
  if(page.fields.includes('questions')){assert.ok(page.fields.includes('answers'));assert.ok(visible.includes('q1'));assert.ok(visible.includes('参考答案'));if(!isPoem){assert.ok(visible.includes('一样多。'));assert.ok(visible.includes(math.fields.practice[0]));}}
  if(page.id==='scene'){assert.ok(visible.includes('思故乡'));assert.ok(prompt.includes('昼夜'));}
  assert.ok(prompt.includes('同一画布') || prompt.includes('统一画布'));
  assert.ok(!prompt.includes('练习页只展示'));
  count++;
}
for(const mode of ["auto","pages"]) for(const style of stylePacks){
  const prompt=await buildEducationPrompt({contentPack:{id:"custom"},item:{type:"custom",title:"保留标题",fields:{body:first.content},source:{mode,pageNumber:1,pageCount:2,enriched:true}},style,ratio:"3:4",imageSize:"1K"});
  assert.ok(prompt.includes("保留标题"));assert.ok(prompt.includes(style.layout));assert.ok(prompt.includes(style.typography));assert.ok(prompt.includes(style.negative));count++;
}
assert.equal(stylePacks.length,4);assert.equal(count,48);
for(const style of stylePacks) {const bytes=await fs.readFile('public'+style.preview.image);assert.equal(bytes.subarray(0,4).toString(),'RIFF');assert.equal(bytes.subarray(8,12).toString(),'WEBP');}
console.log("PASS 48种单图/风格组合、同图题答关联、字段隔离及四张纯画面风格封面");

const md="# 第一页\n第一段正文。\n---\n# 第二页\n第二段正文。";
const file=path.join(directory,"pages.md");await fs.writeFile(file,md);
assert.equal(parsePages((await parseDocument(file,"pages.md",{preservePages:true})).text).length,2);
assert.ok((await parseDocument(file,"pages.md")).text.includes("第一页"));
const long="文\n".repeat(7000).trim(), split=await splitIntoModules(long,"never-call");
assert.equal(split.modules.reduce((n,m)=>n+contentLength(m.content),0),7000);
assert.ok(split.modules.every(m=>m.charCount<=800));
console.log("PASS Markdown标题/分页、长文完整保留和Unicode长度");
for(const ratio of ["3:4","9:16","4:3","16:9","1:1"])for(const size of ["512","1K"]){
  const request=buildEvolinkImageRequest({model:"z-image-turbo",prompt:"测试",ratio,imageSize:size});
  const dims=request.size.split("x").map(Number);assert.ok(dims.every(n=>n>=376&&n<=1536));
}
assert.throws(()=>buildEvolinkImageRequest({model:"z-image-turbo",prompt:"测试",ratio:"3:4",imageSize:"4K"}));
assert.throws(()=>buildEvolinkImageRequest({model:"z-image-turbo",prompt:"字".repeat(2001),ratio:"3:4",imageSize:"1K"}),/2000/);
assert.deepEqual(generationSizes('yunwu','gpt-image-2'),['1K']);
assert.deepEqual(generationRatios('yunwu',['3:4','1:1']),['1:1']);
console.log("PASS Z Image像素参数与不支持选项拦截；全程离线，无付费API");
