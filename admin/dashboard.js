const $ = id => document.getElementById(id);
const list = $("itemList");
const notice = $("notification");
let items = [];
let history = [];
let editingId = null;
let busy = false;

async function api(url, options = {}) {
  const response = await fetch(url, options);
  const result = response.status === 204 ? {} : await response.json().catch(() => ({}));
  if (response.status === 401) {
    location.href = "login.html";
    throw new Error("ログインしてください。");
  }
  if (!response.ok) throw new Error(result.error || "処理に失敗しました。");
  return result;
}
function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
}
function notify(message) {
  $("notificationText").textContent = message;
  notice.style.display = "block";
  window.setTimeout(() => { notice.style.display = "none"; }, 4000);
}
function itemForm(item) {
  const data = new FormData();
  for (const id of ["name", "category", "foundPlace", "storagePlace", "foundDate", "description"]) {
    data.append(id, $(id).value);
  }
  const image = $("imageFile").files[0];
  if (image) data.append("image", image);
  return data;
}
function filteredItems() {
  const q = $("searchInput").value.trim().toLowerCase();
  const status = $("statusFilter").value;
  const category = $("categoryFilter").value;
  return items.filter(item => {
    const text = [item.name,item.foundPlace,item.storagePlace,item.description,item.studentName,item.studentId].join(" ").toLowerCase();
    return (!q || text.includes(q)) && (status === "すべて" || item.status === status) && (category === "すべて" || item.category === category);
  });
}
function filteredHistory() {
  const q = $("historySearchInput").value.trim().toLocaleLowerCase("ja-JP");
  const rows = history.filter(row => {
    const dateText = new Date(row.returnedAt).toLocaleString("ja-JP");
    return [row.itemName, row.returnedAt, dateText].join(" ").toLocaleLowerCase("ja-JP").includes(q);
  });
  const sort = $("historySortFilter").value;
  rows.sort((a, b) => {
    if (sort === "dateAsc") return new Date(a.returnedAt) - new Date(b.returnedAt);
    if (sort === "nameAsc") return String(a.itemName).localeCompare(String(b.itemName), "ja");
    if (sort === "nameDesc") return String(b.itemName).localeCompare(String(a.itemName), "ja");
    return new Date(b.returnedAt) - new Date(a.returnedAt);
  });
  return rows;
}
function renderHistory() {
  const rows = filteredHistory();
  $("historyList").innerHTML = rows.map(row =>
    '<div class="history-entry"><time>' +
    esc(new Date(row.returnedAt).toLocaleString("ja-JP")) +
    '</time><span>' + esc(row.itemName) + '（返却済み）</span></div>'
  ).join("") || "<p>該当する返却履歴はありません。</p>";
}
function render() {
  const shown = filteredItems();
  list.innerHTML = shown.map(item => {
    const registered = item.studentName === "教員"
      ? "<p>👤 登録者：教員</p>"
      : (item.studentName || item.studentId
        ? "<p>👤 登録者：" + esc(item.studentName || "氏名未登録") + "（学籍番号 " + esc(item.studentId || "未登録") + "）</p>"
        : "");
    return `<article class="card">
      <img src="${esc(item.image || "/images/no-image.svg")}" class="image" alt="">
      <div class="info">
        <span class="status">${esc(item.status)}</span>
        <h2>${esc(item.name)}</h2>${registered}
        <p>📍 ${esc(item.foundPlace)}</p><p>📅 ${esc(item.foundDate)}</p><p>📂 ${esc(item.category)}</p>
        <p>${esc(item.description)}</p>
        <div class="button-area">
          ${item.status === "確認中" ? `<button class="approve-btn" data-action="approve" data-id="${esc(item.id)}">✔ 承認して公開</button>` : ""}
          <button class="edit-btn" data-action="edit" data-id="${esc(item.id)}">✏ 編集</button>
          ${item.status === "保管中" ? `<button class="return-btn" data-action="return" data-id="${esc(item.id)}">✅ 返却済み</button>` : ""}
          <button class="delete-btn" data-action="delete" data-id="${esc(item.id)}">🗑 削除</button>
        </div>
      </div></article>`;
  }).join("") || "<p>該当する落とし物はありません。</p>";
  $("pendingCount").textContent = items.filter(x => x.status === "確認中").length + "件";
  $("keepingCount").textContent = items.filter(x => x.status === "保管中").length + "件";
  $("returnedCount").textContent = items.filter(x => x.status === "返却済み").length + "件";
  $("categoryCount").textContent = new Set(items.map(x => x.category)).size + "種類";
  renderHistory();
}
async function reload() {
  [items, history] = await Promise.all([api("../api/admin/items"), api("../api/admin/history")]);
  render();
}
function resetForm() {
  for (const id of ["name","category","foundPlace","storagePlace","foundDate","description","imageFile"]) {
    const field = $(id);
    if (field.type === "file") field.value = "";
    else field.value = "";
  }
  editingId = null;
  $("formTitle").textContent = "落とし物を登録";
  $("saveButton").textContent = "登録する";
}
$("saveButton").addEventListener("click", async () => {
  if (busy) return;
  busy = true; $("saveButton").disabled = true;
  try {
    const url = editingId ? `../api/admin/items/${encodeURIComponent(editingId)}` : "../api/admin/items";
    await api(url, { method: editingId ? "PATCH" : "POST", body: itemForm() });
    notify(editingId ? "落とし物情報を更新しました。" : "落とし物を登録しました。");
    resetForm();
    await reload();
  } catch (error) { notify(error.message); }
  finally { busy = false; $("saveButton").disabled = false; }
});
list.addEventListener("click", async event => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const item = items.find(x => x.id === button.dataset.id);
  if (!item) return;
  try {
    if (button.dataset.action === "edit") {
      editingId = item.id;
      for (const id of ["name","category","foundPlace","storagePlace","foundDate","description"]) $(id).value = item[id] || "";
      $("imageFile").value = "";
      $("formTitle").textContent = "落とし物情報を編集";
      $("saveButton").textContent = "更新する";
      $("itemForm").scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    if (button.dataset.action === "delete") {
      if (!confirm("この落とし物情報を削除しますか？")) return;
      await api(`../api/admin/items/${encodeURIComponent(item.id)}`, { method: "DELETE" });
      notify("削除しました。");
    } else {
      const status = button.dataset.action === "approve" ? "保管中" : "返却済み";
      await api(`../api/admin/items/${encodeURIComponent(item.id)}/status`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status })
      });
      notify(status === "保管中" ? "承認して公開しました。" : "返却済みにしました。");
    }
    await reload();
  } catch (error) { notify(error.message); }
});
for (const id of ["searchInput","statusFilter","categoryFilter"]) $(id).addEventListener(id === "searchInput" ? "input" : "change", render);
$("historySearchInput").addEventListener("input", renderHistory);
$("historySortFilter").addEventListener("change", renderHistory);
$("deleteOldReturnedButton").addEventListener("click", async () => {
  if (busy) return;
  const ok = confirm("返却から7日を過ぎた落とし物データを削除します。直近7日以内の落とし物データと返却履歴は削除されません。削除を実行しますか？");
  if (!ok) return;
  const button = $("deleteOldReturnedButton");
  busy = true;
  button.disabled = true;
  try {
    const result = await api("../api/admin/returned-items/older-than-seven-days", { method: "DELETE" });
    notify(result.deletedCount + "件の返却済みデータを削除しました。返却履歴は残しています。");
    await reload();
  } catch (error) { notify(error.message); }
  finally { busy = false; button.disabled = false; }
});
$("csvButton").addEventListener("click", () => {
  const rows = [["落とし物名","カテゴリ","状態","発見場所","保管場所","発見日","特徴","登録者氏名","学籍番号"],
    ...items.map(x => [x.name,x.category,x.status,x.foundPlace,x.storagePlace,x.foundDate,x.description,x.studentName,x.studentId])];
  const csv = rows.map(row => row.map(v => '"' + String(v ?? "").replace(/"/g, '""') + '"').join(",")).join("\r\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }));
  link.download = "落とし物一覧.csv"; link.click(); URL.revokeObjectURL(link.href);
});
$("logoutButton").addEventListener("click", async () => {
  try { await api("../api/logout", { method: "POST" }); } catch {}
  location.href = "login.html";
});
(async () => {
  try {
    const session = await api("../api/session");
    if (!session.loggedIn) { location.href = "login.html"; return; }
    await reload();
  } catch (error) { notify(error.message); }
})();
