import { randomBytes, pbkdf2Sync } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { withLocalDB } from "./local-d1.mjs";

const username = process.argv[2] || "tablet";
if (!/^[a-z0-9_.-]{2,40}$/i.test(username) || username === "..") throw new Error("Usuario no válido");
const credentialFile = path.join(".local", username + ".txt");

function localPassword() {
  const generated = randomBytes(20).toString("base64url");
  mkdirSync(".local", { recursive: true, mode: 0o700 });
  try {
    writeFileSync(credentialFile, username + "\n" + generated + "\n", { mode: 0o600, flag: "wx" });
    return generated;
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    const [existingUser, previous] = readFileSync(credentialFile, "utf8").trimEnd().split(/\r?\n/);
    if (existingUser !== username || !previous)
      throw new Error("Revisa el archivo local de credenciales para este usuario.");
    return previous;
  }
}

await withLocalDB(async (db) => {
  if (await db.prepare("SELECT 1 FROM staff WHERE username=?").bind(username).first()) {
    console.log("El usuario ya está configurado:", username);
    return;
  }
  const password = process.env.STAFF_PASSWORD || localPassword();
  if (password.length < 14 || password.length > 128)
    throw new Error("Usa una contraseña de 14 a 128 caracteres");
  const salt = randomBytes(16).toString("hex");
  const verifier = pbkdf2Sync(password, salt, 100000, 32, "sha256").toString("hex");
  const change = await db
    .prepare(
      "INSERT INTO staff(username,salt,verifier,role) VALUES(?,?,?,'staff') ON CONFLICT(username) DO NOTHING",
    )
    .bind(username, salt, verifier)
    .run();
  if (!change.meta.changes) console.log("El usuario ya está configurado:", username);
  else if (process.env.STAFF_PASSWORD) console.log("Usuario creado:", username);
  else console.log("Credenciales locales guardadas en", credentialFile);
});
