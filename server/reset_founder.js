require("dotenv").config();
const readline = require("readline");
const { db, initDb, isMongoConfigured } = require("./db");
const { hashPw, newId, iso } = require("./core");

function prompt(question, hidden = false) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    if (hidden) {
      const origWrite = rl._writeToOutput;
      rl._writeToOutput = function (str) {
        if (rl.stdoutMuted) return;
        origWrite.call(rl, str);
      };
      rl.stdoutMuted = true;
      process.stdout.write(question);
    }
    rl.question(hidden ? "" : question, (answer) => {
      if (hidden) process.stdout.write("\n");
      rl.close();
      resolve(answer);
    });
  });
}

(async () => {
  if (!isMongoConfigured()) {
    console.error("Error: MONGO_URL must be configured before resetting a persistent founder account.");
    process.exit(1);
  }
  const emailArgIdx = process.argv.indexOf("--email");
  const email = (
    (emailArgIdx >= 0 && process.argv[emailArgIdx + 1])
    || process.env.FOUNDER_EMAIL
    || await prompt("Founder email: ")
  ).trim().toLowerCase();

  if (!email || !email.includes("@")) {
    console.error("Error: A valid email is required.");
    process.exit(1);
  }

  const pw1 = await prompt("New founder password (min 8 chars): ", true);
  if (pw1.length < 8) {
    console.error("Error: Password must be at least 8 characters.");
    process.exit(1);
  }
  const pw2 = await prompt("Confirm password: ", true);
  if (pw1 !== pw2) {
    console.error("Error: Passwords do not match.");
    process.exit(1);
  }

  await initDb();
  const existing = await db.users.findOne({ email, role: "founder" });
  if (existing) {
    await db.users.updateOne(
      { id: existing.id },
      { $set: { password_hash: hashPw(pw1), active: true }, $inc: { session_version: 1 } },
    );
    console.log(`Updated founder password for ${email}. All previous sessions revoked.`);
  } else {
    await db.users.insertOne({
      id: newId(),
      tenant_id: null,
      email,
      name: "TAQVION Founder",
      role: "founder",
      password_hash: hashPw(pw1),
      active: true,
      mfa_enabled: false,
      session_version: 0,
      created_at: iso(),
    });
    console.log(`Created founder account for ${email}.`);
  }
  if (globalThis.__tqMongoClient) await globalThis.__tqMongoClient.close();
})().catch((err) => {
  console.error("Failed:", err.message);
  process.exit(1);
});
