const email = document.getElementById("email");
const password = document.getElementById("password");
const loginButton = document.getElementById("loginButton");
const message = document.getElementById("message");

loginButton.addEventListener("click", async () => {
  loginButton.disabled = true;
  message.textContent = "";
  try {
    const response = await fetch("../api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: email.value, password: password.value })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "ログインできませんでした。");
    location.href = "dashboard.html";
  } catch (error) {
    message.textContent = error.message || "サーバーに接続できません。";
  } finally {
    loginButton.disabled = false;
  }
});
