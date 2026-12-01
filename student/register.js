const saveButton = document.getElementById("saveButton");
let isSaving = false;

saveButton.addEventListener("click", async () => {
  if (isSaving) return;
  isSaving = true;
  saveButton.disabled = true;
  try {
    const studentId = document.getElementById("studentId").value.trim();
    const studentName = document.getElementById("studentName").value.trim();
    const itemName = document.getElementById("name").value.trim();
    if (!/^\d{4}$/.test(studentId)) throw new Error("学籍番号は4桁の数字で入力してください。");
    if (!studentName) throw new Error("氏名を入力してください。");
    if (!itemName) throw new Error("落とし物名を入力してください。");

    const form = new FormData();
    form.append("studentId", studentId);
    form.append("studentName", studentName);
    for (const field of ["name", "category", "foundPlace", "storagePlace", "foundDate", "description"]) {
      form.append(field, document.getElementById(field).value);
    }
    const file = document.getElementById("imageFile").files[0];
    if (file) form.append("image", file);

    const response = await fetch("../api/reports", { method: "POST", body: form });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "登録できませんでした。");
    alert("登録完了しました。先生が確認後に公開されます。");
    document.querySelectorAll(".form input, .form textarea").forEach(input => {
      if (input.type === "file") input.value = "";
      else input.value = "";
    });
    document.getElementById("category").selectedIndex = 0;
  } catch (error) {
    alert(error.message || "登録に失敗しました。校内ネットワークの状態を確認してください。");
  } finally {
    isSaving = false;
    saveButton.disabled = false;
  }
});
