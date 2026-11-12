import { defaultModel, imageModels, imagePoints } from "../public/image-models.js";
import { buildEvolinkImageRequest } from "../src/evolinkRequest.js";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { splitIntoModules, countCharacters } from "../src/documentParser.js";
import { buildEducationPrompt } from "../src/promptBuilder.js";
import { stylePacks } from "../src/styles.js";
import { parsePages, mergePageOutputs } from "../public/page-content.js";
import { makeDownloadUrl, safeDownloadName } from "../public/download.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const directory = await fs.mkdtemp(path.join(os.tmpdir(), "infographic-upgrade-"));
process.env.LOCAL_DATA_DIR = directory;
process.env.JWT_SECRET = "test-only-secret-that-is-at-least-32-characters";
process.env.ADMIN_TOKEN = "test-only-admin-key-that-is-at-least-32-characters";
const base = "http://127.0.0.1:5208";
let server, db, checks = 0;
function passed(name) { checks++; console.log(`PASS ${name}`); }
const password = "This is a long test passphrase 2026";
async function api(url, { token, admin, method = "GET", body } = {}) {
  const response = await fetch(base + url, { method, headers: {
    "Content-Type":"application/json", ...(token ? { Authorization:`Bearer ${token}` } : {}), ...(admin ? { "X-Admin-Token":admin } : {})
  }, body: body ? JSON.stringify(body) : undefined });
  const data = await response.json().catch(() => ({}));
  return { status:response.status, data };
}
try {
  for (const length of [1, 49, 357, 499, 500]) {
    const source = "知".repeat(length);
    const result = await splitIntoModules(source, "must-not-call-online-api");
    assert.equal(result.modules.length, 1); assert.equal(result.modules[0].content, source); assert.equal(result.mode, "single_summary");
  }
  const spaced = await splitIntoModules("中 ".repeat(500), "unused"); assert.equal(spaced.modules.length, 1);
  assert.equal(countCharacters("中\n 文🙂"), 3);
  passed("1/49/357/499/500字及空白字符边界：强制单张且原文不扩写");
  const long = await splitIntoModules("知识点。".repeat(200), "");
  assert.ok(long.modules.reduce((n,m)=>n+countCharacters(m.content),0) <= 800);
  await assert.rejects(splitIntoModules("字".repeat(12001), ""), /12000/);
  passed("长文不膨胀，超长输入明确拒绝而非截断");
  const source = "学习时先阅读，再画出关键词，最后用自己的语言解释。";
  const prompt = await buildEducationPrompt({ contentPack:{id:"custom"}, item:{type:"custom",fields:{body:source}}, style:stylePacks[0], ratio:"3:4", imageSize:"1K" });
  assert.ok(prompt.includes(source)); assert.ok(prompt.includes("唯一事实依据")); assert.ok(prompt.includes("保留数字")); assert.ok(!prompt.includes("请基于给定内容生成适合小学生"));
  passed("自定义提示词使用独立视觉摘要结构和事实约束");
  // Use normal production config path (not the legacy test-only config branch).
  server = spawn(process.execPath, ["src/server.js"], { cwd:root, env:{...process.env, PORT:"5208", NODE_ENV:"development", DEFAULT_PROVIDER:"mock", INIT_FREE_QUOTA:"100"}, stdio:["ignore","pipe","pipe"] });
  let logs = ""; server.stderr.on("data", d=>logs+=d); server.stdout.on("data", d=>logs+=d);
  let ready = false;
  for(let i=0;i<80;i++) { try { if((await api("/api/health")).status===200){ready=true;break;} } catch{} await new Promise(r=>setTimeout(r,100)); }
  assert.ok(ready, logs);
  db = new DatabaseSync(path.join(directory,"saas.db"));
  const codes = db.prepare("SELECT code FROM invitation_codes ORDER BY id").all().map(x=>x.code);
  assert.equal(codes.length,100);
  assert.equal((await api("/api/config")).data.model,defaultModel);
  passed("服务可启动，默认模型为GPT IMAGE 2.5 Flare");
  const denied = await api("/api/auth/register", {method:"POST", body:{username:"invalid!",password,registrationCode:codes[0]}});
  assert.equal(denied.status,400);
  const weak = await api("/api/auth/register", {method:"POST", body:{username:"weakuser",password:"123456",registrationCode:codes[0]}});
  assert.equal(weak.status,400); assert.equal(db.prepare("SELECT is_used FROM invitation_codes WHERE code=?").get(codes[0]).is_used,0);
  const [r1,r2] = await Promise.all(["alice","bob"].map(username=>api("/api/auth/register",{method:"POST",body:{username,password,registrationCode:codes[0]}})));
  assert.deepEqual([r1.status,r2.status].sort(),[200,400]);
  const user = r1.status===200?r1.data:r2.data, token = user.token;
  assert.equal(user.quota,100);
  passed("弱密码和非法用户名被拒绝，同一个邀请码并发只注册一个账号，赠送100分");
  const login = await api("/api/auth/login",{method:"POST",body:{username:user.username.toUpperCase(),password}});
  assert.equal(login.status,200);
  const hash = db.prepare("SELECT password_hash FROM users WHERE username=?").get(user.username).password_hash;
  assert.ok(hash.startsWith("scrypt$"));
  passed("新密码使用scrypt，用户名登录不区分大小写");
  const other = (await api("/api/auth/register",{method:"POST",body:{username:"seconduser",password,registrationCode:codes[1]}})).data;
  assert.equal((await api("/api/admin/overview",{token})).status,403);
  assert.equal((await api("/api/payment/notify",{method:"POST",body:{orderNo:"fake",points:99999}})).status,410);
  assert.equal((await api("/api/payment/create-order",{token,method:"POST",body:{points:99999,amount:1}})).status,410);
  passed("普通用户无法访问管理接口，模拟支付入口不可加分");
  const overview = await api("/api/admin/overview",{admin:process.env.ADMIN_TOKEN});
  assert.equal(overview.status,200);
  const id = overview.data.users.find(u=>u.username===user.username).id;
  const adjustment = {amount:50,reason:"隔离测试加分",requestId:"test-adjustment-00000001"};
  const results = await Promise.all([1,2].map(()=>api(`/api/admin/users/${id}/points`,{admin:process.env.ADMIN_TOKEN,method:"POST",body:adjustment})));
  assert.ok(results.every(x=>x.status===200)); assert.equal((await api("/api/auth/me",{token})).data.quota,150);
  assert.equal((await api(`/api/admin/users/${id}/points`,{admin:process.env.ADMIN_TOKEN,method:"POST",body:{...adjustment,amount:60}})).status,400);
  assert.equal((await api(`/api/admin/users/${id}/points`,{admin:process.env.ADMIN_TOKEN,method:"POST",body:{...adjustment,amount:-1}})).status,400);
  passed("管理员加分实时可读，重复请求只加一次，冲突重试及负数被拒绝");
  const parsed = await api("/api/parse-text",{token,method:"POST",body:{text:"原".repeat(357)}});
  assert.equal(parsed.data.modules.length,1); assert.equal(parsed.data.modules[0].content.length,357);
  const item={id:"custom_001",type:"custom",title:"测试摘要",sequence:1,fields:{body:source}};
  assert.equal((await api("/api/custom-items",{token,method:"POST",body:{items:[item]}})).status,200);
  assert.deepEqual((await api("/api/custom-items",{token:other.token})).data.items,[]);
  passed("API层357字只得到一张图，自定义内容按账号隔离");
  assert.equal((await api('/api/enrich-content',{method:'POST',body:{content:'月亮'}})).status,401);
  const strictDraft=await api('/api/enrich-content',{token,method:'POST',body:{title:'月亮',content:'月亮',policy:'strict'}});
  assert.equal(strictDraft.status,200);assert.equal(strictDraft.data.content,'月亮');assert.equal(strictDraft.data.enriched,false);
  const unavailable=await api('/api/enrich-content',{token,method:'POST',body:{content:'月亮',policy:'auto'}});
  assert.equal(unavailable.status,400);assert.match(unavailable.data.error,/未配置/);
  const presetItems=(await api('/api/content-items?packId=primary_poems_75')).data.items;
  const presetDraft=await api('/api/prepare-preset',{token,method:'POST',body:{contentPackId:'primary_poems_75',planId:'poem_recite_checkin',itemId:presetItems[0].id}});
  assert.equal(presetDraft.status,200);assert.ok(presetDraft.data.draft.exercises.length>0);
  assert.equal((await api('/api/auth/me',{token})).data.quota,150);
  passed('内容准备接口鉴权、严格保留、未配置文本AI明确报错、原文练习不调用AI且不扣生图积分');
  const body={model:"gpt-image-2",contentPackId:"custom",itemIds:[item.id],planId:"poem_xiaohongshu_combo",styleId:stylePacks[0].id,ratio:"3:4",imageSize:"1K"};
  assert.equal((await api("/api/generate",{token,method:"POST",body:{...body,model:"cheap-unknown"}})).status,400);
  assert.equal(defaultModel, "gpt-image-2.5-flare");
  assert.equal(imageModels[0].value, defaultModel);
  for (const imageSize of ["1K", "2K", "4K"]) {
    assert.equal(imagePoints(defaultModel, imageSize), 10);
    assert.equal(imagePoints("gpt-image-2", imageSize), 10);
    if (imageSize === "1K") assert.equal(imagePoints("z-image-turbo", imageSize), 2);
    else assert.throws(()=>imagePoints("z-image-turbo", imageSize));
    assert.deepEqual(buildEvolinkImageRequest({prompt:"test",ratio:"3:4",model:defaultModel,imageSize}),
      {model:defaultModel,prompt:"test",size:"3:4",resolution:imageSize,quality:"medium",n:1});
  }
  assert.equal(imagePoints("z-image-turbo", "512"), 1);
  assert.deepEqual(buildEvolinkImageRequest({prompt:"test",model:"z-image-turbo",imageSize:"512"}),
    {model:"z-image-turbo",prompt:"test",size:"512x512"});
  assert.throws(()=>buildEvolinkImageRequest({prompt:"test",model:defaultModel,imageSize:"512"}));
  assert.equal((await api("/api/generate",{token,method:"POST",body:{...body,model:defaultModel,imageSize:"512"}})).status,400);
  assert.equal((await api("/api/auth/me",{token})).data.quota,150);
  passed("GPT IMAGE 2.5 request parameters, shared pricing and unsupported resolution rejection");
  const generated = await api("/api/generate",{token,method:"POST",body});
  assert.equal(generated.status,200,JSON.stringify(generated.data));
  assert.equal(generated.data.outputs.length,1); assert.equal(generated.data.planId,"custom_single_page"); assert.equal(generated.data.remainingQuota,140);
  const preview = generated.data.outputs[0].previewUrl;
  assert.equal((await fetch(base+preview)).status,200);
  assert.equal(safeDownloadName(undefined),"infographic.png");
  const download = await fetch(base+makeDownloadUrl(preview, undefined));
  assert.equal(download.status,200);
  assert.match(download.headers.get("content-disposition") || "", /attachment;.*infographic\.png/i);
  assert.equal((await fetch(base+preview.replace(/&sig=.*/,""))).status,403);
  assert.equal((await fetch(base+preview.replace(".png",".env"))).status,403);
  assert.equal((await api("/api/last-prompts")).status,401);
  assert.equal((await api("/api/last-prompts",{token:other.token})).data.prompts.length,0);
  assert.equal((await api("/api/history",{token:other.token})).data.history.length,0);
  passed("Mock生图端到端：固定自定义单页、手动选GPT IMAGE 2扣10分，签名预览及历史隔离");
  const {reservePoints,refundPoints} = await import("../src/db.js");
  const reserves = await Promise.all([reservePoints(id,100),reservePoints(id,100)]);
  assert.equal(reserves.filter(Boolean).length,1); await refundPoints(id,100);
  assert.equal((await api("/api/auth/me",{token})).data.quota,140);
  passed("积分并发预留不会超支，退款恢复原余额");
  try { db?.close(); } catch {}
  db = null;
  const failureServer = spawn(process.execPath, ["src/server.js"], { cwd:root,
    env:{...process.env,PORT:"5209",NODE_ENV:"development",DEFAULT_PROVIDER:"unsupported",DEFAULT_API_KEY:"test-only",INIT_FREE_QUOTA:"100"},stdio:"ignore" });
  try {
    for(let i=0;i<80;i++) { try { if((await fetch("http://127.0.0.1:5209/api/health")).ok) break; } catch{} await new Promise(r=>setTimeout(r,100)); }
    const failure = await fetch("http://127.0.0.1:5209/api/generate", { method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${token}`},body:JSON.stringify(body) });
    assert.equal(failure.status,500); await failure.text();
    const afterFailure=await api("/api/auth/me",{token});assert.equal(afterFailure.data.quota,140,JSON.stringify(afterFailure));
    const failedNew = await fetch("http://127.0.0.1:5209/api/generate", { method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${token}`},body:JSON.stringify({...body,model:defaultModel}) });
    assert.equal(failedNew.status,500); await failedNew.text();
    const afterNewFailure=await api("/api/auth/me",{token});assert.equal(afterNewFailure.data.quota,140,JSON.stringify(afterNewFailure));
    passed("实际生成路由失败后自动退还预留积分，错误平台不会悄悄生成Mock并扣费");
  } finally { failureServer.kill(); await new Promise(r=>failureServer.once("exit",r)); }
  let pageId = 0;
  const pages = parsePages(Array.from({length:5}, (_,i)=>`第${i+1}张标题\n这是第${i+1}张的正文。`).join('\n---\n'),()=>`page-${++pageId}`);
  assert.equal(pages.length,5); assert.ok(pages.reduce((n,p)=>n+p.content.length,0)<500);
  assert.throws(()=>parsePages('只有标题'),/缺少正文/);
  const pageItems = pages.map((p,i)=>({id:p.id,type:'custom',title:p.title,sequence:i+1,fields:{body:p.content,visualNotes:'画面采用三个场景'},source:{mode:'pages',pageNumber:i+1,pageCount:5}}));
  assert.equal((await api('/api/custom-items',{token,method:'POST',body:{items:pageItems}})).status,200);
  const series=await api('/api/generate',{token,method:'POST',body:{...body,itemIds:pages.map(p=>p.id)}});
  assert.equal(series.status,200); assert.equal(series.data.outputs.length,5); assert.equal(series.data.remainingQuota,90);
  assert.deepEqual(series.data.outputs.map(o=>o.itemId),pages.map(p=>p.id));
  assert.ok(series.data.prompts[2].prompt.includes('第 3 张，共 5 张'));
  assert.ok(series.data.prompts[2].prompt.includes('<visual_direction>画面采用三个场景</visual_direction>'));
  pageItems[2].fields.body='仅修改第三张，其他四张保持原有结果。';
  await api('/api/custom-items',{token,method:'POST',body:{items:pageItems}});
  const retry=await api('/api/generate',{token,method:'POST',body:{...body,itemIds:[pages[2].id]}});
  assert.equal(retry.data.outputs.length,1);assert.equal(retry.data.remainingQuota,80);
  const merged=mergePageOutputs(series.data.outputs,retry.data.outputs,pages.map(p=>p.id));
  assert.equal(merged.length,5);assert.equal(merged[0].previewUrl,series.data.outputs[0].previewUrl);assert.equal(merged[4].previewUrl,series.data.outputs[4].previewUrl);assert.equal(merged[2].previewUrl,retry.data.outputs[0].previewUrl);
  passed('按页制作：不足500字的5页仍生成5张，页码顺序正确，重做第三页仅扣10分并保留其他四页');
  pageItems[2].fields.body='';
  await api('/api/custom-items',{token,method:'POST',body:{items:pageItems}});
  assert.equal((await api('/api/generate',{token,method:'POST',body:{...body,itemIds:[pages[2].id]}})).status,400);
  assert.equal((await api('/api/auth/me',{token})).data.quota,80);
  pageItems[0].fields.visualNotes='字'.repeat(2001);
  assert.equal((await api('/api/custom-items',{token,method:'POST',body:{items:pageItems}})).status,400);
  const form=new FormData();form.append('mode','pages');form.append('file',new Blob(['# 第一页\n原始正文\n---\n# 第二页\n第二段正文']),'pages.md');
  const uploaded=await fetch(base+'/api/upload-document',{method:'POST',headers:{Authorization:`Bearer ${token}`},body:form});
  assert.equal(uploaded.status,200);const uploadedData=await uploaded.json();assert.equal(parsePages(uploadedData.text).length,2);assert.deepEqual(uploadedData.modules,[]);
  passed('空白页禁止生图且不扣分，画面说明限长，文件按页导入只提取原文不调用自动拆分');
  await api('/api/custom-items',{token:other.token,method:'POST',body:{items:[item]}});
  const defaultRequest = {...body}; delete defaultRequest.model;
  const newImage = await api('/api/generate',{token:other.token,method:'POST',body:defaultRequest});
  assert.equal(newImage.status,200,JSON.stringify(newImage.data));
  assert.equal(newImage.data.remainingQuota,90);
  assert.equal(newImage.data.outputs[0].model,"mock"); // Isolated provider does not make paid calls.
  passed('Default GPT IMAGE 2.5 generation deducts provisional 10 points');
  const singlePreset={...body,contentPackId:'primary_poems_75',itemIds:[presetItems[0].id],planId:'poem_recite_checkin'};
  const reciteImage=await api('/api/generate',{token:other.token,method:'POST',body:singlePreset});
  assert.equal(reciteImage.status,200,JSON.stringify(reciteImage.data));assert.equal(reciteImage.data.outputs.length,1);assert.equal(reciteImage.data.remainingQuota,80);
  assert.match(reciteImage.data.prompts[0].prompt,/自测题/);assert.match(reciteImage.data.prompts[0].prompt,/参考答案/);
  const allInOne=await api('/api/generate',{token:other.token,method:'POST',body:{...singlePreset,planId:'poem_xhs_note',contentDrafts:{[presetItems[0].id]:{translation:'江南适合采莲，莲叶茂盛，鱼儿游动。',annotations:['何田田：莲叶茂盛的样子。'],theme:'江南采莲的欢乐。',studyNotes:['结合莲叶和鱼儿理解画面。']}}}});
  assert.equal(allInOne.status,200,JSON.stringify(allInOne.data));assert.equal(allInOne.data.outputs.length,1);assert.equal(allInOne.data.remainingQuota,70);
  passed('原双页自测和六页组合均只输出一张，题答同图，每条只扣一次积分（Mock离线验证）');
  let last;
  for(let i=0;i<12;i++) last = await api("/api/auth/login",{method:"POST",body:{username:"missing",password:"incorrect"}});
  assert.equal(last.status,429);
  passed("登录尝试达到上限后返回429");
  console.log(`\n${checks} groups passed. Test data only: ${directory}`);
} finally {
  db?.close(); if(server){server.kill();await new Promise(r=>server.once("exit",r));}
  // Retain the isolated database for inspection. Never delete the user's .local folder.
}
