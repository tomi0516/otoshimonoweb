const searchInput = document.getElementById("searchInput");
const categoryFilter = document.getElementById("categoryFilter");
const sortFilter = document.getElementById("sortFilter");
const container = document.getElementById("itemsContainer");
let items = [];

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
}
function render(list) {
  document.getElementById("itemCount").textContent = `📦 保管中：${list.length}件`;
  if (!list.length) {
    container.innerHTML = '<p class="no-result">該当する落とし物はありません。</p>';
    return;
  }
  container.innerHTML = list.map(item => {
    const isNew = Date.now() - new Date(item.createdAt).getTime() < 86400000;
    return `<article class="card">
      <img src="${esc(item.image || "/images/no-image.svg")}" class="image" alt="">
      <div class="info">
        ${isNew ? '<span class="new">NEW</span>' : ""}
        <span class="status">${esc(item.status)}</span>
        <h2>${esc(item.name)}</h2>
        <p>📍 ${esc(item.foundPlace)}</p><p>📅 ${esc(item.foundDate)}</p><p>📂 ${esc(item.category)}</p>
        <button type="button" data-open="${esc(item.id)}">詳細を見る</button>
      </div></article>`;
  }).join("");
}
function filterItems() {
  const keyword = searchInput.value.trim().toLowerCase();
  const category = categoryFilter.value;
  const filtered = items.filter(item => {
    const text = [item.name,item.category,item.foundPlace,item.storagePlace,item.description].join(" ").toLowerCase();
    return text.includes(keyword) && (category === "すべて" || item.category === category);
  });
  filtered.sort((a,b) => {
    switch (sortFilter.value) {
      case "createdNew": return new Date(b.createdAt) - new Date(a.createdAt);
      case "createdOld": return new Date(a.createdAt) - new Date(b.createdAt);
      case "foundNew": return new Date(b.foundDate) - new Date(a.foundDate);
      case "foundOld": return new Date(a.foundDate) - new Date(b.foundDate);
      default: return 0;
    }
  });
  render(filtered);
}
async function loadItems() {
  try {
    const response = await fetch("/api/items");
    if (!response.ok) throw new Error("読み込みに失敗しました。");
    items = await response.json();
    filterItems();
  } catch (error) {
    document.getElementById("itemCount").textContent = "サーバーに接続できません";
    container.innerHTML = '<p class="no-result">サーバーPCと校内ネットワークの状態を確認してください。</p>';
  }
}
for (const eventName of ["input","change"]) {
  searchInput.addEventListener(eventName, filterItems);
  categoryFilter.addEventListener(eventName, filterItems);
  sortFilter.addEventListener(eventName, filterItems);
}

const modal = document.getElementById("modal");
function openModal(id) {
  const item = items.find(entry => entry.id === id);
  if (!item) return;
  document.getElementById("modalImage").src = item.image || "/images/no-image.svg";
  document.getElementById("modalName").textContent = item.name;
  document.getElementById("modalCategory").textContent = "📂 カテゴリ：" + item.category;
  document.getElementById("modalFoundPlace").textContent = "📍 発見場所：" + item.foundPlace;
  document.getElementById("modalStoragePlace").textContent = "🏢 保管場所：" + item.storagePlace;
  document.getElementById("modalDate").textContent = "📅 発見日：" + item.foundDate;
  document.getElementById("modalDescription").textContent = "📝 特徴：" + item.description;
  modal.style.display = "flex";
}
container.addEventListener("click", event => {
  const button = event.target.closest("[data-open]");
  if (button) openModal(button.dataset.open);
});
function closeModal() { modal.style.display = "none"; }
document.getElementById("closeModal").addEventListener("click", closeModal);
modal.addEventListener("click", event => { if (event.target === modal) closeModal(); });


loadItems();

const itemUpdateStream = new EventSource("/api/items/stream");
itemUpdateStream.addEventListener("items-updated", event => {
  try {
    const updatedItems = JSON.parse(event.data);
    if (!Array.isArray(updatedItems)) return;
    items = updatedItems;
    filterItems();
  } catch (error) {
    console.error("落とし物一覧の更新通知を読み取れませんでした。", error);
  }
});