// Creates the first administrator from the installer, with the same four
// calls the setup page makes, so no setup page is needed. Run inside the api
// container: ./install.sh pipes this file to `node -` and passes the answers
// as ADMIN_NAME, ADMIN_EMAIL and ADMIN_PHONE. Prints OK, or FAIL and why.
const base = "http://127.0.0.1:4000/v1";
const cookies = new Map();

async function call(path, body) {
  const response = await fetch(base + path, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(cookies.size
        ? {
            cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; "),
          }
        : {}),
    },
    body: JSON.stringify(body ?? {}),
  });
  for (const line of response.headers.getSetCookie()) {
    const [pair] = line.split(";");
    const at = pair.indexOf("=");
    cookies.set(pair.slice(0, at), pair.slice(at + 1));
  }
  if (response.ok) return;
  let why = "";
  try {
    const data = await response.json();
    why = data?.error?.message || data?.message || "";
  } catch {}
  console.log(`FAIL ${path} (${response.status}) ${why}`.trim());
  process.exit(1);
}

const phone = (process.env.ADMIN_PHONE || "").trim();
await call("/auth/verify-token", { token: process.env.SETUP_TOKEN });
await call("/auth/creator/register", {
  name: process.env.ADMIN_NAME,
  email: process.env.ADMIN_EMAIL,
  ...(phone ? { phoneNo: phone } : {}),
});
await call("/auth/academy", { name: process.env.ACADEMY_NAME });
await call("/auth/setup/finish");
console.log("OK");
