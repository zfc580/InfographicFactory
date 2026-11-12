const $ = id => document.getElementById(id);
let token = "", users = [], selected = null, pending = null;
const escape = text => String(text ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
const date = value => new Date(value.includes("T") ? value : value.replace(" ", "T") + "Z").toLocaleString();
async function api(url, options = {}) {
  const response = await fetch(url, { ...options, headers: { "Content-Type":"application/json", "X-Admin-Token":token } });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "操作失败");
  return data;
}
function renderUsers() {
  const query = $("userSearch").value.toLowerCase();
  $("userRows").innerHTML = users.filter(u => u.username.toLowerCase().includes(query)).map(u => `<tr><td><strong>${escape(u.username)}</strong><small> #${u.id}</small></td><td>${u.points} 分</td><td>${escape(date(u.created_at))}</td><td><button class="secondary-button compact" data-user="${u.id}">加积分</button></td></tr>`).join("") || '<tr><td colspan="4">暂无匹配账号</td></tr>';
}
async function refresh() {
  const data = await api("/api/admin/overview");
  users = data.users; renderUsers();
  const unused = data.codes.filter(c => !c.is_used), used = data.codes.filter(c => c.is_used);
  $("codeCount").textContent = `${unused.length} 个可用 / ${used.length} 个已使用`;
  $("unusedCodes").innerHTML = unused.map(c => `<button class="code-button" data-code="${escape(c.code)}"><code>${escape(c.code)}</code><span>复制</span></button>`).join("");
  $("usedCodes").innerHTML = `<table><thead><tr><th>邀请码</th><th>使用账号</th><th>使用时间</th></tr></thead><tbody>${used.length ? "" : '<tr><td colspan="3">还没有邀请码被使用</td></tr>'}${used.map(c => `<tr><td>${escape(c.code)}</td><td>${escape(c.username)}</td><td>${escape(date(c.used_at))}</td></tr>`).join("")}</tbody></table>`;
  $("adjustmentRows").innerHTML = data.adjustments.map(a => `<tr><td>${escape(a.username)}</td><td>+${a.amount}</td><td>${escape(a.reason)}</td><td>${escape(date(a.created_at))}</td></tr>`).join("") || '<tr><td colspan="4">暂无调整记录</td></tr>';
}
$("adminLogin").addEventListener("submit", async e => {
  e.preventDefault(); token = $("adminToken").value.trim();
  try { await refresh(); $("adminGate").hidden = true; $("adminContent").hidden = false; $("adminToken").value = ""; $("adminMessage").textContent = ""; }
  catch (err) { token = ""; $("adminMessage").textContent = err.message; }
});
$("refreshAdmin").onclick = () => refresh().catch(e => $("adminMessage").textContent = e.message);
$("userSearch").oninput = renderUsers;
$("generateCodes").onclick = async () => {
  const count = Number($("newCodeCount").value);
  if (!Number.isSafeInteger(count) || count < 1 || count > 200) { $("adminMessage").textContent = "每次可生成1—200个邀请码。"; return; }
  $("generateCodes").disabled = true;
  try { const { codes } = await api("/api/admin/invitation-codes", { method:"POST", body:JSON.stringify({ count }) }); $("adminMessage").textContent = `已生成 ${codes.length} 个新邀请码。`; await refresh(); }
  catch (err) { $("adminMessage").textContent = err.message; }
  finally { $("generateCodes").disabled = false; }
};
$("unusedCodes").onclick = async e => {
  const button = e.target.closest("[data-code]"); if (!button) return;
  try { await navigator.clipboard.writeText(button.dataset.code); button.querySelector("span").textContent = "已复制"; }
  catch { $("adminMessage").textContent = "复制不可用，请手动选中邀请码复制。"; }
};
function preview() { $("pointsPreview").textContent = `当前 ${selected.points} 分 → 调整后 ${selected.points + Number($("pointsAmount").value || 0)} 分`; }
$("userRows").onclick = e => {
  const button = e.target.closest("[data-user]"); if (!button) return;
  selected = users.find(u => u.id === Number(button.dataset.user)); pending = null;
  $("pointsUser").textContent = `目标账号：${selected.username}（#${selected.id}）`;
  $("pointsError").textContent = ""; $("pointsReason").value = ""; $("pointsAmount").value = "100";
  preview(); $("pointsModal").hidden = false; $("pointsAmount").focus();
};
$("closePoints").onclick = () => { if (!$("submitPoints").disabled) $("pointsModal").hidden = true; };
$("pointsAmount").oninput = preview;
$("pointsForm").onsubmit = async e => {
  e.preventDefault(); const amount = Number($("pointsAmount").value), reason = $("pointsReason").value.trim();
  if (!pending || pending.amount !== amount || pending.reason !== reason) pending = { amount, reason, requestId: crypto.randomUUID() };
  $("submitPoints").disabled = true;
  try {
    const result = await api(`/api/admin/users/${selected.id}/points`, { method:"POST", body:JSON.stringify(pending) });
    $("pointsModal").hidden = true; $("adminMessage").textContent = `${result.username} 积分已更新为 ${result.points} 分。`;
    pending = null; await refresh();
  } catch (err) { $("pointsError").textContent = err.message + "；如网络中断，保持金额和备注不变重试不会重复加分。"; }
  finally { $("submitPoints").disabled = false; }
};

const urlToken = new URLSearchParams(window.location.search).get("token");
if (urlToken) {
  $("adminToken").value = urlToken;
  $("adminLogin").dispatchEvent(new Event("submit", { cancelable: true }));
}

