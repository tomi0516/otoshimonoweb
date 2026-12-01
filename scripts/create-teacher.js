require("dotenv").config();

const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline/promises");
const bcrypt = require("bcryptjs");

(async () => {
  const input = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const email = (await input.question("先生のメールアドレス: ")).trim().toLowerCase();
    const password = await input.question("先生用パスワード（12文字以上）: ");
    if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error("メールアドレスの形式を確認してください。");
    if (password.length < 12) throw new Error("パスワードは12文字以上にしてください。");
    const dataDir = path.join(__dirname, "..", "data");
    fs.mkdirSync(dataDir, { recursive: true });
    const passwordHash = await bcrypt.hash(password, 12);
    const file = path.join(dataDir, "teacher.json");
    fs.writeFileSync(file, JSON.stringify({ email, passwordHash }, null, 2), { mode: 0o600 });
    console.log("先生アカウントをdata/teacher.jsonに保存しました。パスワードはハッシュ化して保存しています。");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    input.close();
  }
})();
